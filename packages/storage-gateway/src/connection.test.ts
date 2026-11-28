import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { GATEWAY_CLOSE_REVOKED, GATEWAY_REVOKED_HEADER } from '@finderella/protocol';
import { GatewayConnection } from './connection.js';

/**
 * A stand-in hub: counts handshakes and answers each one as the test says —
 * accept (optionally closing with a code), or refuse with an HTTP status.
 */
function fakeHub(
	answer: (
		attempt: number
	) => { accept: true; closeWith?: number } | { status: number; revoked?: boolean }
) {
	const wss = new WebSocketServer({ noServer: true });
	const server = http.createServer();
	let attempts = 0;
	server.on('upgrade', (req, socket, head) => {
		attempts += 1;
		const reply = answer(attempts);
		if ('accept' in reply) {
			wss.handleUpgrade(req, socket, head, (ws) => {
				if (reply.closeWith) ws.close(reply.closeWith, 'test');
			});
			return;
		}
		const header = reply.revoked ? `${GATEWAY_REVOKED_HEADER}: 1\r\n` : '';
		socket.end(`HTTP/1.1 ${reply.status} Refused\r\n${header}Connection: close\r\n\r\n`);
	});
	return new Promise<{ url: string; attempts: () => number; close: () => void }>((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			const { port } = server.address() as AddressInfo;
			resolve({
				url: `http://127.0.0.1:${port}`,
				attempts: () => attempts,
				close: () => {
					for (const client of wss.clients) client.terminate();
					server.close();
				}
			});
		});
	});
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean, timeoutMs: number): Promise<boolean> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (condition()) return true;
		await wait(25);
	}
	return condition();
}

describe('GatewayConnection and a revoked device', () => {
	let cleanup: (() => void)[] = [];
	afterEach(() => {
		for (const fn of cleanup) fn();
		cleanup = [];
	});

	function connect(hubUrl: string | (() => string)) {
		const seen = { revoked: 0, disconnects: 0, log: [] as string[] };
		const connection = new GatewayConnection({
			hubUrl,
			token: 'token',
			log: (line) => seen.log.push(line),
			onDisconnect: () => (seen.disconnects += 1),
			onRevoked: () => (seen.revoked += 1)
		});
		cleanup.push(() => connection.stop());
		connection.start();
		return seen;
	}

	it('stops for good when the hub closes the socket as revoked', async () => {
		const hub = await fakeHub(() => ({ accept: true, closeWith: GATEWAY_CLOSE_REVOKED }));
		cleanup.push(hub.close);
		const seen = connect(hub.url);

		expect(await until(() => seen.revoked === 1, 3000)).toBe(true);
		// Longer than the longest first retry (1 s + up to 1 s of jitter).
		await wait(2300);
		expect(hub.attempts()).toBe(1);
		expect(seen.revoked).toBe(1);
	}, 10_000);

	it('stops for good when a handshake is refused as revoked', async () => {
		const hub = await fakeHub(() => ({ status: 403, revoked: true }));
		cleanup.push(hub.close);
		const seen = connect(hub.url);

		expect(await until(() => seen.revoked === 1, 3000)).toBe(true);
		await wait(2300);
		expect(hub.attempts()).toBe(1);
	}, 10_000);

	it('keeps retrying after a plain 401, and says why once', async () => {
		const hub = await fakeHub(() => ({ status: 401 }));
		cleanup.push(hub.close);
		const seen = connect(hub.url);

		expect(await until(() => hub.attempts() >= 2, 4000)).toBe(true);
		expect(seen.revoked).toBe(0);
		expect(seen.log.filter((line) => line.includes('HTTP 401'))).toHaveLength(1);
	}, 10_000);

	it('keeps retrying after an ordinary dropped connection', async () => {
		const hub = await fakeHub(() => ({ accept: true, closeWith: 1012 }));
		cleanup.push(hub.close);
		const seen = connect(hub.url);

		expect(await until(() => hub.attempts() >= 2, 4000)).toBe(true);
		expect(seen.revoked).toBe(0);
	}, 10_000);

	it('asks for the hub address again before every attempt', async () => {
		const old = await fakeHub(() => ({ status: 502 }));
		const moved = await fakeHub(() => ({ accept: true }));
		cleanup.push(old.close, moved.close);
		let address = old.url;
		connect(() => address);

		expect(await until(() => old.attempts() === 1, 3000)).toBe(true);
		address = moved.url;
		expect(await until(() => moved.attempts() === 1, 4000)).toBe(true);
		expect(old.attempts()).toBe(1);
	}, 10_000);

	it('keeps retrying after a 403 that is not a revoke', async () => {
		const hub = await fakeHub(() => ({ status: 403 }));
		cleanup.push(hub.close);
		const seen = connect(hub.url);

		expect(await until(() => hub.attempts() >= 2, 4000)).toBe(true);
		expect(seen.revoked).toBe(0);
	}, 10_000);
});
