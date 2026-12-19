/**
 * The gateway the hub runs on its own machine ($lib/server/gateways/local) —
 * the pure parts: restart pacing and the address the child dials.
 */

export const RESTART_MIN_MS = 1_000;
export const RESTART_MAX_MS = 30_000;
/** A run this long counts as healthy: the next crash starts the backoff over. */
export const RESTART_HEALTHY_MS = 60_000;

/** How long to wait before starting the gateway again after it exited on its own. */
export function nextRestartDelay(previousMs: number, uptimeMs: number): number {
	if (uptimeMs >= RESTART_HEALTHY_MS || previousMs <= 0) return RESTART_MIN_MS;
	return Math.min(previousMs * 2, RESTART_MAX_MS);
}

/** Environment the child must not inherit: it has no use for the hub's secrets, and its ffmpegs would get them too. */
export const HUB_ONLY_ENV = [
	'DATABASE_URL',
	'BETTER_AUTH_SECRET',
	'TMDB_API_KEY',
	'GATEWAY_DEV_TOKEN'
] as const;

export interface LocalHubUrlInput {
	/** `FINDERELLA_LOCAL_HUB_URL`: wins when set. */
	override?: string;
	dev: boolean;
	/** `ORIGIN`. */
	origin?: string;
	/** `HOST` / `PORT` as the production server reads them. */
	host?: string;
	port?: string;
}

/**
 * Where the hub's own gateway connects: loopback on the production server's port,
 * so the tunnel never leaves the machine or touches the reverse proxy. The dev
 * server has no fixed port, so there it's ORIGIN.
 */
export function localHubUrl(input: LocalHubUrlInput): string {
	if (input.override) return input.override;
	if (input.dev) return input.origin || 'http://localhost:5173';
	// The production server's default (`DEFAULT_PORT`, server/access.js; a test ties the two).
	const port = input.port || '9463';
	const bound = input.host?.trim();
	// Listening on every interface (the default) includes loopback.
	const host = !bound || bound === '0.0.0.0' || bound === '::' ? '127.0.0.1' : bound;
	return `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
}
