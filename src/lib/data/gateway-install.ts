/**
 * The lines an admin pastes on a device to install, pair and start its storage
 * gateway (the pairing dialog and the setup wizard). These are commands, never
 * UI text: every literal is marked so the translation extractor leaves it alone.
 */

/** Where releases publish the install scripts (scripts/install-gateway.sh / .ps1). */
export const GATEWAY_RELEASES_URL =
	'https://github.com/anjovanov/finderella/releases/latest/download';
/** The hub's image; it carries the gateway too. */
export const GATEWAY_IMAGE = 'ghcr.io/anjovanov/finderella';

const DOCKER_CONFIG_VOLUME =
	'finderella-gateway-config:/home/node/.config/finderella-storage-gateway';
const DOCKER_CACHE_VOLUME = 'finderella-gateway-cache:/home/node/.cache/finderella-storage-gateway';
const DOCKER_CLI = 'packages/storage-gateway/dist/cli.js';

export interface GatewayInstallCommands {
	/** Linux and macOS: one line (install, pair, service). */
	unix: string;
	/** Windows PowerShell: one line (install, pair, scheduled task). */
	windows: string;
	/** Docker: pair once, then run. The second line's media folder is the admin's to fill in. */
	docker: { pair: string; run: string };
}

/** Wrap a value for a POSIX shell. */
function shellQuote(value: string): string {
	return /^[A-Za-z0-9_.:/@%+=-]+$/.test(value) ? value : `'${value.replaceAll("'", `'\\''`)}'`;
}

/** Wrap a value for PowerShell. */
function powershellQuote(value: string): string {
	return /^[A-Za-z0-9_.:/@%+=-]+$/.test(value) ? value : `'${value.replaceAll("'", "''")}'`;
}

export function gatewayInstallCommands(input: {
	/** The hub's address as devices reach it. */
	hubUrl: string;
	code: string;
}): GatewayInstallCommands {
	const { hubUrl, code } = input;
	const unix = /* @wc-ignore */ `curl -fsSL ${GATEWAY_RELEASES_URL}/install-gateway.sh | sh -s -- --hub ${shellQuote(hubUrl)} --code ${shellQuote(code)}`;
	const windows = /* @wc-ignore */ `& ([scriptblock]::Create((New-Object Net.WebClient).DownloadString('${GATEWAY_RELEASES_URL}/install-gateway.ps1'))) -Hub ${powershellQuote(hubUrl)} -Code ${powershellQuote(code)}`;
	const pair = /* @wc-ignore */ `docker run --rm -v ${DOCKER_CONFIG_VOLUME} --entrypoint node ${GATEWAY_IMAGE} ${DOCKER_CLI} pair --hub ${shellQuote(hubUrl)} --code ${shellQuote(code)}`;
	const run = /* @wc-ignore */ `docker run -d --name finderella-gateway --restart unless-stopped -v ${DOCKER_CONFIG_VOLUME} -v ${DOCKER_CACHE_VOLUME} -v /path/to/media:/media --entrypoint node ${GATEWAY_IMAGE} ${DOCKER_CLI} connect`;
	return { unix, windows, docker: { pair, run } };
}
