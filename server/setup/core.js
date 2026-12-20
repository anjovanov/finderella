/**
 * The pre-boot setup's pure parts (server/setup/index.js is the server around
 * them): what configuration is missing, how the database URL and the `.env`
 * file are written, how a PostgreSQL failure is explained, what a site address
 * may be and what its check found (server/setup/address.js does the looking),
 * the setup code, and the addresses the terminal lists.
 */
import { randomInt, timingSafeEqual } from 'node:crypto';
import {
	homeUrl,
	isHomeAccess,
	isHomeHost,
	isLocalPeer,
	isPrivateIpv4,
	lanInterfaces,
	publicAddresses
} from '../access.js';

/**
 * What the hub can't start without. `ORIGIN` is the one exception: a hub on a
 * home network (`FINDERELLA_ACCESS=home`) has no single address and needs none.
 */
export const REQUIRED_CONFIG = ['DATABASE_URL', 'ORIGIN', 'BETTER_AUTH_SECRET'];

/** `.env.example`'s value: copied but never filled in. */
const PLACEHOLDER_DATABASE_URL = 'postgres://user:password@host:port/db-name';

/** The oldest PostgreSQL the schema works on (`gen_random_uuid()` is built in from 13). */
export const MIN_POSTGRES_VERSION_NUM = 130000;
export const MIN_NODE_MAJOR = 22;

/**
 * The required settings that are absent from `env` (unset, blank, or still the
 * example's placeholder). Empty = the hub is configured.
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function missingConfig(env) {
	return REQUIRED_CONFIG.filter((name) => {
		if (name === 'ORIGIN' && isHomeAccess(env)) return false;
		const value = (env[name] ?? '').trim();
		return !value || (name === 'DATABASE_URL' && value === PLACEHOLDER_DATABASE_URL);
	});
}

/** @param {string} version `process.versions.node` */
export function nodeVersionOk(version) {
	return Number(version.split('.')[0]) >= MIN_NODE_MAJOR;
}

/**
 * A connection URL from the form's fields; every part is escaped, so a password
 * may hold any character.
 * @param {{ host: string, port?: string | number, database: string, user: string, password?: string }} parts
 */
export function buildDatabaseUrl(parts) {
	const host = parts.host.trim();
	const hostPart = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
	const port = String(parts.port ?? '').trim() || '5432';
	const auth = parts.password
		? `${encodeURIComponent(parts.user)}:${encodeURIComponent(parts.password)}`
		: encodeURIComponent(parts.user);
	return `postgres://${auth}@${hostPart}:${port}/${encodeURIComponent(parts.database)}`;
}

/** An IPv4 address, or an IPv6 one in the brackets `URL` keeps around it. */
const IP_HOSTNAME = /^(\d{1,3}\.){3}\d{1,3}$|^\[.*\]$/;

/**
 * The address of a hub reached over the internet, as typed: a domain name over
 * HTTPS. Sign-in only works at this one address, a certificate is issued for a
 * name, and over plain HTTP passwords would cross the internet unprotected. A
 * name typed without a scheme means `https://`.
 * @param {string} input
 * @returns {{ ok: true, origin: string, hostname: string, port: number } | { ok: false, message: string }}
 *   `origin`: what the hub stores, scheme + host (+ port) and nothing after
 */
export function parseSiteAddress(input) {
	const typed = input.trim();
	const example = 'such as https://stream.example.com';
	/** @type {URL} */
	let url;
	try {
		url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `https://${typed}`);
	} catch {
		return { ok: false, message: `The address must be a domain name, ${example}.` };
	}
	if (url.protocol !== 'https:') {
		return {
			ok: false,
			message: `The address must start with https://, ${example}. Over plain HTTP, passwords would cross the internet unprotected.`
		};
	}
	if (IP_HOSTNAME.test(url.hostname)) {
		return {
			ok: false,
			message: `The address must be a domain name, ${example}, not an IP address: a certificate is issued for a name.`
		};
	}
	return { ok: true, origin: url.origin, hostname: url.hostname, port: Number(url.port) || 443 };
}

/**
 * Where a reverse proxy on this machine sends requests: the setup page says it,
 * and so does a failed address check.
 * @param {{ host: string, port: number | string }} listen what the server listens on
 */
export function forwardTarget({ host, port }) {
	const everyAddress = host === '0.0.0.0' || host === '::';
	return homeUrl(everyAddress ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host, port);
}

/**
 * Whether a request reached the setup server unencrypted across the internet.
 * Setup asks for the setup code and the database password, so such a visitor
 * gets instructions instead of the form, and no setup request is taken.
 *
 * A request straight from a public address is one: this server speaks plain
 * HTTP only. One from this machine or its private network came through a
 * reverse proxy, a tunnel or the home network, and is one only when the proxy
 * says it took it over plain HTTP for a name that isn't a home-network one. A
 * proxy that says nothing is the page's to catch: the browser knows whether it
 * is on `https:`.
 * @param {{ peer: string | null | undefined, host: string | null | undefined, forwardedProto?: string | string[] }} request
 *   `peer`: `socket.remoteAddress`. `host`, `forwardedProto`: the `Host` and `X-Forwarded-Proto` headers.
 */
export function isClearInternet({ peer, host, forwardedProto }) {
	const home = isHomeHost(host);
	if (!isLocalPeer(peer)) {
		// At home every device has a global IPv6 address too: there the address it asked for decides.
		const ipv6 = (peer ?? '').includes(':') && !/^::ffff:/i.test(peer ?? '');
		return !(ipv6 && home);
	}
	const said = Array.isArray(forwardedProto) ? forwardedProto[0] : (forwardedProto ?? '');
	return said.split(',')[0].trim().toLowerCase() === 'http' && !home;
}

/**
 * At most `max` calls per `windowMs`, for the one setup request that needs no code.
 * @param {{ max: number, windowMs: number, now?: () => number }} options
 */
export function createRateLimit({ max, windowMs, now = Date.now }) {
	/** @type {number[]} */
	const taken = [];
	return {
		allow() {
			const at = now();
			while (taken.length > 0 && taken[0] <= at - windowMs) taken.shift();
			if (taken.length >= max) return false;
			taken.push(at);
			return true;
		}
	};
}

/**
 * One line of the address check. `warn` is worth reading but doesn't fail it;
 * `skipped` wasn't looked at, because an earlier line failed.
 * @typedef {{ status: 'ok' | 'warn' | 'bad' | 'skipped', code: string, message: string }} CheckStep
 */

/** @type {CheckStep} */
export const STEP_SKIPPED = { status: 'skipped', code: 'skipped', message: 'Not checked.' };

/**
 * What the name's DNS records say. Only a name without a record fails. One that
 * points somewhere else may still lead here (a CDN such as Cloudflare in front,
 * a proxy on another machine, a cloud that keeps the public address off the
 * machine), and the request through the name is what finds that out.
 * @param {{ hostname: string, addresses: { address: string, family: number }[], publicAddresses: string[] }} input
 *   `addresses`: what the name resolves to. `publicAddresses`: the internet addresses this machine holds itself.
 * @returns {CheckStep}
 */
export function describeDns({ hostname, addresses, publicAddresses: own }) {
	const here = own.join(' or ');
	if (addresses.length === 0) {
		return {
			status: 'bad',
			code: 'no-record',
			message: `No DNS record was found for ${hostname}. Add an A record that points at ${here || "this server's public IP address"}. A new record can take a few minutes to show up.`
		};
	}
	const match = addresses.find((entry) => own.includes(entry.address));
	if (match) {
		return {
			status: 'ok',
			code: 'here',
			message: `${hostname} points at this server (${match.address}).`
		};
	}
	const shown = addresses
		.slice(0, 4)
		.map((entry) => entry.address)
		.join(', ');
	const ipv4 = addresses.filter((entry) => entry.family === 4).map((entry) => entry.address);
	if (ipv4.length === 0) {
		return {
			status: 'warn',
			code: 'ipv6-only',
			message: `${hostname} only has an IPv6 record (${shown}). Devices on a network without IPv6 can't reach it: add an A record too.`
		};
	}
	if (ipv4.every(isPrivateIpv4)) {
		return {
			status: 'warn',
			code: 'private',
			message: `${hostname} points at ${shown}, a private address: the name only opens inside that network.`
		};
	}
	if (own.length > 0) {
		return {
			status: 'warn',
			code: 'elsewhere',
			message: `${hostname} points at ${shown}, and this server's address is ${here}. That is right only when something else sits in front of this server, such as Cloudflare or a proxy on another machine.`
		};
	}
	return { status: 'ok', code: 'resolved', message: `${hostname} points at ${shown}.` };
}

/**
 * Why no HTTPS connection to the name could be made, in terms of what to fix.
 * @param {unknown} err
 * @param {{ hostname: string, port: number }} target
 * @returns {CheckStep}
 */
export function explainTlsError(err, target) {
	const error = /** @type {{ code?: string, message?: string, errors?: { code?: string }[] }} */ (
		err ?? {}
	);
	// A name with several addresses fails with an AggregateError of the attempts.
	const code = error.code ?? error.errors?.find((inner) => inner.code)?.code ?? '';
	const where = `port ${target.port} of ${target.hostname}`;
	/** @param {string} name @param {string} message @returns {CheckStep} */
	const bad = (name, message) => ({ status: 'bad', code: name, message });
	switch (code) {
		case 'ECONNREFUSED':
			return bad(
				'refused',
				`Nothing answers on ${where}. The reverse proxy isn't running, or it doesn't listen for HTTPS there.`
			);
		case 'ETIMEDOUT':
		case 'EHOSTUNREACH':
		case 'ENETUNREACH':
			return bad(
				'timeout',
				`No answer from ${where}. A firewall may be closing the port, or the DNS record points at the wrong machine.`
			);
		case 'CERT_HAS_EXPIRED':
			return bad(
				'expired',
				`The certificate for ${target.hostname} has expired. Renew it on the reverse proxy.`
			);
		case 'CERT_NOT_YET_VALID':
			return bad(
				'not-yet-valid',
				`The certificate for ${target.hostname} isn't valid yet. Check the date and time on this server.`
			);
		case 'DEPTH_ZERO_SELF_SIGNED_CERT':
		case 'SELF_SIGNED_CERT_IN_CHAIN':
			return bad(
				'self-signed',
				"The certificate is self-signed, so browsers and devices won't trust it. Get one from a certificate authority, such as Let's Encrypt."
			);
		case 'ERR_TLS_CERT_ALTNAME_INVALID':
			return bad(
				'wrong-name',
				`The certificate there was issued for another name, not for ${target.hostname}.`
			);
		case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
		case 'UNABLE_TO_GET_ISSUER_CERT':
		case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY':
		case 'CERT_UNTRUSTED':
			return bad(
				'untrusted',
				"The certificate can't be traced to a trusted authority. The reverse proxy may not be sending the full chain."
			);
		default:
			// A handshake that was refused or answered with something that isn't TLS.
			if (code === 'EPROTO' || code === 'ECONNRESET' || code.startsWith('ERR_SSL_')) {
				return bad(
					'handshake',
					`Something answers on ${where}, but no secure connection could be made. The reverse proxy has no certificate for this name yet, or TLS isn't switched on for it.`
				);
			}
			return bad('other', `The HTTPS connection failed: ${error.message || String(err)}`);
	}
}

/**
 * Whether the answer that came back through the name is this setup server's own
 * (`/__setup/status` with this run's `boot` id), and if not, what answered.
 * @param {{ status: number, body: string, location: string }} answer
 * @param {{ boot: string, origin: string, hostname: string, forward: string, showTarget?: boolean }} context
 *   `forward`: where the proxy has to send requests (`forwardTarget`). `showTarget`:
 *   whether a redirect's target may be named (not to a visitor without the code).
 * @returns {CheckStep}
 */
export function judgeProxyAnswer(answer, { boot, origin, hostname, forward, showTarget = true }) {
	const { status } = answer;
	if (status >= 200 && status < 300) {
		/** @type {unknown} */
		let body = null;
		try {
			body = JSON.parse(answer.body);
		} catch {
			// not this server's answer
		}
		const found = /** @type {{ setup?: unknown, boot?: unknown } | null} */ (
			body && typeof body === 'object' ? body : null
		);
		if (found?.setup === true) {
			return found.boot === boot
				? {
						status: 'ok',
						code: 'forwarded',
						message: `Requests for ${hostname} arrive at this server.`
					}
				: {
						status: 'bad',
						code: 'other-setup',
						message: `Another server that is waiting to be set up answers at ${hostname}, not this one. The reverse proxy has to forward to ${forward}.`
					};
		}
	}
	if (status >= 300 && status < 400) {
		let target = 'another address';
		try {
			const url = new URL(answer.location, origin);
			if (showTarget) target = `${url.origin}${url.pathname}`.slice(0, 120);
		} catch {
			// no usable Location header
		}
		return {
			status: 'bad',
			code: 'redirect',
			message: `${hostname} redirects to ${target} instead of forwarding to this server. If that is the address people should use, enter it above.`
		};
	}
	if (status === 502 || status === 503 || status === 504) {
		return {
			status: 'bad',
			code: 'bad-gateway',
			message: `The reverse proxy answers, but it can't reach this server (HTTP ${status}). It has to forward to ${forward}.`
		};
	}
	return {
		status: 'bad',
		code: 'other-site',
		message: `Something else answers at ${hostname} (HTTP ${status}). The reverse proxy doesn't forward this name to ${forward} yet.`
	};
}

/**
 * Why PostgreSQL refused, in terms of what to fix. `code` is stable (the page
 * shows extra help for some); `message` is the sentence shown.
 * @param {unknown} err
 * @param {{ host?: string, port?: string | number }} [target]
 * @returns {{ code: string, message: string }}
 */
export function explainDatabaseError(err, target = {}) {
	const error = /** @type {{ code?: string, message?: string, errors?: { code?: string }[] }} */ (
		err ?? {}
	);
	// A host with several addresses fails with an AggregateError of the attempts.
	const code = error.code ?? error.errors?.find((inner) => inner.code)?.code ?? '';
	const where = `${target.host || 'the host'}:${target.port || 5432}`;
	switch (code) {
		case 'ECONNREFUSED':
			return {
				code: 'refused',
				message: `Nothing is answering at ${where}. PostgreSQL isn't running there, isn't installed, or listens on another port.`
			};
		case 'ENOTFOUND':
		case 'EAI_AGAIN':
			return {
				code: 'unknown-host',
				message: `The host name ${target.host || ''} can't be found. Check the spelling.`.replace(
					'  ',
					' '
				)
			};
		case 'ETIMEDOUT':
		case 'CONNECT_TIMEOUT':
		case 'EHOSTUNREACH':
		case 'ENETUNREACH':
			return {
				code: 'timeout',
				message: `No answer from ${where}. A firewall may be in the way, or the address is wrong.`
			};
		case '28P01':
		case '28000':
			return {
				code: 'auth',
				message:
					'PostgreSQL answered, but refused this user name and password (or this user may not connect from here).'
			};
		case '3D000':
			return {
				code: 'no-database',
				message: 'PostgreSQL answered, but that database does not exist yet.'
			};
		case '42501':
			return {
				code: 'no-permission',
				message: 'This user may not create tables in that database.'
			};
		default:
			return {
				code: 'other',
				message: `PostgreSQL said: ${error.message || String(err)}`
			};
	}
}

/**
 * One `.env` line. Single quotes keep everything literal; a value with a single
 * quote goes in double quotes.
 * @param {string} name
 * @param {string} value
 */
function envLine(name, value) {
	if (/[\r\n]/.test(value)) throw new Error(`${name} can't contain a line break`);
	if (!value.includes("'")) return `${name}='${value}'`;
	if (!value.includes('"') && !value.includes('\\')) return `${name}="${value}"`;
	throw new Error(`${name} can't contain both kinds of quotes`);
}

/**
 * `.env` text with `values` set: an existing assignment is replaced where it
 * stands, a new one is appended, everything else (comments, other settings) is kept.
 * @param {string} existing the file's current text ('' when there is none)
 * @param {Record<string, string>} values
 */
export function mergeEnvFile(existing, values) {
	const pending = new Map(Object.entries(values));
	const lines =
		existing === '' ? [] : existing.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
	const out = lines.map((line) => {
		const name = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/.exec(line)?.[1];
		if (name === undefined || !pending.has(name)) return line;
		const replacement = envLine(name, /** @type {string} */ (pending.get(name)));
		pending.delete(name);
		return replacement;
	});
	if (pending.size > 0 && out.length > 0 && out[out.length - 1] !== '') out.push('');
	for (const [name, value] of pending) out.push(envLine(name, value));
	return out.join('\n') + '\n';
}

/**
 * Where the setup page can be opened on a machine that isn't on the internet
 * itself, as the terminal lists it: `localhost`, then this machine's addresses
 * on the home network.
 * @param {{ host: string, port: number | string, interfaces: import('../access.js').Interfaces }} input `host`: what the server listens on
 * @returns {{ url: string, note: string }[]}
 */
export function setupUrls({ host, port, interfaces }) {
	const at = (/** @type {string} */ hostname) =>
		`${homeUrl(hostname.includes(':') ? `[${hostname}]` : hostname, port)}/`;
	// Listening on one address only: that is the one that answers.
	if (host !== '0.0.0.0' && host !== '::') return [{ url: at(host), note: '' }];
	return [
		{ url: at('localhost'), note: '' },
		...lanInterfaces(interfaces).map((iface) => ({
			url: at(iface.address),
			note: 'from another computer'
		}))
	];
}

/**
 * What the terminal says while the server waits to be set up.
 *
 * A machine that holds an internet address itself (a rented server, a VPS) is
 * set up from a browser somewhere else, and what is typed there (the code, the
 * database password) must not cross the internet in the clear. So it is sent
 * to its domain over HTTPS, with what that takes; the page at its public
 * address only explains the same and checks the domain. Any other machine gets
 * the addresses the page opens at.
 * @param {{ host: string, port: number | string, interfaces: import('../access.js').Interfaces, code: string }} input `host`: what the server listens on
 * @returns {string}
 */
export function setupBanner({ host, port, interfaces, code }) {
	const internet = publicAddresses(interfaces);
	if (internet.length === 0) {
		const lines = ['', '  Finderella is not set up yet.', ''];
		lines.push(
			...setupUrls({ host, port, interfaces }).map(
				({ url, note }, i) =>
					`${i === 0 ? '  Open   ' : '         '}${url}${note ? `   (${note})` : ''}`
			),
			`  Code   ${code}`,
			'',
			'  The page checks PostgreSQL, writes the configuration and starts the server.',
			''
		);
		return lines.join('\n');
	}
	// Said first: it is why this terminal doesn't list an address to open, as it does elsewhere.
	const lines = [
		'',
		'  A server on the internet (e.g. a VPS) was detected!',
		'',
		'  Finderella is not set up yet.',
		''
	];
	lines.push(
		'  On the internet, its setup page opens at your domain, over HTTPS.',
		'  Three things have to be in place first:',
		'',
		`    DNS     an A record for your domain that points at ${internet.join(' or ')}`,
		`    Proxy   a reverse proxy that forwards the domain to ${forwardTarget({ host, port })}`,
		'    TLS     a certificate for the domain on that proxy',
		'',
		'  Open   https://<your domain>/',
		`  Code   ${code}`,
		''
	);
	// The page at the public address explains the same; it is there only when the server listens on it.
	const reachable =
		host === '0.0.0.0' || host === '::'
			? internet[0]
			: internet.find((address) => address === host);
	if (reachable) {
		lines.push(
			`  Help with the three steps, and a check of your domain: ${homeUrl(reachable, port)}/`,
			''
		);
	}
	return lines.join('\n');
}

// No confusable characters (0/O, 1/I/L), like the pairing codes.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** A setup code as printed in the terminal: `ABCD-EFGH`. */
export function generateSetupCode() {
	const chars = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]);
	return `${chars.slice(0, 4).join('')}-${chars.slice(4).join('')}`;
}

/** @param {string} code */
function normalizeCode(code) {
	return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Checks setup codes and slows down guessing: after `maxAttempts` wrong codes,
 * every attempt is refused for `lockMs`.
 * @param {string} code
 * @param {{ maxAttempts?: number, lockMs?: number, now?: () => number }} [opts]
 */
export function createCodeGuard(code, opts = {}) {
	const { maxAttempts = 5, lockMs = 60_000, now = Date.now } = opts;
	const expected = Buffer.from(normalizeCode(code));
	let failures = 0;
	let lockedUntil = 0;
	return {
		/**
		 * @param {unknown} candidate
		 * @returns {'ok' | 'wrong' | 'locked'}
		 */
		check(candidate) {
			if (now() < lockedUntil) return 'locked';
			const given = Buffer.from(normalizeCode(typeof candidate === 'string' ? candidate : ''));
			if (given.length === expected.length && timingSafeEqual(given, expected)) {
				failures = 0;
				return 'ok';
			}
			failures += 1;
			if (failures >= maxAttempts) {
				failures = 0;
				lockedUntil = now() + lockMs;
			}
			return 'wrong';
		}
	};
}
