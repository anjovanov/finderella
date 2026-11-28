import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	alreadyRunningLines,
	claimInstance,
	instanceSocketPath,
	runningInstance,
	type InstanceClaim
} from './single-instance.js';

const windows = process.platform === 'win32';
const dirs: string[] = [];
const claims: InstanceClaim[] = [];

/** A socket path nobody else uses: a pipe name on Windows, a file in a scratch folder elsewhere. */
function scratchPath(): string {
	if (windows) return `\\\\.\\pipe\\finderella-test-${randomBytes(8).toString('hex')}`;
	const dir = mkdtempSync(join(tmpdir(), 'fsg-'));
	dirs.push(dir);
	return join(dir, 'running.sock');
}

async function claim(path: string, service = false): Promise<InstanceClaim> {
	const result = await claimInstance('token', { path, service });
	claims.push(result);
	return result;
}

afterEach(() => {
	for (const result of claims.splice(0)) if (result.held) result.release();
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('instanceSocketPath', () => {
	it('is stable per token and differs between tokens', () => {
		const a = instanceSocketPath('token-a', 'linux', '/cfg');
		expect(a).toBe(instanceSocketPath('token-a', 'linux', '/cfg'));
		expect(a).not.toBe(instanceSocketPath('token-b', 'linux', '/cfg'));
		// Joined with the host's separator, whatever platform is asked for.
		expect(a).toMatch(/^[\\/]cfg[\\/]running-[0-9a-f]{16}\.sock$/);
	});

	it('never contains the token', () => {
		expect(instanceSocketPath('secret-token', 'linux', '/cfg')).not.toContain('secret-token');
		expect(instanceSocketPath('secret-token', 'win32', '/cfg')).not.toContain('secret-token');
	});

	it('is a named pipe on Windows', () => {
		expect(instanceSocketPath('token', 'win32', 'C:\\cfg')).toMatch(
			/^\\\\\.\\pipe\\finderella-storage-gateway-[0-9a-f]{16}$/
		);
	});
});

describe('claimInstance', () => {
	it('gives the first caller the claim and tells the second who holds it', async () => {
		const path = scratchPath();
		const first = await claim(path, true);
		expect(first).toMatchObject({ held: true });
		expect(first.held && first.unchecked).toBeUndefined();

		const second = await claim(path);
		expect(second).toEqual({ held: false, running: { pid: process.pid, service: true } });
	});

	it('can be claimed again once released', async () => {
		const path = scratchPath();
		const first = await claim(path);
		if (!first.held) throw new Error('expected the claim');
		first.release();
		first.release();

		expect((await claim(path)).held).toBe(true);
	});

	it('keeps separate paths apart', async () => {
		expect((await claim(scratchPath())).held).toBe(true);
		expect((await claim(scratchPath())).held).toBe(true);
	});

	it.skipIf(windows)('takes over the socket file a killed gateway left behind', async () => {
		const path = scratchPath();
		const child = spawn(
			process.execPath,
			[
				'-e',
				'require("node:net").createServer().listen(process.argv[1], () => console.log("up"))',
				path
			],
			{ stdio: ['ignore', 'pipe', 'inherit'] }
		);
		await new Promise<void>((resolve, reject) => {
			child.stdout.once('data', () => resolve());
			child.once('error', reject);
		});
		const exited = new Promise((resolve) => child.once('exit', resolve));
		child.kill('SIGKILL');
		await exited;
		expect(existsSync(path)).toBe(true);

		expect((await claim(path)).held).toBe(true);
		// And it is a real claim, not the "couldn't check" fallback.
		expect((await claim(path)).held).toBe(false);
	});

	it.skipIf(windows)('replaces a stray file at its path', async () => {
		const path = scratchPath();
		writeFileSync(path, 'not a socket');
		expect((await claim(path)).held).toBe(true);
		expect((await claim(path)).held).toBe(false);
	});

	it.skipIf(windows)('never blocks a start when the socket cannot be created', async () => {
		const path = scratchPath();
		writeFileSync(path, 'a file, not a folder');
		// A folder can't be made under a file.
		expect(await claim(join(path, 'nested', 'running.sock'))).toMatchObject({
			held: true,
			unchecked: 'ENOTDIR'
		});
		// Longer than any socket path may be.
		const long = await claim(join(path, '..', `${'x'.repeat(150)}.sock`));
		expect(long.held).toBe(true);
		expect(long.held && long.unchecked).toBeTruthy();
		// Node 22 would have bound a cut-off name here instead of refusing.
		expect(readdirSync(dirname(path))).toEqual(['running.sock']);
	});
});

describe('runningInstance', () => {
	it('is null when nothing runs', async () => {
		expect(await runningInstance('token', scratchPath())).toBeNull();
	});

	it('names the gateway that holds the claim, without taking it', async () => {
		const path = scratchPath();
		await claim(path, true);
		expect(await runningInstance('token', path)).toEqual({ pid: process.pid, service: true });
		expect((await claim(path)).held).toBe(false);
	});

	it.skipIf(windows)('leaves a leftover file alone', async () => {
		const path = scratchPath();
		writeFileSync(path, 'not a socket');
		expect(await runningInstance('token', path)).toBeNull();
		expect(existsSync(path)).toBe(true);
	});
});

describe('alreadyRunningLines', () => {
	it('points at the service and its log per platform', () => {
		const linux = alreadyRunningLines({ pid: 42, service: true }, 'linux');
		expect(linux[0]).toContain('(pid 42)');
		expect(linux[0]).toContain('installed service');
		expect(linux.at(-1)).toContain('journalctl --user -u finderella-storage-gateway');
		expect(alreadyRunningLines({ pid: 42, service: true }, 'darwin').at(-1)).toContain(
			'Library/Logs'
		);
		expect(alreadyRunningLines({ pid: 42, service: true }, 'win32').at(-1)).toContain(
			'gateway.log'
		);
	});

	it('says so when it runs elsewhere, with or without a pid', () => {
		const lines = alreadyRunningLines({ pid: null, service: false }, 'linux');
		expect(lines[0]).not.toContain('pid');
		expect(lines[0]).toContain('another terminal or process');
		expect(lines.join(' ')).not.toContain('journalctl');
	});
});
