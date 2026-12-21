/**
 * Waits until this install's server answers on its own port, says where it is
 * opened and exits 0. Exits 1 when nothing answers in time, and 2 when what
 * answers is the setup page (the server found no configuration).
 *
 * The install scripts (scripts/install-hub.sh, scripts/install-hub.ps1) run it
 * after starting the service: a server that can't start (the port is taken, the
 * configuration can't be read) is then reported in the terminal that installed
 * it, not found out later in a browser.
 *
 *   node server/ready.js [seconds to wait, default 60]
 *
 * Reads the configuration the way server/index.js does. Like the rest of this
 * folder it imports nothing from `src/` or `build/`.
 */
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hubUrls, listenPort } from './access.js';
import { forwardTarget } from './setup/core.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = process.env.FINDERELLA_ENV_FILE ?? join(root, '.env');
try {
	process.loadEnvFile(envFile);
} catch (err) {
	if (/** @type {NodeJS.ErrnoException} */ (err).code !== 'ENOENT') throw err;
}

const port = listenPort(process.env);
// Loopback when the server listens on every address, else the one it listens on.
const target = forwardTarget({ host: process.env.HOST ?? '0.0.0.0', port });
const seconds = Number(process.argv[2]) || 60;
const deadline = Date.now() + seconds * 1000;

/** @returns {Promise<'hub' | 'setup' | null>} what answers there, null when nothing does */
async function answering() {
	try {
		const res = await fetch(`${target}/__setup/status`, {
			redirect: 'manual',
			signal: AbortSignal.timeout(3000)
		});
		const json = (res.headers.get('content-type') ?? '').includes('application/json');
		if (res.ok && json && (await res.json())?.setup === true) return 'setup';
		// Anything else is the hub: a redirect to sign-in, a page, a "not found".
		return 'hub';
	} catch {
		return null;
	}
}

/** @type {'hub' | 'setup' | null} */
let found = null;
while (found === null && Date.now() < deadline) {
	found = await answering();
	if (found === null) await new Promise((resolve) => setTimeout(resolve, 500));
}

if (found === null) {
	console.error(`    Nothing answers at ${target} after ${seconds} seconds.`);
	process.exit(1);
}
if (found === 'setup') {
	console.error(
		`    The server started without a configuration (${envFile}): it shows the setup page.`
	);
	process.exit(2);
}
const urls = hubUrls({ env: process.env, interfaces: networkInterfaces() });
const width = Math.max(0, ...urls.map((entry) => entry.url.length));
urls.forEach(({ url, note }, i) => {
	console.log(
		`    ${i === 0 ? 'Open   ' : '       '}${note ? `${url.padEnd(width)}   (${note})` : url}`
	);
});
