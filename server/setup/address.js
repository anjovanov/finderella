/**
 * Looks at a site address before the hub is tied to it: does the name have a DNS
 * record, can an HTTPS connection be made to it with a certificate that is
 * trusted, and does a request through it arrive at this very setup server.
 *
 * This is the view from this machine, which differs from a visitor's in two
 * ways. A connection to one of its own addresses never passes a firewall, so
 * success here doesn't say the ports are open to the internet. And behind some
 * home routers a machine can't open its own public address at all, so failure
 * here doesn't say the address is wrong. The setup page therefore also tries the
 * address from the browser, and either of the two reaching this server counts.
 *
 * The answer holds verdicts only, never what the other side sent: this connects
 * to whatever name it is given.
 */
import { lookup } from 'node:dns/promises';
import https from 'node:https';
import { describeDns, explainTlsError, judgeProxyAnswer, STEP_SKIPPED } from './core.js';

/** How long the lookup, and then the connection, may stay silent. */
const TIMEOUT_MS = 8000;
/** The request as a whole, for a server that answers a few bytes at a time. */
const DEADLINE_MS = 12_000;
/** `/__setup/status` is under 100 bytes; anything longer isn't it. */
const MAX_ANSWER_BYTES = 4096;

/**
 * @typedef {import('./core.js').CheckStep} CheckStep
 * @typedef {{ origin: string, hostname: string, port: number }} Site `parseSiteAddress`'s result
 * @typedef {{ status: number, body: string, location: string }} Answer
 * @typedef {{ secure: boolean, error?: unknown, answer?: Answer }} Attempt
 *   `secure`: the TLS handshake succeeded, so a later failure is the proxy's
 */

/**
 * What the name resolves to, the way a connection would look it up.
 * @param {string} hostname
 * @returns {Promise<{ address: string, family: number }[]>}
 */
async function resolveName(hostname) {
	/** @type {NodeJS.Timeout | undefined} */
	let timer;
	const silent = new Promise((_, reject) => {
		timer = setTimeout(
			() => reject(Object.assign(new Error('no answer'), { code: 'ETIMEOUT' })),
			TIMEOUT_MS
		);
	});
	try {
		return await Promise.race([lookup(hostname, { all: true }), silent]);
	} finally {
		clearTimeout(timer);
	}
}

/**
 * `GET /__setup/status` at the address. Never rejects, and follows no redirect.
 * @param {Site} site
 * @returns {Promise<Attempt>}
 */
function requestStatus(site) {
	return new Promise((resolve) => {
		let secure = false;
		const req = https.request(
			{
				host: site.hostname,
				port: site.port,
				path: '/__setup/status',
				method: 'GET',
				// A connection of its own: a reused one would skip the handshake this looks at.
				agent: false,
				timeout: TIMEOUT_MS,
				headers: { accept: 'application/json' }
			},
			(res) => {
				/** @type {Buffer[]} */
				const chunks = [];
				let size = 0;
				res.on('data', (chunk) => {
					size += chunk.length;
					if (size <= MAX_ANSWER_BYTES) chunks.push(chunk);
				});
				res.on('end', () => {
					clearTimeout(deadline);
					resolve({
						secure,
						answer: {
							status: res.statusCode ?? 0,
							body: size <= MAX_ANSWER_BYTES ? Buffer.concat(chunks).toString('utf8') : '',
							location: String(res.headers.location ?? '')
						}
					});
				});
			}
		);
		const giveUp = () => req.destroy(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT' }));
		const deadline = setTimeout(giveUp, DEADLINE_MS);
		req.on('socket', (socket) => {
			socket.once('secureConnect', () => {
				secure = true;
			});
		});
		req.on('timeout', giveUp);
		// Also reached when the response breaks off: `end` never comes, the error does.
		req.on('error', (error) => {
			clearTimeout(deadline);
			resolve({ secure, error });
		});
		req.end();
	});
}

/**
 * The three things a site address needs, in the order they depend on each other:
 * a failed one leaves the rest unchecked.
 * @param {Site} site
 * @param {{ boot: string, forward: string, publicAddresses: string[] }} context
 *   `boot`: this setup run's id, which `/__setup/status` answers with. `forward`:
 *   where a proxy has to send requests. `publicAddresses`: the internet addresses
 *   this machine holds itself.
 * @param {{ resolve?: typeof resolveName, request?: typeof requestStatus }} [deps] for tests
 * @returns {Promise<{ reached: boolean, steps: { dns: CheckStep, tls: CheckStep, proxy: CheckStep } }>}
 *   `reached`: a request through the address arrived at this server
 */
export async function checkAddress(site, context, deps = {}) {
	const { resolve = resolveName, request = requestStatus } = deps;
	const { hostname } = site;

	/** @type {{ address: string, family: number }[]} */
	let addresses = [];
	try {
		addresses = await resolve(hostname);
	} catch (err) {
		const code = /** @type {{ code?: string }} */ (err ?? {}).code ?? '';
		// "No such name" is an answer; anything else means nobody could be asked.
		if (code !== 'ENOTFOUND' && code !== 'ENODATA') {
			return {
				reached: false,
				steps: {
					dns: {
						status: 'bad',
						code: 'lookup-failed',
						message: `This server couldn't look ${hostname} up${code ? ` (${code})` : ''}: its DNS resolver gave no answer. Try again in a moment.`
					},
					tls: STEP_SKIPPED,
					proxy: STEP_SKIPPED
				}
			};
		}
	}
	const dns = describeDns({ hostname, addresses, publicAddresses: context.publicAddresses });
	if (dns.status === 'bad') {
		return { reached: false, steps: { dns, tls: STEP_SKIPPED, proxy: STEP_SKIPPED } };
	}

	const attempt = await request(site);
	if (!attempt.secure) {
		return {
			reached: false,
			steps: { dns, tls: explainTlsError(attempt.error, site), proxy: STEP_SKIPPED }
		};
	}
	/** @type {CheckStep} */
	const tls = {
		status: 'ok',
		code: 'trusted',
		message: `The certificate for ${hostname} is valid and trusted.`
	};
	if (!attempt.answer) {
		return {
			reached: false,
			steps: {
				dns,
				tls,
				proxy: {
					status: 'bad',
					code: 'no-answer',
					message: `The reverse proxy took the connection but sent no answer. It has to forward to ${context.forward}.`
				}
			}
		};
	}
	const proxy = judgeProxyAnswer(attempt.answer, {
		boot: context.boot,
		origin: site.origin,
		hostname,
		forward: context.forward
	});
	return { reached: proxy.status === 'ok', steps: { dns, tls, proxy } };
}
