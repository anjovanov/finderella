import { and, eq } from 'drizzle-orm';
import type { ProbedFile } from '@finderella/protocol';
import { db, type Executor } from '$lib/server/db';
import { episode, movie, season, series } from '$lib/server/db/schema';
import { findMovie, findSeries } from './lookup';
import {
	episodeSlug,
	movieSlug,
	parseEpisodePath,
	parseMoviePath,
	slugify,
	themeFromSlug,
	type ParsedEpisode
} from './parse';

/**
 * Filename → catalog row, find-or-create by slug (scans and title splits).
 * Lookups follow `title_alias`, so a file named like a merged title links to
 * the title it was merged into.
 */

type ScannedFile = Pick<ProbedFile, 'relPath' | 'mtimeMs' | 'durationMs'>;

const runtimeMinutes = (file: ScannedFile) =>
	file.durationMs ? Math.round(file.durationMs / 60_000) : 0;

export async function resolveMovieId(file: ScannedFile, tx: Executor = db): Promise<string> {
	const parsed = parseMoviePath(file.relPath);
	const slug = movieSlug(file.relPath);
	const existing = await findMovie(slug, tx);
	if (existing) return existing.id;
	const [row] = await tx
		.insert(movie)
		.values({
			slug,
			title: parsed.title,
			year: parsed.year ?? new Date(file.mtimeMs).getFullYear(),
			runtimeMinutes: runtimeMinutes(file),
			...themeFromSlug(slug)
		})
		.onConflictDoNothing({ target: movie.slug })
		.returning({ id: movie.id });
	if (row) return row.id;
	// Lost a concurrent-insert race; the row exists now.
	const raced = await findMovie(slug, tx);
	if (!raced) throw new Error(`movie upsert failed for slug ${slug}`);
	return raced.id;
}

/** The year a series or season starts with until TMDB fills it in. */
const scanYear = (parsed: ParsedEpisode, file: ScannedFile) =>
	parsed.year ?? new Date(file.mtimeMs).getFullYear();

export async function resolveSeries(
	parsed: ParsedEpisode,
	file: ScannedFile,
	tx: Executor = db
): Promise<{ id: string; slug: string }> {
	const slug = slugify(parsed.showTitle);
	const existing = await findSeries(slug, tx);
	if (existing) return existing;
	await tx
		.insert(series)
		.values({
			slug,
			title: parsed.showTitle,
			year: scanYear(parsed, file),
			...themeFromSlug(slug)
		})
		.onConflictDoNothing({ target: series.slug });
	const row = await findSeries(slug, tx);
	if (!row) throw new Error(`series upsert failed for slug ${slug}`);
	return row;
}

export async function resolveSeasonId(
	seriesId: string,
	number: number,
	year: number,
	tx: Executor = db
): Promise<string> {
	const where = and(eq(season.seriesId, seriesId), eq(season.number, number));
	const existing = await tx.query.season.findFirst({ where });
	if (existing) return existing.id;
	await tx.insert(season).values({ seriesId, number, year }).onConflictDoNothing();
	const row = await tx.query.season.findFirst({ where });
	if (!row) throw new Error(`season upsert failed for series ${seriesId} S${number}`);
	return row.id;
}

export async function resolveEpisodeId(
	file: ScannedFile,
	tx: Executor = db
): Promise<string | null> {
	const parsed = parseEpisodePath(file.relPath);
	if (!parsed) return null;
	const show = await resolveSeries(parsed, file, tx);
	const seasonId = await resolveSeasonId(show.id, parsed.season, scanYear(parsed, file), tx);

	// The found series' own slug: the file may be named like a merged one.
	const slug = episodeSlug(show.slug, parsed.season, parsed.episode);
	const where = and(eq(episode.seriesId, show.id), eq(episode.slug, slug));
	const existing = await tx.query.episode.findFirst({ where });
	if (existing) return existing.id;
	const [row] = await tx
		.insert(episode)
		.values({
			seasonId,
			seriesId: show.id,
			slug,
			number: parsed.episode,
			title: parsed.episodeTitle ?? `Episode ${parsed.episode}`,
			runtimeMinutes: runtimeMinutes(file)
		})
		.onConflictDoNothing()
		.returning({ id: episode.id });
	if (row) return row.id;
	const raced = await tx.query.episode.findFirst({ where });
	return raced?.id ?? null;
}
