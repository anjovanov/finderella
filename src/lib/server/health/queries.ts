import { and, count, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm';
import {
	devicePath,
	needsReview,
	spareBytes,
	type CopyGroup,
	type DuplicatePair,
	type DuplicateSide,
	type HealthFile,
	type HealthIssue,
	type HealthPage,
	type HealthView,
	type MergedTitle,
	type UnidentifiedTitle
} from '$lib/data/library-health';
import {
	REMUX_AUDIO_CODECS,
	REMUX_AUDIO_ENCODERS,
	REMUX_VIDEO_CODECS,
	remuxPlan
} from '$lib/data/remux';
import { HD_MIN_HEIGHT, HD_MIN_WIDTH } from '$lib/playback-quality';
import { planDuplicates, type DuplicateTitle } from '$lib/server/catalog/merge';
import { median } from '$lib/server/catalog/merge-rules';
import { db } from '$lib/server/db';
import {
	episode,
	gateway,
	library,
	mediaFile,
	mediaSubtitle,
	movie,
	season,
	series,
	titleAlias
} from '$lib/server/db/schema';
import { registry } from '$lib/server/gateways/registry';
import { isTmdbConfigured } from '$lib/server/metadata/tmdb';
import { remuxEnabled } from '$lib/server/site-settings';
import { isDirectPlayable, rankFiles } from '$lib/server/streaming/compat';
import { getSubtitleProviderSettings, parseLanguageList } from '$lib/server/subtitles/settings';

/**
 * Read-only queries behind /admin/health. Only active files linked to a title
 * count, except for unidentified titles: one whose files are gone still shows
 * up for viewers, so it is listed too.
 */

export const HEALTH_PAGE_SIZE = 25;
/** Files listed per side of a duplicate pair; the rest are counted. */
const PAIR_FILES = 3;

const linked = or(isNotNull(mediaFile.movieId), isNotNull(mediaFile.episodeId))!;
const listed = and(eq(mediaFile.status, 'active'), linked)!;

function paginate(total: number, requested: number) {
	const pages = Math.max(1, Math.ceil(total / HEALTH_PAGE_SIZE));
	const page = Math.min(Math.max(1, requested), pages);
	return { total, page, perPage: HEALTH_PAGE_SIZE, offset: (page - 1) * HEALTH_PAGE_SIZE };
}

// ---------- files ----------

const fileColumns = {
	id: mediaFile.id,
	relPath: mediaFile.relPath,
	rootPath: library.rootPath,
	libraryName: library.name,
	gatewayId: mediaFile.gatewayId,
	deviceName: gateway.name,
	bytes: mediaFile.size,
	mtimeMs: mediaFile.mtimeMs,
	durationMs: mediaFile.durationMs,
	container: mediaFile.container,
	videoCodec: mediaFile.videoCodec,
	audioCodec: mediaFile.audioCodec,
	width: mediaFile.width,
	height: mediaFile.height
};

type FileRow = Omit<HealthFile, 'path' | 'online'> & {
	relPath: string;
	rootPath: string;
	gatewayId: string;
};

function toHealthFile(row: FileRow): HealthFile {
	return {
		id: row.id,
		path: devicePath(row.rootPath, row.relPath),
		deviceName: row.deviceName,
		online: registry.isOnline(row.gatewayId),
		libraryName: row.libraryName,
		bytes: row.bytes,
		mtimeMs: row.mtimeMs,
		durationMs: row.durationMs,
		container: row.container,
		videoCodec: row.videoCodec,
		audioCodec: row.audioCodec,
		width: row.width,
		height: row.height
	};
}

// ---------- extra copies ----------

interface RankedCopies {
	key: string;
	fileIds: string[];
	spareBytes: number;
}

/** Every movie / episode with several copies, most spare space first. */
async function multiCopyTitles(): Promise<RankedCopies[]> {
	const key = sql<string>`coalesce(${mediaFile.movieId}, ${mediaFile.episodeId})`;
	const several = db
		.select({ key })
		.from(mediaFile)
		.where(listed)
		.groupBy(key)
		.having(sql`count(*) > 1`);
	const rows = await db
		.select({
			key,
			id: mediaFile.id,
			gatewayId: mediaFile.gatewayId,
			bytes: mediaFile.size,
			mtimeMs: mediaFile.mtimeMs,
			container: mediaFile.container,
			videoCodec: mediaFile.videoCodec,
			audioCodec: mediaFile.audioCodec,
			height: mediaFile.height,
			bitrate: mediaFile.bitrate
		})
		.from(mediaFile)
		.where(and(listed, inArray(key, several)))
		.orderBy(mediaFile.id);
	const groups = Map.groupBy(rows, (row) => row.key);
	return [...groups]
		.map(([key, files]) => {
			// Playback ranks the copies on connected devices; offline ones come after.
			const ranked = [
				...rankFiles(files.filter((file) => registry.isOnline(file.gatewayId))),
				...rankFiles(files.filter((file) => !registry.isOnline(file.gatewayId)))
			];
			return { key, fileIds: ranked.map((file) => file.id), spareBytes: spareBytes(ranked) };
		})
		.toSorted((a, b) => b.spareBytes - a.spareBytes || a.key.localeCompare(b.key));
}

async function copyGroups(copies: RankedCopies[]): Promise<CopyGroup[]> {
	const ids = copies.flatMap((group) => group.fileIds);
	if (ids.length === 0) return [];
	const rows = await db
		.select({
			...fileColumns,
			movieTitle: movie.title,
			movieYear: movie.year,
			movieSlug: movie.slug,
			moviePoster: movie.posterUrl,
			episodeTitle: episode.title,
			episodeNumber: episode.number,
			episodeSlug: episode.slug,
			seasonNumber: season.number,
			seriesTitle: series.title,
			seriesYear: series.year,
			seriesSlug: series.slug,
			seriesPoster: series.posterUrl
		})
		.from(mediaFile)
		.innerJoin(library, eq(library.id, mediaFile.libraryId))
		.innerJoin(gateway, eq(gateway.id, mediaFile.gatewayId))
		.leftJoin(movie, eq(movie.id, mediaFile.movieId))
		.leftJoin(episode, eq(episode.id, mediaFile.episodeId))
		.leftJoin(season, eq(season.id, episode.seasonId))
		.leftJoin(series, eq(series.id, episode.seriesId))
		.where(inArray(mediaFile.id, ids));
	const byId = new Map(rows.map((row) => [row.id, row]));
	return copies.flatMap((group) => {
		const files = group.fileIds.flatMap((id) => byId.get(id) ?? []);
		const row = files.at(0);
		if (!row) return [];
		return {
			id: group.key,
			title:
				row.movieTitle !== null
					? {
							kind: 'movie' as const,
							title: row.movieTitle,
							seriesTitle: null,
							seasonNumber: null,
							episodeNumber: null,
							year: row.movieYear,
							slug: row.movieSlug,
							episodeSlug: null,
							posterUrl: row.moviePoster
						}
					: {
							kind: 'episode' as const,
							title: row.episodeTitle ?? '',
							seriesTitle: row.seriesTitle,
							seasonNumber: row.seasonNumber,
							episodeNumber: row.episodeNumber,
							year: row.seriesYear,
							slug: row.seriesSlug,
							episodeSlug: row.episodeSlug,
							posterUrl: row.seriesPoster
						},
			files: files.map(toHealthFile),
			spareBytes: group.spareBytes
		};
	});
}

// ---------- duplicate titles ----------

/** Pairs of titles with one TMDB id that are still two: to review, about to merge, kept separate. */
async function duplicatePairs(): Promise<DuplicatePair[]> {
	const plans = await planDuplicates();
	const pairs = (['movie', 'series'] as const).flatMap((kind) => [
		...plans[kind].reviews.map((pair) => ({ kind, ...pair })),
		...plans[kind].merges.map((pair) => ({ kind, ...pair, reason: 'pending' as const })),
		...plans[kind].separated.map((pair) => ({ kind, ...pair, reason: 'separated' as const }))
	]);
	if (pairs.length === 0) return [];
	const titleIds = [...new Set(pairs.flatMap((pair) => [pair.keep.id, pair.drop.id]))];
	const titleId = sql<string>`coalesce(${mediaFile.movieId}, ${episode.seriesId})`;
	const rows = await db
		.select({
			titleId,
			id: mediaFile.id,
			relPath: mediaFile.relPath,
			rootPath: library.rootPath,
			deviceName: gateway.name,
			durationMs: mediaFile.durationMs
		})
		.from(mediaFile)
		.innerJoin(library, eq(library.id, mediaFile.libraryId))
		.innerJoin(gateway, eq(gateway.id, mediaFile.gatewayId))
		.leftJoin(episode, eq(episode.id, mediaFile.episodeId))
		.where(or(inArray(mediaFile.movieId, titleIds), inArray(episode.seriesId, titleIds)))
		.orderBy(mediaFile.relPath);
	const files = Map.groupBy(rows, (row) => row.titleId);
	const side = (title: DuplicateTitle): DuplicateSide => {
		const own = files.get(title.id) ?? [];
		const runtimes = own.flatMap((file) => file.durationMs ?? []);
		return {
			id: title.id,
			files: own.slice(0, PAIR_FILES).map((file) => ({
				id: file.id,
				path: devicePath(file.rootPath, file.relPath),
				deviceName: file.deviceName
			})),
			fileCount: own.length,
			runtimeMs: runtimes.length ? median(runtimes) : null
		};
	};
	return pairs.map(({ kind, keep, drop, reason }) => ({
		kind,
		title: keep.title,
		year: keep.year,
		slug: keep.slug,
		posterUrl: keep.posterUrl,
		reason,
		keep: side(keep),
		drop: side(drop)
	}));
}

async function mergedTitles(requestedPage: number): Promise<HealthPage<MergedTitle>> {
	const [{ n }] = await db.select({ n: count() }).from(titleAlias);
	const { offset, ...page } = paginate(n, requestedPage);
	const rows = await db
		.select({
			id: titleAlias.id,
			kind: titleAlias.kind,
			oldSlug: titleAlias.slug,
			automatic: titleAlias.automatic,
			at: titleAlias.createdAt,
			title: sql<string>`coalesce(${movie.title}, ${series.title})`,
			year: sql<number>`coalesce(${movie.year}, ${series.year})`,
			slug: sql<string>`coalesce(${movie.slug}, ${series.slug})`,
			posterUrl: sql<string | null>`coalesce(${movie.posterUrl}, ${series.posterUrl})`
		})
		.from(titleAlias)
		.leftJoin(movie, eq(movie.id, titleAlias.movieId))
		.leftJoin(series, eq(series.id, titleAlias.seriesId))
		.orderBy(desc(titleAlias.createdAt), titleAlias.id)
		.limit(page.perPage)
		.offset(offset);
	return { ...page, rows: rows.map((row) => ({ ...row, at: row.at.toISOString() })) };
}

// ---------- unidentified titles ----------

const unidentified = or(
	and(isNotNull(movie.id), isNull(movie.tmdbId)),
	and(isNotNull(series.id), isNull(series.tmdbId))
)!;

/** One row per title without a TMDB id, as a subquery to count or page through. */
function unidentifiedRows() {
	return db
		.select({
			// Not aliased `id`: an outer query joins tables that have one, and drizzle doesn't qualify it.
			id: sql<string>`coalesce(${movie.id}, ${series.id})`.as('title_id'),
			isMovie: sql<boolean>`${movie.id} is not null`.as('is_movie'),
			title: sql<string>`coalesce(${movie.title}, ${series.title})`.as('title'),
			year: sql<number>`coalesce(${movie.year}, ${series.year})`.as('year'),
			slug: sql<string>`coalesce(${movie.slug}, ${series.slug})`.as('slug'),
			posterUrl: sql<string | null>`coalesce(${movie.posterUrl}, ${series.posterUrl})`.as(
				'poster_url'
			),
			searched:
				sql<boolean>`coalesce(${movie.metadataUpdatedAt}, ${series.metadataUpdatedAt}) is not null`.as(
					'searched'
				),
			gone: sql<boolean>`bool_and(${mediaFile.status} = 'missing')`.as('gone'),
			fileCount: sql<number>`count(*)`.mapWith(Number).as('file_count'),
			// A file that is still there, if any.
			fileId:
				sql<string>`(array_agg(${mediaFile.id} order by ${mediaFile.status}, ${mediaFile.relPath}))[1]`.as(
					'file_id'
				)
		})
		.from(mediaFile)
		.leftJoin(movie, eq(movie.id, mediaFile.movieId))
		.leftJoin(episode, eq(episode.id, mediaFile.episodeId))
		.leftJoin(series, eq(series.id, episode.seriesId))
		.where(and(linked, unidentified))
		.groupBy(movie.id, series.id)
		.as('unidentified');
}

async function countUnidentified(): Promise<number> {
	const [{ n }] = await db.select({ n: count() }).from(unidentifiedRows());
	return n;
}

/** By title, so two copies of one title TMDB doesn't know end up next to each other. */
async function unidentifiedTitles(
	total: number,
	requestedPage: number
): Promise<HealthPage<UnidentifiedTitle>> {
	const { offset, ...page } = paginate(total, requestedPage);
	const titles = unidentifiedRows();
	const rows = await db
		.select({
			id: titles.id,
			isMovie: titles.isMovie,
			title: titles.title,
			year: titles.year,
			slug: titles.slug,
			posterUrl: titles.posterUrl,
			searched: titles.searched,
			gone: titles.gone,
			fileCount: titles.fileCount,
			relPath: mediaFile.relPath,
			rootPath: library.rootPath,
			deviceName: gateway.name
		})
		.from(titles)
		.innerJoin(mediaFile, eq(mediaFile.id, titles.fileId))
		.innerJoin(library, eq(library.id, mediaFile.libraryId))
		.innerJoin(gateway, eq(gateway.id, mediaFile.gatewayId))
		.orderBy(sql`lower(${titles.title})`, titles.year, titles.id)
		.limit(page.perPage)
		.offset(offset);
	return {
		...page,
		rows: rows.map(({ isMovie, searched, gone, relPath, rootPath, ...row }) => ({
			...row,
			kind: isMovie ? ('movie' as const) : ('series' as const),
			reason: gone
				? ('gone' as const)
				: searched
					? ('no-match' as const)
					: ('not-searched' as const),
			path: devicePath(rootPath, relPath)
		}))
	};
}

// ---------- problem files ----------

/** Files of every title (movie / episode) whose copies, taken together, satisfy `having`. */
function filesOfTitles(having: SQL): SQL {
	return sql`${mediaFile.id} in (
		select unnest(array_agg(${mediaFile.id})) from ${mediaFile}
		where ${listed} group by ${mediaFile.movieId}, ${mediaFile.episodeId} having ${having}
	)`;
}

/** Titles without any copy of at least 720p; unknown sizes (no ffprobe) aren't reported. */
function lowResolution(): SQL {
	return filesOfTitles(
		sql`max(${mediaFile.width}) < ${HD_MIN_WIDTH} and max(${mediaFile.height}) < ${HD_MIN_HEIGHT}`
	);
}

/** The most capable browser there could be: what it can't play, none can. */
const BEST_BROWSER = {
	video: [...REMUX_VIDEO_CODECS],
	audio: [...REMUX_AUDIO_CODECS],
	encode: [...REMUX_AUDIO_ENCODERS],
	surround: [...REMUX_AUDIO_ENCODERS]
};

/**
 * Titles without any copy a browser plays directly or remuxes: every play
 * costs a transcode. Decided per container/codec combination with playback's
 * own rules; null = the library has no such file.
 */
async function alwaysTranscoded(): Promise<SQL | null> {
	const [formats, remux] = await Promise.all([
		db
			.selectDistinct({
				container: mediaFile.container,
				videoCodec: mediaFile.videoCodec,
				audioCodec: mediaFile.audioCodec
			})
			.from(mediaFile)
			// Files scanned without ffprobe have no codec to judge.
			.where(and(listed, isNotNull(mediaFile.videoCodec))),
		remuxEnabled()
	]);
	const heavy = formats.filter((format) => {
		if (isDirectPlayable(format)) return false;
		const audio = format.audioCodec ? { codec: format.audioCodec, channels: null } : null;
		return !remuxPlan(format, audio, remux ? BEST_BROWSER : null);
	});
	if (heavy.length === 0) return null;
	const isHeavy = or(
		...heavy.map(
			(format) =>
				sql`(${mediaFile.container} = ${format.container} and ${mediaFile.videoCodec} = ${format.videoCodec}
					and ${mediaFile.audioCodec} is not distinct from ${format.audioCodec})`
		)
	)!;
	return filesOfTitles(sql`bool_and(coalesce(${isHeavy}, false))`);
}

/** The wanted languages (`/admin/subtitles`) this row's file has no track in, as a text array. */
function missingLanguages(languages: string[]): SQL {
	return sql`array(
		select wanted.language from jsonb_array_elements_text(${JSON.stringify(languages)}::jsonb) as wanted(language)
		where not exists (
			select 1 from ${mediaSubtitle}
			where ${mediaSubtitle.mediaFileId} = ${mediaFile.id} and ${mediaSubtitle.language} = wanted.language
		)
	)`;
}

/**
 * Best copies lacking a wanted subtitle language. "Best" as in the bulk
 * download (`candidateFiles` in subtitles/bulk): that is the file it would
 * download for, so the two agree on what is missing.
 */
function missingSubtitles(languages: string[]): SQL | null {
	if (languages.length === 0) return null;
	const best = db
		.selectDistinctOn([mediaFile.movieId, mediaFile.episodeId], { id: mediaFile.id })
		.from(mediaFile)
		.where(listed)
		.orderBy(
			mediaFile.movieId,
			mediaFile.episodeId,
			desc(mediaFile.height),
			desc(mediaFile.bitrate)
		);
	return and(inArray(mediaFile.id, best), sql`cardinality(${missingLanguages(languages)}) > 0`)!;
}

const titleOf = {
	movieId: mediaFile.movieId,
	seriesId: episode.seriesId
};

/** How many movies and shows have files matching `filter`. */
async function countIssues(filter: SQL | null): Promise<number> {
	if (!filter) return 0;
	const titles = db
		.select(titleOf)
		.from(mediaFile)
		.leftJoin(episode, eq(episode.id, mediaFile.episodeId))
		.where(and(listed, filter))
		.groupBy(titleOf.movieId, titleOf.seriesId)
		.as('titles');
	const [{ n }] = await db.select({ n: count() }).from(titles);
	return n;
}

async function issues(
	filter: SQL | null,
	total: number,
	requestedPage: number,
	languages: string[] = []
): Promise<HealthPage<HealthIssue>> {
	const { offset, ...page } = paginate(total, requestedPage);
	if (!filter || total === 0) return { ...page, rows: [] };
	const title = sql<string>`coalesce(${movie.title}, ${series.title})`;
	const rows = await db
		.select({
			...titleOf,
			title,
			year: sql<number>`coalesce(${movie.year}, ${series.year})`,
			slug: sql<string>`coalesce(${movie.slug}, ${series.slug})`,
			posterUrl: sql<string | null>`coalesce(${movie.posterUrl}, ${series.posterUrl})`,
			episodes: sql<number>`count(distinct ${mediaFile.episodeId})`.mapWith(Number),
			bytes: sql<number>`sum(${mediaFile.size})::bigint`.mapWith(Number),
			devices: sql<string[]>`array_agg(distinct ${gateway.name})`,
			resolutions: sql<
				{ width: number | null; height: number | null }[]
			>`jsonb_agg(distinct jsonb_build_object('width', ${mediaFile.width}, 'height', ${mediaFile.height}))`,
			formats: sql<
				HealthIssue['formats']
			>`jsonb_agg(distinct jsonb_build_object('container', lower(${mediaFile.container}), 'video', ${mediaFile.videoCodec}, 'audio', ${mediaFile.audioCodec}))`,
			languages: sql<string[][]>`jsonb_agg(distinct to_jsonb(${missingLanguages(languages)}))`
		})
		.from(mediaFile)
		.innerJoin(gateway, eq(gateway.id, mediaFile.gatewayId))
		.leftJoin(movie, eq(movie.id, mediaFile.movieId))
		.leftJoin(episode, eq(episode.id, mediaFile.episodeId))
		.leftJoin(series, eq(series.id, episode.seriesId))
		.where(and(listed, filter))
		.groupBy(titleOf.movieId, titleOf.seriesId, movie.id, series.id)
		.orderBy(sql`lower(${title})`, sql`coalesce(${movie.id}, ${series.id})`)
		.limit(page.perPage)
		.offset(offset);
	return {
		...page,
		rows: rows.map(({ movieId, seriesId, ...row }) => ({
			...row,
			id: (movieId ?? seriesId)!,
			kind: movieId ? ('movie' as const) : ('series' as const),
			resolutions: row.resolutions.flatMap(({ width, height }) =>
				width && height ? [{ width, height }] : []
			),
			languages: languages.filter((code) => row.languages.some((missing) => missing.includes(code)))
		}))
	};
}

// ---------- the page ----------

export interface LibraryHealth {
	counts: {
		/** Pairs an admin has to decide on. */
		review: number;
		/** Movies and episodes with more than one file. */
		copies: number;
		spareBytes: number;
		unidentified: number;
		resolution: number;
		transcoding: number;
		subtitles: number;
	};
	/** Languages the subtitles view checks (none set = nothing to report). */
	languages: string[];
	duplicates: {
		pairs: DuplicatePair[];
		copies: HealthPage<CopyGroup>;
		merged: HealthPage<MergedTitle>;
	} | null;
	/** Without a TMDB key nothing can be identified. */
	tmdbConfigured: boolean;
	unidentified: HealthPage<UnidentifiedTitle> | null;
	/** Rows of the open problem view; null on the other two. */
	issues: HealthPage<HealthIssue> | null;
}

/** Counts for every view, rows only for the open one. */
export async function libraryHealth(
	view: HealthView,
	pages: { page: number; merged: number }
): Promise<LibraryHealth> {
	const languages = parseLanguageList((await getSubtitleProviderSettings()).languages);
	const filters = {
		resolution: lowResolution(),
		transcoding: await alwaysTranscoded(),
		subtitles: missingSubtitles(languages)
	};
	const [pairs, copies, unidentifiedCount, tmdbConfigured, resolution, transcoding, subtitles] =
		await Promise.all([
			duplicatePairs(),
			multiCopyTitles(),
			countUnidentified(),
			isTmdbConfigured(),
			countIssues(filters.resolution),
			countIssues(filters.transcoding),
			countIssues(filters.subtitles)
		]);
	const counts = {
		review: pairs.filter((pair) => needsReview(pair.reason)).length,
		copies: copies.length,
		spareBytes: copies.reduce((sum, group) => sum + group.spareBytes, 0),
		unidentified: unidentifiedCount,
		resolution,
		transcoding,
		subtitles
	};
	const base = { counts, languages, tmdbConfigured };
	const closed = { duplicates: null, unidentified: null, issues: null };
	if (view === 'unidentified') {
		const rows = await unidentifiedTitles(unidentifiedCount, pages.page);
		return { ...base, ...closed, unidentified: rows };
	}
	if (view !== 'duplicates') {
		const rows = await issues(filters[view], counts[view], pages.page, languages);
		return { ...base, ...closed, issues: rows };
	}
	const { offset, ...page } = paginate(copies.length, pages.page);
	const [groups, merged] = await Promise.all([
		copyGroups(copies.slice(offset, offset + page.perPage)),
		mergedTitles(pages.merged)
	]);
	return {
		...base,
		...closed,
		duplicates: { pairs, copies: { ...page, rows: groups }, merged }
	};
}
