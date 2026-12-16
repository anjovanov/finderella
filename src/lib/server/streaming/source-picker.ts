import { and, eq } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { library, mediaFile } from '$lib/server/db/schema';
import { findEpisode, findMovie } from '$lib/server/catalog/lookup';
import { registry } from '$lib/server/gateways/registry';
import { isDirectPlayable, rankFiles, type MediaFileRow } from './compat';

export interface PlayableSource {
	file: MediaFileRow;
	rootPath: string;
	gatewayId: string;
	directPlayable: boolean;
}

/** Why no source could be picked: the title has no file at all, or none of its devices is connected. */
export type SourceLookup =
	{ source: PlayableSource; reason?: undefined } | { source: null; reason: 'no-files' | 'offline' };

const NO_FILES: SourceLookup = { source: null, reason: 'no-files' };

async function pickFrom(files: MediaFileRow[]): Promise<SourceLookup> {
	if (files.length === 0) return NO_FILES;
	const online = files.filter((f) => registry.isOnline(f.gatewayId));
	if (online.length === 0) return { source: null, reason: 'offline' };
	const file = rankFiles(online)[0];
	const lib = await db.query.library.findFirst({ where: eq(library.id, file.libraryId) });
	if (!lib) return NO_FILES;
	return {
		source: {
			file,
			rootPath: lib.rootPath,
			gatewayId: file.gatewayId,
			directPlayable: isDirectPlayable(file)
		}
	};
}

/** Best online source for a movie slug. */
export async function pickMovieSource(slug: string): Promise<SourceLookup> {
	const row = await findMovie(slug);
	if (!row) return NO_FILES;
	const files = await db.query.mediaFile.findMany({
		where: and(eq(mediaFile.movieId, row.id), eq(mediaFile.status, 'active'))
	});
	return pickFrom(files);
}

/** Best online source for an episode (by series slug + episode slug). */
export async function pickEpisodeSource(
	seriesSlug: string,
	episodeSlug: string
): Promise<SourceLookup> {
	const episodeRow = await findEpisode(seriesSlug, episodeSlug);
	if (!episodeRow) return NO_FILES;
	const files = await db.query.mediaFile.findMany({
		where: and(eq(mediaFile.episodeId, episodeRow.id), eq(mediaFile.status, 'active'))
	});
	return pickFrom(files);
}
