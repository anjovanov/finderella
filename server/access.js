/**
 * How the hub is reached. Either on a home network, at whatever local address a
 * device uses (`FINDERELLA_ACCESS=home`: a `.local` name the hub announces, this
 * machine's IP, `localhost`), or at one fixed address (`ORIGIN`: a domain,
 * usually behind a reverse proxy).
 *
 * Pure and dependency-free on purpose: the production server (server/index.js),
 * the pre-boot setup (server/setup) and the SvelteKit bundle
 * (src/lib/server/access.ts) all take the rules from here, so they can't drift.
 */

/** The port the hub listens on unless `PORT` says otherwise. */
export const DEFAULT_PORT = 9463;

/**
 * @param {Record<string, string | undefined>} env
 * @returns {number} `PORT`, or the default when it is unset or blank
 */
export function listenPort(env) {
	return Number((env.PORT ?? '').trim() || DEFAULT_PORT);
}

/** The `.local` name a home-network hub answers to unless told otherwise. */
export const DEFAULT_LOCAL_NAME = 'finderella';

/**
 * In home mode server/index.js sets this request header itself (never the
 * client's value) and adapter-node reads the protocol from it (`PROTOCOL_HEADER`).
 */
export const HOME_PROTOCOL_HEADER = 'x-finderella-protocol';

/** @typedef {{ mode: 'home', name: string } | { mode: 'fixed', origin: string | null }} AccessConfig */
/** @typedef {{ name: string, address: string, netmask: string }} LanInterface */
/** @typedef {Record<string, { address: string, netmask: string, family: string | number, internal: boolean }[] | undefined>} Interfaces `os.networkInterfaces()` */

/** @param {Record<string, string | undefined>} env */
export function isHomeAccess(env) {
	return (env.FINDERELLA_ACCESS ?? '').trim().toLowerCase() === 'home';
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {AccessConfig}
 */
export function accessConfig(env) {
	if (isHomeAccess(env)) {
		return {
			mode: 'home',
			name: normalizeLocalName(env.FINDERELLA_LOCAL_NAME ?? '') ?? DEFAULT_LOCAL_NAME
		};
	}
	return { mode: 'fixed', origin: (env.ORIGIN ?? '').trim() || null };
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * The label of a `.local` name as typed ("Movies", "movies.local"), or null when
 * it can't be one: letters, digits and hyphens, no dots.
 * @param {string} input
 * @returns {string | null}
 */
export function normalizeLocalName(input) {
	const label = input
		.trim()
		.toLowerCase()
		.replace(/\.local\.?$/, '');
	return LABEL.test(label) ? label : null;
}

/**
 * A `Host` header split into its parts, or null when it isn't one.
 * @param {string | null | undefined} header
 * @returns {{ hostname: string, port: string, ipv6: boolean } | null} the hostname in lower case, an IPv6 address without its brackets
 */
export function parseHost(header) {
	const value = (header ?? '').trim().toLowerCase();
	const match = /^(?:\[([0-9a-f:.]+)\]|([^:[\]\s/@]+))(?::(\d{1,5}))?$/.exec(value);
	if (!match) return null;
	return { hostname: match[1] ?? match[2], port: match[3] ?? '', ipv6: match[1] !== undefined };
}

/** @param {string} address @returns {number[] | null} */
function ipv4Octets(address) {
	const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
	if (!match) return null;
	const octets = match.slice(1).map(Number);
	return octets.every((octet) => octet <= 255) ? octets : null;
}

/**
 * An address a router hands out at home (RFC 1918).
 * @param {string} address
 */
export function isLanIpv4(address) {
	const octets = ipv4Octets(address);
	if (!octets) return false;
	const [a, b] = octets;
	return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/**
 * An address that is never routed on the internet: the home ranges plus
 * loopback, link-local and the carrier range mesh VPNs use (100.64.0.0/10).
 * @param {string} address
 */
export function isPrivateIpv4(address) {
	const octets = ipv4Octets(address);
	if (!octets) return false;
	const [a, b] = octets;
	return (
		isLanIpv4(address) ||
		a === 127 ||
		(a === 169 && b === 254) ||
		(a === 100 && b >= 64 && b <= 127)
	);
}

/**
 * An address that is routed on the internet: not a private one, and not in a
 * range set aside for something else ("this network", multicast, reserved, and
 * 198.18.0.0/15, which proxy tools hand out as made-up addresses).
 * @param {string} address
 */
export function isPublicIpv4(address) {
	const octets = ipv4Octets(address);
	if (!octets || isPrivateIpv4(address)) return false;
	const [a, b] = octets;
	return a >= 1 && a <= 223 && !(a === 198 && (b === 18 || b === 19));
}

/**
 * Whether the other end of a connection is this machine or its private network:
 * loopback, the home ranges, link-local, unique local. A browser on the internet
 * never is; a reverse proxy or an SSH tunnel on this machine always is.
 * @param {string | null | undefined} address `socket.remoteAddress`, which writes an IPv4 peer of a dual-stack socket as `::ffff:1.2.3.4`
 */
export function isLocalPeer(address) {
	const value = (address ?? '')
		.toLowerCase()
		.replace(/^::ffff:/, '')
		.replace(/%.*$/, '');
	if (ipv4Octets(value)) return isPrivateIpv4(value);
	return value === '::1' || /^f[cd]/.test(value) || /^fe[89ab]/.test(value);
}

/** Name endings that only resolve inside a private network. */
const HOME_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal', '.localhost'];

/**
 * Whether a `Host` header names this server by a home-network address: a private
 * IP, a `.local`-style name, or a bare name such as `localhost` or `mediabox`.
 *
 * The rule is about the *text* of the host, which is what stops DNS rebinding: a
 * page on someone's public domain can point that domain at a private address,
 * but the browser still sends the domain as `Host`, and no public domain passes.
 * @param {string | null | undefined} header
 */
export function isHomeHost(header) {
	const host = parseHost(header);
	if (!host) return false;
	const { hostname } = host;
	// Loopback, unique local (fc00::/7) and link-local (fe80::/10).
	if (host.ipv6) return hostname === '::1' || /^f[cd]/.test(hostname) || /^fe[89ab]/.test(hostname);
	// Digits and dots are an address, never a name (so `192.168.1.5.example.com` is a name).
	if (/^[\d.]+$/.test(hostname)) return isPrivateIpv4(hostname);
	const labels = hostname.split('.');
	if (!labels.every((label) => LABEL.test(label))) return false;
	return labels.length === 1 || HOME_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
}

/**
 * `http://host[:port]`; HTTP's own port is left out, as browsers do.
 * @param {string} hostname
 * @param {string | number | null | undefined} port
 */
export function homeUrl(hostname, port) {
	const value = String(port ?? '');
	return `http://${hostname}${value && value !== '80' ? `:${value}` : ''}`;
}

/**
 * The browser origin of a request to a home-network address, or null when the
 * `Host` header isn't one. What Better Auth trusts in home mode.
 * @param {string | null | undefined} header
 * @returns {string | null}
 */
export function homeOrigin(header) {
	const host = parseHost(header);
	if (!host || !isHomeHost(header)) return null;
	return homeUrl(host.ipv6 ? `[${host.hostname}]` : host.hostname, host.port);
}

/** Bridges of containers and virtual machines, and VPN tunnels: not the home network. */
const VIRTUAL_INTERFACE =
	/^(docker|br-|bridge|veth|virbr|vmnet|vboxnet|lxc|lxd|cni|flannel|podman|tailscale|zt|wg|tun|tap|utun|vethernet|vmware|virtualbox)/i;

/**
 * The IPv4 addresses of this machine's real network cards, in the system's order.
 * @param {Interfaces} interfaces `os.networkInterfaces()`
 * @returns {LanInterface[]}
 */
function cardAddresses(interfaces) {
	/** @type {LanInterface[]} */
	const found = [];
	for (const [name, entries] of Object.entries(interfaces)) {
		if (VIRTUAL_INTERFACE.test(name)) continue;
		for (const entry of entries ?? []) {
			const ipv4 = entry.family === 'IPv4' || entry.family === 4;
			if (!ipv4 || entry.internal) continue;
			found.push({ name, address: entry.address, netmask: entry.netmask });
		}
	}
	return found;
}

/**
 * This machine's network cards on the home network, in the system's order.
 * @param {Interfaces} interfaces `os.networkInterfaces()`
 * @returns {LanInterface[]}
 */
export function lanInterfaces(interfaces) {
	return cardAddresses(interfaces).filter((iface) => isLanIpv4(iface.address));
}

/**
 * The internet addresses this machine holds itself, in the system's order: what
 * a rented server (VPS) has on its network card. Empty at home, where the
 * public address belongs to the router, and on clouds that keep it off the
 * machine (AWS, Google Cloud, Azure, Oracle): finding it there would take a
 * request to an outside service.
 *
 * IPv4 only: at home every device has a global IPv6 address too, so one of
 * those says nothing about being reachable.
 * @param {Interfaces} interfaces `os.networkInterfaces()`
 * @returns {string[]}
 */
export function publicAddresses(interfaces) {
	return cardAddresses(interfaces)
		.map((iface) => iface.address)
		.filter(isPublicIpv4);
}

/**
 * Whether `address` is on the network `iface` is attached to.
 * @param {string} address
 * @param {{ address: string, netmask: string }} iface
 */
export function sameSubnet(address, iface) {
	const a = ipv4Octets(address);
	const b = ipv4Octets(iface.address);
	const mask = ipv4Octets(iface.netmask);
	if (!a || !b || !mask) return false;
	return a.every((octet, i) => (octet & mask[i]) === (b[i] & mask[i]));
}

/**
 * The addresses to hand out on a home network: the announced name and this
 * machine's IPs.
 *
 * In a container the machine's own addresses are the container's, which nobody
 * can type. They count only when the request itself arrived at one of them
 * (host networking); otherwise the one address known to work is the request's.
 * @param {{
 *   name: string | null,
 *   port: string | number,
 *   interfaces: Interfaces,
 *   requestHost?: string | null,
 *   container?: boolean
 * }} input `name`: the announced `.local` label, null when nothing announces one
 * @returns {{ nameUrl: string | null, ipUrls: string[], container: boolean }}
 */
export function homeAddresses({ name, port, interfaces, requestHost, container = false }) {
	const lan = lanInterfaces(interfaces).map((iface) => iface.address);
	if (container) {
		const requested = parseHost(requestHost)?.hostname ?? '';
		if (!lan.includes(requested)) {
			return {
				nameUrl: null,
				ipUrls: isLanIpv4(requested) ? [homeUrl(requested, port)] : [],
				container: true
			};
		}
	}
	return {
		nameUrl: name ? homeUrl(`${name}.local`, port) : null,
		ipUrls: lan.map((address) => homeUrl(address, port)),
		container: false
	};
}

/**
 * Where a configured hub is opened, as a terminal lists it once the server runs
 * (server/ready.js): its one address, or on a home network this computer's own
 * address, its IPs and the name it announces.
 * @param {{ env: Record<string, string | undefined>, interfaces: Interfaces }} input
 * @returns {{ url: string, note: string }[]}
 */
export function hubUrls({ env, interfaces }) {
	const access = accessConfig(env);
	if (access.mode === 'fixed') return access.origin ? [{ url: access.origin, note: '' }] : [];
	const port = listenPort(env);
	const host = (env.HOST ?? '').trim();
	// Listening on one address only: that is the one that answers.
	if (host && host !== '0.0.0.0' && host !== '::') {
		return [{ url: homeUrl(host.includes(':') ? `[${host}]` : host, port), note: '' }];
	}
	const { nameUrl, ipUrls } = homeAddresses({ name: access.name, port, interfaces });
	return [
		{ url: homeUrl('localhost', port), note: 'on this computer' },
		...ipUrls.map((url) => ({ url, note: 'from other devices at home' })),
		...(nameUrl ? [{ url: nameUrl, note: 'by name, where a device can open .local names' }] : [])
	];
}

/**
 * Better Auth `baseURL.allowedHosts` entries for the addresses this hub hands
 * out, each with and without a port. Exact hosts only: Better Auth's `*` also
 * matches dots, so a pattern like `192.168.*` would accept `192.168.example.com`.
 * @param {{ name: string | null, addresses: string[] }} input
 * @returns {string[]}
 */
export function homeHostPatterns({ name, addresses }) {
	const hosts = ['localhost', '127.0.0.1', ...(name ? [`${name}.local`] : []), ...addresses];
	return hosts.flatMap((host) => [host, `${host}:*`]);
}

/**
 * Better Auth's `baseURL` and `trustedOrigins` on a home network.
 *
 * The base URL is the request's own address when it is one the hub hands out,
 * over plain HTTP (so the session cookie isn't `Secure`); for any other home
 * address (another name for this computer, an address the router gave it after
 * the hub started) it falls back to localhost, which only matters for links
 * Better Auth would build, and it builds none here. Whether an origin is
 * trusted never depends on that list: it is the address the request came to,
 * when `isHomeHost` accepts it, and nothing else.
 * @param {{ name: string, addresses: string[], port: string | number }} input
 */
export function homeAuthOptions({ name, addresses, port }) {
	return {
		baseURL: {
			allowedHosts: homeHostPatterns({ name, addresses }),
			protocol: /** @type {const} */ ('http'),
			fallback: homeUrl('localhost', port)
		},
		/** @param {Request} [request] absent when Better Auth starts and on calls without one */
		trustedOrigins: (request) => {
			const origin = homeOrigin(request?.headers.get('host'));
			return origin ? [origin] : [];
		}
	};
}

/** @param {string} text */
const escapeHtml = (text) =>
	text.replace(
		/[&<>"']/g,
		(char) =>
			({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char
	);

/**
 * What a home-network hub answers when it is asked for by any other address.
 * No app name: the branding lives in the database, which this page must not need.
 * @param {string | null | undefined} host the refused `Host` header
 */
export function hostRefusedPage(host) {
	const shown = escapeHtml((host ?? '').slice(0, 120)) || 'this address';
	return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Home network only</title>
<style>
body{margin:0;min-height:100svh;display:grid;place-items:center;padding:1.5rem;background:#101014;color:#f4f5f7;font:0.9375rem/1.5 system-ui,sans-serif}
main{max-width:34rem}h1{margin:0 0 .75rem;font-size:1.125rem;font-weight:500}p{margin:0 0 .75rem;color:#b3b7bf}code{color:#f4f5f7}
</style>
</head>
<body>
<main>
<h1>This server is set up for a home network</h1>
<p>It answers at home-network addresses only (its <code>.local</code> name, or this computer's IP address), and you asked for <code>${shown}</code>.</p>
<p>To reach it from the internet at a domain of its own, set <code>ORIGIN</code> to that address in the server's configuration, remove <code>FINDERELLA_ACCESS</code>, and restart the server.</p>
</main>
</body>
</html>
`;
}
