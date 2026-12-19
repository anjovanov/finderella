import { describe, expect, it } from 'vitest';
import {
	gatewayHubUrl,
	homePort,
	nextSetupStep,
	parseMediaChoice,
	previousSetupStep,
	resolveSetupStep,
	setupGate,
	setupQuery,
	setupSteps,
	type AccessSummary,
	type SetupGateInput
} from './setup';

function gate(input: Partial<SetupGateInput>) {
	return setupGate({
		pathname: '/',
		method: 'GET',
		pending: true,
		hasUsers: false,
		signedIn: false,
		isAdmin: false,
		...input
	});
}

describe('setupGate', () => {
	it('leaves a finished hub alone and closes /setup', () => {
		expect(gate({ pending: false, hasUsers: true })).toEqual({ kind: 'pass' });
		expect(gate({ pending: false, hasUsers: true, pathname: '/setup' })).toEqual({
			kind: 'redirect',
			to: '/'
		});
	});

	it('sends every page of a hub without accounts to /setup, which is public', () => {
		expect(gate({})).toEqual({ kind: 'redirect', to: '/setup' });
		expect(gate({ pathname: '/login' })).toEqual({ kind: 'redirect', to: '/setup' });
		expect(gate({ pathname: '/setup' })).toEqual({ kind: 'public' });
		expect(gate({ pathname: '/setup', method: 'POST' })).toEqual({ kind: 'public' });
	});

	it('never redirects API routes or form posts elsewhere', () => {
		expect(gate({ pathname: '/api/auth/sign-up/email', method: 'POST' })).toEqual({ kind: 'pass' });
		expect(gate({ pathname: '/api/gateway/pair', method: 'POST' })).toEqual({ kind: 'pass' });
		expect(gate({ pathname: '/api/search' })).toEqual({ kind: 'pass' });
		expect(gate({ pathname: '/register', method: 'POST' })).toEqual({ kind: 'pass' });
	});

	it('keeps /setup for admins once an account exists', () => {
		const withUsers = { hasUsers: true, pathname: '/setup' };
		expect(gate(withUsers)).toEqual({ kind: 'redirect', to: '/login' });
		expect(gate({ ...withUsers, signedIn: true })).toEqual({ kind: 'redirect', to: '/' });
		expect(gate({ ...withUsers, signedIn: true, method: 'POST' })).toEqual({
			kind: 'redirect',
			to: '/'
		});
		expect(gate({ ...withUsers, signedIn: true, isAdmin: true })).toEqual({ kind: 'pass' });
	});

	it('brings an admin back to an unfinished wizard, but not other viewers', () => {
		const admin = { hasUsers: true, signedIn: true, isAdmin: true };
		expect(gate(admin)).toEqual({ kind: 'redirect', to: '/setup' });
		expect(gate({ ...admin, pathname: '/admin/devices' })).toEqual({
			kind: 'redirect',
			to: '/setup'
		});
		expect(gate({ ...admin, pathname: '/logout' })).toEqual({ kind: 'pass' });
		expect(gate({ ...admin, pathname: '/profiles' })).toEqual({ kind: 'pass' });
		expect(gate({ ...admin, method: 'POST', pathname: '/admin/devices' })).toEqual({
			kind: 'pass'
		});
		expect(gate({ hasUsers: true, signedIn: true })).toEqual({ kind: 'pass' });
		expect(gate({ hasUsers: true })).toEqual({ kind: 'pass' });
	});
});

describe('setup steps', () => {
	it('follows the media choice', () => {
		expect(setupSteps('local')).not.toContain('remote');
		expect(setupSteps('remote')).not.toContain('local');
		expect(setupSteps('both')).toEqual(setupSteps(null));
		expect(nextSetupStep('media', 'local')).toBe('local');
		expect(nextSetupStep('media', 'remote')).toBe('remote');
		expect(nextSetupStep('local', 'both')).toBe('remote');
		expect(nextSetupStep('local', 'local')).toBe('libraries');
		expect(nextSetupStep('done', 'both')).toBe('done');
	});

	it('goes back along the same path', () => {
		expect(previousSetupStep('account', null)).toBe('checks');
		expect(previousSetupStep('media', null)).toBe('basics');
		expect(previousSetupStep('local', 'both')).toBe('media');
		expect(previousSetupStep('remote', 'both')).toBe('local');
		expect(previousSetupStep('remote', 'remote')).toBe('media');
		expect(previousSetupStep('libraries', 'local')).toBe('local');
		expect(previousSetupStep('libraries', 'remote')).toBe('remote');
		expect(previousSetupStep('done', 'both')).toBe('libraries');
	});

	it('has no way back from the first step, or to before the account existed', () => {
		expect(previousSetupStep('checks', null)).toBeNull();
		expect(previousSetupStep('basics', null)).toBeNull();
	});

	it('shows only the checks and the account form before the first account', () => {
		expect(resolveSetupStep({ requested: null, hasUsers: false, media: null })).toBe('checks');
		expect(resolveSetupStep({ requested: 'account', hasUsers: false, media: null })).toBe(
			'account'
		);
		expect(resolveSetupStep({ requested: 'libraries', hasUsers: false, media: null })).toBe(
			'checks'
		);
	});

	it('moves past the account steps once an account exists', () => {
		expect(resolveSetupStep({ requested: null, hasUsers: true, media: null })).toBe('basics');
		expect(resolveSetupStep({ requested: 'account', hasUsers: true, media: null })).toBe('basics');
		expect(resolveSetupStep({ requested: 'nonsense', hasUsers: true, media: null })).toBe('basics');
		expect(resolveSetupStep({ requested: 'done', hasUsers: true, media: null })).toBe('done');
	});

	it('needs a matching media choice for the device steps', () => {
		expect(resolveSetupStep({ requested: 'local', hasUsers: true, media: null })).toBe('media');
		expect(resolveSetupStep({ requested: 'local', hasUsers: true, media: 'remote' })).toBe(
			'libraries'
		);
		expect(resolveSetupStep({ requested: 'remote', hasUsers: true, media: 'both' })).toBe('remote');
	});

	it('parses the media choice and builds the query', () => {
		expect(parseMediaChoice('both')).toBe('both');
		expect(parseMediaChoice('everything')).toBeNull();
		expect(parseMediaChoice(null)).toBeNull();
		expect(setupQuery('local', 'both')).toBe('?step=local&media=both');
		expect(setupQuery('basics', null)).toBe('?step=basics');
	});
});

describe('gatewayHubUrl', () => {
	const home = (ipUrls: string[]): AccessSummary => ({
		mode: 'home',
		home: { nameUrl: 'http://finderella.local:3000', ipUrls, container: false }
	});

	it("is the page's address at a fixed address", () => {
		expect(
			gatewayHubUrl('https://stream.example.com', {
				mode: 'fixed',
				origin: 'https://stream.example.com'
			})
		).toBe('https://stream.example.com');
	});

	it("is this computer's IP when the page was opened by a name on a home network", () => {
		const access = home(['http://192.168.1.50:3000', 'http://10.0.0.8:3000']);
		expect(gatewayHubUrl('http://finderella.local:3000', access)).toBe('http://192.168.1.50:3000');
		expect(gatewayHubUrl('http://localhost:3000', access)).toBe('http://192.168.1.50:3000');
	});

	it('keeps an IP address the page was opened at', () => {
		expect(gatewayHubUrl('http://10.0.0.8:3000', home(['http://192.168.1.50:3000']))).toBe(
			'http://10.0.0.8:3000'
		);
	});

	it("keeps the page's address when no IP is known", () => {
		expect(gatewayHubUrl('http://localhost:3000', home([]))).toBe('http://localhost:3000');
	});
});

describe('homePort', () => {
	const home = (nameUrl: string | null, ipUrls: string[]) => ({
		nameUrl,
		ipUrls,
		container: false
	});

	it("is the port of the hub's addresses", () => {
		expect(homePort(home('http://finderella.local:9463', ['http://192.168.1.50:9463']))).toBe(
			'9463'
		);
		expect(homePort(home('http://finderella.local:9463', []))).toBe('9463');
	});

	it("is 80 when the address leaves HTTP's own port out", () => {
		expect(homePort(home(null, ['http://192.168.1.50']))).toBe('80');
	});

	it('is nothing without an address', () => {
		expect(homePort(home(null, []))).toBeNull();
	});
});
