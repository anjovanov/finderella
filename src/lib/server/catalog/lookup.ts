import { and, eq } from 'drizzle-orm';
import { db, type Executor } from '$lib/server/db';
import { episode, movie, series, titleAlias } from '$lib/server/db/schema';
import { moveEpisodeSlug } from './parse';

/**
 * Titles by public slug, following the old slugs of merged titles
 * (`title_alias`). Anything that takes a slug from a client or a filename goes
 * through here: a page opened before a merge still sends the old one.
 */

export type TitleKind = 'movie' | 'series';

async function findAlias(kind: TitleKind, slug: string, tx: Executor) {
	return tx.query.titleAlias.findFirst({
		where: and(eq(titleAlias.kind, kind), eq(titleAlias.slug, slug))
	});
}

export async function findMovie(slug: string, tx: Executor = db) {
	const row = await tx.query.movie.findFirst({ where: eq(movie.slug, slug) });
	if (row) return row;
	const alias = await findAlias('movie', slug, tx);
	if (!alias?.movieId) return undefined;
	return tx.query.movie.findFirst({ where: eq(movie.id, alias.movieId) });
}

export async function findSeries(slug: string, tx: Executor = db) {
	const row = await tx.query.series.findFirst({ where: eq(series.slug, slug) });
	if (row) return row;
	const alias = await findAlias('series', slug, tx);
	if (!alias?.seriesId) return undefined;
	return tx.query.series.findFirst({ where: eq(series.id, alias.seriesId) });
}

/** An episode by series slug + episode slug; `series_id` is on the row. */
export async function findEpisode(seriesSlug: string, slug: string, tx: Executor = db) {
	const show = await findSeries(seriesSlug, tx);
	if (!show) return undefined;
	return tx.query.episode.findFirst({
		where: and(
			eq(episode.seriesId, show.id),
			// Episodes were renamed along with their series.
			eq(episode.slug, show.slug === seriesSlug ? slug : moveEpisodeSlug(slug, show.slug))
		)
	});
}

/**
 * Where an old link leads: the slug of the title that `slug` was merged into,
 * null when it isn't a merged title's. For loaders that found no title.
 */
export async function mergedInto(kind: TitleKind, slug: string): Promise<string | null> {
	const title = kind === 'movie' ? await findMovie(slug) : await findSeries(slug);
	return title && title.slug !== slug ? title.slug : null;
}
