import { stat } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import type { LibraryKind } from '@finderella/protocol';
import {
	isAbsoluteLibraryPath,
	libraryNameFromPath,
	type AddLibraryError
} from '$lib/data/library-path';
import { db } from '$lib/server/db';
import { gateway, library } from '$lib/server/db/schema';
import { recordDeviceEvent } from './events';
import { requestScan } from './scan';
import { syncWatchedLibraries } from './watch';

export type AddLibraryResult =
	{ ok: true; libraryId: string } | { ok: false; reason: AddLibraryError };

/**
 * Add a folder on a device as a library and start its first scan (Admin →
 * Devices and the setup wizard). An offline device keeps the library; it is
 * scanned when the device reconnects.
 */
export async function addLibrary(input: {
	gatewayId: string;
	rootPath: string;
	kind: LibraryKind;
	/** Blank = the folder's own name. */
	name?: string;
	actorUserId: string;
}): Promise<AddLibraryResult> {
	const rootPath = input.rootPath.trim();
	if (!isAbsoluteLibraryPath(rootPath)) return { ok: false, reason: 'relative' };
	const device = await db.query.gateway.findFirst({
		columns: { id: true, managed: true },
		where: eq(gateway.id, input.gatewayId)
	});
	if (!device) return { ok: false, reason: 'no-device' };
	// The hub's own gateway reads the hub's disk, so a typo can be caught here
	// instead of showing up as an empty scan.
	if (device.managed) {
		const info = await stat(rootPath).catch(() => null);
		if (!info?.isDirectory()) return { ok: false, reason: 'no-folder' };
	}
	const [lib] = await db
		.insert(library)
		.values({
			gatewayId: device.id,
			rootPath,
			name: input.name?.trim() || libraryNameFromPath(rootPath),
			kind: input.kind
		})
		.onConflictDoNothing({ target: [library.gatewayId, library.rootPath] })
		.returning();
	if (!lib) return { ok: false, reason: 'duplicate' };
	await recordDeviceEvent({
		type: 'library.added',
		actorUserId: input.actorUserId,
		libraryId: lib.id,
		detail: { rootPath: lib.rootPath, kind: lib.kind }
	});
	requestScan(lib, 'library-added', { actorUserId: input.actorUserId });
	await syncWatchedLibraries(lib.gatewayId);
	return { ok: true, libraryId: lib.id };
}
