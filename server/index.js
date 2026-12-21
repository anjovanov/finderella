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
 *
 * On a home network (FINDERELLA_ACCESS=home, see server/access.js) there is no
 * single site address: this server accepts every home-network address, tells
 * the app which one each request used, and announces a `.local` name.
 */
import { existsSync } from 'node:fs';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	accessConfig,
	HOME_PROTOCOL_HEADER,
	homeUrl,
	hostRefusedPage,
	isHomeHost,
	lanInterfaces,
	listenPort
} from './access.js';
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

const port = listenPort(process.env);
const host = process.env.HOST ?? '0.0.0.0';

// The install scripts (scripts/install-hub.*) run setup in the terminal that installs,
// where its address and code can be read, and then hand over to a service: with this
// set, the process ends once there is a configuration instead of starting the hub.
const setupOnly = process.env.FINDERELLA_SETUP_ONLY === '1';

if (missingConfig(process.env).length > 0) {
	const { runSetup } = await import('./setup/index.js');
	await runSetup({ port, host, envFile });
	console.log(
		setupOnly
			? 'finderella: configuration written'
			: 'finderella: configuration written; starting the hub'
	);
}
if (setupOnly) process.exit(0);

const access = accessConfig(process.env);
if (access.mode === 'home') {
	// adapter-node takes every request's address from ORIGIN when there is one. Without
	// it, it reads the request's own Host header, and the protocol from the header named
	// here, which only this server writes (below).
	if (process.env.ORIGIN?.trim()) {
		console.log('finderella: FINDERELLA_ACCESS=home is set, so ORIGIN is not used');
	}
	delete process.env.ORIGIN;
	delete process.env.HOST_HEADER;
	delete process.env.PORT_HEADER;
	process.env.PROTOCOL_HEADER = HOME_PROTOCOL_HEADER;
}

// Imported only now: the bundle reads its configuration while it loads.
const { handler } = await import('../build/handler.js');

/**
 * Home network: a request is served only when it asks for this server by a
 * home-network address. That is what makes it safe to believe the Host header,
 * and it keeps a page on the internet from reaching the hub through a domain
 * pointed at a private address (DNS rebinding).
 * @type {http.RequestListener}
 */
function homeListener(req, res) {
	if (!isHomeHost(req.headers.host)) {
		const page = hostRefusedPage(req.headers.host);
		res.writeHead(403, {
			'content-type': 'text/html; charset=utf-8',
			'content-length': Buffer.byteLength(page),
			'cache-control': 'no-store'
		});
		res.end(req.method === 'HEAD' ? undefined : page);
		return;
	}
	req.headers[HOME_PROTOCOL_HEADER] = 'http';
	handler(req, res);
}

const server = http.createServer(access.mode === 'home' ? homeListener : handler);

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
	if (access.mode === 'home' && !isHomeHost(req.headers.host)) {
		socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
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

/** @type {{ stop(): Promise<void> } | null} */
let announcer = null;

server.listen(port, host, () => {
	console.log(`finderella hub listening on http://${host}:${port}`);
	if (access.mode === 'home') void announceHome(access.name);
});

/**
 * Home network: answer to `<name>.local` and say where the hub can be opened.
 * The app shows the name only while it is announced (`__finderellaLocalName`).
 * @param {string} name
 */
async function announceHome(name) {
	// Loaded here: a hub at a fixed address never opens a multicast socket.
	const { announceLocalName } = await import('./mdns.js');
	const started = announceLocalName(name, {
		log: (message) => console.log(`finderella: ${message}`)
	});
	announcer = started;
	globalThis.__finderellaLocalName = () => (started.active ? name : null);
	// A port that can't be used says so a moment after the sockets were opened.
	await new Promise((resolve) => setTimeout(resolve, 500));
	const addresses = [
		...(started.active ? [homeUrl(`${name}.local`, port)] : []),
		...lanInterfaces(networkInterfaces()).map((iface) => homeUrl(iface.address, port))
	];
	console.log(
		`finderella: home network${addresses.length > 0 ? `, open ${addresses.join(' or ')}` : ''}`
	);
}

// Stop what the hub started (its own storage gateway and that gateway's ffmpegs)
// before exiting; a second signal exits at once.
let shuttingDown = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
	process.on(signal, () => {
		if (shuttingDown) process.exit(1);
		shuttingDown = true;
		const shutdown = globalThis.__finderellaShutdown;
		const stopped = typeof shutdown === 'function' ? shutdown() : undefined;
		// The name's goodbye is best effort and must not hold the exit up.
		const unannounced = Promise.race([
			announcer?.stop(),
			new Promise((resolve) => setTimeout(resolve, 1000))
		]);
		Promise.all([stopped, unannounced])
			.catch(() => {})
			.finally(() => process.exit(0));
	});
}
