/**
 * The pre-boot setup's pure parts (server/setup/index.js is the server around
 * them): what configuration is missing, how the database URL and the `.env`
 * file are written, how a PostgreSQL failure is explained, the setup code, and
 * the addresses the terminal lists.
 */
import { randomInt, timingSafeEqual } from 'node:crypto';
import { homeUrl, isHomeAccess, lanInterfaces, publicAddresses } from '../access.js';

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

/**
 * The site address as the hub stores it: scheme + host (+ port), nothing after.
 * @param {string} input
 * @returns {string | null} null when it isn't an http(s) address
 */
export function normalizeOrigin(input) {
	try {
		const url = new URL(input.trim());
		if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
		return url.origin;
	} catch {
		return null;
	}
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
 * Where the setup page can be opened, as the terminal lists it: the address
 * most likely to be typed comes first.
 *
 * A machine that holds an internet address itself (a rented server, a VPS) is
 * set up from a browser on another computer, so that address leads and its
 * private ones (a provider's internal network) are left out. Anywhere else it
 * is `localhost`, then this machine's addresses on the home network.
 * @param {{ host: string, port: number | string, interfaces: import('../access.js').Interfaces }} input `host`: what the server listens on
 * @returns {{ url: string, note: string }[]}
 */
export function setupUrls({ host, port, interfaces }) {
	const at = (/** @type {string} */ hostname) =>
		`${homeUrl(hostname.includes(':') ? `[${hostname}]` : hostname, port)}/`;
	// Listening on one address only: that is the one that answers.
	if (host !== '0.0.0.0' && host !== '::') return [{ url: at(host), note: '' }];
	const internet = publicAddresses(interfaces);
	if (internet.length > 0) {
		return [
			...internet.map((address) => ({ url: at(address), note: '' })),
			{ url: at('localhost'), note: 'on this server itself' }
		];
	}
	return [
		{ url: at('localhost'), note: '' },
		...lanInterfaces(interfaces).map((iface) => ({
			url: at(iface.address),
			note: 'from another computer'
		}))
	];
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
