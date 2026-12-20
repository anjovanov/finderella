import { describe, expect, it } from 'vitest';
import { checkAddress } from './address.js';

const site = { origin: 'https://stream.example.com', hostname: 'stream.example.com', port: 443 };
const context = {
	boot: 'abc123',
	forward: 'http://127.0.0.1:9463',
	publicAddresses: ['203.0.113.9']
};
const here = async () => [{ address: '203.0.113.9', family: 4 }];
const status = (/** @type {unknown} */ body, code = 200) => ({
	secure: true,
	answer: { status: code, body: JSON.stringify(body), location: '' }
});

describe('checkAddress', () => {
	it('passes when the request through the name arrives at this server', async () => {
		const found = await checkAddress(site, context, {
			resolve: here,
			request: async () => status({ setup: true, boot: 'abc123' })
		});
		expect(found.reached).toBe(true);
		expect(found.steps).toMatchObject({
			dns: { status: 'ok', code: 'here' },
			tls: { status: 'ok', code: 'trusted' },
			proxy: { status: 'ok', code: 'forwarded' }
		});
	});

	it('stops at a name without a record, and never connects', async () => {
		let asked = false;
		const found = await checkAddress(site, context, {
			resolve: async () => {
				throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' });
			},
			request: async () => {
				asked = true;
				return status({});
			}
		});
		expect(asked).toBe(false);
		expect(found.reached).toBe(false);
		expect(found.steps).toMatchObject({
			dns: { status: 'bad', code: 'no-record' },
			tls: { status: 'skipped' },
			proxy: { status: 'skipped' }
		});
	});

	it('tells a resolver that gave no answer from a name that does not exist', async () => {
		const found = await checkAddress(site, context, {
			resolve: async () => {
				throw Object.assign(new Error('getaddrinfo EAI_AGAIN'), { code: 'EAI_AGAIN' });
			}
		});
		expect(found.steps.dns).toMatchObject({ status: 'bad', code: 'lookup-failed' });
		expect(found.steps.tls.status).toBe('skipped');
	});

	it('stops at a failed handshake', async () => {
		const found = await checkAddress(site, context, {
			resolve: here,
			request: async () => ({ secure: false, error: { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' } })
		});
		expect(found.reached).toBe(false);
		expect(found.steps).toMatchObject({
			dns: { status: 'ok' },
			tls: { status: 'bad', code: 'self-signed' },
			proxy: { status: 'skipped' }
		});
	});

	it('blames the proxy for what goes wrong after the handshake', async () => {
		const cut = await checkAddress(site, context, {
			resolve: here,
			request: async () => ({ secure: true, error: { code: 'ECONNRESET' } })
		});
		expect(cut.steps).toMatchObject({
			tls: { status: 'ok' },
			proxy: { status: 'bad', code: 'no-answer' }
		});

		const down = await checkAddress(site, context, {
			resolve: here,
			request: async () => status('Bad Gateway', 502)
		});
		expect(down.reached).toBe(false);
		expect(down.steps.proxy).toMatchObject({ status: 'bad', code: 'bad-gateway' });
	});

	it('still passes when the record points elsewhere but the request arrives', async () => {
		const found = await checkAddress(site, context, {
			resolve: async () => [{ address: '104.21.5.7', family: 4 }],
			request: async () => status({ setup: true, boot: 'abc123' })
		});
		expect(found.reached).toBe(true);
		expect(found.steps.dns).toMatchObject({ status: 'warn', code: 'elsewhere' });
	});
});

describe('checkAddress for a visitor without the code', () => {
	const open = { ...context, selfOnly: ['203.0.113.9'] };

	it('connects to its own address only, and to that very address', async () => {
		/** @type {(string | undefined)[]} */
		const pins = [];
		const found = await checkAddress(site, open, {
			resolve: async () => [
				{ address: '2a01:4f8::1', family: 6 },
				{ address: '203.0.113.9', family: 4 }
			],
			request: async (_site, pin) => {
				pins.push(pin);
				return status({ setup: true, boot: 'abc123' });
			}
		});
		expect(pins).toEqual(['203.0.113.9']);
		expect(found.reached).toBe(true);
	});

	it('never connects to a name that points elsewhere', async () => {
		let asked = false;
		const found = await checkAddress(site, open, {
			resolve: async () => [{ address: '104.21.5.7', family: 4 }],
			request: async () => {
				asked = true;
				return status({});
			}
		});
		expect(asked).toBe(false);
		expect(found.reached).toBe(false);
		expect(found.steps).toMatchObject({
			dns: { status: 'warn', code: 'elsewhere' },
			tls: { status: 'skipped', code: 'not-tried' },
			proxy: { status: 'skipped', code: 'not-tried' }
		});
	});

	it('never connects to another port, where a firewall may be hiding something', async () => {
		let asked = false;
		const found = await checkAddress({ ...site, origin: `${site.origin}:8443`, port: 8443 }, open, {
			resolve: here,
			request: async () => {
				asked = true;
				return status({});
			}
		});
		expect(asked).toBe(false);
		expect(found.steps.tls).toMatchObject({
			status: 'skipped',
			message: expect.stringContaining('443')
		});
	});

	it('reports a name that only resolves privately as not found', async () => {
		const found = await checkAddress(site, open, {
			resolve: async () => [
				{ address: '10.0.0.7', family: 4 },
				{ address: 'fd00::7', family: 6 }
			]
		});
		expect(found.steps.dns).toMatchObject({ status: 'bad', code: 'no-record' });
		expect(found.steps.dns.message).not.toContain('10.0.0.7');
	});

	it('does not say where a redirect leads', async () => {
		const found = await checkAddress(site, open, {
			resolve: here,
			request: async () => ({
				secure: true,
				answer: { status: 301, body: '', location: 'https://intranet.example.com/' }
			})
		});
		expect(found.steps.proxy.code).toBe('redirect');
		expect(found.steps.proxy.message).not.toContain('intranet');
	});
});
