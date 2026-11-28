import WebSocket from 'ws';
import {
	GATEWAY_CLOSE_REVOKED,
	GATEWAY_REVOKED_HEADER,
	PROTOCOL_VERSION,
	createIdAllocator,
	parseHubMessage,
	type GatewayCapabilities,
	type HubLimits,
	type HubMessage
} from '@finderella/protocol';
import { gatewayWsUrl } from './hub-url.js';
import { GATEWAY_VERSION } from './version.js';

const HEARTBEAT_INTERVAL_MS = 15_000;
const HEARTBEAT_TIMEOUT_MS = 10_000;
const BACKOFF_MIN_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;

export interface ConnectionOptions {
	/** A function is asked before every attempt, so a changed address (`change-hub-url`) is picked up. */
	hubUrl: string | (() => string);
	token: string;
	capabilities?: GatewayCapabilities;
	log?: (message: string) => void;
	/** Handler for hub messages the connection itself doesn't consume. */
	onMessage?: (message: HubMessage, conn: GatewayConnection) => void;
	/** Called when the socket drops (before any reconnect) — abort in-flight work here. */
	onDisconnect?: () => void;
	/**
	 * The hub said this device was revoked. The connection has stopped for good
	 * (no reconnect); the caller forgets the pairing and exits.
	 */
	onRevoked?: () => void;
}

/**
 * The gateway's single outbound WebSocket to the hub: connects, authenticates
 * via bearer token on the upgrade request, sends `hello`, heartbeats with
 * `ping`/`pong`, and reconnects with capped exponential backoff (plus jitter)
 * forever. Later phases hang scan/transfer/transcode handling off `onMessage`.
 *
 * One thing ends the retrying: the hub saying the device was revoked, either by
 * closing a live socket with GATEWAY_CLOSE_REVOKED or by refusing the handshake
 * with 403 + GATEWAY_REVOKED_HEADER (revoked while this gateway was offline).
 * A plain 401 does not: a hub pointed at the wrong database for a moment must
 * not make every device throw its pairing away.
 */
export class GatewayConnection {
	#opts: ConnectionOptions;
	#log: (message: string) => void;
	#nextId = createIdAllocator('gateway');
	#socket: WebSocket | null = null;
	#backoffMs = BACKOFF_MIN_MS;
	#heartbeatTimer: NodeJS.Timeout | null = null;
	#heartbeatDeadline: NodeJS.Timeout | null = null;
	#closed = false;
	#limits: HubLimits | null = null;
	#gatewayId: string | null = null;
	#revoked = false;
	#warnedUnauthorized = false;

	constructor(opts: ConnectionOptions) {
		this.#opts = opts;
		this.#log = opts.log ?? ((message) => console.log(message));
	}

	get gatewayId(): string | null {
		return this.#gatewayId;
	}

	get limits(): HubLimits | null {
		return this.#limits;
	}

	start(): void {
		this.#closed = false;
		this.#connect();
	}

	stop(): void {
		this.#closed = true;
		this.#clearHeartbeat();
		this.#socket?.close();
		this.#socket = null;
	}

	send(message: Record<string, unknown> & { type: string }): number {
		const id = 'id' in message && typeof message.id === 'number' ? message.id : this.#nextId();
		this.#socket?.send(JSON.stringify({ ...message, id }));
		return id;
	}

	sendBinary(frame: Uint8Array): void {
		this.#socket?.send(frame);
	}

	#wsUrl(): string {
		const { hubUrl } = this.#opts;
		return gatewayWsUrl(typeof hubUrl === 'function' ? hubUrl() : hubUrl);
	}

	#connect(): void {
		if (this.#closed) return;
		const url = this.#wsUrl();
		this.#log(`connecting to ${url}`);
		const socket = new WebSocket(url, {
			headers: { authorization: `Bearer ${this.#opts.token}` }
		});
		this.#socket = socket;

		socket.on('open', () => {
			this.#backoffMs = BACKOFF_MIN_MS;
			this.send({
				type: 'hello',
				protocolVersion: PROTOCOL_VERSION,
				gatewayVersion: GATEWAY_VERSION,
				capabilities: this.#opts.capabilities ?? { ffmpeg: false, hwaccels: [] }
			});
		});

		// The hub answered the handshake with a plain HTTP status. With this listener
		// attached, ws leaves ending the attempt to us: terminate() makes it emit
		// 'error' and 'close', which drives the retry (or the revoked path) below.
		socket.on('unexpected-response', (_req, res) => {
			if (res.statusCode === 403 && res.headers[GATEWAY_REVOKED_HEADER]) {
				this.#revoked = true;
			} else if (res.statusCode === 401 && !this.#warnedUnauthorized) {
				this.#warnedUnauthorized = true;
				this.#log(
					'the hub does not recognise this device (HTTP 401). If it was revoked, pair it again; still retrying in case the hub comes back.'
				);
			} else if (res.statusCode !== 401) {
				this.#log(`the hub refused the connection (HTTP ${res.statusCode})`);
			}
			socket.terminate();
		});

		socket.on('message', (data, isBinary) => {
			if (isBinary) return; // no hub→gateway binary frames defined yet
			const parsed = parseHubMessage(data.toString());
			if (!parsed.ok) {
				this.#log(`ignoring unparseable hub message: ${parsed.error}`);
				return;
			}
			this.#handleMessage(parsed.message);
		});

		socket.on('close', (code, reason) => {
			this.#clearHeartbeat();
			this.#socket = null;
			this.#gatewayId = null;
			this.#opts.onDisconnect?.();
			if (code === GATEWAY_CLOSE_REVOKED) this.#revoked = true;
			if (this.#revoked) {
				// For good: never dial again with a token the hub has thrown away.
				const first = !this.#closed;
				this.#closed = true;
				if (first) this.#opts.onRevoked?.();
				return;
			}
			if (this.#closed) return;
			const delay = this.#backoffMs + Math.floor(Math.random() * 1_000);
			this.#log(
				`disconnected (${code}${reason.length ? ` ${reason}` : ''}); retrying in ${delay}ms`
			);
			this.#backoffMs = Math.min(this.#backoffMs * 2, BACKOFF_MAX_MS);
			setTimeout(() => this.#connect(), delay);
		});

		socket.on('error', (err) => {
			// A refused handshake was already reported by 'unexpected-response'.
			if (socket.readyState === WebSocket.CLOSING && /before the connection/.test(err.message)) {
				return;
			}
			this.#log(`socket error: ${err.message}`);
			// 'close' follows and drives the reconnect.
		});
	}

	#handleMessage(message: HubMessage): void {
		switch (message.type) {
			case 'welcome':
				this.#gatewayId = message.gatewayId;
				this.#limits = message.limits;
				this.#log(`connected as gateway ${message.gatewayId}`);
				this.#startHeartbeat();
				break;
			case 'pong':
				if (this.#heartbeatDeadline) clearTimeout(this.#heartbeatDeadline);
				this.#heartbeatDeadline = null;
				break;
			default:
				this.#opts.onMessage?.(message, this);
		}
	}

	#startHeartbeat(): void {
		this.#clearHeartbeat();
		this.#heartbeatTimer = setInterval(() => {
			if (this.#socket?.readyState !== WebSocket.OPEN) return;
			this.send({ type: 'ping' });
			this.#heartbeatDeadline ??= setTimeout(() => {
				this.#log('heartbeat timed out; reconnecting');
				this.#socket?.terminate();
			}, HEARTBEAT_TIMEOUT_MS);
		}, HEARTBEAT_INTERVAL_MS);
	}

	#clearHeartbeat(): void {
		if (this.#heartbeatTimer) clearInterval(this.#heartbeatTimer);
		if (this.#heartbeatDeadline) clearTimeout(this.#heartbeatDeadline);
		this.#heartbeatTimer = null;
		this.#heartbeatDeadline = null;
	}
}
