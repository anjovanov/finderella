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
