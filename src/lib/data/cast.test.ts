import { describe, expect, it } from 'vitest';
import {
	castEpisodeLabel,
	castHost,
	castLoad,
	castTextStyle,
	episodeCastTitle,
	movieCastTitle,
	nextCastTitle,
	sameCastTitle
} from './cast';
import { DEFAULT_SUBTITLE_SETTINGS } from './subtitle-settings';
import type { Movie, Series, SubtitleTrack } from './types';

const show = {
	kind: 'series',
	id: 'show',
	title: 'Show',
	posterUrl: 'https://img/show.jpg',
	backdropUrl: 'https://img/show-wide.jpg',
	seasons: [
		{
			number: 1,
			posterUrl: 'https://img/s1.jpg',
			episodes: [
				{ id: 'show-s1e1', number: 1, title: 'One', stillUrl: 'https://img/s1e1.jpg' },
				{ id: 'show-s1e2', number: 2, title: 'Two' }
			]
		},
		{ number: 2, episodes: [{ id: 'show-s2e1', number: 1, title: 'Three' }] }
	]
} as unknown as Series;
const movie = { kind: 'movie', id: 'film', title: 'Film', year: 2020 } as Movie;

const track = (id: string, over: Partial<SubtitleTrack> = {}): SubtitleTrack => ({
	id,
	src: `/api/stream/sid/subtitle/${id}.vtt`,
	srclang: 'en',
	label: id,
	kind: 'subtitles',
	default: false,
	forced: false,
	...over
});

describe('cast titles', () => {
	it('describes an episode with its own artwork, falling back to the show', () => {
		expect(episodeCastTitle(show, 'show-s1e1')).toMatchObject({
			title: 'Show',
			episode: { season: 1, number: 1, title: 'One' },
			posterUrl: 'https://img/s1.jpg',
			backdropUrl: 'https://img/s1e1.jpg'
		});
		expect(episodeCastTitle(show, 'show-s2e1')).toMatchObject({
			posterUrl: 'https://img/show.jpg',
			backdropUrl: 'https://img/show-wide.jpg'
		});
		expect(episodeCastTitle(show, 'nope')).toBeNull();
	});

	it('finds the next episode across seasons and stops at the end', () => {
		const second = nextCastTitle(episodeCastTitle(show, 'show-s1e1')!)!;
		expect(second.episodeSlug).toBe('show-s1e2');
		const third = nextCastTitle(second)!;
		expect(third.episodeSlug).toBe('show-s2e1');
		expect(nextCastTitle(third)).toBeNull();
		expect(nextCastTitle(movieCastTitle(movie))).toBeNull();
	});

	it('tells titles apart by kind, slug and episode', () => {
		const a = episodeCastTitle(show, 'show-s1e1');
		expect(sameCastTitle(a, episodeCastTitle(show, 'show-s1e1'))).toBe(true);
		expect(sameCastTitle(a, episodeCastTitle(show, 'show-s1e2'))).toBe(false);
		expect(sameCastTitle(a, null)).toBe(false);
		expect(castEpisodeLabel(a!)).toBe('S1 E1 · One');
		expect(castEpisodeLabel(movieCastTitle(movie))).toBeNull();
	});
});

describe('castLoad', () => {
	const base = {
		title: movieCastTitle(movie),
		origin: 'https://hub.example',
		subtitleId: 'b',
		startSeconds: 90,
		autoplay: true
	};

	it('gives the TV absolute URLs and marks our HLS as fragmented MP4', () => {
		const load = castLoad({
			...base,
			playback: {
				mode: 'hls',
				src: '/api/stream/sid/hls/master.m3u8',
				subtitles: [track('a'), track('b', { kind: 'captions', srclang: 'es' })]
			}
		});
		expect(load.url).toBe('https://hub.example/api/stream/sid/hls/master.m3u8');
		expect(load).toMatchObject({ contentType: 'application/x-mpegurl', fmp4Hls: true });
		expect(load.tracks[1]).toEqual({
			trackId: 2,
			url: 'https://hub.example/api/stream/sid/subtitle/b.vtt',
			label: 'b',
			language: 'es',
			captions: true
		});
		expect(load.activeTrackIds).toEqual([2]);
	});

	it('sends an original file as MP4, without subtitles when none are picked', () => {
		const load = castLoad({
			...base,
			subtitleId: null,
			playback: { mode: 'direct', src: '/api/stream/sid/file', subtitles: [track('a')] }
		});
		expect(load).toMatchObject({ contentType: 'video/mp4', fmp4Hls: false, activeTrackIds: [] });
	});
});

describe('castHost', () => {
	it('spots addresses that only mean this computer', () => {
		expect(castHost('http://localhost:5173')).toEqual({ host: 'localhost:5173', local: true });
		expect(castHost('https://hub.example')).toEqual({ host: 'hub.example', local: false });
		expect(castHost('http://192.168.1.10:3000').local).toBe(false);
	});
});

describe('castTextStyle', () => {
	it('carries colour, box, size and font over', () => {
		expect(castTextStyle(DEFAULT_SUBTITLE_SETTINGS)).toEqual({
			foregroundColor: '#ffffffff',
			backgroundColor: '#000000cc',
			edgeType: 'NONE',
			edgeColor: '#000000ff',
			fontScale: 1,
			fontGenericFamily: 'SANS_SERIF'
		});
		expect(
			castTextStyle({
				...DEFAULT_SUBTITLE_SETTINGS,
				color: '#ffff00',
				background: false,
				size: 'xlarge',
				font: 'mono'
			})
		).toMatchObject({
			foregroundColor: '#ffff00ff',
			backgroundColor: '#00000000',
			edgeType: 'DROP_SHADOW',
			fontScale: 1.7,
			fontGenericFamily: 'MONOSPACED_SANS_SERIF'
		});
	});
});
