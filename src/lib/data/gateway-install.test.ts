import { describe, expect, it } from 'vitest';
import { gatewayInstallCommands } from './gateway-install';

describe('gatewayInstallCommands', () => {
	const commands = gatewayInstallCommands({
		hubUrl: 'https://stream.example.com',
		code: 'ABCD2345'
	});

	it('builds the Linux/macOS one-liner', () => {
		expect(commands.unix).toBe(
			'curl -fsSL https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.sh | sh -s -- --hub https://stream.example.com --code ABCD2345'
		);
	});

	it('builds the Windows one-liner', () => {
		expect(commands.windows).toBe(
			"& ([scriptblock]::Create((New-Object Net.WebClient).DownloadString('https://github.com/anjovanov/finderella/releases/latest/download/install-gateway.ps1'))) -Hub https://stream.example.com -Code ABCD2345"
		);
	});

	it('pairs and runs the image for Docker', () => {
		expect(commands.docker.pair).toContain(
			'--entrypoint node ghcr.io/anjovanov/finderella packages/storage-gateway/dist/cli.js pair --hub https://stream.example.com --code ABCD2345'
		);
		expect(commands.docker.run).toContain('-v /path/to/media:/media');
		expect(commands.docker.run).toMatch(/cli\.js connect$/);
	});

	it('quotes a hub address a shell would split', () => {
		const odd = gatewayInstallCommands({ hubUrl: "http://hub/a b'c", code: 'X' });
		expect(odd.unix).toContain(`--hub 'http://hub/a b'\\''c' --code X`);
		expect(odd.windows).toContain(`-Hub 'http://hub/a b''c' -Code X`);
	});
});
