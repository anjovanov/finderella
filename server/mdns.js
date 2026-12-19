/**
 * Answers `<name>.local` on the home network (multicast DNS), so people can type
 * a name instead of this machine's IP address.
 *
 * One responder per home-network interface: each answers with its own address
 * and sends on its own interface, which is what makes the name work on a machine
 * with several network cards. Best effort by design: when UDP port 5353 can't be
 * used the hub runs without the name, and the IP address still works.
 */
import { networkInterfaces } from 'node:os';
import makeMdns from 'multicast-dns';
import { lanInterfaces, sameSubnet } from './access.js';

/** How long other devices may remember the answer. */
const TTL_SECONDS = 120;
/** How often the interfaces are looked at again (a new Wi-Fi, a new address from the router). */
const RESCAN_MS = 10_000;

/** @typedef {import('./access.js').LanInterface} LanInterface */
/** @typedef {import('./access.js').Interfaces} Interfaces */
/** @typedef {{ questions?: { name?: string, type?: string }[] }} Query */
/** @typedef {{ answers?: { name?: string, type?: string, data?: unknown }[] }} Response */

/** @param {string} name the label, without `.local` */
export const localFqdn = (name) => `${name}.local`;

/** @param {string | undefined} name */
const sameName = (name, /** @type {string} */ fqdn) =>
	(name ?? '').toLowerCase().replace(/\.$/, '') === fqdn;

/**
 * @param {string} fqdn
 * @param {string} address
 * @param {number} [ttl] 0 = "forget this name" (sent when the hub stops)
 */
export function addressRecord(fqdn, address, ttl = TTL_SECONDS) {
	// flush: this machine is the only owner of the name, so caches replace what they had.
	return { name: fqdn, type: /** @type {const} */ ('A'), ttl, flush: true, data: address };
}

/**
 * The records that answer `query`, or null when it doesn't ask for `fqdn`'s address.
 * @param {Query} query
 * @param {string} fqdn
 * @param {string} address
 */
export function answersFor(query, fqdn, address) {
	const asked = (query.questions ?? []).some(
		(question) =>
			(question.type === 'A' || question.type === 'ANY') && sameName(question.name, fqdn)
	);
	return asked ? [addressRecord(fqdn, address)] : null;
}

/**
 * Whether `response` shows another machine answering to `fqdn`.
 * @param {Response} response
 * @param {string} fqdn
 * @param {Set<string>} ownAddresses this machine's addresses: its own answer is no conflict
 */
export function answeredByAnother(response, fqdn, ownAddresses) {
	return (response.answers ?? []).some(
		(answer) =>
			answer.type === 'A' &&
			sameName(answer.name, fqdn) &&
			typeof answer.data === 'string' &&
			!ownAddresses.has(answer.data)
	);
}

/**
 * A responder on one interface. Bound to every address, because a socket bound
 * to one address receives no multicast on Linux; joined and sending on `iface`.
 * @param {typeof makeMdns} create
 * @param {LanInterface} iface
 */
const openOn = (create, iface) => create({ interface: iface.address, bind: '0.0.0.0' });

/**
 * Announce `<name>.local` until `stop()`.
 * @param {string} name the label, without `.local`
 * @param {{
 *   log?: (message: string) => void,
 *   interfaces?: () => Interfaces,
 *   create?: typeof makeMdns
 * }} [options]
 */
export function announceLocalName(name, options = {}) {
	const { log = () => {}, interfaces = networkInterfaces, create = makeMdns } = options;
	let fqdn = localFqdn(name);
	/** @type {Map<string, { mdns: ReturnType<typeof makeMdns>, iface: LanInterface }>} */
	const responders = new Map();
	let stopped = false;
	// The port is taken or forbidden: trying again every few seconds would only repeat the log line.
	let blocked = false;

	/** @param {unknown} err */
	function giveUp(err) {
		if (blocked) return;
		blocked = true;
		const reason = err instanceof Error ? err.message : String(err);
		log(`can't announce ${fqdn} on the network (${reason}); the IP address still works`);
	}

	/** @param {string} key @param {LanInterface} iface */
	function open(key, iface) {
		/** @type {ReturnType<typeof makeMdns>} */
		let mdns;
		try {
			mdns = openOn(create, iface);
		} catch (err) {
			giveUp(err);
			return;
		}
		responders.set(key, { mdns, iface });
		mdns.on('error', (err) => {
			giveUp(err);
			responders.delete(key);
			mdns.destroy();
		});
		// Packets that can't be decoded, an interface that left between two looks: nothing to do.
		mdns.on('warning', () => {});
		mdns.on('query', (query, rinfo) => {
			// Every socket sees every interface's queries on Linux: answer only our own network's.
			if (!sameSubnet(rinfo.address, iface)) return;
			const answers = answersFor(query, fqdn, iface.address);
			if (answers) mdns.respond(answers);
		});
		// Unasked, once: devices that remember an older address for the name replace it.
		mdns.once('ready', () => mdns.respond([addressRecord(fqdn, iface.address)]));
	}

	function sync() {
		if (stopped || blocked) return;
		const current = new Map(
			lanInterfaces(interfaces()).map((iface) => [`${iface.address}/${iface.netmask}`, iface])
		);
		for (const [key, responder] of responders) {
			if (current.has(key)) continue;
			responders.delete(key);
			responder.mdns.destroy();
		}
		for (const [key, iface] of current) {
			if (!responders.has(key)) open(key, iface);
		}
	}

	sync();
	const timer = setInterval(sync, RESCAN_MS);
	timer.unref();

	return {
		/** Whether the name is being announced on at least one interface. */
		get active() {
			return responders.size > 0;
		},
		/** Answer to another name from now on. @param {string} next the label, without `.local` */
		rename(next) {
			fqdn = localFqdn(next);
			for (const { mdns, iface } of responders.values()) {
				mdns.respond([addressRecord(fqdn, iface.address)]);
			}
		},
		/** Tell the network the name is gone, then close the sockets. */
		stop() {
			if (stopped) return Promise.resolve();
			stopped = true;
			clearInterval(timer);
			const closing = [...responders.values()].map(
				({ mdns, iface }) =>
					/** @type {Promise<void>} */ (
						new Promise((resolve) => {
							mdns.respond([addressRecord(fqdn, iface.address, 0)], () =>
								mdns.destroy(() => resolve())
							);
						})
					)
			);
			responders.clear();
			return Promise.all(closing).then(() => {});
		}
	};
}

/**
 * Whether another machine on the home network already answers `<name>.local`.
 * False when nothing answers in time, and when mDNS can't be used at all.
 * @param {string} name the label, without `.local`
 * @param {{ timeoutMs?: number, interfaces?: () => Interfaces, create?: typeof makeMdns }} [options]
 * @returns {Promise<boolean>}
 */
export function localNameTaken(name, options = {}) {
	const { timeoutMs = 800, interfaces = networkInterfaces, create = makeMdns } = options;
	const fqdn = localFqdn(name);
	const all = interfaces();
	const own = new Set(
		Object.values(all)
			.flat()
			.map((entry) => entry?.address ?? '')
	);
	return new Promise((resolve) => {
		/** @type {ReturnType<typeof makeMdns>[]} */
		const sockets = [];
		let done = false;
		/** @param {boolean} taken */
		const finish = (taken) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			for (const mdns of sockets) mdns.destroy();
			resolve(taken);
		};
		const timer = setTimeout(() => finish(false), timeoutMs);
		for (const iface of lanInterfaces(all)) {
			try {
				const mdns = openOn(create, iface);
				sockets.push(mdns);
				mdns.on('error', () => {});
				mdns.on('warning', () => {});
				mdns.on('response', (response) => {
					if (answeredByAnother(response, fqdn, own)) finish(true);
				});
				mdns.query(fqdn, 'A');
			} catch {
				// no mDNS on this interface: it can't tell us about a conflict either
			}
		}
		if (sockets.length === 0) finish(false);
	});
}

/**
 * `base`, or the first of `base-2`, `base-3`… that no other machine answers to.
 * @param {string} base
 * @param {Parameters<typeof localNameTaken>[1]} [options]
 */
export async function freeLocalName(base, options) {
	for (let n = 1; n <= 5; n++) {
		const candidate = n === 1 ? base : `${base}-${n}`;
		if (!(await localNameTaken(candidate, options))) return candidate;
	}
	return base;
}
