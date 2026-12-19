/**
 * The home-network sign-in rules (`homeAuthOptions`, server/access.js) against
 * the installed Better Auth: they lean on its dynamic base URL and on
 * `trustedOrigins` as a function, so a `better-auth` bump has to keep this green.
 */
import { memoryAdapter } from 'better-auth/adapters/memory';
import { betterAuth } from 'better-auth/minimal';
import { describe, expect, it } from 'vitest';
import { homeAuthOptions } from '../../../server/access.js';

function makeAuth() {
	return betterAuth({
		...homeAuthOptions({ name: 'finderella', addresses: ['192.168.1.50'], port: 3000 }),
		secret: 'a-test-secret-that-is-long-enough-000000',
		database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
		emailAndPassword: { enabled: true },
		rateLimit: { enabled: false },
		// Better Auth turns its origin check off under a test runner; the app runs with it on.
		advanced: { disableOriginCheck: false, disableCSRFCheck: false }
	});
}

const ACCOUNT = { email: 'viewer@example.com', password: 'correct horse battery', name: 'Viewer' };

/** A browser's POST to Better Auth at `host`, from a page on `origin` (default: the same address). */
function post(host: string, path: string, body: unknown, extra: Record<string, string> = {}) {
	return new Request(`http://${host}/api/auth${path}`, {
		method: 'POST',
		headers: {
			host,
			origin: `http://${host}`,
			'content-type': 'application/json',
			...extra
		},
		body: JSON.stringify(body)
	});
}

/** `name=value` of the session cookie in a response; '' when it set none. */
function sessionCookie(res: Response): string {
	const cookie = res.headers.getSetCookie().find((value) => value.includes('session_token='));
	return cookie?.split(';')[0] ?? '';
}

describe('Better Auth on a home network', () => {
	it.each([
		['the announced name', 'finderella.local:3000'],
		["this computer's IP", '192.168.1.50:3000'],
		['localhost', 'localhost:3000'],
		['a home address the list cannot spell out', 'mediabox:3000'],
		['an IP the router handed out later', '192.168.1.77:3000']
	])('signs in at %s with a cookie plain HTTP keeps', async (_label, host) => {
		const auth = makeAuth();
		const signUp = await auth.handler(post(host, '/sign-up/email', ACCOUNT));
		expect(signUp.status).toBe(200);

		const signIn = await auth.handler(post(host, '/sign-in/email', ACCOUNT));
		expect(signIn.status).toBe(200);
		const setCookie = signIn.headers.getSetCookie().join('\n');
		expect(sessionCookie(signIn)).not.toBe('');
		// A `Secure` cookie (or the `__Secure-` name) would be dropped over http://.
		expect(setCookie).not.toMatch(/;\s*secure/i);
		expect(setCookie).not.toContain('__Secure-');
	});

	it('signs in through the server API with only the request headers, as the form actions do', async () => {
		const auth = makeAuth();
		await auth.api.signUpEmail({
			body: ACCOUNT,
			headers: new Headers({ host: '192.168.1.50:3000' })
		});
		const { headers } = await auth.api.signInEmail({
			body: ACCOUNT,
			headers: new Headers({ host: '192.168.1.50:3000' }),
			returnHeaders: true
		});
		const setCookie = headers.getSetCookie().join('\n');
		expect(setCookie).toContain('session_token=');
		expect(setCookie).not.toMatch(/;\s*secure/i);
	});

	it('refuses a signed-in request from a page on another site', async () => {
		const auth = makeAuth();
		const host = '192.168.1.50:3000';
		const signUp = await auth.handler(post(host, '/sign-up/email', ACCOUNT));
		const cookie = sessionCookie(signUp);

		const sameSite = await auth.handler(post(host, '/sign-out', {}, { cookie }));
		expect(sameSite.status).toBe(200);

		for (const origin of [
			'https://evil.example.com',
			// A public name made to look like the hub's address.
			'http://192.168.1.50.example.com:3000',
			'http://192.168.example.com:3000'
		]) {
			const crossSite = await auth.handler(post(host, '/sign-out', {}, { cookie, origin }));
			expect(crossSite.status, origin).toBe(403);
		}
	});

	it('trusts nothing for a host that only looks like a home address', async () => {
		const auth = makeAuth();
		const cookie = sessionCookie(
			await auth.handler(post('192.168.1.50:3000', '/sign-up/email', ACCOUNT))
		);
		// The dev server has no host check in front: the rule has to hold here too.
		const res = await auth.handler(post('192.168.example.com:3000', '/sign-out', {}, { cookie }));
		expect(res.status).toBe(403);
	});
});
