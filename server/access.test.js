import { describe, expect, it } from 'vitest';
import {
	accessConfig,
	DEFAULT_PORT,
	homeAddresses,
	homeHostPatterns,
	homeOrigin,
	homeUrl,
	hostRefusedPage,
	hubUrls,
	isHomeHost,
	isLocalPeer,
	isPublicIpv4,
	lanInterfaces,
	listenPort,
	normalizeLocalName,
	parseHost,
	publicAddresses,
	sameSubnet
} from './access.js';

/** `os.networkInterfaces()` of a home computer that also runs Docker. */
const INTERFACES = {
	lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
	wlan0: [
		{ address: '192.168.1.50', netmask: '255.255.255.0', family: 'IPv4', internal: false },
		{ address: 'fe80::1', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', internal: false }
	],
	docker0: [{ address: '172.17.0.1', netmask: '255.255.0.0', family: 'IPv4', internal: false }],
	tailscale0: [
		{ address: '100.101.102.103', netmask: '255.255.255.255', family: 'IPv4', internal: false }
	]
};

describe('listenPort', () => {
	it('is PORT when it is set', () => {
		expect(listenPort({ PORT: ' 8080 ' })).toBe(8080);
	});

	it('is 9463 when PORT is unset or blank', () => {
		expect(DEFAULT_PORT).toBe(9463);
		expect(listenPort({})).toBe(9463);
		expect(listenPort({ PORT: '' })).toBe(9463);
	});
});

describe('accessConfig', () => {
	it('is one fixed address by default', () => {
		expect(accessConfig({ ORIGIN: ' https://stream.example.com ' })).toEqual({
			mode: 'fixed',
			origin: 'https://stream.example.com'
		});
		expect(accessConfig({})).toEqual({ mode: 'fixed', origin: null });
	});

	it('is the home network when asked, whatever ORIGIN says', () => {
		expect(
			accessConfig({ FINDERELLA_ACCESS: 'Home', ORIGIN: 'https://stream.example.com' })
		).toEqual({ mode: 'home', name: 'finderella' });
		expect(
			accessConfig({ FINDERELLA_ACCESS: 'home', FINDERELLA_LOCAL_NAME: 'Movies.local' })
		).toEqual({ mode: 'home', name: 'movies' });
	});

	it('falls back to the default name for one that cannot be a name', () => {
		expect(accessConfig({ FINDERELLA_ACCESS: 'home', FINDERELLA_LOCAL_NAME: 'my movies' })).toEqual(
			{
				mode: 'home',
				name: 'finderella'
			}
		);
	});
});

describe('normalizeLocalName', () => {
	it('takes a label, with or without .local', () => {
		expect(normalizeLocalName(' Movies ')).toBe('movies');
		expect(normalizeLocalName('living-room.local')).toBe('living-room');
	});

	it('refuses what DNS would not take', () => {
		for (const name of ['', 'a b', 'a.b', '-movies', 'movies-', 'filme_', 'x'.repeat(64)]) {
			expect(normalizeLocalName(name), name).toBeNull();
		}
	});
});

describe('parseHost', () => {
	it('splits name, port and IPv6 brackets', () => {
		expect(parseHost('Finderella.local:3000')).toEqual({
			hostname: 'finderella.local',
			port: '3000',
			ipv6: false
		});
		expect(parseHost('192.168.1.50')).toEqual({ hostname: '192.168.1.50', port: '', ipv6: false });
		expect(parseHost('[::1]:3000')).toEqual({ hostname: '::1', port: '3000', ipv6: true });
	});

	it('refuses what is not a host', () => {
		for (const header of [undefined, '', 'a b', 'user@host', 'host/path', 'host:port', '[::1']) {
			expect(parseHost(header), String(header)).toBeNull();
		}
	});
});

describe('isHomeHost', () => {
	it('accepts home-network addresses', () => {
		for (const host of [
			'localhost:3000',
			'127.0.0.1:3000',
			'192.168.1.50:3000',
			'10.0.0.7',
			'172.16.4.4:3000',
			'172.31.255.1',
			'169.254.10.10',
			'100.101.102.103:3000',
			'finderella.local:3000',
			'Media-Box.LOCAL',
			'nas.lan',
			'hub.home.arpa:3000',
			'mediabox:3000',
			'[::1]:3000',
			'[fd12:3456::1]:3000',
			'[fe80::1]:3000'
		]) {
			expect(isHomeHost(host), host).toBe(true);
		}
	});

	it('refuses public addresses and names', () => {
		for (const host of [
			undefined,
			'',
			'stream.example.com',
			'8.8.8.8:3000',
			'172.32.0.1',
			'100.128.0.1',
			'192.169.1.1',
			'[2001:db8::1]:3000',
			'3232235826' // 192.168.1.50 as one number: browsers never send it this way
		]) {
			expect(isHomeHost(host), String(host)).toBe(false);
		}
	});

	it('refuses public names dressed up as home addresses (DNS rebinding)', () => {
		for (const host of [
			'192.168.1.50.example.com',
			'192.168.example.com:3000',
			'10.0.0.1.co',
			'finderella.local.example.com',
			'local',
			'evil.com:3000',
			'localhost.example.com'
		]) {
			// `local` alone is a bare name, which no public domain can be.
			expect(isHomeHost(host), host).toBe(host === 'local');
		}
	});
});

describe('homeUrl / homeOrigin', () => {
	it("leaves HTTP's own port out", () => {
		expect(homeUrl('finderella.local', 3000)).toBe('http://finderella.local:3000');
		expect(homeUrl('finderella.local', 80)).toBe('http://finderella.local');
		expect(homeUrl('192.168.1.50', '')).toBe('http://192.168.1.50');
	});

	it('is the browser origin of a home address, and nothing for any other', () => {
		expect(homeOrigin('192.168.1.50:3000')).toBe('http://192.168.1.50:3000');
		expect(homeOrigin('Finderella.local:80')).toBe('http://finderella.local');
		expect(homeOrigin('[::1]:3000')).toBe('http://[::1]:3000');
		expect(homeOrigin('192.168.1.50.example.com')).toBeNull();
		expect(homeOrigin(null)).toBeNull();
	});
});

describe('lanInterfaces', () => {
	it('keeps the home network and drops loopback, containers and VPNs', () => {
		expect(lanInterfaces(INTERFACES)).toEqual([
			{ name: 'wlan0', address: '192.168.1.50', netmask: '255.255.255.0' }
		]);
	});

	it('drops a public address', () => {
		expect(
			lanInterfaces({
				eth0: [
					{ address: '203.0.113.9', netmask: '255.255.255.0', family: 'IPv4', internal: false }
				]
			})
		).toEqual([]);
	});
});

describe('isPublicIpv4', () => {
	it('is an address the internet routes', () => {
		for (const address of ['203.0.113.9', '8.8.8.8', '172.32.0.1', '100.128.0.1']) {
			expect(isPublicIpv4(address), address).toBe(true);
		}
	});

	it('is not a private address, a reserved range or anything else', () => {
		for (const address of [
			'192.168.1.50',
			'10.0.0.4',
			'172.31.5.9',
			'127.0.0.1',
			'169.254.10.10',
			'100.101.102.103',
			'198.18.0.1',
			'0.0.0.0',
			'224.0.0.251',
			'255.255.255.255',
			'fe80::1',
			'example.com'
		]) {
			expect(isPublicIpv4(address), address).toBe(false);
		}
	});
});

describe('isLocalPeer', () => {
	it('is true for this machine and its private network', () => {
		for (const peer of [
			'127.0.0.1',
			'::1',
			'::ffff:127.0.0.1',
			'192.168.1.20',
			'::ffff:10.0.0.7'
		]) {
			expect(isLocalPeer(peer), peer).toBe(true);
		}
		expect(isLocalPeer('fe80::1c2b:3aff:fe4d:5e6f%eth0')).toBe(true);
		expect(isLocalPeer('fd12:3456::1')).toBe(true);
	});

	it('is false for an address on the internet, and for none at all', () => {
		for (const peer of ['203.0.113.9', '::ffff:198.51.100.4', '2a01:4f8::1', '', undefined]) {
			expect(isLocalPeer(peer), String(peer)).toBe(false);
		}
	});
});

describe('publicAddresses', () => {
	it("is empty at home, where the public address is the router's", () => {
		expect(publicAddresses(INTERFACES)).toEqual([]);
	});

	it('is what a rented server has on its network card, without its private ones', () => {
		expect(
			publicAddresses({
				lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
				eth0: [
					{ address: '203.0.113.9', netmask: '255.255.240.0', family: 'IPv4', internal: false },
					{ address: '10.19.0.5', netmask: '255.255.0.0', family: 'IPv4', internal: false },
					{
						address: '2001:db8::1',
						netmask: 'ffff:ffff:ffff:ffff::',
						family: 'IPv6',
						internal: false
					}
				],
				eth1: [
					{ address: '10.110.0.2', netmask: '255.255.240.0', family: 'IPv4', internal: false }
				],
				docker0: [
					{ address: '172.17.0.1', netmask: '255.255.0.0', family: 'IPv4', internal: false }
				]
			})
		).toEqual(['203.0.113.9']);
	});

	it('skips a tunnel that carries one', () => {
		expect(
			publicAddresses({
				tun0: [
					{ address: '203.0.113.9', netmask: '255.255.255.0', family: 'IPv4', internal: false }
				]
			})
		).toEqual([]);
	});
});

describe('sameSubnet', () => {
	const iface = { address: '192.168.1.50', netmask: '255.255.255.0' };

	it('compares under the netmask', () => {
		expect(sameSubnet('192.168.1.7', iface)).toBe(true);
		expect(sameSubnet('192.168.2.7', iface)).toBe(false);
		expect(sameSubnet('fe80::1', iface)).toBe(false);
	});
});

describe('homeAddresses', () => {
	it('is the announced name and the home-network IPs', () => {
		expect(homeAddresses({ name: 'finderella', port: '3000', interfaces: INTERFACES })).toEqual({
			nameUrl: 'http://finderella.local:3000',
			ipUrls: ['http://192.168.1.50:3000'],
			container: false
		});
	});

	it('has no name when none is announced', () => {
		expect(homeAddresses({ name: null, port: '', interfaces: INTERFACES })).toEqual({
			nameUrl: null,
			ipUrls: ['http://192.168.1.50'],
			container: false
		});
	});

	/** What a bridged container sees: its own address on Docker's network. */
	const BRIDGED = {
		lo: INTERFACES.lo,
		eth0: [{ address: '172.18.0.3', netmask: '255.255.0.0', family: 'IPv4', internal: false }]
	};

	it("shows only the request's address behind a container's port mapping", () => {
		expect(
			homeAddresses({
				name: 'finderella',
				port: '3000',
				interfaces: BRIDGED,
				requestHost: '192.168.1.50:3000',
				container: true
			})
		).toEqual({ nameUrl: null, ipUrls: ['http://192.168.1.50:3000'], container: true });
	});

	it('shows nothing it cannot vouch for in a container opened at localhost', () => {
		expect(
			homeAddresses({
				name: 'finderella',
				port: '3000',
				interfaces: BRIDGED,
				requestHost: 'localhost:3000',
				container: true
			})
		).toEqual({ nameUrl: null, ipUrls: [], container: true });
	});

	it('trusts its own addresses in a container on the host network', () => {
		expect(
			homeAddresses({
				name: 'finderella',
				port: '3000',
				interfaces: INTERFACES,
				requestHost: '192.168.1.50:3000',
				container: true
			})
		).toEqual({
			nameUrl: 'http://finderella.local:3000',
			ipUrls: ['http://192.168.1.50:3000'],
			container: false
		});
	});
});

describe('hubUrls', () => {
	it('is the one address of a hub on the internet', () => {
		expect(
			hubUrls({ env: { ORIGIN: ' https://stream.example.com ' }, interfaces: INTERFACES })
		).toEqual([{ url: 'https://stream.example.com', note: '' }]);
		expect(hubUrls({ env: {}, interfaces: INTERFACES })).toEqual([]);
	});

	it('lists this computer, its home-network IPs and the name on a home network', () => {
		expect(
			hubUrls({
				env: { FINDERELLA_ACCESS: 'home', FINDERELLA_LOCAL_NAME: 'movies', PORT: '8080' },
				interfaces: INTERFACES
			}).map((entry) => entry.url)
		).toEqual(['http://localhost:8080', 'http://192.168.1.50:8080', 'http://movies.local:8080']);
		// The default name and port, and ORIGIN ignored as the server ignores it there.
		expect(
			hubUrls({
				env: { FINDERELLA_ACCESS: 'home', ORIGIN: 'https://stream.example.com' },
				interfaces: {}
			}).map((entry) => entry.url)
		).toEqual(['http://localhost:9463', 'http://finderella.local:9463']);
	});

	it('is the one address the server listens on when HOST names one', () => {
		expect(
			hubUrls({ env: { FINDERELLA_ACCESS: 'home', HOST: '192.168.1.50' }, interfaces: INTERFACES })
		).toEqual([{ url: 'http://192.168.1.50:9463', note: '' }]);
		expect(
			hubUrls({ env: { FINDERELLA_ACCESS: 'home', HOST: '::1' }, interfaces: INTERFACES })
		).toEqual([{ url: 'http://[::1]:9463', note: '' }]);
		expect(
			hubUrls({ env: { FINDERELLA_ACCESS: 'home', HOST: '0.0.0.0' }, interfaces: {} })[0].url
		).toBe('http://localhost:9463');
	});
});

describe('homeHostPatterns', () => {
	it('lists each host exactly, with and without a port', () => {
		expect(homeHostPatterns({ name: 'finderella', addresses: ['192.168.1.50'] })).toEqual([
			'localhost',
			'localhost:*',
			'127.0.0.1',
			'127.0.0.1:*',
			'finderella.local',
			'finderella.local:*',
			'192.168.1.50',
			'192.168.1.50:*'
		]);
	});
});

describe('hostRefusedPage', () => {
	it('shows the refused host as text, never as markup', () => {
		const page = hostRefusedPage('<script>alert(1)</script>');
		expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
		expect(page).not.toContain('<script>alert(1)');
	});
});
