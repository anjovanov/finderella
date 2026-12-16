import { and, count, eq, inArray, isNotNull, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { collection, episode, movie, season, series, studio } from '$lib/server/db/schema';
import { log } from '$lib/server/log';
import { queueAutoSubtitleDownload } from '$lib/server/subtitles/bulk';
import { invalidateCatalogCaches } from '$lib/server/catalog/caches';
import { mergeDuplicateTitles } from '$lib/server/catalog/merge';
import type { CastMember } from '$lib/data/types';
import { maskSecret } from '$lib/data/secrets';
import {
	collectionSlug,
	episodeRating,
	isCanonicalBrandName,
	mapGenres,
	movieMaturity,
	pickBestMatch,
	pickTrailer,
	recommendationSignals,
	scanTitleFromSlug,
	studioBrand,
	tvMaturity,
	isoDate,
	yearOf,
	type MatchCandidate
} from './map';
import {
	getMovie,
	getTv,
	getTvSeason,
	imageUrl,
	isTmdbConfigured,
	searchMovie,
	searchTv,
	type MovieDetails,
	type TmdbCompany,
	type TvDetails
} from './tmdb';
import { getMetadataSettings, tmdbCredentials, type TmdbKeySource } from './settings';

/**
 * TMDB enrichment. Scans create titles from filenames only; this fills
 * synopsis / genres / cast / crew / ratings / artwork / episode titles from
 * TMDB and records the match (`tmdb_id`). `metadata_updated_at` is stamped
 * whether or not a match was found, so unmatched titles aren't re-searched on
 * every scan — a forced refresh or a MATCHER_VERSION bump retries them. `slug`
 * and the gradient hues are never touched: the slug is the URL and the ingest key.
 */

export { isTmdbConfigured };

/**
 * Bump when enrichment starts storing a new TMDB field. Matched titles below
 * it are re-fetched by their stored tmdb_id on the next (non-forced) pass —
 * no re-search. 2 = networks / studios + collections, 3 = episode ratings,
 * 4 = recommendation signals (keywords, TMDB recommendations, popularity…),
 * 5 = movie release dates, 6 = episode air dates ("New releases").
 */
export const METADATA_VERSION = 6;

/**
 * The last METADATA_VERSION that added a season/episode field: series enriched
 * below it re-fetch their seasons too, not just the series row.
 */
const SEASONS_VERSION = 6;

/**
 * Bump when title matching changes (`pickBestMatch`, `titleMatchKey`,
 * `findTmdbId`): titles that matched nothing are searched again once. An
 * unmatched row stores the MATCHER_VERSION that missed in `metadata_version`.
 * Keep it below METADATA_VERSION: a row with a tmdb_id whose details fetch
 * failed is stamped with it too, and must stay pending as a matched title.
 * 1 = loose title key ("Minions Monsters" = "Minions & Monsters").
 */
export const MATCHER_VERSION = 1;

const CONCURRENCY = 2;
const CAST_LIMIT = 8;
const POSTER_SIZE = 'w500';
const BACKDROP_SIZE = 'w1280';
const PROFILE_SIZE = 'w185';
const STILL_SIZE = 'w780';
const LOGO_SIZE = 'w300';

function castFrom(credits: MovieDetails['credits'] | TvDetails['credits']): CastMember[] {
	return (credits?.cast ?? [])
		.toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0))
		.slice(0, CAST_LIMIT)
		.map((c) => {
			const member: CastMember = { name: c.name };
			if (c.character?.trim()) member.character = c.character.trim();
			const photo = imageUrl(c.profile_path, PROFILE_SIZE);
			if (photo) member.photoUrl = photo;
			return member;
		});
}

let running = false;
let queued: { force: boolean } | null = null;

/**
 * Search with the year first (it disambiguates remakes), then without: the
 * ingest year is only a guess (file mtime) when the filename carried none, and
 * TMDB's year filter then hides the real title entirely.
 */
async function findTmdbId<T>(
	search: (query: string, year?: number) => Promise<T[]>,
	toCandidate: (r: T) => MatchCandidate,
	title: string,
	year?: number
): Promise<number | null> {
	const pick = (results: T[]) => pickBestMatch(results.map(toCandidate), title, year)?.id ?? null;
	if (year !== undefined) {
		const withYear = pick(await search(title, year));
		if (withYear !== null) return withYear;
	}
	return pick(await search(title));
}

const round1 = (n: number) => Math.round(n * 10) / 10;

async function workPool(tasks: (() => Promise<void>)[]): Promise<void> {
	let next = 0;
	const worker = async () => {
		while (next < tasks.length) {
			const task = tasks[next++];
			await task().catch((err) => log.error({ err }, 'metadata task failed'));
		}
	};
	await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tasks.length) }, worker));
}

// ---------- networks / studios + collections ----------

/**
 * Upsert the brand rows for a title's networks / companies and return their
 * slugs (de-duplicated, TMDB order). A logo is taken from the source named
 * like the brand itself ("HBO" beats "HBO Films"), else from any source while
 * the brand has none — never replaced by null.
 */
async function upsertStudios(sources: TmdbCompany[] | null | undefined): Promise<string[]> {
	const slugs: string[] = [];
	for (const source of sources ?? []) {
		if (!source.name.trim()) continue;
		const brand = studioBrand(source.name);
		if (!slugs.includes(brand.slug)) slugs.push(brand.slug);
		const logoUrl = imageUrl(source.logo_path, LOGO_SIZE);
		const canonical = isCanonicalBrandName(source.name, brand);
		await db
			.insert(studio)
			.values({ slug: brand.slug, name: brand.name, logoUrl })
			.onConflictDoUpdate({
				target: studio.slug,
				set: {
					name: brand.name,
					updatedAt: new Date(),
					logoUrl: logoUrl && canonical ? logoUrl : sql`coalesce(${studio.logoUrl}, ${logoUrl})`
				}
			});
	}
	return slugs;
}

/** Upsert the movie's TMDB collection; the slug is kept once assigned. */
async function upsertCollection(
	ref: MovieDetails['belongs_to_collection']
): Promise<number | null> {
	if (!ref || !ref.name.trim()) return null;
	const name = ref.name.trim();
	const values = {
		name,
		posterUrl: imageUrl(ref.poster_path, POSTER_SIZE),
		backdropUrl: imageUrl(ref.backdrop_path, BACKDROP_SIZE),
		updatedAt: new Date()
	};
	const existing = await db.query.collection.findFirst({
		columns: { tmdbId: true },
		where: eq(collection.tmdbId, ref.id)
	});
	if (existing) {
		await db.update(collection).set(values).where(eq(collection.tmdbId, ref.id));
		return ref.id;
	}
	let slug = collectionSlug(name);
	const taken = await db.query.collection.findFirst({
		columns: { tmdbId: true },
		where: and(eq(collection.slug, slug), ne(collection.tmdbId, ref.id))
	});
	if (taken) slug = `${slug}-${ref.id}`;
	await db
		.insert(collection)
		.values({ tmdbId: ref.id, slug, ...values })
		.onConflictDoUpdate({ target: collection.tmdbId, set: values });
	return ref.id;
}

// ---------- movies ----------

function movieUpdate(
	details: MovieDetails,
	current: typeof movie.$inferSelect,
	links: { studios: string[]; collectionId: number | null }
) {
	const values: Partial<typeof movie.$inferInsert> = {
		tmdbId: details.id,
		metadataUpdatedAt: new Date(),
		metadataVersion: METADATA_VERSION,
		studios: links.studios,
		collectionId: links.collectionId,
		synopsis: details.overview ?? current.synopsis,
		tagline: details.tagline?.trim() || null,
		genres: mapGenres((details.genres ?? []).map((g) => g.name)),
		castPeople: castFrom(details.credits),
		posterUrl: imageUrl(details.poster_path, POSTER_SIZE),
		backdropUrl: imageUrl(details.backdrop_path, BACKDROP_SIZE),
		trailerKey: pickTrailer(details.videos?.results)?.key ?? null,
		// TMDB reports 0 for "unknown".
		budget: details.budget && details.budget > 0 ? details.budget : null,
		releaseDate: isoDate(details.release_date),
		...recommendationSignals(details, details.id)
	};
	if (details.title?.trim()) values.title = details.title.trim();
	const year = yearOf(details.release_date);
	if (year) values.year = year;
	if (typeof details.vote_average === 'number') values.rating = round1(details.vote_average);
	if (current.runtimeMinutes === 0 && details.runtime) values.runtimeMinutes = details.runtime;
	const director = (details.credits?.crew ?? []).filter((c) => c.job === 'Director');
	if (director.length > 0) values.director = director.map((c) => c.name).join(', ');
	const maturity = movieMaturity(details.release_dates);
	if (maturity) values.maturity = maturity;
	return values;
}

export async function enrichMovie(movieId: string, opts: { force?: boolean } = {}): Promise<void> {
	const row = await db.query.movie.findFirst({ where: eq(movie.id, movieId) });
	if (!row || (!opts.force && isCurrent(row))) return;

	// A forced refresh re-matches from scratch so a wrong match can be corrected.
	let tmdbId = opts.force ? null : row.tmdbId;
	if (!tmdbId) {
		tmdbId = await findTmdbId(
			searchMovie,
			(r) => ({
				id: r.id,
				titles: [r.title, r.original_title],
				year: yearOf(r.release_date),
				popularity: r.popularity
			}),
			opts.force ? scanTitleFromSlug(row.slug, 'movie') : row.title,
			row.year
		);
	}
	const details = tmdbId ? await getMovie(tmdbId) : null;
	if (!details) {
		await db
			.update(movie)
			.set({
				metadataUpdatedAt: new Date(),
				tmdbId: tmdbId ?? null,
				metadataVersion: MATCHER_VERSION
			})
			.where(eq(movie.id, movieId));
		log.info({ slug: row.slug, title: row.title, year: row.year }, 'movie unmatched on tmdb');
		return;
	}
	const links = {
		studios: await upsertStudios(details.production_companies),
		collectionId: await upsertCollection(details.belongs_to_collection)
	};
	await db
		.update(movie)
		.set(movieUpdate(details, row, links))
		.where(eq(movie.id, movieId));
	log.info({ slug: row.slug, tmdbId: details.id }, 'movie metadata enriched');
}

// ---------- series ----------

function seriesUpdate(details: TvDetails, current: typeof series.$inferSelect, studios: string[]) {
	const values: Partial<typeof series.$inferInsert> = {
		tmdbId: details.id,
		metadataUpdatedAt: new Date(),
		metadataVersion: METADATA_VERSION,
		studios,
		synopsis: details.overview ?? current.synopsis,
		tagline: details.tagline?.trim() || null,
		genres: mapGenres((details.genres ?? []).map((g) => g.name)),
		castPeople: castFrom(details.credits),
		posterUrl: imageUrl(details.poster_path, POSTER_SIZE),
		backdropUrl: imageUrl(details.backdrop_path, BACKDROP_SIZE),
		trailerKey: pickTrailer(details.videos?.results)?.key ?? null,
		creator: (details.created_by ?? []).map((c) => c.name).join(', ') || current.creator,
		...recommendationSignals(details, details.id)
	};
	if (details.name?.trim()) values.title = details.name.trim();
	const year = yearOf(details.first_air_date);
	if (year) values.year = year;
	const ended = details.status === 'Ended' || details.status === 'Canceled';
	values.endYear = ended ? (yearOf(details.last_air_date) ?? null) : null;
	if (typeof details.vote_average === 'number') values.rating = round1(details.vote_average);
	const maturity = tvMaturity(details.content_ratings);
	if (maturity) values.maturity = maturity;
	return values;
}

async function enrichSeasons(
	seriesId: string,
	tmdbId: number,
	seasonNumbers?: number[]
): Promise<void> {
	const seasons = await db.query.season.findMany({
		where: seasonNumbers
			? and(eq(season.seriesId, seriesId), inArray(season.number, seasonNumbers))
			: eq(season.seriesId, seriesId),
		with: { episodes: true }
	});
	for (const s of seasons) {
		const remote = await getTvSeason(tmdbId, s.number);
		const now = new Date();
		const seasonValues: Partial<typeof season.$inferInsert> = {};
		const airYear = yearOf(remote?.air_date);
		if (airYear) seasonValues.year = airYear;
		if (remote) seasonValues.posterUrl = imageUrl(remote.poster_path, POSTER_SIZE);
		if (Object.keys(seasonValues).length > 0) {
			await db.update(season).set(seasonValues).where(eq(season.id, s.id));
		}
		const byNumber = new Map((remote?.episodes ?? []).map((e) => [e.episode_number, e]));
		for (const ep of s.episodes) {
			const match = byNumber.get(ep.number);
			const values: Partial<typeof episode.$inferInsert> = { metadataUpdatedAt: now };
			if (match) {
				if (match.name?.trim()) values.title = match.name.trim();
				if (match.overview) values.synopsis = match.overview;
				if (ep.runtimeMinutes === 0 && match.runtime) values.runtimeMinutes = match.runtime;
				values.stillUrl = imageUrl(match.still_path, STILL_SIZE);
				values.rating = episodeRating(match.vote_average, match.vote_count);
				values.airDate = isoDate(match.air_date);
			}
			await db.update(episode).set(values).where(eq(episode.id, ep.id));
		}
	}
}

export async function enrichSeries(
	seriesId: string,
	opts: { force?: boolean; seasonNumbers?: number[] } = {}
): Promise<void> {
	const row = await db.query.series.findFirst({ where: eq(series.id, seriesId) });
	if (!row) return;

	// Episodes scanned after the series itself was matched: only the affected
	// seasons need fetching.
	if (opts.seasonNumbers && row.tmdbId && !opts.force) {
		await enrichSeasons(seriesId, row.tmdbId, opts.seasonNumbers);
		return;
	}
	if (!opts.force && isCurrent(row)) return;
	// Enriched before METADATA_VERSION: refresh the series row only — its
	// seasons and episodes are already filled, unless a season/episode field is new.
	const versionOnly =
		!opts.force &&
		row.metadataUpdatedAt !== null &&
		row.tmdbId !== null &&
		row.metadataVersion >= SEASONS_VERSION;

	let tmdbId = opts.force ? null : row.tmdbId;
	if (!tmdbId) {
		tmdbId = await findTmdbId(
			searchTv,
			(r) => ({
				id: r.id,
				titles: [r.name, r.original_name],
				year: yearOf(r.first_air_date),
				popularity: r.popularity
			}),
			opts.force ? scanTitleFromSlug(row.slug, 'series') : row.title,
			row.year
		);
	}
	const details = tmdbId ? await getTv(tmdbId) : null;
	if (!details) {
		const now = new Date();
		await db
			.update(series)
			.set({ metadataUpdatedAt: now, tmdbId: tmdbId ?? null, metadataVersion: MATCHER_VERSION })
			.where(eq(series.id, seriesId));
		await db.update(episode).set({ metadataUpdatedAt: now }).where(eq(episode.seriesId, seriesId));
		log.info({ slug: row.slug, title: row.title, year: row.year }, 'series unmatched on tmdb');
		return;
	}
	const studios = await upsertStudios(details.networks);
	await db
		.update(series)
		.set(seriesUpdate(details, row, studios))
		.where(eq(series.id, seriesId));
	if (!versionOnly) await enrichSeasons(seriesId, details.id);
	log.info({ slug: row.slug, tmdbId: details.id }, 'series metadata enriched');
}

// ---------- runner ----------

/**
 * Nothing left to fetch: enriched, and either unmatched by the current
 * MATCHER_VERSION or filled at the current METADATA_VERSION.
 */
function isCurrent(row: {
	metadataUpdatedAt: Date | null;
	tmdbId: number | null;
	metadataVersion: number;
}): boolean {
	return (
		row.metadataUpdatedAt !== null &&
		row.metadataVersion >= (row.tmdbId === null ? MATCHER_VERSION : METADATA_VERSION)
	);
}

const moviePending = or(
	isNull(movie.metadataUpdatedAt),
	and(isNotNull(movie.tmdbId), lt(movie.metadataVersion, METADATA_VERSION)),
	and(isNull(movie.tmdbId), lt(movie.metadataVersion, MATCHER_VERSION))
);
const seriesPending = or(
	isNull(series.metadataUpdatedAt),
	and(isNotNull(series.tmdbId), lt(series.metadataVersion, METADATA_VERSION)),
	and(isNull(series.tmdbId), lt(series.metadataVersion, MATCHER_VERSION))
);

/** Series already matched whose newer episodes still lack metadata → season numbers. */
async function pendingSeasonsByMatchedSeries(): Promise<Map<string, number[]>> {
	const rows = await db
		.selectDistinct({ seriesId: series.id, seasonNumber: season.number })
		.from(episode)
		.innerJoin(season, eq(episode.seasonId, season.id))
		.innerJoin(series, eq(episode.seriesId, series.id))
		.where(
			and(
				isNull(episode.metadataUpdatedAt),
				isNotNull(series.tmdbId),
				isNotNull(series.metadataUpdatedAt)
			)
		);
	const map = new Map<string, number[]>();
	for (const r of rows) map.set(r.seriesId, [...(map.get(r.seriesId) ?? []), r.seasonNumber]);
	return map;
}

/** Returns how many titles/seasons the pass worked on (0 = nothing to do). */
async function runPass(force: boolean): Promise<number> {
	const [movies, shows, seasonsByShow] = await Promise.all([
		db.query.movie.findMany({
			columns: { id: true },
			where: force ? undefined : moviePending
		}),
		db.query.series.findMany({
			columns: { id: true },
			where: force ? undefined : seriesPending
		}),
		force ? new Map<string, number[]>() : pendingSeasonsByMatchedSeries()
	]);
	const tasks: (() => Promise<void>)[] = [
		...movies.map((m) => () => enrichMovie(m.id, { force })),
		...shows.map((s) => () => enrichSeries(s.id, { force })),
		...[...seasonsByShow].map(
			([seriesId, seasonNumbers]) =>
				() =>
					enrichSeries(seriesId, { seasonNumbers })
		)
	];
	if (tasks.length === 0) return 0;
	log.info(
		{ movies: movies.length, series: shows.length, seasons: seasonsByShow.size, force },
		'metadata enrichment pass'
	);
	await workPool(tasks);
	return tasks.length;
}

/**
 * Enrich everything that still needs it (or everything, with `force`).
 * Single-flight: a call during a pass schedules one more pass afterwards,
 * so a scan finishing mid-run isn't missed. Safe to fire-and-forget.
 */
export async function enrichPending(opts: { force?: boolean } = {}): Promise<void> {
	if (!(await isTmdbConfigured())) return;
	if (running) {
		queued = { force: Boolean(opts.force || queued?.force) };
		return;
	}
	running = true;
	let next: { force: boolean } | null = { force: Boolean(opts.force) };
	let enriched = 0;
	let completed = false;
	try {
		while (next) {
			queued = null;
			enriched += await runPass(next.force);
			next = queued;
		}
		completed = true;
		// Titles filed under different names now share a tmdb id.
		await mergeDuplicateTitles().catch((err) => log.error({ err }, 'merging duplicates failed'));
	} finally {
		running = false;
		queued = null;
		// Titles, cast and synopses changed: one catalog-cache rebuild per run. A pass
		// that threw may have enriched titles before failing, so rebuild then too.
		if (enriched > 0 || !completed) invalidateCatalogCaches();
	}
	// Titles now carry tmdb ids — the best moment to fetch subtitles for new files.
	void queueAutoSubtitleDownload().catch((err) =>
		log.error({ err }, 'auto subtitle download failed')
	);
}

export interface MetadataStatus {
	configured: boolean;
	/** Where the key in use comes from; null = no key at all. */
	source: TmdbKeySource | null;
	/** The key saved on /admin/settings, masked (`••••1234`); null = none saved. */
	savedKey: string | null;
	running: boolean;
	pending: { movies: number; series: number; episodes: number };
}

export async function metadataStatus(): Promise<MetadataStatus> {
	const [[m], [s], [e], credentials, settings] = await Promise.all([
		db.select({ n: count() }).from(movie).where(isNull(movie.metadataUpdatedAt)),
		db.select({ n: count() }).from(series).where(isNull(series.metadataUpdatedAt)),
		db.select({ n: count() }).from(episode).where(isNull(episode.metadataUpdatedAt)),
		tmdbCredentials(),
		getMetadataSettings()
	]);
	return {
		configured: credentials !== null,
		source: credentials?.source ?? null,
		savedKey: maskSecret(settings.tmdbApiKey),
		running,
		pending: { movies: m.n, series: s.n, episodes: e.n }
	};
}
