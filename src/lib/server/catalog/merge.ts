import { and, asc, eq, inArray, isNotNull, notExists, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { db, type Executor } from '$lib/server/db';
import {
	episode,
	mediaFile,
	movie,
	playHistory,
	season,
	series,
	titleAlias,
	titleSeparation,
	watchlist,
	watchProgress
} from '$lib/server/db/schema';
import { log } from '$lib/server/log';
import { sessionManager } from '$lib/server/streaming/session-manager';
import { invalidateCatalogCaches } from './caches';
import type { TitleKind } from './lookup';
import {
	planMerges,
	reviewMovies,
	reviewSeries,
	separationKey,
	type MergePlan,
	type MovieFacts,
	type SeriesFacts
} from './merge-rules';
import { moveEpisodeSlug, movieSlug, parseEpisodePath, slugify } from './parse';
import { resolveEpisodeId, resolveMovieId, resolveSeasonId, resolveSeries } from './resolve';

/**
 * One title per movie / show, whatever its files are called. Ingest files
 * titles by filename, so "Alien.mkv" and "Alien (1979).mkv" start as two;
 * TMDB then gives both the same id, and this merges them: files, watch
 * progress, watchlist and history move to the title that was added first, and
 * the other's slug stays as a `title_alias`.
 *
 * Every table that references a movie, series, season or episode has to be
 * handled in `mergeMovies` / `mergeSeries` (and in `splitTitle`): what isn't
 * moved is deleted with the dropped title.
 */

export interface DuplicateTitle {
	id: string;
	slug: string;
	title: string;
	year: number;
	posterUrl: string | null;
}

type MovieDuplicate = DuplicateTitle & MovieFacts;
type SeriesDuplicate = DuplicateTitle & SeriesFacts;

/** Rows grouped by their TMDB id (each group keeps the query's order). */
function byTmdbId<T extends { tmdbId: number | null }>(rows: T[]): T[][] {
	const groups = new Map<number, T[]>();
	for (const row of rows) {
		if (row.tmdbId === null) continue;
		const group = groups.get(row.tmdbId);
		if (group) group.push(row);
		else groups.set(row.tmdbId, [row]);
	}
	return [...groups.values()].filter((group) => group.length > 1);
}

async function separations(kind: TitleKind): Promise<Set<string>> {
	const rows = await db.select().from(titleSeparation).where(eq(titleSeparation.kind, kind));
	return new Set(rows.map((row) => separationKey(row.slugA, row.slugB)));
}

function combine<T>(plans: MergePlan<T>[]): MergePlan<T> {
	return {
		merges: plans.flatMap((plan) => plan.merges),
		reviews: plans.flatMap((plan) => plan.reviews),
		separated: plans.flatMap((plan) => plan.separated)
	};
}

async function planMovies(): Promise<MergePlan<MovieDuplicate>> {
	const shared = db
		.select({ tmdbId: movie.tmdbId })
		.from(movie)
		.where(isNotNull(movie.tmdbId))
		.groupBy(movie.tmdbId)
		.having(sql`count(*) > 1`);
	const rows = await db
		.select({
			id: movie.id,
			slug: movie.slug,
			title: movie.title,
			year: movie.year,
			posterUrl: movie.posterUrl,
			tmdbId: movie.tmdbId
		})
		.from(movie)
		.where(inArray(movie.tmdbId, shared))
		.orderBy(asc(movie.addedAt), asc(movie.slug));
	if (rows.length === 0) return combine<never>([]);
	const files = await db
		.select({ titleId: mediaFile.movieId, durationMs: mediaFile.durationMs })
		.from(mediaFile)
		.where(
			inArray(
				mediaFile.movieId,
				rows.map((row) => row.id)
			)
		);
	const durations = new Map<string, number[]>();
	for (const file of files) {
		const list = durations.get(file.titleId!) ?? [];
		if (file.durationMs) list.push(file.durationMs);
		durations.set(file.titleId!, list);
	}
	// A title without any file is about to be pruned; it isn't a duplicate to resolve.
	const titles = rows.flatMap((row) => {
		const durationsMs = durations.get(row.id);
		return durationsMs ? [{ ...row, durationsMs }] : [];
	});
	const separated = await separations('movie');
	return combine(byTmdbId(titles).map((group) => planMerges(group, reviewMovies, separated)));
}

async function planSeries(): Promise<MergePlan<SeriesDuplicate>> {
	const shared = db
		.select({ tmdbId: series.tmdbId })
		.from(series)
		.where(isNotNull(series.tmdbId))
		.groupBy(series.tmdbId)
		.having(sql`count(*) > 1`);
	const rows = await db
		.select({
			id: series.id,
			slug: series.slug,
			title: series.title,
			year: series.year,
			posterUrl: series.posterUrl,
			tmdbId: series.tmdbId
		})
		.from(series)
		.where(inArray(series.tmdbId, shared))
		.orderBy(asc(series.addedAt), asc(series.slug));
	if (rows.length === 0) return combine<never>([]);
	const files = await db
		.select({
			titleId: episode.seriesId,
			season: season.number,
			episode: episode.number,
			durationMs: sql<number | null>`max(${mediaFile.durationMs})`.mapWith(Number)
		})
		.from(mediaFile)
		.innerJoin(episode, eq(episode.id, mediaFile.episodeId))
		.innerJoin(season, eq(season.id, episode.seasonId))
		.where(
			inArray(
				episode.seriesId,
				rows.map((row) => row.id)
			)
		)
		.groupBy(episode.seriesId, season.number, episode.number);
	const runtimes = new Map<string, Map<string, number>>();
	for (const file of files) {
		const episodes = runtimes.get(file.titleId) ?? new Map<string, number>();
		if (file.durationMs) episodes.set(`s${file.season}e${file.episode}`, file.durationMs);
		runtimes.set(file.titleId, episodes);
	}
	const titles = rows.flatMap((row) => {
		const episodesMs = runtimes.get(row.id);
		return episodesMs ? [{ ...row, episodesMs }] : [];
	});
	const separated = await separations('series');
	return combine(byTmdbId(titles).map((group) => planMerges(group, reviewSeries, separated)));
}

/** Titles with the same TMDB id, sorted into safe merges and pairs an admin has to look at. */
export async function planDuplicates(): Promise<Record<TitleKind, MergePlan<DuplicateTitle>>> {
	const [movies, shows] = await Promise.all([planMovies(), planSeries()]);
	return { movie: movies, series: shows };
}

/** Is someone watching this title right now? Its slug is in their player (and their watch party). */
async function isPlaying(kind: TitleKind, id: string): Promise<boolean> {
	const files = sessionManager.list().map((s) => s.source.file);
	if (kind === 'movie') return files.some((file) => file.movieId === id);
	const episodeIds = files.flatMap((file) => file.episodeId ?? []);
	if (episodeIds.length === 0) return false;
	const row = await db.query.episode.findFirst({
		columns: { id: true },
		where: and(eq(episode.seriesId, id), inArray(episode.id, episodeIds))
	});
	return row !== undefined;
}

/** `gone`: a title no longer exists, or the two don't share a TMDB id (a stale page). */
export type MergeResult = { ok: true } | { ok: false; reason: 'gone' | 'playing' };

/**
 * Merge title `dropId` into `keepId`. All or nothing; refused while the
 * dropped title is being played.
 */
export async function mergeTitles(
	kind: TitleKind,
	keepId: string,
	dropId: string,
	opts: { automatic: boolean }
): Promise<MergeResult> {
	if (keepId === dropId) return { ok: false, reason: 'gone' };
	if (await isPlaying(kind, dropId)) return { ok: false, reason: 'playing' };
	const merged = await db.transaction(async (tx) => {
		const table = kind === 'movie' ? movie : series;
		// Locked in id order (two merges can't deadlock). The lock also blocks new
		// rows pointing at either title until this commits.
		const rows = await tx
			.select({ id: table.id, slug: table.slug, tmdbId: table.tmdbId })
			.from(table)
			.where(inArray(table.id, [keepId, dropId]))
			.orderBy(asc(table.id))
			.for('update');
		const keep = rows.find((row) => row.id === keepId);
		const drop = rows.find((row) => row.id === dropId);
		if (!keep || !drop || keep.tmdbId === null || keep.tmdbId !== drop.tmdbId) return null;

		if (kind === 'movie') await mergeMovies(tx, keep.id, drop.id);
		else await mergeSeries(tx, keep, drop.id);

		const target = kind === 'movie' ? { movieId: keep.id } : { seriesId: keep.id };
		const idColumn = kind === 'movie' ? titleAlias.movieId : titleAlias.seriesId;
		await tx.update(titleAlias).set(target).where(eq(idColumn, drop.id));
		await tx
			.insert(titleAlias)
			.values({ kind, slug: drop.slug, automatic: opts.automatic, ...target })
			.onConflictDoUpdate({
				target: [titleAlias.kind, titleAlias.slug],
				set: { automatic: opts.automatic, createdAt: new Date(), ...target }
			});
		await inheritSeparations(tx, kind, keep.slug, drop.slug);
		await tx.delete(table).where(eq(table.id, drop.id));
		return { keep: keep.slug, drop: drop.slug };
	});
	if (!merged) return { ok: false, reason: 'gone' };
	log.info({ kind, ...merged, automatic: opts.automatic }, 'merged duplicate title');
	invalidateCatalogCaches();
	return { ok: true };
}

/** What was kept separate from the dropped title stays separate from the one it went into. */
async function inheritSeparations(
	tx: Executor,
	kind: TitleKind,
	keepSlug: string,
	dropSlug: string
): Promise<void> {
	const rows = await tx
		.select()
		.from(titleSeparation)
		.where(
			and(
				eq(titleSeparation.kind, kind),
				or(eq(titleSeparation.slugA, dropSlug), eq(titleSeparation.slugB, dropSlug))
			)
		);
	const others = rows
		.map((row) => (row.slugA === dropSlug ? row.slugB : row.slugA))
		.filter((slug) => slug !== keepSlug);
	for (const other of others) await separate(tx, kind, keepSlug, other);
}

async function separate(tx: Executor, kind: TitleKind, a: string, b: string): Promise<void> {
	const [slugA, slugB] = [a, b].toSorted();
	await tx.insert(titleSeparation).values({ kind, slugA, slugB }).onConflictDoNothing();
}

/**
 * Where a profile has progress on both, drop the older row (its unique index
 * allows one per movie / episode), then point the rest at `keepId`.
 */
async function mergeProgress(
	tx: Executor,
	column: 'movieId' | 'episodeId',
	keepId: string,
	dropId: string
): Promise<void> {
	const other = alias(watchProgress, 'other');
	const pair = [keepId, dropId];
	await tx.delete(watchProgress).where(
		and(
			inArray(watchProgress[column], pair),
			inArray(
				watchProgress.id,
				tx
					.select({ id: watchProgress.id })
					.from(watchProgress)
					.innerJoin(other, eq(other.profileId, watchProgress.profileId))
					.where(
						and(
							inArray(watchProgress[column], pair),
							inArray(other[column], pair),
							// The id settles equal timestamps, so exactly one row survives.
							sql`(${watchProgress.updatedAt}, ${watchProgress.id}) < (${other.updatedAt}, ${other.id})`
						)
					)
			)
		)
	);
	await tx
		.update(watchProgress)
		.set({ [column]: keepId })
		.where(eq(watchProgress[column], dropId));
}

async function mergeWatchlist(
	tx: Executor,
	column: 'movieId' | 'seriesId',
	keepId: string,
	dropId: string
): Promise<void> {
	const saved = tx
		.select({ profileId: watchlist.profileId })
		.from(watchlist)
		.where(eq(watchlist[column], keepId));
	await tx
		.delete(watchlist)
		.where(and(eq(watchlist[column], dropId), inArray(watchlist.profileId, saved)));
	await tx
		.update(watchlist)
		.set({ [column]: keepId })
		.where(eq(watchlist[column], dropId));
}

async function mergeMovies(tx: Executor, keepId: string, dropId: string): Promise<void> {
	await tx.update(mediaFile).set({ movieId: keepId }).where(eq(mediaFile.movieId, dropId));
	await tx.update(playHistory).set({ movieId: keepId }).where(eq(playHistory.movieId, dropId));
	await mergeProgress(tx, 'movieId', keepId, dropId);
	await mergeWatchlist(tx, 'movieId', keepId, dropId);
}

async function mergeSeries(
	tx: Executor,
	keep: { id: string; slug: string },
	dropId: string
): Promise<void> {
	const seasonsOf = (seriesId: string) =>
		tx.query.season.findMany({ where: eq(season.seriesId, seriesId), with: { episodes: true } });
	const [kept, dropped] = [await seasonsOf(keep.id), await seasonsOf(dropId)];
	for (const from of dropped) {
		const into = kept.find((s) => s.number === from.number);
		if (!into) await tx.update(season).set({ seriesId: keep.id }).where(eq(season.id, from.id));
		for (const ep of from.episodes) {
			const twin = into?.episodes.find((e) => e.number === ep.number);
			if (twin) {
				await tx
					.update(mediaFile)
					.set({ episodeId: twin.id })
					.where(eq(mediaFile.episodeId, ep.id));
				await tx
					.update(playHistory)
					.set({ episodeId: twin.id })
					.where(eq(playHistory.episodeId, ep.id));
				await mergeProgress(tx, 'episodeId', twin.id, ep.id);
			} else {
				await tx
					.update(episode)
					.set({
						seriesId: keep.id,
						seasonId: into?.id ?? from.id,
						slug: moveEpisodeSlug(ep.slug, keep.slug)
					})
					.where(eq(episode.id, ep.id));
			}
		}
	}
	// Both tables carry the series next to the episode.
	await tx
		.update(watchProgress)
		.set({ seriesId: keep.id })
		.where(eq(watchProgress.seriesId, dropId));
	await tx.update(playHistory).set({ seriesId: keep.id }).where(eq(playHistory.seriesId, dropId));
	await mergeWatchlist(tx, 'seriesId', keep.id, dropId);
}

let running: Promise<number> | null = null;

/**
 * Merge every duplicate that is safe to merge; returns how many. Runs after
 * each metadata pass and on the scan scheduler's tick, which picks up titles
 * that were being watched the last time. Single-flight.
 */
export function mergeDuplicateTitles(): Promise<number> {
	running ??= mergePass().finally(() => (running = null));
	return running;
}

async function mergePass(): Promise<number> {
	const plans = await planDuplicates();
	let merged = 0;
	for (const kind of ['movie', 'series'] as const) {
		for (const { keep, drop } of plans[kind].merges) {
			try {
				const result = await mergeTitles(kind, keep.id, drop.id, { automatic: true });
				if (result.ok) merged++;
			} catch (err) {
				log.error({ err, kind, keep: keep.slug, drop: drop.slug }, 'merging titles failed');
			}
		}
	}
	return merged;
}

/** Keep two titles with the same TMDB id apart for good. False when either is gone. */
export async function keepSeparate(kind: TitleKind, idA: string, idB: string): Promise<boolean> {
	const table = kind === 'movie' ? movie : series;
	const rows = await db
		.select({ slug: table.slug })
		.from(table)
		.where(inArray(table.id, [idA, idB]));
	if (rows.length !== 2) return false;
	await separate(db, kind, rows[0].slug, rows[1].slug);
	return true;
}

/** `same-name`: every file of the title is (or none is) named like the merged one. */
export type SplitResult = { ok: true } | { ok: false; reason: 'gone' | 'playing' | 'same-name' };

/**
 * Undo a merge: files named like the merged title become a title of their own
 * again, and the two stay separate. Watch progress on a movie, and on episodes
 * both have, stays with the kept title; episodes only the split title has take
 * theirs along. The caller starts a metadata pass for the new title.
 */
export async function splitTitle(aliasId: string): Promise<SplitResult> {
	const found = await db.query.titleAlias.findFirst({ where: eq(titleAlias.id, aliasId) });
	const titleId = found?.movieId ?? found?.seriesId;
	if (!found || !titleId) return { ok: false, reason: 'gone' };
	if (await isPlaying(found.kind, titleId)) return { ok: false, reason: 'playing' };
	const result = await db.transaction(async (tx): Promise<SplitResult> => {
		const table = found.kind === 'movie' ? movie : series;
		const [title] = await tx
			.select({ id: table.id, slug: table.slug })
			.from(table)
			.where(eq(table.id, titleId))
			.for('update');
		// Read again under the lock: another admin may have split it meanwhile.
		const old = await tx.query.titleAlias.findFirst({ where: eq(titleAlias.id, aliasId) });
		if (!title || !old) return { ok: false, reason: 'gone' };
		const split = found.kind === 'movie' ? splitMovie : splitSeries;
		if (!(await split(tx, title.id, old))) return { ok: false, reason: 'same-name' };
		await separate(tx, found.kind, title.slug, old.slug);
		return { ok: true };
	});
	if (result.ok) {
		log.info({ kind: found.kind, slug: found.slug }, 'split merged title');
		invalidateCatalogCaches();
	}
	return result;
}

/** Filenames resolve through the alias, so it has to go before the title can be created again. */
async function dropAlias(tx: Executor, id: string): Promise<void> {
	await tx.delete(titleAlias).where(eq(titleAlias.id, id));
}

type Alias = Pick<typeof titleAlias.$inferSelect, 'id' | 'slug'>;

async function splitMovie(tx: Executor, movieId: string, old: Alias): Promise<boolean> {
	const files = await tx.query.mediaFile.findMany({ where: eq(mediaFile.movieId, movieId) });
	const leaving = files.filter((file) => movieSlug(file.relPath) === old.slug);
	if (leaving.length === 0 || leaving.length === files.length) return false;
	await dropAlias(tx, old.id);
	const newId = await resolveMovieId(
		{ ...leaving[0], durationMs: leaving[0].durationMs ?? undefined },
		tx
	);
	const ids = leaving.map((file) => file.id);
	await tx.update(mediaFile).set({ movieId: newId }).where(inArray(mediaFile.id, ids));
	await tx.update(playHistory).set({ movieId: newId }).where(inArray(playHistory.mediaFileId, ids));
	return true;
}

async function splitSeries(tx: Executor, seriesId: string, old: Alias): Promise<boolean> {
	const episodes = await tx
		.select({ file: mediaFile, episodeId: episode.id, episodeSlug: episode.slug })
		.from(mediaFile)
		.innerJoin(episode, eq(episode.id, mediaFile.episodeId))
		.where(eq(episode.seriesId, seriesId));
	const rows = episodes.map((row) => {
		const parsed = parseEpisodePath(row.file.relPath);
		return {
			...row,
			file: { ...row.file, durationMs: row.file.durationMs ?? undefined },
			parsed: parsed && slugify(parsed.showTitle) === old.slug ? parsed : null
		};
	});
	const leaving = rows.flatMap((row) => (row.parsed ? [{ ...row, parsed: row.parsed }] : []));
	if (leaving.length === 0 || leaving.length === rows.length) return false;
	await dropAlias(tx, old.id);
	const show = await resolveSeries(leaving[0].parsed, leaving[0].file, tx);
	const staying = new Set(rows.filter((row) => !row.parsed).map((row) => row.episodeId));
	for (const row of leaving) {
		if (staying.has(row.episodeId)) {
			// Both shows have this episode: the split one gets its own again.
			const episodeId = await resolveEpisodeId(row.file, tx);
			await tx.update(mediaFile).set({ episodeId }).where(eq(mediaFile.id, row.file.id));
			await tx
				.update(playHistory)
				.set({ episodeId, seriesId: show.id })
				.where(eq(playHistory.mediaFileId, row.file.id));
			continue;
		}
		// Only the split show has it: the episode moves, with everything on it.
		const year = row.parsed.year ?? new Date(row.file.mtimeMs).getFullYear();
		await tx
			.update(episode)
			.set({
				seriesId: show.id,
				seasonId: await resolveSeasonId(show.id, row.parsed.season, year, tx),
				slug: moveEpisodeSlug(row.episodeSlug, show.slug)
			})
			.where(eq(episode.id, row.episodeId));
		for (const table of [watchProgress, playHistory]) {
			await tx.update(table).set({ seriesId: show.id }).where(eq(table.episodeId, row.episodeId));
		}
	}
	await tx
		.delete(season)
		.where(
			and(
				eq(season.seriesId, seriesId),
				notExists(
					tx.select({ id: episode.id }).from(episode).where(eq(episode.seasonId, season.id))
				)
			)
		);
	return true;
}
