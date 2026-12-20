import { describe, expect, it } from 'vitest';
import {
	buildDatabaseUrl,
	createCodeGuard,
	createRateLimit,
	describeDns,
	explainDatabaseError,
	explainTlsError,
	forwardTarget,
	generateSetupCode,
	isClearInternet,
	judgeProxyAnswer,
	mergeEnvFile,
	missingConfig,
	nodeVersionOk,
	parseSiteAddress,
	setupBanner,
	setupUrls
} from './core.js';

describe('missingConfig', () => {
	const full = {
		DATABASE_URL: 'postgres://u:p@localhost:5432/db',
		ORIGIN: 'https://stream.example.com',
		BETTER_AUTH_SECRET: 'secret'
	};

	it('is empty for a configured hub', () => {
		expect(missingConfig(full)).toEqual([]);
	});

	it('lists what is unset or blank', () => {
		expect(missingConfig({})).toEqual(['DATABASE_URL', 'ORIGIN', 'BETTER_AUTH_SECRET']);
		expect(missingConfig({ ...full, ORIGIN: '  ' })).toEqual(['ORIGIN']);
	});

	it('needs no ORIGIN on a home network', () => {
		const rest = { DATABASE_URL: full.DATABASE_URL, BETTER_AUTH_SECRET: full.BETTER_AUTH_SECRET };
		expect(missingConfig({ ...rest, FINDERELLA_ACCESS: 'home' })).toEqual([]);
		expect(missingConfig({ ...rest, FINDERELLA_ACCESS: 'internet' })).toEqual(['ORIGIN']);
	});

	it('treats the example file placeholder as unset', () => {
		expect(
			missingConfig({ ...full, DATABASE_URL: 'postgres://user:password@host:port/db-name' })
		).toEqual(['DATABASE_URL']);
	});
});

describe('nodeVersionOk', () => {
	it('needs 22 or newer', () => {
		expect(nodeVersionOk('22.0.0')).toBe(true);
		expect(nodeVersionOk('26.13.0')).toBe(true);
		expect(nodeVersionOk('20.19.1')).toBe(false);
	});
});

describe('buildDatabaseUrl', () => {
	it('escapes every part', () => {
		expect(
			buildDatabaseUrl({
				host: 'localhost',
				port: '5432',
				database: 'finderella',
				user: 'finderella',
				password: 'p@ss:w/rd#1'
			})
		).toBe('postgres://finderella:p%40ss%3Aw%2Frd%231@localhost:5432/finderella');
	});

	it('defaults the port and brackets an IPv6 host', () => {
		expect(buildDatabaseUrl({ host: '::1', database: 'db', user: 'u' })).toBe(
			'postgres://u@[::1]:5432/db'
		);
	});

	it('round-trips through URL', () => {
		const url = new URL(
			buildDatabaseUrl({ host: 'db', database: 'my db', user: 'a b', password: "it's" })
		);
		expect(decodeURIComponent(url.username)).toBe('a b');
		expect(decodeURIComponent(url.password)).toBe("it's");
		expect(decodeURIComponent(url.pathname.slice(1))).toBe('my db');
	});
});

describe('parseSiteAddress', () => {
	it('keeps scheme, host and port only', () => {
		expect(parseSiteAddress(' https://Stream.Example.com/setup?x=1 ')).toEqual({
			ok: true,
			origin: 'https://stream.example.com',
			hostname: 'stream.example.com',
			port: 443
		});
		expect(parseSiteAddress('https://user:pw@stream.example.com:8443/')).toEqual({
			ok: true,
			origin: 'https://stream.example.com:8443',
			hostname: 'stream.example.com',
			port: 8443
		});
	});

	it('reads a name without a scheme as https', () => {
		expect(parseSiteAddress('stream.example.com')).toMatchObject({
			origin: 'https://stream.example.com'
		});
		expect(parseSiteAddress('stream.example.com:8443')).toMatchObject({
			origin: 'https://stream.example.com:8443',
			port: 8443
		});
	});

	it('refuses plain HTTP and other schemes', () => {
		for (const typed of ['http://stream.example.com', 'ftp://example.com']) {
			expect(parseSiteAddress(typed)).toEqual({
				ok: false,
				message: expect.stringContaining('must start with https://')
			});
		}
	});

	it('refuses an IP address, however it is written', () => {
		for (const typed of [
			'https://203.0.113.9',
			'203.0.113.9:9463',
			'https://[::1]',
			'3405803785'
		]) {
			expect(parseSiteAddress(typed)).toEqual({
				ok: false,
				message: expect.stringContaining('not an IP address')
			});
		}
	});

	it('refuses what is no address at all', () => {
		expect(parseSiteAddress('').ok).toBe(false);
		expect(parseSiteAddress('my server').ok).toBe(false);
	});
});

describe('forwardTarget', () => {
	it('is loopback for a server that listens on every address', () => {
		expect(forwardTarget({ host: '0.0.0.0', port: 9463 })).toBe('http://127.0.0.1:9463');
		expect(forwardTarget({ host: '::', port: 9463 })).toBe('http://127.0.0.1:9463');
	});

	it('is the one address it listens on otherwise', () => {
		expect(forwardTarget({ host: '10.0.0.5', port: 9463 })).toBe('http://10.0.0.5:9463');
		expect(forwardTarget({ host: '::1', port: 80 })).toBe('http://[::1]');
	});
});

describe('describeDns', () => {
	const hostname = 'stream.example.com';
	const v4 = (/** @type {string} */ address) => ({ address, family: 4 });

	it('fails only without a record, and names the address to point it at', () => {
		expect(
			describeDns({ hostname, addresses: [], publicAddresses: ['203.0.113.9'] })
		).toMatchObject({
			status: 'bad',
			code: 'no-record',
			message: expect.stringContaining('points at 203.0.113.9.')
		});
		expect(describeDns({ hostname, addresses: [], publicAddresses: [] }).message).toContain(
			"this server's public IP address"
		);
	});

	it('recognises a record that points at this machine', () => {
		expect(
			describeDns({
				hostname,
				addresses: [{ address: '2001:db8::1', family: 6 }, v4('203.0.113.9')],
				publicAddresses: ['203.0.113.9']
			})
		).toMatchObject({ status: 'ok', code: 'here' });
	});

	it('only remarks on a record that points elsewhere', () => {
		expect(
			describeDns({
				hostname,
				addresses: [v4('104.21.5.7')],
				publicAddresses: ['203.0.113.9']
			})
		).toMatchObject({ status: 'warn', code: 'elsewhere' });
	});

	it('has nothing to compare with when the machine holds no public address', () => {
		expect(
			describeDns({ hostname, addresses: [v4('198.51.100.4')], publicAddresses: [] })
		).toMatchObject({ status: 'ok', code: 'resolved' });
	});

	it('remarks on a private address and on a name without an A record', () => {
		expect(
			describeDns({ hostname, addresses: [v4('192.168.1.5')], publicAddresses: [] })
		).toMatchObject({ status: 'warn', code: 'private' });
		expect(
			describeDns({
				hostname,
				addresses: [{ address: '2001:db8::1', family: 6 }],
				publicAddresses: ['203.0.113.9']
			})
		).toMatchObject({ status: 'warn', code: 'ipv6-only' });
	});
});

describe('explainTlsError', () => {
	const target = { hostname: 'stream.example.com', port: 443 };
	const code = (/** @type {unknown} */ err) => explainTlsError(err, target).code;

	it('names the usual failures', () => {
		expect(code({ code: 'ECONNREFUSED' })).toBe('refused');
		expect(code({ code: 'ETIMEDOUT' })).toBe('timeout');
		expect(code({ code: 'CERT_HAS_EXPIRED' })).toBe('expired');
		expect(code({ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })).toBe('self-signed');
		expect(code({ code: 'ERR_TLS_CERT_ALTNAME_INVALID' })).toBe('wrong-name');
		expect(code({ code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' })).toBe('untrusted');
		expect(code({ code: 'ERR_SSL_WRONG_VERSION_NUMBER' })).toBe('handshake');
		expect(code({ code: 'EPROTO' })).toBe('handshake');
	});

	it('reads the code out of an AggregateError, and always fails the step', () => {
		expect(explainTlsError({ errors: [{ code: 'ECONNREFUSED' }] }, target)).toMatchObject({
			status: 'bad',
			code: 'refused',
			message: expect.stringContaining('port 443 of stream.example.com')
		});
	});

	it('passes anything else through', () => {
		expect(explainTlsError(new Error('something odd'), target)).toEqual({
			status: 'bad',
			code: 'other',
			message: 'The HTTPS connection failed: something odd'
		});
	});
});

describe('judgeProxyAnswer', () => {
	const context = {
		boot: 'abc123',
		origin: 'https://stream.example.com',
		hostname: 'stream.example.com',
		forward: 'http://127.0.0.1:9463'
	};
	const answer = (/** @type {number} */ status, body = '', location = '') => ({
		status,
		body,
		location
	});

	it('passes only for this run of the setup server', () => {
		expect(
			judgeProxyAnswer(answer(200, JSON.stringify({ setup: true, boot: 'abc123' })), context)
		).toMatchObject({ status: 'ok', code: 'forwarded' });
		expect(
			judgeProxyAnswer(answer(200, JSON.stringify({ setup: true, boot: 'other' })), context)
		).toMatchObject({ status: 'bad', code: 'other-setup' });
	});

	it('tells another site from a proxy that cannot reach this server', () => {
		expect(judgeProxyAnswer(answer(200, '<!doctype html>'), context).code).toBe('other-site');
		expect(judgeProxyAnswer(answer(200, 'null'), context).code).toBe('other-site');
		expect(judgeProxyAnswer(answer(404), context).code).toBe('other-site');
		expect(judgeProxyAnswer(answer(502), context)).toMatchObject({
			code: 'bad-gateway',
			message: expect.stringContaining('http://127.0.0.1:9463')
		});
	});

	it('says where a redirect leads, without its query', () => {
		expect(
			judgeProxyAnswer(answer(301, '', 'https://www.example.com/__setup/status?x=1'), context)
		).toMatchObject({
			code: 'redirect',
			message: expect.stringContaining('redirects to https://www.example.com/__setup/status ')
		});
		expect(judgeProxyAnswer(answer(302, '', '/login'), context).message).toContain(
			'https://stream.example.com/login'
		);
	});

	it('keeps the target to itself for a visitor without the code', () => {
		const told = judgeProxyAnswer(answer(301, '', 'https://intranet.example.com/login'), {
			...context,
			showTarget: false
		});
		expect(told.code).toBe('redirect');
		expect(told.message).not.toContain('intranet');
	});
});

describe('isClearInternet', () => {
	const from = (/** @type {string} */ peer, /** @type {string} */ host, forwardedProto = '') =>
		isClearInternet({ peer, host, forwardedProto });

	it('is true straight from a public address, whatever was asked for', () => {
		expect(from('198.51.100.4', '203.0.113.9:9463')).toBe(true);
		expect(from('::ffff:198.51.100.4', 'stream.example.com:9463')).toBe(true);
		expect(from('198.51.100.4', 'localhost:9463')).toBe(true);
		expect(isClearInternet({ peer: undefined, host: '203.0.113.9:9463' })).toBe(true);
	});

	it('is false on the home network, on the machine itself and through a tunnel', () => {
		expect(from('192.168.1.20', '192.168.1.50:9463')).toBe(false);
		expect(from('192.168.1.20', 'finderella.local:9463')).toBe(false);
		expect(from('127.0.0.1', 'localhost:9463')).toBe(false);
		expect(from('::1', 'localhost:8080')).toBe(false);
	});

	it('lets a global IPv6 address through at home, where every device has one', () => {
		expect(from('2a01:4f8::20', 'finderella.local:9463')).toBe(false);
		expect(from('2a01:4f8::20', '[2a01:4f8::1]:9463')).toBe(true);
		expect(from('2a01:4f8::20', 'stream.example.com:9463')).toBe(true);
	});

	it('believes a reverse proxy that says how it was reached', () => {
		expect(from('127.0.0.1', 'stream.example.com', 'https')).toBe(false);
		expect(from('127.0.0.1', 'stream.example.com', 'http')).toBe(true);
		expect(from('127.0.0.1', 'stream.example.com', 'HTTP, https')).toBe(true);
		expect(
			isClearInternet({ peer: '::1', host: 'stream.example.com', forwardedProto: ['http'] })
		).toBe(true);
		// A proxy on the home network over plain HTTP is still the home network.
		expect(from('192.168.1.2', 'media.lan', 'http')).toBe(false);
	});

	it('leaves a proxy that says nothing to the page', () => {
		expect(from('127.0.0.1', 'stream.example.com')).toBe(false);
		expect(from('127.0.0.1', '127.0.0.1:9463')).toBe(false);
	});
});

describe('createRateLimit', () => {
	it('allows a few calls per window', () => {
		let now = 0;
		const limit = createRateLimit({ max: 2, windowMs: 1000, now: () => now });
		expect(limit.allow()).toBe(true);
		now = 400;
		expect(limit.allow()).toBe(true);
		expect(limit.allow()).toBe(false);
		now = 1000;
		expect(limit.allow()).toBe(true);
		expect(limit.allow()).toBe(false);
		now = 1400;
		expect(limit.allow()).toBe(true);
	});
});

describe('explainDatabaseError', () => {
	const target = { host: 'localhost', port: 5432 };

	it('names the usual failures', () => {
		expect(explainDatabaseError({ code: 'ECONNREFUSED' }, target).code).toBe('refused');
		expect(explainDatabaseError({ code: 'ENOTFOUND' }, target).code).toBe('unknown-host');
		expect(explainDatabaseError({ code: 'CONNECT_TIMEOUT' }, target).code).toBe('timeout');
		expect(explainDatabaseError({ code: '28P01' }, target).code).toBe('auth');
		expect(explainDatabaseError({ code: '3D000' }, target).code).toBe('no-database');
		expect(explainDatabaseError({ code: '42501' }, target).code).toBe('no-permission');
	});

	it('reads the code out of an AggregateError', () => {
		expect(explainDatabaseError({ errors: [{ code: 'ECONNREFUSED' }] }, target)).toMatchObject({
			code: 'refused',
			message: expect.stringContaining('localhost:5432')
		});
	});

	it('passes anything else through', () => {
		expect(explainDatabaseError(new Error('something odd'))).toEqual({
			code: 'other',
			message: 'PostgreSQL said: something odd'
		});
	});
});

describe('mergeEnvFile', () => {
	it('writes a new file', () => {
		expect(mergeEnvFile('', { ORIGIN: 'https://a.example', BETTER_AUTH_SECRET: 'abc+/=' })).toBe(
			"ORIGIN='https://a.example'\nBETTER_AUTH_SECRET='abc+/='\n"
		);
	});

	it('replaces assignments in place and keeps the rest', () => {
		const before = [
			'# Drizzle',
			'DATABASE_URL="postgres://user:password@host:port/db-name"',
			'',
			'ORIGIN=""',
			'TMDB_API_KEY="keep-me"',
			''
		].join('\n');
		expect(
			mergeEnvFile(before, {
				DATABASE_URL: 'postgres://u:p@localhost:5432/db',
				ORIGIN: 'http://localhost:3000',
				BETTER_AUTH_SECRET: 's3cret'
			})
		).toBe(
			[
				'# Drizzle',
				"DATABASE_URL='postgres://u:p@localhost:5432/db'",
				'',
				"ORIGIN='http://localhost:3000'",
				'TMDB_API_KEY="keep-me"',
				'',
				"BETTER_AUTH_SECRET='s3cret'",
				''
			].join('\n')
		);
	});

	it('quotes a value with a single quote, and refuses one it cannot write', () => {
		expect(mergeEnvFile('', { A: "it's" })).toBe('A="it\'s"\n');
		expect(() => mergeEnvFile('', { A: `both ' and "` })).toThrow();
		expect(() => mergeEnvFile('', { A: 'two\nlines' })).toThrow();
	});

	it('is read back by Node as written', () => {
		// process.loadEnvFile parses the same way; util.parseEnv is its pure form.
		const values = { A: 'postgres://u:p%40ss@h:5432/d?x=1#frag', B: "it's", C: 'plain' };
		return import('node:util').then(({ parseEnv }) => {
			expect(parseEnv(mergeEnvFile('', values))).toEqual(values);
		});
	});
});

describe('setupUrls', () => {
	const lo = [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }];
	const home = {
		lo,
		wlan0: [{ address: '192.168.1.50', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
	};
	const rented = {
		lo,
		eth0: [
			{ address: '203.0.113.9', netmask: '255.255.240.0', family: 'IPv4', internal: false },
			{ address: '10.19.0.5', netmask: '255.255.0.0', family: 'IPv4', internal: false }
		]
	};

	it('is localhost, then the home-network addresses', () => {
		expect(setupUrls({ host: '0.0.0.0', port: 9463, interfaces: home })).toEqual([
			{ url: 'http://localhost:9463/', note: '' },
			{ url: 'http://192.168.1.50:9463/', note: 'from another computer' }
		]);
		expect(setupUrls({ host: '::', port: 9463, interfaces: { lo } })).toEqual([
			{ url: 'http://localhost:9463/', note: '' }
		]);
	});

	it('is the one address the server listens on, when HOST names one', () => {
		expect(setupUrls({ host: '127.0.0.1', port: 9463, interfaces: rented })).toEqual([
			{ url: 'http://127.0.0.1:9463/', note: '' }
		]);
		expect(setupUrls({ host: '::1', port: 80, interfaces: rented })).toEqual([
			{ url: 'http://[::1]/', note: '' }
		]);
	});
});

describe('setupBanner', () => {
	const lo = [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }];
	const home = {
		lo,
		wlan0: [{ address: '192.168.1.50', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
	};
	const rented = {
		lo,
		eth0: [
			{ address: '203.0.113.9', netmask: '255.255.240.0', family: 'IPv4', internal: false },
			{ address: '10.19.0.5', netmask: '255.255.0.0', family: 'IPv4', internal: false }
		]
	};
	const code = 'ABCD-EFGH';

	it('lists where the page opens on a machine that is not on the internet', () => {
		const banner = setupBanner({ host: '0.0.0.0', port: 9463, interfaces: home, code });
		expect(banner).toContain('  Open   http://localhost:9463/\n');
		expect(banner).toContain('         http://192.168.1.50:9463/   (from another computer)\n');
		expect(banner.split('\n')[1]).toBe('  Finderella is not set up yet.');
		expect(banner).toContain('  Code   ABCD-EFGH\n');
		expect(banner).not.toContain('domain');
	});

	it('sends a rented server to its domain, with what that takes', () => {
		const banner = setupBanner({ host: '0.0.0.0', port: 9463, interfaces: rented, code });
		// The first thing it says: why no address to open is listed here.
		expect(banner.split('\n')[1]).toBe('  A server on the internet (e.g. a VPS) was detected!');
		expect(banner).toContain('an A record for your domain that points at 203.0.113.9\n');
		expect(banner).toContain('forwards the domain to http://127.0.0.1:9463\n');
		expect(banner).toContain('  Open   https://<your domain>/\n');
		expect(banner).toContain('  Code   ABCD-EFGH\n');
		// The page at the public address only explains; nothing is typed there.
		expect(banner).toContain('a check of your domain: http://203.0.113.9:9463/\n');
		// Its other addresses are no place to do setup at.
		expect(banner).not.toContain('localhost');
		expect(banner).not.toContain('10.19.0.5');
	});

	it('names the help page only where the server listens', () => {
		const loopback = setupBanner({ host: '127.0.0.1', port: 9463, interfaces: rented, code });
		expect(loopback).toContain('  Open   https://<your domain>/\n');
		expect(loopback).not.toContain('Help with');
		const one = setupBanner({ host: '203.0.113.9', port: 80, interfaces: rented, code });
		expect(one).toContain('forwards the domain to http://203.0.113.9\n');
		expect(one).toContain('a check of your domain: http://203.0.113.9/\n');
	});
});

describe('setup code', () => {
	it('is eight characters in two groups', () => {
		expect(generateSetupCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
	});

	it('accepts the code whatever its case or dash', () => {
		const guard = createCodeGuard('ABCD-EFGH');
		expect(guard.check('abcdefgh')).toBe('ok');
		expect(guard.check('ABCD-EFGH')).toBe('ok');
		expect(guard.check('ABCD-EFGX')).toBe('wrong');
		expect(guard.check(undefined)).toBe('wrong');
	});

	it('locks after too many wrong codes, the right one included', () => {
		let now = 0;
		const guard = createCodeGuard('ABCD-EFGH', { maxAttempts: 3, lockMs: 1000, now: () => now });
		expect(guard.check('x')).toBe('wrong');
		expect(guard.check('x')).toBe('wrong');
		expect(guard.check('x')).toBe('wrong');
		expect(guard.check('ABCD-EFGH')).toBe('locked');
		now = 1000;
		expect(guard.check('ABCD-EFGH')).toBe('ok');
	});
});
