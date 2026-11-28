/**
 * The setup wizard's browser-side checks: things only the browser can see,
 * because they are about the path between it and the hub.
 */

const PROBE_TIMEOUT_MS = 6_000;

/**
 * Whether a WebSocket upgrade on `path` gets through to the hub. The hub answers
 * a `?probe=1` socket with `ok` and closes it ($lib/server/ws-probe); a reverse
 * proxy that doesn't forward upgrades fails the handshake instead.
 */
export function probeWebSocket(path: string): Promise<boolean> {
	return new Promise((resolve) => {
		const url = new URL(path, location.href);
		url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
		url.searchParams.set('probe', '1');
		let settled = false;
		const finish = (ok: boolean) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			socket?.close();
			resolve(ok);
		};
		let socket: WebSocket | null = null;
		const timer = setTimeout(() => finish(false), PROBE_TIMEOUT_MS);
		try {
			socket = new WebSocket(url);
		} catch {
			finish(false);
			return;
		}
		socket.onmessage = (event) => finish(event.data === 'ok');
		socket.onerror = () => finish(false);
		socket.onclose = () => finish(false);
	});
}

/** A hostname whose traffic never leaves the machine (plain HTTP is fine there). */
export function isLoopbackHost(hostname: string): boolean {
	return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
}
