import { runtimeGap } from '$lib/data/library-health';
import { titleMatchKey, yearFromSlug } from '$lib/server/metadata/map';

/**
 * Are two titles with the same TMDB id really the same movie or show? Pure
 * rules, unit-tested; `merge.ts` applies them.
 *
 * The shared id alone isn't proof: matching works from filenames, so "The
 * Office" (UK) can land on the US show's id. Titles merge by themselves only
 * when the years and the files' runtimes agree too; anything else waits for an
 * admin on the Library health page.
 */

export type ReviewReason = 'year' | 'runtime' | 'unknown-runtime';

export interface MovieFacts {
	slug: string;
	/** The stored title and year: TMDB's, once the movie is matched. */
	title: string;
	year: number;
	/** One entry per file with a known runtime. */
	durationsMs: number[];
}

export interface SeriesFacts {
	slug: string;
	/** Runtime per episode, keyed `s1e2`; episodes without a known runtime are left out. */
	episodesMs: Map<string, number>;
}

/** Cuts of one movie and PAL speed-up stay within this; other movies rarely do. */
const MOVIE_TOLERANCE = 0.1;
/** Between median episode runtimes (broadcast vs. disc versions vary more than movies). */
const SERIES_TOLERANCE = 0.15;

/** The year in the movie's filename, ignoring a number that belongs to the title ("Wonder Woman 1984"). */
function filenameYear(movie: MovieFacts): number | undefined {
	const year = yearFromSlug(movie.slug);
	if (year === undefined || titleMatchKey(movie.slug) === titleMatchKey(movie.title)) {
		return undefined;
	}
	return year;
}

/** Why two movies with the same TMDB id need an admin's look; null = safe to merge. */
export function reviewMovies(a: MovieFacts, b: MovieFacts): ReviewReason | null {
	const years = [filenameYear(a), filenameYear(b), a.year, b.year].filter((y) => y !== undefined);
	// Release dates straddle new year across regions, so one year apart is the same movie.
	if (Math.max(...years) - Math.min(...years) > 1) return 'year';
	if (a.durationsMs.length === 0 || b.durationsMs.length === 0) return 'unknown-runtime';
	// A title may hold several cuts; one matching pair is enough.
	const agree = a.durationsMs.some((x) =>
		b.durationsMs.some((y) => runtimeGap(x, y) <= MOVIE_TOLERANCE)
	);
	return agree ? null : 'runtime';
}

export function median(values: number[]): number {
	const sorted = values.toSorted((x, y) => x - y);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Why two series with the same TMDB id need an admin's look; null = safe to merge. */
export function reviewSeries(a: SeriesFacts, b: SeriesFacts): ReviewReason | null {
	if (a.episodesMs.size === 0 || b.episodesMs.size === 0) return 'unknown-runtime';
	const shared = [...a.episodesMs.keys()].filter((key) => b.episodesMs.has(key));
	// Seasons spread over two devices share no episode: compare the shows' usual length.
	const runtimes = (facts: SeriesFacts) =>
		shared.length
			? shared.map((key) => facts.episodesMs.get(key)!)
			: [...facts.episodesMs.values()];
	return runtimeGap(median(runtimes(a)), median(runtimes(b))) <= SERIES_TOLERANCE
		? null
		: 'runtime';
}

/** Order-independent key of a pair an admin keeps separate (`title_separation`). */
export function separationKey(slugA: string, slugB: string): string {
	return [slugA, slugB].toSorted().join('|');
}

export interface MergePlan<T> {
	/** Safe: `drop` can go into `keep` without asking. */
	merges: { keep: T; drop: T }[];
	reviews: { keep: T; drop: T; reason: ReviewReason }[];
	/** Pairs an admin chose to keep apart. */
	separated: { keep: T; drop: T }[];
}

/**
 * What to do with titles that share one TMDB id, oldest first: each goes into
 * the first title it safely matches, else it is listed for review against
 * every title it wasn't separated from.
 */
export function planMerges<T extends { slug: string }>(
	titles: T[],
	review: (a: T, b: T) => ReviewReason | null,
	separated: ReadonlySet<string>
): MergePlan<T> {
	const plan: MergePlan<T> = { merges: [], reviews: [], separated: [] };
	const kept: T[] = [];
	for (const title of titles) {
		const apart = kept.filter((other) => separated.has(separationKey(other.slug, title.slug)));
		const candidates = kept
			.filter((other) => !apart.includes(other))
			.map((other) => ({ keep: other, drop: title, reason: review(other, title) }));
		const safe = candidates.find((c) => c.reason === null);
		if (safe) {
			plan.merges.push({ keep: safe.keep, drop: title });
			continue;
		}
		for (const other of apart) plan.separated.push({ keep: other, drop: title });
		for (const c of candidates) {
			if (c.reason) plan.reviews.push({ keep: c.keep, drop: c.drop, reason: c.reason });
		}
		kept.push(title);
	}
	return plan;
}
