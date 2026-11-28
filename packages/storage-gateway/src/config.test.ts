import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { configPath, forgetPairing, loadConfig, saveConfig } from './config.js';

describe('forgetPairing', () => {
	let dir: string;
	let previous: string | undefined;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'finderella-config-test-'));
		previous = process.env.XDG_CONFIG_HOME;
		process.env.XDG_CONFIG_HOME = dir;
	});
	afterEach(() => {
		if (previous === undefined) delete process.env.XDG_CONFIG_HOME;
		else process.env.XDG_CONFIG_HOME = previous;
		rmSync(dir, { recursive: true, force: true });
	});

	it('removes the saved pairing that holds the token', () => {
		saveConfig({ hubUrl: 'https://hub.example', token: 'abc' });
		expect(forgetPairing('abc')).toBe(true);
		expect(existsSync(configPath())).toBe(false);
		expect(loadConfig()).toBeNull();
	});

	it('leaves a pairing with another token alone', () => {
		saveConfig({ hubUrl: 'https://hub.example', token: 'abc' });
		expect(forgetPairing('token-from-the-environment')).toBe(false);
		expect(loadConfig()?.token).toBe('abc');
	});

	it('does nothing when there is no saved pairing', () => {
		expect(forgetPairing('abc')).toBe(false);
	});
});
