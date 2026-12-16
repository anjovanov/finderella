/**
 * The admin Library health page: types and pure helpers, client-safe. The
 * queries are in `$lib/server/health/queries`.
 */

import { labelTable } from '$lib/labels';
import type { PlayTitle } from './stats';

export const HEALTH_VIEWS = [
	'duplicates',
	'unidentified',
	'resolution',
	'transcoding',
	'subtitles'
] as const;
export type HealthView = (typeof HEALTH_VIEWS)[number];

/** `?view=` value → view, defaulting to duplicates. */
export function parseHealthView(value: string | null): HealthView {
	return HEALTH_VIEWS.find((view) => view === value) ?? 'duplicates';
}

/** One copy of a title on one device. */
export interface HealthFile {
	id: string;
	/** Full path on its device. */
	path: string;
	deviceName: string;
	online: boolean;
	libraryName: string;
	bytes: number;
	mtimeMs: number;
	durationMs: number | null;
	container: string;
	videoCodec: string | null;
	audioCodec: string | null;
	width: number | null;
	height: number | null;
}

/** A movie or episode with more than one active file. */
export interface CopyGroup {
	/** Movie / episode id. */
	id: string;
	title: PlayTitle;
	/** In the order playback picks them; the first one is what plays now. */
	files: HealthFile[];
	/** Space used by the copies that don't play, see `spareBytes`. */
	spareBytes: number;
}

/**
 * Why two titles with the same TMDB id are still two. `pending` = nothing
 * speaks against merging, the hub does it on its next pass; `separated` = an
 * admin keeps them apart.
 */
export type DuplicateReason = 'year' | 'runtime' | 'unknown-runtime' | 'pending' | 'separated';

export const DUPLICATE_REASONS: Record<DuplicateReason, string> = labelTable({
	year: () => 'The filenames name different years.',
	runtime: () => 'The runtimes are too far apart.',
	'unknown-runtime': () => 'A runtime is unknown, so the two can’t be compared.',
	pending: () => 'Merges by itself within a few minutes, once nobody is watching it.',
	separated: () => 'You keep these two separate.'
});

/** Does the pair wait for an admin's decision? */
export function needsReview(reason: DuplicateReason): boolean {
	return reason !== 'pending' && reason !== 'separated';
}

export interface DuplicateSide {
	id: string;
	/** A few of its files: their names are what told the two titles apart. */
	files: { id: string; path: string; deviceName: string }[];
	/** All its files, including the ones not in `files`. */
	fileCount: number;
	/** Typical runtime of its files (median); null = unknown. */
	runtimeMs: number | null;
}

export interface DuplicatePair {
	kind: 'movie' | 'series';
	title: string;
	year: number;
	slug: string;
	posterUrl: string | null;
	reason: DuplicateReason;
	/** The title added first: it keeps its address and takes over the other's files. */
	keep: DuplicateSide;
	drop: DuplicateSide;
}

export interface MergedTitle {
	/** `title_alias` id. */
	id: string;
	kind: 'movie' | 'series';
	title: string;
	year: number;
	slug: string;
	posterUrl: string | null;
	/** The address the merged title had, made from its filename. */
	oldSlug: string;
	automatic: boolean;
	at: string;
}

/**
 * Why a title has no TMDB id. `gone` = none of its files were there at the last
 * scan (deleted or renamed), so viewers see a title that can't play.
 */
export type UnidentifiedReason = 'no-match' | 'not-searched' | 'gone';

export const UNIDENTIFIED_REASONS: Record<UnidentifiedReason, string> = labelTable({
	'no-match': () => 'Not found on TMDB',
	'not-searched': () => 'Not searched yet',
	gone: () => 'File is gone'
});

/**
 * A movie or show TMDB didn't recognise. Duplicates are found by TMDB id, so
 * a second copy of one of these can't be noticed.
 */
export interface UnidentifiedTitle {
	/** Movie / series id. */
	id: string;
	kind: 'movie' | 'series';
	title: string;
	year: number;
	slug: string;
	posterUrl: string | null;
	reason: UnidentifiedReason;
	/** One of its files: the name is what TMDB was searched for. */
	path: string;
	deviceName: string;
	fileCount: number;
}

/** A movie or show with files that have one of the reported problems. */
export interface HealthIssue {
	/** Movie / series id. */
	id: string;
	kind: 'movie' | 'series';
	title: string;
	year: number;
	slug: string;
	posterUrl: string | null;
	/** Affected episodes (series only). */
	episodes: number;
	bytes: number;
	devices: string[];
	/** What is wrong, per view: frame sizes, formats or missing languages (ISO 639-1). */
	resolutions: { width: number; height: number }[];
	formats: { container: string; video: string | null; audio: string | null }[];
	languages: string[];
}

export interface HealthPage<T> {
	rows: T[];
	total: number;
	page: number;
	perPage: number;
}

/** How far apart two runtimes are, as a share of the longer one. */
export function runtimeGap(a: number, b: number): number {
	const longer = Math.max(a, b);
	return longer > 0 ? Math.abs(a - b) / longer : 0;
}

/** Copies of one title further apart than this are probably not the same cut, or not the same title. */
const COPY_RUNTIME_TOLERANCE = 0.15;

export function runtimesDiffer(files: Pick<HealthFile, 'durationMs'>[]): boolean {
	const known = files.flatMap((file) => file.durationMs ?? []);
	if (known.length < 2) return false;
	return runtimeGap(Math.min(...known), Math.max(...known)) > COPY_RUNTIME_TOLERANCE;
}

type Fingerprint = Pick<HealthFile, 'id' | 'bytes' | 'mtimeMs'>;

/**
 * Files with the same size and modification time as an earlier one in the
 * list. That is either an exact copy or the very same file seen twice: two
 * devices that share a network drive, or overlapping library folders.
 * Deleting "one of them" could then delete both.
 */
export function identicalFiles(files: Fingerprint[]): Set<string> {
	const seen = new Set<string>();
	const identical = new Set<string>();
	for (const file of files) {
		const key = `${file.bytes}:${file.mtimeMs}`;
		if (seen.has(key)) identical.add(file.id);
		seen.add(key);
	}
	return identical;
}

/**
 * Space the copies other than the first use. Identical files don't count:
 * they may be one file, which frees nothing.
 */
export function spareBytes(files: Fingerprint[]): number {
	const identical = identicalFiles(files);
	return files
		.slice(1)
		.filter((file) => !identical.has(file.id))
		.reduce((sum, file) => sum + file.bytes, 0);
}

/** A library's root and a file's relative path as the device writes them (`D:\Movies\Alien.mkv`). */
export function devicePath(rootPath: string, relPath: string): string {
	const separator = rootPath.includes('\\') || /^[A-Za-z]:/.test(rootPath) ? '\\' : '/';
	const root = rootPath.replace(/[\\/]+$/, '');
	return root + separator + (separator === '\\' ? relPath.replaceAll('/', '\\') : relPath);
}
