import type { MediaItem } from './types';

/** How many titles the home page's Featured slideshow rotates through. */
export const FEATURED_LIMIT = 6;

/** Identifies a slide: a movie and a series can share a slug. */
export function featuredKey(item: MediaItem): string {
	return item.kind + ':' + item.id;
}

/**
 * The titles of the home page's Featured slideshow: one from each list in turn
 * (a title already picked passes the turn to that list's next one), then
 * `fallback` until there are `limit`. The slides are full-width artwork, so
 * titles without a backdrop are left out; when nothing has one (no TMDB data)
 * the first `fallback` title stands alone.
 */
export function pickFeatured(
	lists: MediaItem[][],
	fallback: MediaItem[],
	limit = FEATURED_LIMIT
): MediaItem[] {
	const picked = new Map<string, MediaItem>();
	const pickFrom = (list: MediaItem[]): boolean => {
		if (picked.size >= limit) return false;
		const next = list.find((item) => item.backdropUrl && !picked.has(featuredKey(item)));
		if (next) picked.set(featuredKey(next), next);
		return next !== undefined;
	};
	// A full round without a pick means every list is used up.
	while (lists.map(pickFrom).includes(true));
	while (pickFrom(fallback));
	return picked.size > 0 ? [...picked.values()] : fallback.slice(0, 1);
}
