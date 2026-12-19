/**
 * How this hub is reached: on a home network at any local address
 * (`FINDERELLA_ACCESS=home`), or at one fixed address (`ORIGIN`). The rules are
 * in `server/access.js`, shared with the production server and the pre-boot
 * setup; this module reads the configuration for the app.
 */
import { existsSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { env } from '$env/dynamic/private';
import type { AccessSummary } from '$lib/data/setup';
import {
	accessConfig,
	DEFAULT_PORT,
	homeAddresses,
	homeAuthOptions,
	lanInterfaces,
	type AccessConfig
} from '../../../server/access.js';

export function hubAccess(): AccessConfig {
	return accessConfig(env);
}

/**
 * The `.local` name the production server is announcing right now, if any
 * (`server/index.js` puts the reader on `globalThis`, like the WebSocket
 * bridges). Nothing announces one under the dev server.
 */
function announcedName(): string | null {
	const read = (globalThis as Record<string, unknown>).__finderellaLocalName;
	const name: unknown = typeof read === 'function' ? read() : null;
	return typeof name === 'string' ? name : null;
}

/** What the setup wizard shows about the hub's address; `url` is the request's. */
export function accessSummary(url: URL): AccessSummary {
	const access = hubAccess();
	if (access.mode === 'fixed') return access;
	return {
		mode: 'home',
		home: homeAddresses({
			name: announcedName(),
			port: url.port,
			interfaces: networkInterfaces(),
			requestHost: url.host,
			container: existsSync('/.dockerenv')
		})
	};
}

/**
 * Better Auth's `baseURL` and `trustedOrigins` on a home network, for the
 * addresses this machine has right now.
 */
export function homeAuth(name: string) {
	return homeAuthOptions({
		name,
		addresses: lanInterfaces(networkInterfaces()).map((iface) => iface.address),
		port: env.PORT || DEFAULT_PORT
	});
}
