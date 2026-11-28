/**
 * Finderella production server.
 *
 * Wraps the adapter-node handler in a plain Node http server so we can also
 * accept WebSocket upgrades: storage gateways (media agents) at /gateway/ws and
 * watch-party browsers at /ws/together. The actual WS logic lives inside the
 * SvelteKit bundle (src/lib/server/gateways/ws.ts, src/lib/server/together/ws.ts)
 * and is exposed on globalThis by the `init` hook in src/hooks.server.ts.
 *
 * Run after `npm run build`:  node server/index.js   (npm start)
 *
 * Configuration comes from the environment, or from `.env` beside this folder
 * (FINDERELLA_ENV_FILE points elsewhere). When what the hub can't start without
 * is missing, the pre-boot setup page (server/setup) runs first on the same
 * port: it writes that file and creates the tables, then the hub starts here.
 */
import { existsSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { missingConfig } from './setup/core.js';

const root = fileURLToPath(new URL('..', import.meta.url));
// The bundle finds what ships beside it (the storage gateway) from here, whatever the working directory.
process.env.FINDERELLA_ROOT ??= root;

// Checked before anything else, the setup page included: without the built app there
// is nothing to start, and setup must not write a configuration it can't hand over to.
// A release download ships `build/`; a source checkout has to make it.
if (!existsSync(join(root, 'build', 'handler.js'))) {
	console.error(
		[
			'',
			'  Finderella has not been built: build/handler.js is missing.',
			'',
			'  This folder looks like a source checkout. Either use a release download',
			'  (finderella-hub-<version>.tar.gz), which is already built, or build it here:',
			'',
			'    npm ci',
			'    DATABASE_URL=postgres://build@localhost/build BETTER_AUTH_SECRET=build-time-placeholder-never-used-at-runtime npm run build',
			'    npm run build --workspace @finderella/storage-gateway',
			'    npm start',
			''
		].join('\n')
	);
	process.exit(1);
}

const envFile = process.env.FINDERELLA_ENV_FILE ?? join(root, '.env');
try {
	// Never overrides what the environment already sets (Docker, systemd, --env-file).
	process.loadEnvFile(envFile);
} catch (err) {
	if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err;
}

const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';

if (missingConfig(process.env).length > 0) {
	const { runSetup } = await import('./setup/index.js');
	await runSetup({ port, host, envFile });
	console.log('finderella: configuration written; starting the hub');
}

// Imported only now: the bundle reads its configuration while it loads.
const { handler } = await import('../build/handler.js');

const server = http.createServer(handler);

// WebSocket endpoints → the globalThis bridge the `init` hook installs for each.
const UPGRADES = [
	['/gateway/ws', '__finderellaGatewayUpgrade'], // storage gateways
	['/ws/together', '__finderellaTogetherUpgrade'] // watch parties (browsers)
];

server.on('upgrade', (req, socket, head) => {
	const route = UPGRADES.find(([prefix]) => req.url?.startsWith(prefix));
	if (!route) {
		socket.destroy();
		return;
	}
	const upgrade = globalThis[route[1]];
	if (typeof upgrade === 'function') {
		upgrade(req, socket, head);
	} else {
		// init hook hasn't finished yet — gateways and party clients retry with backoff.
		socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
		socket.destroy();
	}
});

server.listen(port, host, () => {
	console.log(`finderella hub listening on http://${host}:${port}`);
});

// Stop what the hub started (its own storage gateway and that gateway's ffmpegs)
// before exiting; a second signal exits at once.
let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => {
		if (shuttingDown) process.exit(1);
		shuttingDown = true;
		const shutdown = globalThis.__finderellaShutdown;
		const stopped = typeof shutdown === 'function' ? shutdown() : undefined;
		Promise.resolve(stopped)
			.catch(() => {})
			.finally(() => process.exit(0));
	});
}
