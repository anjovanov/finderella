import { count, desc, eq, sql } from 'drizzle-orm';
import type { Device } from '$lib/components/devices/types';
import { db } from '$lib/server/db';
import { gateway, mediaFile } from '$lib/server/db/schema';
import { registry } from './registry';
import { scanState } from './scan';

/** Every paired device with its libraries, file counts and live state (Admin → Devices, the setup wizard). */
export async function listDevices(): Promise<Device[]> {
	const [gateways, fileCounts] = await Promise.all([
		db.query.gateway.findMany({
			with: { libraries: true },
			orderBy: [desc(gateway.createdAt)]
		}),
		db
			.select({
				libraryId: mediaFile.libraryId,
				files: count(),
				bytes: sql<number>`coalesce(sum(${mediaFile.size}), 0)::bigint`.mapWith(Number)
			})
			.from(mediaFile)
			.where(eq(mediaFile.status, 'active'))
			.groupBy(mediaFile.libraryId)
	]);
	const counts = new Map(fileCounts.map((row) => [row.libraryId, row]));
	return gateways.map((a) => ({
		id: a.id,
		name: a.name,
		managed: a.managed,
		online: registry.isOnline(a.id),
		gatewayVersion: a.gatewayVersion,
		trickplay: a.capabilities?.trickplay ?? false,
		ffmpeg: a.capabilities?.ffmpeg ?? false,
		hwEncoder: a.capabilities?.hwEncoder ?? null,
		markers: a.capabilities?.markers ?? false,
		lastSeenAt: a.lastSeenAt?.toISOString() ?? null,
		createdAt: a.createdAt.toISOString(),
		libraries: a.libraries.map((lib) => ({
			id: lib.id,
			name: lib.name,
			rootPath: lib.rootPath,
			kind: lib.kind,
			lastScanAt: lib.lastScanAt?.toISOString() ?? null,
			files: counts.get(lib.id)?.files ?? 0,
			bytes: counts.get(lib.id)?.bytes ?? 0,
			scanState: scanState(lib.id)
		}))
	}));
}
