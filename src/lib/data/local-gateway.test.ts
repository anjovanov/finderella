import { describe, expect, it } from 'vitest';
import {
	localHubUrl,
	nextRestartDelay,
	RESTART_HEALTHY_MS,
	RESTART_MAX_MS,
	RESTART_MIN_MS
} from './local-gateway';
import { DEFAULT_PORT } from '../../../server/access.js';

describe('nextRestartDelay', () => {
	it('starts at the minimum', () => {
		expect(nextRestartDelay(0, 500)).toBe(RESTART_MIN_MS);
	});

	it('doubles while the gateway keeps dying young, up to the cap', () => {
		expect(nextRestartDelay(1_000, 200)).toBe(2_000);
		expect(nextRestartDelay(8_000, 200)).toBe(16_000);
		expect(nextRestartDelay(16_000, 200)).toBe(RESTART_MAX_MS);
		expect(nextRestartDelay(RESTART_MAX_MS, 200)).toBe(RESTART_MAX_MS);
	});

	it('starts over after a healthy run', () => {
		expect(nextRestartDelay(RESTART_MAX_MS, RESTART_HEALTHY_MS)).toBe(RESTART_MIN_MS);
	});
});

describe('localHubUrl', () => {
	it("falls back to the production server's own default port", () => {
		expect(localHubUrl({ dev: false })).toBe(`http://127.0.0.1:${DEFAULT_PORT}`);
	});

	it('uses loopback on the production port', () => {
		expect(localHubUrl({ dev: false })).toBe('http://127.0.0.1:9463');
		expect(localHubUrl({ dev: false, port: '8080', host: '0.0.0.0' })).toBe(
			'http://127.0.0.1:8080'
		);
		expect(localHubUrl({ dev: false, host: '::' })).toBe('http://127.0.0.1:9463');
	});

	it('follows a specific bind address', () => {
		expect(localHubUrl({ dev: false, host: '10.0.0.5', port: '3001' })).toBe(
			'http://10.0.0.5:3001'
		);
		expect(localHubUrl({ dev: false, host: '::1' })).toBe('http://[::1]:9463');
	});

	it('uses ORIGIN on the dev server', () => {
		expect(localHubUrl({ dev: true, origin: 'http://localhost:5199' })).toBe(
			'http://localhost:5199'
		);
		expect(localHubUrl({ dev: true })).toBe('http://localhost:5173');
	});

	it('lets the override win', () => {
		expect(localHubUrl({ dev: false, override: 'http://hub.internal:9000' })).toBe(
			'http://hub.internal:9000'
		);
	});
});
