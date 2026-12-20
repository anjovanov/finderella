/**
 * Pre-boot setup: what `server/index.js` runs instead of the hub when the
 * required configuration (DATABASE_URL, ORIGIN, BETTER_AUTH_SECRET) is missing.
 * A release-tarball or source install has no `.env` on its first start; this
 * serves one page that checks PostgreSQL, writes the configuration, creates the
 * tables, and then hands the port to the hub in the same process.
 *
 * It runs before any account exists, so every request that reads or changes
 * anything needs the setup code printed in the terminal.
 */
import { randomBytes } from 'node:crypto';
import {
	accessSync,
	constants,
	existsSync,
	readFileSync,
	renameSync,
	writeFileSync
} from 'node:fs';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname } from 'node:path';
import {
	accessConfig,
	DEFAULT_LOCAL_NAME,
	isHomeHost,
	isLocalPeer,
	isPublicIpv4,
	lanInterfaces,
	normalizeLocalName,
	parseHost,
	publicAddresses
} from '../access.js';
import { announceLocalName, freeLocalName, localNameTaken } from '../mdns.js';
import { runMigrations } from '../migrate.js';
import { checkAddress } from './address.js';
import {
	buildDatabaseUrl,
	createCodeGuard,
	createRateLimit,
	explainDatabaseError,
	forwardTarget,
	generateSetupCode,
	isClearInternet,
	MIN_NODE_MAJOR,
	mergeEnvFile,
	missingConfig,
	nodeVersionOk,
	parseSiteAddress,
	setupBanner
} from './core.js';
import { inspectDatabase } from './database.js';

const MAX_BODY_BYTES = 16 * 1024;
const PAGE = readFileSync(new URL('./page.html', import.meta.url), 'utf8');
/** Where each answer's view of the connection goes into the page. */
const CONNECTION_MARK = '<!--connection-->';

/** Thrown to answer a request with a status and a message. */
class Refusal extends Error {
	/** @param {number} status @param {string} message @param {string} [code] what the page keys on */
	constructor(status, message, code = 'request') {
		super(message);
		this.status = status;
		this.code = code;
	}
}

/** @param {http.ServerResponse} res @param {number} status @param {unknown} body */
function sendJson(res, status, body) {
	const text = JSON.stringify(body);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'content-length': Buffer.byteLength(text),
		'cache-control': 'no-store'
	});
	res.end(text);
}

/** @param {http.IncomingMessage} req */
async function readJson(req) {
	if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) {
		throw new Refusal(415, 'Send JSON.');
	}
	let size = 0;
	/** @type {Buffer[]} */
	const chunks = [];
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) throw new Refusal(413, 'Request too large.');
		chunks.push(chunk);
	}
	try {
		const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
		if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('not an object');
		return /** @type {Record<string, unknown>} */ (body);
	} catch {
		throw new Refusal(400, 'Malformed JSON.');
	}
}

/**
 * A page on another site must not be able to drive this one through the visitor's
 * browser. Throws the Refusal that says so.
 */
function requireSameOrigin(/** @type {http.IncomingMessage} */ req) {
	const origin = req.headers.origin;
	if (!origin) return; // not a browser
	let asked = '';
	try {
		asked = new URL(origin).host;
	} catch {
		// refused below
	}
	if (asked && asked === req.headers.host) return;
	// A reverse proxy that names this server instead of the site in `Host` (nginx's
	// default) looks the same as another site. Say what to change, not "cross-site".
	if (asked && isLocalPeer(req.socket.remoteAddress) && isHomeHost(req.headers.host)) {
		throw new Refusal(
			403,
			`The reverse proxy in front of this server doesn't pass the site's address on: it asked for ${req.headers.host}, not ${asked}. It has to send the original Host header (nginx: proxy_set_header Host $host;).`,
			'proxy-host'
		);
	}
	throw new Refusal(403, 'Cross-site request refused.');
}

/** @param {unknown} value */
const text = (value) => (typeof value === 'string' ? value : '');

/** Whether `.env` can be created or rewritten where it is. */
function envFileWritable(/** @type {string} */ envFile) {
	try {
		accessSync(existsSync(envFile) ? envFile : dirname(envFile), constants.W_OK);
		return true;
	} catch {
		return false;
	}
}

/**
 * Serve the setup page until the configuration is written and the database is
 * ready, then free the port. On return `process.env` holds the configuration.
 * @param {{ port: number, host: string, envFile: string }} options
 */
export function runSetup({ port, host, envFile }) {
	const code = generateSetupCode();
	const guard = createCodeGuard(code);
	// A database URL that is already configured is tested and kept, never shown.
	const presetDatabase = !missingConfig(process.env).includes('DATABASE_URL');
	// How the server is reached is already decided: an ORIGIN, or FINDERELLA_ACCESS=home.
	const presetOrigin = !missingConfig(process.env).includes('ORIGIN');
	// Tells the page that the server answering at the `.local` name, or at the
	// domain it is about to be tied to, is this one.
	const boot = randomBytes(12).toString('hex');
	// Where a reverse proxy on this machine has to send requests.
	const forward = forwardTarget({ host, port });
	// The domain check a visitor without the code may ask for (see address.js).
	const openChecks = createRateLimit({ max: 12, windowMs: 60_000 });

	/**
	 * How this request got here, for the page: whether it crossed the internet
	 * unencrypted (then the page shows instructions, not the form), and the `Host`
	 * it asked for, which the page compares with its own address to notice a proxy.
	 * @param {http.IncomingMessage} req
	 */
	function connectionOf(req) {
		return {
			clear: isClearInternet({
				peer: req.socket.remoteAddress,
				host: req.headers.host,
				forwardedProto: req.headers['x-forwarded-proto']
			}),
			home: isHomeHost(req.headers.host),
			host: req.headers.host ?? '',
			forward,
			boot
		};
	}

	/**
	 * The `.local` name on offer, announced while the page is open so the browser
	 * can try it. Started by the first unlock, never for a visitor without the code.
	 * @type {{ name: string, announcer: ReturnType<typeof announceLocalName> } | null}
	 */
	let local = null;
	/** @type {Promise<string> | null} */
	let localStarting = null;
	function localName() {
		localStarting ??= freeLocalName(DEFAULT_LOCAL_NAME).then((name) => {
			local = {
				name,
				announcer: announceLocalName(name, { log: (message) => console.log(`setup: ${message}`) })
			};
			return name;
		});
		return localStarting;
	}

	/**
	 * What `.env` gets for the address, or a Refusal when the form's choice is unusable.
	 * @param {Record<string, unknown>} body
	 * @returns {Record<string, string>}
	 */
	function addressValues(body) {
		if (presetOrigin) {
			const access = accessConfig(process.env);
			return access.mode === 'home'
				? { FINDERELLA_ACCESS: 'home', FINDERELLA_LOCAL_NAME: access.name }
				: { ORIGIN: /** @type {string} */ (access.origin) };
		}
		if (text(body.access) === 'home') {
			const name = normalizeLocalName(text(body.name) || DEFAULT_LOCAL_NAME);
			if (!name) {
				throw new Refusal(
					400,
					'The name can hold letters, digits and hyphens, such as "movies".',
					'origin'
				);
			}
			return { FINDERELLA_ACCESS: 'home', FINDERELLA_LOCAL_NAME: name };
		}
		// Whether the address leads here is the page's check (`/__setup/address`, and the
		// browser's own try): what the browser found can't be verified from here.
		const site = parseSiteAddress(text(body.origin));
		if (!site.ok) throw new Refusal(400, site.message, 'origin');
		return { ORIGIN: site.origin };
	}

	/**
	 * The connection the form describes, or the configured one.
	 * @param {Record<string, unknown>} body
	 * @returns {{ url: string, target: { host?: string, port?: string } }}
	 */
	function databaseFrom(body) {
		if (presetDatabase)
			return { url: /** @type {string} */ (process.env.DATABASE_URL), target: {} };
		const host = text(body.host).trim();
		const database = text(body.database).trim();
		const user = text(body.user).trim();
		const portText = text(body.port).trim() || '5432';
		if (!host || !database || !user)
			throw new Refusal(400, 'Host, database and user are required.');
		if (!/^\d{1,5}$/.test(portText)) throw new Refusal(400, 'The port must be a number.');
		return {
			url: buildDatabaseUrl({
				host,
				port: portText,
				database,
				user,
				password: text(body.password)
			}),
			target: { host, port: portText }
		};
	}

	/** @param {{ url: string, target: { host?: string, port?: string } }} database */
	async function inspect(database) {
		try {
			const found = await inspectDatabase(database.url);
			if (!found.versionOk) {
				return {
					ok: false,
					error: {
						code: 'old-version',
						message: `This is PostgreSQL ${found.version}; version 13 or newer is needed.`
					}
				};
			}
			if (!found.canCreate && found.state !== 'unjournaled') {
				return {
					ok: false,
					error: {
						code: 'no-permission',
						message: 'This user may not create tables in that database.'
					}
				};
			}
			return { ok: true, version: found.version, state: found.state };
		} catch (err) {
			return { ok: false, error: explainDatabaseError(err, database.target) };
		}
	}

	return new Promise((resolve, reject) => {
		let finishing = false;

		const server = http.createServer((req, res) => {
			void handle(req, res).catch((err) => {
				if (err instanceof Refusal) {
					sendJson(res, err.status, {
						ok: false,
						error: { code: err.code, message: err.message }
					});
					return;
				}
				console.error('setup: request failed', err);
				sendJson(res, 500, {
					ok: false,
					error: { code: 'other', message: 'The setup server hit an error; see the terminal.' }
				});
			});
		});

		/** @param {http.IncomingMessage} req @param {http.ServerResponse} res */
		async function handle(req, res) {
			const path = new URL(req.url ?? '/', 'http://setup').pathname;

			if (req.method === 'GET' || req.method === 'HEAD') {
				// The page polls this after "Finish" to learn when the hub has taken over, and
				// reads it at the `.local` name or at the typed domain (another origin, hence
				// the header) to see whether this browser can open it; the address check asks
				// for it through the domain. Inert: it says nothing but "setup".
				if (path === '/__setup/status') {
					res.setHeader('access-control-allow-origin', '*');
					return sendJson(res, 200, { setup: true, boot });
				}
				if (path !== '/') {
					res.writeHead(302, { location: '/', 'cache-control': 'no-store' });
					return res.end();
				}
				// `<` escaped: the Host header is the visitor's own text, and this is a script.
				const connection = JSON.stringify(connectionOf(req)).replace(/</g, '\\u003c');
				const page = Buffer.from(
					PAGE.replace(
						CONNECTION_MARK,
						() => `<script>window.__connection = ${connection};</script>`
					)
				);
				res.writeHead(200, {
					'content-type': 'text/html; charset=utf-8',
					'content-length': page.length,
					'cache-control': 'no-store',
					'x-frame-options': 'DENY',
					'referrer-policy': 'no-referrer'
				});
				return res.end(req.method === 'HEAD' ? undefined : page);
			}

			if (req.method !== 'POST') throw new Refusal(405, 'Method not allowed.');
			requireSameOrigin(req);

			// The one request that needs no code: the instructions page checks a domain
			// before anything secret is typed. Only verdicts come back, and the server
			// connects to nothing but itself (address.js).
			if (path === '/__setup/domain') {
				if (!openChecks.allow()) {
					throw new Refusal(429, 'Too many checks. Wait a minute, then check again.');
				}
				const site = parseSiteAddress(text((await readJson(req)).origin));
				if (!site.ok) {
					return sendJson(res, 200, {
						ok: false,
						error: { code: 'origin', message: site.message }
					});
				}
				const own = publicAddresses(networkInterfaces());
				// The address this visitor came to leads here, whoever holds it (a cloud may
				// keep it off the machine): good enough to word the DNS line with, never to
				// connect to, since it is the visitor's own text.
				const asked = parseHost(req.headers.host)?.hostname ?? '';
				const found = await checkAddress(site, {
					boot,
					forward,
					publicAddresses: isPublicIpv4(asked) ? [asked] : [],
					selfOnly: own
				});
				return sendJson(res, 200, { ok: true, origin: site.origin, ...found });
			}

			// Checked before the code: a setup request that crossed the internet in the
			// clear has already shown it to everyone on the way.
			if (connectionOf(req).clear) {
				throw new Refusal(
					403,
					'Setup only runs over an encrypted connection. Open this page at your domain, over HTTPS.',
					'clear'
				);
			}
			const verdict = guard.check(req.headers['x-setup-code']);
			if (verdict === 'locked') {
				throw new Refusal(429, 'Too many wrong codes. Wait a minute, then try again.');
			}
			if (verdict === 'wrong') {
				throw new Refusal(401, 'That is not the setup code shown in the terminal.');
			}
			const body = await readJson(req);

			if (path === '/__setup/unlock') {
				return sendJson(res, 200, {
					ok: true,
					node: {
						version: process.versions.node,
						ok: nodeVersionOk(process.versions.node),
						needed: MIN_NODE_MAJOR
					},
					envFile: { path: envFile, writable: envFileWritable(envFile) },
					preset: { database: presetDatabase, origin: presetOrigin },
					network: presetOrigin
						? null
						: {
								port,
								boot,
								name: await localName(),
								addresses: lanInterfaces(networkInterfaces()).map((iface) => iface.address),
								// What a domain's A record points at, when this machine holds it itself.
								public: publicAddresses(networkInterfaces()),
								// Opened at a home-network address: that is most likely how it will be used,
								// unless the machine is on the internet itself (reached through a tunnel).
								suggested:
									isHomeHost(req.headers.host) && publicAddresses(networkInterfaces()).length === 0
										? 'home'
										: 'internet'
							}
				});
			}

			// Another `.local` name was typed: is it free, and from now on the one announced.
			if (path === '/__setup/name') {
				const name = normalizeLocalName(text(body.name));
				if (!name) {
					return sendJson(res, 200, {
						ok: false,
						error: {
							code: 'name',
							message: 'The name can hold letters, digits and hyphens, such as "movies".'
						}
					});
				}
				await localName();
				const taken = name !== local?.name && (await localNameTaken(name));
				if (!taken && local && local.name !== name) {
					local.name = name;
					local.announcer.rename(name);
				}
				return sendJson(res, 200, { ok: true, name, taken });
			}

			if (path === '/__setup/database') {
				return sendJson(res, 200, await inspect(databaseFrom(body)));
			}

			// A typed domain: its DNS record, its certificate, and whether it leads here.
			if (path === '/__setup/address') {
				if (presetOrigin) throw new Refusal(409, 'The address is already configured.');
				const site = parseSiteAddress(text(body.origin));
				if (!site.ok) {
					return sendJson(res, 200, {
						ok: false,
						error: { code: 'origin', message: site.message }
					});
				}
				const found = await checkAddress(site, {
					boot,
					forward,
					publicAddresses: publicAddresses(networkInterfaces())
				});
				return sendJson(res, 200, { ok: true, origin: site.origin, ...found });
			}

			if (path === '/__setup/finish') {
				if (finishing) throw new Refusal(409, 'Setup is already finishing.');
				const address = addressValues(body);
				const database = databaseFrom(body);
				const found = await inspect(database);
				if (!found.ok) return sendJson(res, 200, found);

				finishing = true;
				try {
					// Tables first: if this fails, nothing was written and the form can be corrected.
					// A database made with `db:push` has no journal to continue from; leave it as it is.
					if (found.state !== 'unjournaled') await runMigrations(database.url);
				} catch (err) {
					finishing = false;
					console.error('setup: migrations failed', err);
					return sendJson(res, 200, {
						ok: false,
						error: {
							code: 'migrate',
							message: `Creating the tables failed: ${err instanceof Error ? err.message : String(err)}`
						}
					});
				}

				const values = {
					DATABASE_URL: database.url,
					...address,
					// Kept when one is already set: changing it signs everyone out.
					BETTER_AUTH_SECRET: missingConfig(process.env).includes('BETTER_AUTH_SECRET')
						? randomBytes(32).toString('base64')
						: /** @type {string} */ (process.env.BETTER_AUTH_SECRET)
				};
				try {
					const existing = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
					const next = mergeEnvFile(existing, values);
					// Written beside the file and renamed over it: never a half-written `.env`.
					const draft = `${envFile}.${process.pid}.tmp`;
					writeFileSync(draft, next, { mode: 0o600 });
					renameSync(draft, envFile);
				} catch (err) {
					finishing = false;
					console.error('setup: could not write the configuration', err);
					return sendJson(res, 200, {
						ok: false,
						error: {
							code: 'env-write',
							message: `The tables are ready, but ${envFile} couldn't be written (${err instanceof Error ? err.message : String(err)}). Make that folder writable for the account running the server, then finish again.`
						}
					});
				}
				Object.assign(process.env, values);

				sendJson(res, 200, { ok: true });
				// Once the answer is out, free the port for the hub. The hub announces the
				// name itself (server/index.js), when the choice was the home network.
				res.once('finish', () => {
					void local?.announcer.stop();
					server.close(() => resolve(undefined));
					server.closeAllConnections();
				});
				return;
			}

			throw new Refusal(404, 'Not found.');
		}

		server.once('error', reject);
		server.listen(port, host, () => {
			console.log(setupBanner({ host, port, interfaces: networkInterfaces(), code }));
		});
	});
}
