import type { Genre, MediaItem } from './types';

export * from './types';
export * from './hrefs';
export * from './episodes';
export * from './progress';
export * from './time';
export * from './search';
export * from './categories';
export * from './recency';
export * from './featured';

/** Pure ranking/filtering helpers shared by page loads (DB rows in, rows out). */

export function byGenre(genre: Genre, items: MediaItem[]): MediaItem[] {
	return items.filter((i) => i.genres.includes(genre));
}

export function allGenres(items: MediaItem[]): Genre[] {
	return [...new Set(items.flatMap((i) => i.genres))].sort();
}
