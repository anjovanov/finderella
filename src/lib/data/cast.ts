/**
 * Google Cast, the parts without the SDK: what is being cast, what comes next,
 * and what a load request says. Client-safe and pure; $lib/cast turns the
 * results into SDK objects and drives the TV.
 */

import { isLoopbackHost } from '$lib/setup-checks';
import { flattenEpisodes } from './episodes';
import { SIZE_SCALE, type SubtitleFont, type SubtitleSettings } from './subtitle-settings';
import type { Movie, PlaybackMode, Series, SubtitleTrack } from './types';

export type CastStatus =
	/** Connected, nothing to play. */
	| 'idle'
	| 'loading'
	| 'playing'
	| 'paused'
	| 'buffering'
	/** The title finished (or was stopped from elsewhere); the TV is still connected. */
	| 'ended'
	| 'error';

/** "Playing on Living room TV", for the remote and the mini bar. */
export function castStatusText(status: CastStatus, device: string): string {
	switch (status) {
		case 'playing':
			return `Playing on ${device}`;
		case 'paused':
			return `Paused on ${device}`;
		case 'buffering':
			return `Buffering on ${device}…`;
		case 'loading':
			return `Opening on ${device}…`;
		case 'ended':
			return `Finished on ${device}`;
		case 'error':
			return `Stopped on ${device}`;
		case 'idle':
			return `Connected to ${device}`;
	}
}

/** A title as the remote, the mini bar and the TV show it. */
export interface CastTitle {
	kind: 'movie' | 'series';
	/** Movie or series slug. */
	slug: string;
	episodeSlug?: string;
	/** Movie or series name. */
	title: string;
	year?: number;
	episode?: { season: number; number: number; title: string };
	posterUrl?: string;
	/** Landscape art: the episode's still, else the title's backdrop. */
	backdropUrl?: string;
	/** Series: the whole show, for the episodes panel and for what plays next. */
	show?: Series;
}

export function movieCastTitle(movie: Movie): CastTitle {
	return {
		kind: 'movie',
		slug: movie.id,
		title: movie.title,
		year: movie.year,
		posterUrl: movie.posterUrl,
		backdropUrl: movie.backdropUrl
	};
}

/** null when the show has no such episode. */
export function episodeCastTitle(show: Series, episodeSlug: string): CastTitle | null {
	const found = flattenEpisodes(show).find(({ episode }) => episode.id === episodeSlug);
	if (!found) return null;
	const { season, episode } = found;
	return {
		kind: 'series',
		slug: show.id,
		episodeSlug,
		title: show.title,
		episode: { season: season.number, number: episode.number, title: episode.title },
		posterUrl: season.posterUrl ?? show.posterUrl,
		backdropUrl: episode.stillUrl ?? show.backdropUrl,
		show
	};
}

/** The episode after this one, across seasons; null for a movie or the last episode. */
export function nextCastTitle(title: CastTitle): CastTitle | null {
	if (!title.show) return null;
	const flat = flattenEpisodes(title.show);
	const index = flat.findIndex(({ episode }) => episode.id === title.episodeSlug);
	const next = index === -1 ? undefined : flat[index + 1];
	return next ? episodeCastTitle(title.show, next.episode.id) : null;
}

export function sameCastTitle(a: CastTitle | null, b: CastTitle | null): boolean {
	return !!a && !!b && a.kind === b.kind && a.slug === b.slug && a.episodeSlug === b.episodeSlug;
}

/** "S1 E2 · The Tidewalker", as the player's second line; null for a movie. */
export function castEpisodeLabel(title: CastTitle): string | null {
	const { episode } = title;
	return episode ? `S${episode.season} E${episode.number} · ${episode.title}` : null;
}

/**
 * The hub's address as the TV would use it. `local` = an address that means "this
 * computer" to whoever opens it, so the TV would look for the hub in itself.
 */
export function castHost(origin: string): { host: string; local: boolean } {
	const { host, hostname } = new URL(origin);
	return { host, local: isLoopbackHost(hostname) };
}

/** A subtitle track as the TV knows it: numbered from 1, with an absolute URL. */
export interface CastTrack {
	trackId: number;
	url: string;
	label: string;
	language: string;
	captions: boolean;
}

/** Everything a load request says, before it becomes SDK objects. */
export interface CastLoad {
	url: string;
	contentType: string;
	/** Our HLS is fragmented MP4; the receiver assumes transport streams unless told. */
	fmp4Hls: boolean;
	title: CastTitle;
	imageUrl: string | null;
	tracks: CastTrack[];
	activeTrackIds: number[];
	startSeconds: number;
	autoplay: boolean;
}

/** The TV's number for a subtitle track: its position in the session's list, from 1. */
export function castTrackId(tracks: SubtitleTrack[], subtitleId: string | null): number | null {
	const index = tracks.findIndex((track) => track.id === subtitleId);
	return index === -1 ? null : index + 1;
}

export function castLoad(input: {
	title: CastTitle;
	playback: { mode: PlaybackMode; src: string; subtitles: SubtitleTrack[] };
	/** The hub as the TV reaches it: the TV fetches everything itself, so no relative URLs. */
	origin: string;
	subtitleId: string | null;
	startSeconds: number;
	autoplay: boolean;
}): CastLoad {
	const { title, playback, origin } = input;
	const hls = playback.mode === 'hls';
	const active = castTrackId(playback.subtitles, input.subtitleId);
	return {
		url: new URL(playback.src, origin).href,
		contentType: hls ? 'application/x-mpegurl' : 'video/mp4',
		fmp4Hls: hls,
		title,
		imageUrl: title.posterUrl ?? title.backdropUrl ?? null,
		tracks: playback.subtitles.map((track, index) => ({
			trackId: index + 1,
			url: new URL(track.src, origin).href,
			label: track.label,
			language: track.srclang,
			captions: track.kind === 'captions'
		})),
		activeTrackIds: active === null ? [] : [active],
		startSeconds: input.startSeconds,
		autoplay: input.autoplay
	};
}

/** The viewer's subtitle look as a Cast `TextTrackStyle` (colours are #RRGGBBAA). */
export interface CastTextStyle {
	foregroundColor: string;
	backgroundColor: string;
	edgeType: 'NONE' | 'DROP_SHADOW';
	edgeColor: string;
	fontScale: number;
	fontGenericFamily: 'SANS_SERIF' | 'SERIF' | 'MONOSPACED_SANS_SERIF' | 'CASUAL';
}

const CAST_FONTS: Record<SubtitleFont, CastTextStyle['fontGenericFamily']> = {
	sans: 'SANS_SERIF',
	serif: 'SERIF',
	mono: 'MONOSPACED_SANS_SERIF',
	casual: 'CASUAL'
};

/** Position isn't here: the receiver places cues itself. */
export function castTextStyle(settings: SubtitleSettings): CastTextStyle {
	return {
		foregroundColor: `${settings.color}ff`,
		backgroundColor: settings.background ? '#000000cc' : '#00000000',
		edgeType: settings.background ? /* @wc-ignore */ 'NONE' : /* @wc-ignore */ 'DROP_SHADOW',
		edgeColor: '#000000ff',
		fontScale: Math.round((SIZE_SCALE[settings.size] / SIZE_SCALE.medium) * 100) / 100,
		fontGenericFamily: CAST_FONTS[settings.font]
	};
}
