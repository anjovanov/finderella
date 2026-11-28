import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';

/**
 * The setup wizard's connectivity check: a browser opens the hub's real
 * WebSocket paths with `?probe=1` to learn whether upgrades get through the
 * reverse proxy (the usual reason a device never comes online). A probe is
 * accepted without credentials, told `ok` and closed; it reaches no handler.
 */
const probes = new WebSocketServer({ noServer: true, maxPayload: 16 });

export function isProbe(req: IncomingMessage): boolean {
	return new URL(req.url ?? '/', 'http://localhost').searchParams.get('probe') === '1';
}

export function acceptProbe(req: IncomingMessage, socket: Duplex, head: Buffer): void {
	probes.handleUpgrade(req, socket, head, (ws) => {
		ws.send('ok');
		ws.close(1000, 'probe');
	});
}
