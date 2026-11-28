import WebSocket from 'ws';

/**
 * The hub's address as the gateway keeps it: scheme, host and port, nothing else.
 * Null for anything that isn't an http(s) URL (a bare `stream.example.com` too:
 * guessing the scheme would save an address that may not be the hub's).
 */
export function normalizeHubUrl(input: string | undefined): string | null {
	// A hand-edited config file can hold anything.
	if (typeof input !== 'string') return null;
	let url: URL;
	try {
		url = new URL(input.trim());
	} catch {
		return null;
	}
	if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
	return url.origin;
}

/** The hub's gateway WebSocket endpoint for a hub base URL. */
export function gatewayWsUrl(hubUrl: string): string {
	const url = new URL(hubUrl);
	url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
	url.pathname = '/gateway/ws';
	url.search = '';
	return url.toString();
}

export type HubProbe = { ok: true } | { ok: false; reason: string };

/**
 * Does a Finderella hub answer WebSocket upgrades at this address? Uses the hub's
 * `?probe=1` (accepted without credentials, answers `ok`, closes), so it never
 * sends the device's token to an address that was merely typed in, and never
 * replaces the running gateway's connection the way a real handshake would.
 */
export function probeHub(hubUrl: string, timeoutMs = 8_000): Promise<HubProbe> {
	return new Promise((resolve) => {
		let settled = false;
		const socket = new WebSocket(`${gatewayWsUrl(hubUrl)}?probe=1`, {
			handshakeTimeout: timeoutMs
		});
		const finish = (result: HubProbe) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			socket.terminate();
			resolve(result);
		};
		const timer = setTimeout(() => finish({ ok: false, reason: 'no answer in time' }), timeoutMs);
		socket.on('message', (data) =>
			finish(
				data.toString() === 'ok'
					? { ok: true }
					: { ok: false, reason: 'something other than a Finderella hub answered' }
			)
		);
		socket.on('unexpected-response', (_req, res) =>
			finish({ ok: false, reason: `it answered HTTP ${res.statusCode}` })
		);
		socket.on('error', (err) => finish({ ok: false, reason: err.message }));
		socket.on('close', () => finish({ ok: false, reason: 'it closed without answering' }));
	});
}
