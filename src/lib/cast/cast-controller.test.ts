import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CastController, type CastDeps, type CastViewer } from './cast-controller.svelte';
import { FakeCast } from './fake-cast';
import { episodeCastTitle, movieCastTitle } from '$lib/data/cast';
import { DEFAULT_PLAYBACK_SETTINGS } from '$lib/data/playback-settings';
import { DEFAULT_SUBTITLE_SETTINGS } from '$lib/data/subtitle-settings';
import type { PlaybackMarkers } from '$lib/data/markers';
import type { Movie, Series } from '$lib/data/types';
import type { PlaybackDescriptor, PlaybackTarget } from '$lib/playback-client';

const show = {
	kind: 'series',
	id: 'show',
	title: 'Show',
	seasons: [
		{
			number: 1,
			episodes: ['One', 'Two', 'Three'].map((title, i) => ({
				id: `show-s1e${i + 1}`,
				number: i + 1,
				title
			}))
		}
	]
} as unknown as Series;
const episode = (n: number) => episodeCastTitle(show, `show-s1e${n}`)!;
const film = movieCastTitle({ kind: 'movie', id: 'film', title: 'Film' } as Movie);

const viewer = (playback: Partial<CastViewer['playback']> = {}): CastViewer => ({
	account: true,
	audioLanguage: 'default',
	playback: { ...DEFAULT_PLAYBACK_SETTINGS, ...playback },
	subtitles: DEFAULT_SUBTITLE_SETTINGS,
	quality: 'original'
});

function setup(options: { storage?: Map<string, string>; origin?: string; sid?: string } = {}) {
	const tv = new FakeCast();
	const storage = options.storage ?? new Map<string, string>();
	const started: PlaybackTarget[] = [];
	const stopped: string[] = [];
	const beats: Record<string, unknown>[] = [];
	const progress: [string | undefined, number, number][] = [];
	const flushed: (string | undefined)[] = [];
	let terminate: (message: string) => void = () => {};
	let markers: PlaybackMarkers | null = null;
	const deps: CastDeps = {
		loadSdk: () => tv.load(),
		startPlayback: async (target) => {
			started.push(target);
			const sessionId = `${options.sid ?? 'sid'}${started.length}`;
			const direct = target.allowDirect !== false && target.quality === 'original';
			return {
				mode: direct ? 'direct' : 'hls',
				src: `/api/stream/${sessionId}/${direct ? 'file' : 'hls/master.m3u8'}`,
				sessionId,
				subtitles: [
					{
						id: 'en',
						src: `/api/stream/${sessionId}/subtitle/en.vtt`,
						srclang: 'en',
						label: 'English',
						kind: 'subtitles'
					},
					{
						id: 'es',
						src: `/api/stream/${sessionId}/subtitle/es.vtt`,
						srclang: 'es',
						label: 'Spanish',
						kind: 'subtitles'
					}
				],
				audioTracks: [],
				audioTrackId: null,
				markers
			} as unknown as PlaybackDescriptor;
		},
		stopPlayback: (id) => void (id && stopped.push(id)),
		createHeartbeat: (_id, onTerminated) => {
			terminate = onTerminated;
			return { update: (beat) => void beats.push(beat), dispose: () => {} };
		},
		createProgressReporter: (target) => ({
			onProgress: (at, of) => void progress.push([target.episodeSlug ?? target.slug, at, of]),
			flush: () => void flushed.push(target.episodeSlug ?? target.slug)
		}),
		origin: () => options.origin ?? 'https://hub.example',
		storage: () => ({
			getItem: (key) => storage.get(key) ?? null,
			setItem: (key, value) => void storage.set(key, value),
			removeItem: (key) => void storage.delete(key)
		})
	};
	const cast = new CastController(deps);
	cast.setProfile('p1');
	return {
		tv,
		cast,
		storage,
		started,
		stopped,
		beats,
		progress,
		flushed,
		terminate: (message: string) => terminate(message),
		setMarkers: (next: PlaybackMarkers) => (markers = next)
	};
}

/** Let the controller's chain of awaits run. */
const settle = async () => {
	for (let i = 0; i < 20; i++) await Promise.resolve();
};

async function playing(
	title = film,
	at = 0,
	options: Parameters<typeof setup>[0] = {},
	v = viewer()
) {
	const ctx = setup(options);
	await ctx.cast.connect();
	ctx.cast.play(title, at, v);
	await settle();
	ctx.tv.media!.report('PLAYING', { time: at, duration: 1000 });
	return ctx;
}

beforeEach(() => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => new Response('{}'))
	);
});

describe('CastController', () => {
	it('connects, and sends the title to the TV at the right place', async () => {
		const { cast, tv, started } = await playing(episode(1), 120);
		expect(cast).toMatchObject({ connected: true, deviceName: 'Living room', status: 'playing' });
		expect(started[0]).toMatchObject({
			device: 'cast',
			castDevice: 'Living room',
			episodeSlug: 'show-s1e1',
			startSeconds: 120
		});
		expect(tv.loads[0]).toMatchObject({ currentTime: 120, autoplay: true, activeTrackIds: [1] });
		expect(tv.loads[0].media).toMatchObject({
			contentId: 'https://hub.example/api/stream/sid1/file',
			metadata: { seriesTitle: 'Show', title: 'One', season: 1, episode: 1 }
		});
	});

	it('stays quiet when the viewer closes the picker', async () => {
		const { cast, tv } = setup();
		tv.cancelPicker = true;
		await cast.connect();
		expect(cast).toMatchObject({ connected: false, connecting: false, message: null });
	});

	it('does nothing when a page shows the title that already plays', async () => {
		const { cast, started } = await playing(film);
		cast.play({ ...film }, 0, viewer());
		await settle();
		expect(started).toHaveLength(1);
	});

	it('reports position and state, and only for what is loaded now', async () => {
		const { cast, tv, progress, beats } = await playing(episode(1));
		const old = tv.media!;
		tv.tick(42);
		expect(cast.position).toBe(42);
		expect(progress.at(-1)).toEqual(['show-s1e1', 42, 1000]);
		old.report('PAUSED');
		expect(beats.at(-1)).toMatchObject({ state: 'paused', positionSeconds: 42 });
		cast.play(episode(3), 0, viewer());
		old.report('IDLE', { idleReason: 'INTERRUPTED' });
		expect(cast.status).toBe('loading');
		await settle();
		tv.media!.report('PLAYING', { time: 0, duration: 900 });
		tv.tick(1);
		expect(progress.at(-1)).toEqual(['show-s1e3', 1, 900]);
	});

	it('turns to the transcoder when the TV refuses the original file', async () => {
		const ctx = setup();
		ctx.tv.refuse = (load) => load.media.contentId.endsWith('/file');
		await ctx.cast.connect();
		ctx.cast.play(film, 300, viewer());
		await settle();
		expect(ctx.started.map((s) => s.allowDirect)).toEqual([true, false]);
		expect(ctx.stopped).toEqual(['sid1']);
		expect(ctx.tv.loads[1]).toMatchObject({ currentTime: 300 });
		expect(ctx.tv.loads[1].media.contentType).toBe('application/x-mpegurl');
	});

	it('restarts a failing transcode once, then says why it gave up', async () => {
		const ctx = setup();
		ctx.tv.refuse = () => true;
		await ctx.cast.connect();
		ctx.cast.play(film, 0, viewer());
		await settle();
		await settle();
		expect(ctx.started).toHaveLength(3);
		expect(ctx.cast.status).toBe('error');
		expect(ctx.cast.error).toContain('hub.example');
		expect(ctx.stopped).toHaveLength(3);
	});

	it('does not retry an address only this computer knows', async () => {
		const ctx = setup({ origin: 'http://localhost:5173' });
		ctx.tv.refuse = () => true;
		await ctx.cast.connect();
		ctx.cast.play(film, 0, viewer());
		await settle();
		expect(ctx.started).toHaveLength(1);
		expect(ctx.cast.error).toContain('localhost:5173');
	});

	it('keeps the place and the pause when the quality changes', async () => {
		const { cast, tv, started } = await playing(film);
		tv.tick(500);
		tv.media!.report('PAUSED');
		cast.setQuality('720p');
		await settle();
		expect(started[1]).toMatchObject({ quality: '720p', startSeconds: 500 });
		expect(tv.loads[1]).toMatchObject({ currentTime: 500, autoplay: false });
	});

	it('switches subtitles on the TV without reloading', async () => {
		const { cast, tv } = await playing(film);
		cast.setSubtitle(cast.playback!.subtitles[1]);
		expect(tv.media!.activeTrackIds).toEqual([2]);
		cast.setSubtitle(null);
		expect(tv.media!.activeTrackIds).toEqual([]);
		expect(tv.loads).toHaveLength(1);
	});

	it('holds the slider at a seek until the TV confirms it', async () => {
		const { cast, tv } = await playing(film);
		cast.seek(400);
		tv.remote.emit('CURRENT_TIME_CHANGED');
		expect(cast.position).toBe(400);
		expect(tv.player.currentTime).toBe(400);
		tv.media!.report('PLAYING', { time: 401 });
		expect(cast.position).toBe(401);
		cast.seek(5000);
		expect(cast.position).toBe(1000);
	});

	it('goes on to the next episode by itself, through the page when one follows', async () => {
		const { cast, tv, started, progress } = await playing(episode(1));
		tv.media!.report('IDLE', { idleReason: 'FINISHED' });
		await settle();
		expect(progress).toContainEqual(['show-s1e1', 1000, 1000]);
		expect(cast.title?.episodeSlug).toBe('show-s1e2');
		expect(started).toHaveLength(2);

		const navigate = vi.fn();
		const release = cast.follow(navigate);
		tv.media!.report('PLAYING', { duration: 900 });
		tv.media!.report('IDLE', { idleReason: 'FINISHED' });
		expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ episodeSlug: 'show-s1e3' }));
		expect(started).toHaveLength(2);
		release();
	});

	it('stops after the last episode, with autoplay off, and when "Still watching?" is due', async () => {
		const last = await playing(episode(3));
		last.tv.media!.report('IDLE', { idleReason: 'FINISHED' });
		expect(last.cast.status).toBe('ended');

		const off = await playing(episode(1), 0, {}, viewer({ autoplayNext: false }));
		off.tv.media!.report('IDLE', { idleReason: 'FINISHED' });
		expect(off.cast).toMatchObject({ status: 'ended', connected: true });

		const asks = viewer({ stillWatching: { enabled: true, episodes: 2, minutes: 120 } });
		const still = await playing(episode(1), 0, {}, asks);
		for (let i = 0; i < 2; i++) {
			still.tv.media!.report('IDLE', { idleReason: 'FINISHED' });
			await settle();
			still.tv.media!.report('PLAYING');
		}
		expect(still.cast.title?.episodeSlug).toBe('show-s1e3');
	});

	it('skips an intro it plays into, and leaves one the viewer jumps to', async () => {
		const markers = { intro: { start: 60, end: 90, autoSkip: true }, credits: null };
		const auto = viewer({ skipIntro: 'auto' });
		const run = async () => {
			const ctx = setup();
			ctx.setMarkers(markers);
			await ctx.cast.connect();
			ctx.cast.play(episode(1), 50, auto);
			await settle();
			ctx.tv.media!.report('PLAYING', { time: 50, duration: 1000 });
			return ctx;
		};
		const played = await run();
		played.tv.tick(59.5);
		played.tv.tick(60.5);
		expect(played.cast.position).toBe(90);

		const jumped = await run();
		jumped.cast.seek(60.5);
		jumped.tv.media!.report('PLAYING', { time: 60.5 });
		expect(jumped.cast.position).toBe(60.5);
	});

	it('takes the running cast back after a reload', async () => {
		const before = await playing(episode(2), 0);
		before.tv.tick(321);
		const after = setup({ storage: before.storage, sid: 'new' });
		expect(after.cast.resuming).toBe(true);
		await after.cast.resume();
		after.tv.media = before.tv.media;
		after.tv.media!.playerState = 'PLAYING';
		after.tv.join('SESSION_RESUMED');
		expect(after.cast).toMatchObject({
			connected: true,
			resuming: false,
			status: 'playing',
			position: 321
		});
		expect(after.cast.title?.episodeSlug).toBe('show-s1e2');
		// The page mounts with the same title: the TV isn't disturbed.
		after.cast.play(episode(2), 0, viewer());
		await settle();
		expect(after.started).toHaveLength(0);
	});

	it('gives the page back when the TV does not answer after a reload', async () => {
		vi.useFakeTimers();
		try {
			const storage = new Map((await playing(film)).storage);
			const { cast } = setup({ storage });
			await cast.resume();
			expect(cast.resuming).toBe(true);
			vi.advanceTimersByTime(6_000);
			expect(cast.resuming).toBe(false);
			expect(storage.size).toBe(0);
		} finally {
			vi.useRealTimers();
		}
	});

	it('hands the position to the local player when the TV disconnects', async () => {
		const { cast, tv, stopped, storage } = await playing(film);
		tv.tick(700);
		tv.end();
		expect(cast).toMatchObject({ connected: false, title: null, status: 'idle' });
		expect(stopped).toEqual(['sid1']);
		expect(storage.size).toBe(0);
		expect(cast.takeHandoff(film)).toBe(700);
		expect(cast.takeHandoff(film)).toBeNull();
	});

	it('stops casting when the profile changes', async () => {
		const { cast, stopped, flushed } = await playing(film);
		cast.setProfile('p1');
		expect(cast.connected).toBe(true);
		cast.setProfile('p2');
		await settle();
		expect(cast.connected).toBe(false);
		expect(stopped).toEqual(['sid1']);
		// The hub already counts every save for the new profile.
		expect(flushed).toEqual([]);
	});

	it("never hands one profile's position to the next one", async () => {
		const switched = await playing(film);
		switched.tv.tick(700);
		switched.cast.setProfile('p2');
		await settle();
		expect(switched.cast.takeHandoff(film)).toBeNull();

		const stopped = await playing(film);
		stopped.tv.tick(700);
		await stopped.cast.stop();
		stopped.cast.setProfile('p2');
		expect(stopped.cast.takeHandoff(film)).toBeNull();
	});

	it('is released for a watch party: saved, stopped, and nothing handed over', async () => {
		const { cast, tv, stopped, flushed, storage } = await playing(film);
		tv.tick(700);
		await cast.release();
		expect(cast).toMatchObject({ connected: false, title: null, status: 'idle' });
		expect(flushed).toEqual(['film']);
		expect(stopped).toEqual(['sid1']);
		expect(storage.size).toBe(0);
		expect(cast.takeHandoff(film)).toBeNull();
	});

	it('is released while a title is still opening, or with nothing on', async () => {
		const opening = setup();
		await opening.cast.connect();
		opening.cast.play(film, 0, viewer());
		await opening.cast.release();
		await settle();
		expect(opening.cast.connected).toBe(false);
		expect(opening.stopped).toEqual(['sid1']);
		expect(opening.tv.loads).toHaveLength(0);

		const idle = setup();
		await idle.cast.release();
		await idle.cast.connect();
		await idle.cast.release();
		expect(idle.cast).toMatchObject({ connected: false, status: 'idle' });
	});

	it('saves the position when the viewer stops casting', async () => {
		const { cast, flushed } = await playing(film);
		await cast.stop();
		expect(flushed).toEqual(['film']);
	});

	it('stops the TV when an administrator ends the stream', async () => {
		const ctx = await playing(film);
		ctx.terminate('Stopped by an administrator.');
		expect(ctx.tv.commands).toContain('stop');
		expect(ctx.cast).toMatchObject({ status: 'error', error: 'Stopped by an administrator.' });
	});

	it('drops a hub session that arrives after the viewer moved on', async () => {
		const ctx = setup();
		await ctx.cast.connect();
		ctx.cast.play(film, 0, viewer());
		ctx.cast.play(episode(1), 0, viewer());
		await settle();
		expect(ctx.stopped).toContain('sid1');
		expect(ctx.tv.loads).toHaveLength(1);
		expect(ctx.cast.title?.slug).toBe('show');
	});
});
