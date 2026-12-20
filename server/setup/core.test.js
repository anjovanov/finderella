import { describe, expect, it } from 'vitest';
import {
	buildDatabaseUrl,
	createCodeGuard,
	explainDatabaseError,
	generateSetupCode,
	mergeEnvFile,
	missingConfig,
	nodeVersionOk,
	normalizeOrigin,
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

describe('normalizeOrigin', () => {
	it('keeps scheme, host and port only', () => {
		expect(normalizeOrigin(' https://stream.example.com/setup?x=1 ')).toBe(
			'https://stream.example.com'
		);
		expect(normalizeOrigin('http://192.168.1.10:3000/')).toBe('http://192.168.1.10:3000');
	});

	it('refuses anything that is not an http address', () => {
		expect(normalizeOrigin('stream.example.com')).toBeNull();
		expect(normalizeOrigin('ftp://example.com')).toBeNull();
		expect(normalizeOrigin('')).toBeNull();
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

	it('leads with the public address of a rented server and leaves its private ones out', () => {
		expect(setupUrls({ host: '0.0.0.0', port: 9463, interfaces: rented })).toEqual([
			{ url: 'http://203.0.113.9:9463/', note: '' },
			{ url: 'http://localhost:9463/', note: 'on this server itself' }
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
