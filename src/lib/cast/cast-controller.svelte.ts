/**
 * Google Cast: the TV, what it plays, and the hub session behind it. One per app,
 * created by the root layout and shared through context, because the TV keeps
 * playing while the viewer leaves the watch page and browses.
 *
 * The TV fetches the stream itself (Google's default receiver), so a cast is an
 * ordinary playback session with `device: 'cast'`. This class starts and stops
 * it, sends its heartbeats and progress, and replaces it when the viewer picks
 * another quality, audio track or episode; the Cast session outlives all of that.
 *
 * `@videojs/google-cast` isn't used for this: its provider forgets a running
 * session whenever the player element is rebuilt, which the watch pages do for
 * every one of those changes.
 */

import { createContext } from 'svelte';
import {
	preferenceForAudioTrack,
	saveAudioLanguage,
	storeAudioPreference
} from '$lib/audio-preference';
import {
	castHost,
	castLoad,
	castTextStyle,
	castTrackId,
	nextCastTitle,
	sameCastTitle,
	type CastStatus,
	type CastTitle
} from '$lib/data/cast';
import { enteredByPlayback } from '$lib/data/markers';
import { stillWatchingDueForEpisode, type PlaybackSettings } from '$lib/data/playback-settings';
import type { SubtitleSettings } from '$lib/data/subtitle-settings';
import type { PlayerState } from '$lib/data/stats';
import type { AudioTrack, SubtitleTrack } from '$lib/data/types';
import {
	createHeartbeat,
	createProgressReporter,
	startPlayback,
	stopPlayback,
	type PlaybackDescriptor,
	type PlaybackTarget
} from '$lib/playback-client';
import { storeQuality, type QualityId } from '$lib/playback-quality';
import {
	loadSubtitlePreference,
	pickSubtitleTrack,
	preferenceForTrack,
	preferenceFromLanguage,
	saveSubtitleLanguage,
	storeSubtitlePreference
} from '$lib/subtitle-preference';
import { loadCastSdk, toLoadRequest } from './cast-sdk';

/** The viewer's choices a cast needs after the watch page is gone. */
export interface CastViewer {
	/** Signed in: language picks are saved to the profile, not only to this browser. */
	account: boolean;
	audioLanguage: string;
	playback: PlaybackSettings;
	subtitles: SubtitleSettings;
	quality: QualityId;
}

/** What the tab remembers, so a reload can take the running cast back. */
interface SavedCast {
	profileId: string | null;
	src: string;
	title: CastTitle;
	viewer: CastViewer;
	playback: PlaybackDescriptor;
	audioTrackId: string | null;
	subtitleId: string | null;
	directRefused: boolean;
}

/** Replaced by the tests. */
export interface CastDeps {
	loadSdk: typeof loadCastSdk;
	startPlayback: typeof startPlayback;
	stopPlayback: typeof stopPlayback;
	createHeartbeat: typeof createHeartbeat;
	createProgressReporter: typeof createProgressReporter;
	/** The hub's address as this page knows it; the TV has to reach the same one. */
	origin: () => string;
	storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
}

const browserDeps: CastDeps = {
	loadSdk: loadCastSdk,
	startPlayback,
	stopPlayback,
	createHeartbeat,
	createProgressReporter,
	origin: () => location.origin,
	storage: () => (typeof sessionStorage === 'undefined' ? null : sessionStorage)
};

const STORAGE_KEY = 'finderella:cast';
/** Google's default media receiver. */
const RECEIVER_APP_ID = /* @wc-ignore */ 'CC1AD845';
/** After a reload: how long the SDK may take to find the TV again before the page plays locally. */
const RESUME_TIMEOUT_MS = 5_000;
const MESSAGE_MS = 8_000;
/** Playing this long clears the one automatic restart a failing stream gets. */
const HEALTHY_SECONDS = 30;

export class CastController {
	/** A TV is connected: watch pages play there instead of here. */
	connected = $state(false);
	/** The viewer is choosing a TV. */
	connecting = $state(false);
	/** After a reload: waiting to learn whether the TV is still ours. */
	resuming = $state(false);
	deviceName: string | null = $state(null);

	title: CastTitle | null = $state.raw(null);
	/** The hub session the TV plays; null while one starts. */
	playback: PlaybackDescriptor | null = $state.raw(null);
	status: CastStatus = $state('idle');
	/** Why `status` is 'error'. */
	error: string | null = $state(null);
	position = $state(0);
	/** 0 until the TV has read it. */
	duration = $state(0);
	volume = $state(1);
	muted = $state(false);
	quality: QualityId = $state('original');
	subtitleId: string | null = $state(null);
	/** A short note over the page ("Couldn't connect…"). */
	message: string | null = $state(null);

	next = $derived(this.title ? nextCastTitle(this.title) : null);

	#deps: CastDeps;
	#sdk: Promise<cast.framework.CastContext> | null = null;
	#player: cast.framework.RemotePlayer | null = null;
	#remote: cast.framework.RemotePlayerController | null = null;

	#viewer: CastViewer | null = null;
	#profileId: string | null | undefined;
	#saved: SavedCast | null = null;
	#resumeTimer: ReturnType<typeof setTimeout> | undefined;
	#messageTimer: ReturnType<typeof setTimeout> | undefined;

	/** Bumped by every start and stop; async work from an earlier one sees it and gives up. */
	#run = 0;
	#starting: AbortController | null = null;
	#media: chrome.cast.media.Media | null = null;
	#unwatch: (() => void) | null = null;
	#heartbeat: ReturnType<typeof createHeartbeat> | null = null;
	#reporter: ReturnType<typeof createProgressReporter> | null = null;
	#audioTrackId: string | null = null;
	/** The TV turned this title's original file down: only transcodes from here on. */
	#directRefused = false;
	/** This stream already had its automatic restart. */
	#restarted = false;
	#startedFrom = 0;
	/** A seek was sent and the TV hasn't confirmed it; its clock still runs at the old place. */
	#seeking = false;
	#previousTime: number | null = null;
	#introSkipped = false;
	#creditsSkipped = false;
	#autoAdvances = 0;

	#navigate: ((next: CastTitle) => void) | null = null;
	/** Where the last cast stopped, for the local player that takes over. */
	#handoff: { title: CastTitle; position: number } | null = null;

	constructor(deps: Partial<CastDeps> = {}) {
		this.#deps = { ...browserDeps, ...deps };
		this.#saved = this.#readSaved();
		this.resuming = this.#saved !== null;
	}

	// ---------- the TV ----------

	/** Let the viewer pick a TV. Must run from a click: the browser's picker needs one. */
	async connect(): Promise<void> {
		if (this.connected || this.connecting) return;
		this.connecting = true;
		this.message = null;
		try {
			const context = await this.#ready();
			const code = await context.requestSession();
			if (code) throw code;
		} catch (err) {
			if (err !== 'cancel') this.#flash(connectFailedText());
		} finally {
			this.connecting = false;
		}
	}

	/** Stop the TV and disconnect from it. */
	async stop(): Promise<void> {
		if (!this.connected) return;
		const context = await this.#ready();
		context.endCurrentSession(true);
	}

	/**
	 * Stop the TV because something else takes over: a watch party, or another
	 * profile. Unlike `stop`, the local player doesn't carry on where the TV was.
	 */
	async release(): Promise<void> {
		this.#handoff = null;
		if (!this.connected) return;
		// Finished first: only a title that is still on is handed over.
		this.#finish();
		await this.stop();
	}

	/**
	 * Take a cast back after a reload. Loads Google's script without a click, which
	 * is fine here: this tab was casting, so the viewer already chose to.
	 */
	async resume(): Promise<void> {
		if (!this.#saved || this.#sdk) return;
		try {
			// The SDK rejoins by itself and reports SESSION_RESUMED.
			await this.#ready();
			if (this.resuming) {
				this.#resumeTimer = setTimeout(() => this.#giveUpResuming(), RESUME_TIMEOUT_MS);
			}
		} catch {
			this.#giveUpResuming();
		}
	}

	/** `#saved` stays: a TV that answers late is still taken back, from whatever the page does by then. */
	#giveUpResuming(): void {
		this.#forget();
		this.resuming = false;
	}

	/** The root layout reports the active profile; a cast never carries over to another one. */
	setProfile(profileId: string | null): void {
		const changed = this.#profileId !== undefined && this.#profileId !== profileId;
		this.#profileId = profileId;
		if (!changed) return;
		// Without its last save: the hub has switched already and would store it for the new profile.
		this.#reporter = null;
		void this.release();
	}

	#ready(): Promise<cast.framework.CastContext> {
		this.#sdk ??= this.#init().catch((err) => {
			this.#sdk = null;
			throw err;
		});
		return this.#sdk;
	}

	async #init(): Promise<cast.framework.CastContext> {
		const framework = await this.#deps.loadSdk();
		const context = framework.CastContext.getInstance();
		const { SessionState, CastContextEventType, RemotePlayerEventType } = framework;

		const player = new framework.RemotePlayer();
		const remote = new framework.RemotePlayerController(player);
		const onVolume = () => {
			this.volume = player.volumeLevel;
			this.muted = player.isMuted;
		};
		remote.addEventListener(RemotePlayerEventType.VOLUME_LEVEL_CHANGED, onVolume);
		remote.addEventListener(RemotePlayerEventType.IS_MUTED_CHANGED, onVolume);
		remote.addEventListener(RemotePlayerEventType.CURRENT_TIME_CHANGED, this.#onTick);
		this.#player = player;
		this.#remote = remote;

		context.addEventListener(CastContextEventType.SESSION_STATE_CHANGED, (event) => {
			if (
				event.sessionState === SessionState.SESSION_STARTED ||
				event.sessionState === SessionState.SESSION_RESUMED
			) {
				this.#onConnected(event.session);
				onVolume();
			} else if (event.sessionState === SessionState.SESSION_ENDED) {
				this.#onDisconnected();
			}
		});
		// Last: setting the options is what makes the SDK rejoin a session.
		context.setOptions({
			receiverApplicationId: RECEIVER_APP_ID,
			// This tab only: another tab of the hub keeps playing where it is.
			autoJoinPolicy: chrome.cast.AutoJoinPolicy.TAB_AND_ORIGIN_SCOPED,
			resumeSavedSession: true
		});
		return context;
	}

	#onConnected(session: cast.framework.CastSession): void {
		clearTimeout(this.#resumeTimer);
		this.deviceName = session.getCastDevice().friendlyName;
		const media = session.getMediaSession();
		// The connection dropped and came back: same title, maybe a new media object.
		if (this.connected) {
			if (media && this.#media && media !== this.#media) this.#watch(media);
			return;
		}
		const saved = this.#saved;
		this.#saved = null;
		if (saved && saved.profileId === (this.#profileId ?? null) && media) {
			if (media.media?.contentId === saved.src) this.#adopt(saved, media);
		}
		if (!this.title) this.#forget();
		// Last, so a watch page that reacts to it already sees the title that plays.
		this.connected = true;
		this.resuming = false;
	}

	#onDisconnected(): void {
		this.#handoff =
			this.title && this.status !== 'ended' ? { title: this.title, position: this.position } : null;
		this.#endPlayback();
		this.#forget();
		this.title = null;
		this.error = null;
		this.status = 'idle';
		this.position = 0;
		this.duration = 0;
		this.#viewer = null;
		this.connected = false;
		this.resuming = false;
	}

	/** Where this title stopped on the TV, once; null when it wasn't the one playing. */
	takeHandoff(title: CastTitle): number | null {
		const handoff = this.#handoff;
		this.#handoff = null;
		return handoff && sameCastTitle(handoff.title, title) ? handoff.position : null;
	}

	// ---------- what plays ----------

	/** Play a title on the TV; nothing happens when it is already the one playing. */
	play(title: CastTitle, startSeconds: number, viewer: CastViewer): void {
		this.#viewer = viewer;
		const running = this.status !== 'ended' && this.status !== 'error';
		if (running && sameCastTitle(this.title, title)) return;
		// A TV gets at most 1080p, so "up to 4K" only means "the best there is".
		this.quality = viewer.quality === '2160p' ? 'original' : viewer.quality;
		this.#audioTrackId = null;
		this.#directRefused = false;
		this.#restarted = false;
		void this.#start(title, startSeconds);
	}

	/**
	 * A watch page that shows the title being cast: the next episode then goes
	 * through it, so page and TV stay on the same one. Returns the release function.
	 */
	follow(navigate: (next: CastTitle) => void): () => void {
		this.#navigate = navigate;
		return () => {
			if (this.#navigate === navigate) this.#navigate = null;
		};
	}

	playNext(): void {
		this.#touch();
		if (this.next) this.#advance(this.next);
	}

	/** After an error, or to watch a finished title again. */
	restart(startSeconds = this.position): void {
		this.#touch();
		this.#restarted = false;
		if (this.title) void this.#start(this.title, startSeconds);
	}

	setQuality(quality: QualityId): void {
		this.#touch();
		if (quality === this.quality || !this.title) return;
		storeQuality(quality);
		this.quality = quality;
		if (this.#viewer) this.#viewer = { ...this.#viewer, quality };
		void this.#start(this.title, this.position);
	}

	setAudio(track: AudioTrack): void {
		this.#touch();
		if (!this.title || track.id === this.playback?.audioTrackId) return;
		const language = preferenceForAudioTrack(track);
		if (language && this.#viewer) {
			this.#viewer = { ...this.#viewer, audioLanguage: language };
			storeAudioPreference(language);
			if (this.#viewer.account) void saveAudioLanguage(language);
		}
		this.#audioTrackId = track.id;
		void this.#start(this.title, this.position);
	}

	setSubtitle(track: SubtitleTrack | null): void {
		this.#touch();
		const media = this.#media;
		if (!media || !this.playback) return;
		this.subtitleId = track?.id ?? null;
		const id = castTrackId(this.playback.subtitles, this.subtitleId);
		media.editTracksInfo(
			new chrome.cast.media.EditTracksInfoRequest(id === null ? [] : [id]),
			() => {},
			() => this.#flash(subtitlesFailedText())
		);
		this.#heartbeat?.update({ subtitleTrackId: this.subtitleId });
		this.#save();
		const preference = preferenceForTrack(track);
		if (!preference) return;
		storeSubtitlePreference(preference);
		if (preference !== 'off' && this.#viewer) {
			const subtitles = { ...this.#viewer.subtitles, language: preference.language };
			this.#viewer = { ...this.#viewer, subtitles };
		}
		if (this.#viewer?.account) void saveSubtitleLanguage(preference);
	}

	togglePlay(): void {
		this.#touch();
		if (this.#media) this.#remote?.playOrPause();
	}

	seek(seconds: number): void {
		this.#touch();
		this.#seekTo(seconds);
	}

	seekBy(seconds: number): void {
		this.seek(this.position + seconds);
	}

	setVolume(level: number): void {
		if (!this.#player || !this.#remote) return;
		this.volume = Math.min(1, Math.max(0, level));
		this.#player.volumeLevel = this.volume;
		this.#remote.setVolumeLevel();
		if (this.muted && this.volume > 0) this.#remote.muteOrUnmute();
	}

	toggleMute(): void {
		this.#remote?.muteOrUnmute();
	}

	/** The page is going away: save the position, and leave the TV playing. */
	flush(): void {
		this.#reporter?.flush(true);
	}

	// ---------- one hub session ----------

	async #start(title: CastTitle, startSeconds: number): Promise<void> {
		const viewer = this.#viewer;
		if (!viewer) return;
		const autoplay = this.status !== 'paused' || !sameCastTitle(this.title, title);
		this.#endPlayback();
		const run = this.#run;
		const starting = new AbortController();
		this.#starting = starting;

		this.title = title;
		this.status = 'loading';
		this.error = null;
		this.position = startSeconds;
		this.duration = 0;
		this.#startedFrom = startSeconds;
		this.#seeking = false;
		this.#previousTime = null;
		this.#introSkipped = false;
		this.#creditsSkipped = false;

		const target: PlaybackTarget = {
			kind: title.kind,
			slug: title.slug,
			episodeSlug: title.episodeSlug
		};
		let playback: PlaybackDescriptor;
		try {
			playback = await this.#deps.startPlayback(
				{
					...target,
					startSeconds,
					quality: this.quality,
					audioTrackId: this.#audioTrackId,
					audioLanguage: viewer.audioLanguage,
					audioChannels: viewer.playback.audioChannels,
					device: 'cast',
					allowDirect: !this.#directRefused,
					castDevice: this.deviceName
				},
				starting.signal
			);
		} catch (err) {
			// The hub words these for viewers ("The device holding this title is offline…").
			if (run === this.#run) this.#fail((err as Error).message);
			return;
		}
		if (run !== this.#run) {
			this.#deps.stopPlayback(playback.sessionId);
			return;
		}

		this.playback = playback;
		this.subtitleId = this.#pickSubtitle(playback.subtitles, viewer);
		this.#track(playback.sessionId, target);

		const session = (await this.#ready()).getCurrentSession();
		if (run !== this.#run || !session) return;
		const load = castLoad({
			title,
			playback,
			origin: this.#deps.origin(),
			subtitleId: this.subtitleId,
			startSeconds,
			autoplay
		});
		try {
			await session.loadMedia(toLoadRequest(load, castTextStyle(viewer.subtitles)));
		} catch {
			if (run === this.#run) this.#recover();
			return;
		}
		if (run !== this.#run) return;
		const media = session.getMediaSession();
		if (!media) {
			this.#recover();
			return;
		}
		this.#save(load.url);
		this.#watch(media);
	}

	/** Heartbeats and progress for a hub session, as the watch pages send them. */
	#track(sessionId: string, target: PlaybackTarget): void {
		this.#heartbeat = this.#deps.createHeartbeat(sessionId, (message) => {
			// An administrator stopped the stream.
			this.#remote?.stop();
			this.#fail(message);
		});
		this.#heartbeat.update({ subtitleTrackId: this.subtitleId });
		this.#reporter = this.#deps.createProgressReporter(target);
	}

	/** Let go of the hub session and of everything still under way for it. */
	#endPlayback(): void {
		this.#run++;
		this.#starting?.abort();
		this.#starting = null;
		this.#unwatch?.();
		this.#unwatch = null;
		this.#media = null;
		this.#heartbeat?.dispose();
		this.#heartbeat = null;
		this.#reporter?.flush();
		this.#reporter = null;
		if (this.playback) this.#deps.stopPlayback(this.playback.sessionId);
		this.playback = null;
	}

	/** A signed-in viewer's language comes from the profile, a guest's from this browser. */
	#pickSubtitle(tracks: SubtitleTrack[], viewer: CastViewer): string | null {
		const preference =
			(viewer.account ? null : loadSubtitlePreference()) ??
			preferenceFromLanguage(viewer.subtitles.language);
		return pickSubtitleTrack(tracks, preference)?.id ?? null;
	}

	#watch(media: chrome.cast.media.Media): void {
		this.#unwatch?.();
		const onUpdate = () => this.#onMedia(media);
		media.addUpdateListener(onUpdate);
		this.#unwatch = () => media.removeUpdateListener(onUpdate);
		this.#media = media;
		this.#onMedia(media);
	}

	/** The TV reported something about the media this class loaded (never about an older one). */
	#onMedia(media: chrome.cast.media.Media): void {
		const { PlayerState, IdleReason } = chrome.cast.media;
		this.#seeking = false;
		if (media.media?.duration) this.duration = media.media.duration;
		switch (media.playerState) {
			case PlayerState.PLAYING:
				this.status = 'playing';
				break;
			case PlayerState.PAUSED:
				this.status = 'paused';
				break;
			case PlayerState.BUFFERING:
				if (this.status !== 'loading') this.status = 'buffering';
				break;
			case PlayerState.IDLE:
				// No reason yet: it is still opening the stream.
				if (media.idleReason === IdleReason.FINISHED) this.#onFinished();
				else if (media.idleReason === IdleReason.ERROR) this.#recover();
				else if (media.idleReason) this.#finish();
				return;
		}
		this.#onTick();
		const state = HEARTBEAT_STATES[this.status];
		if (state) this.#beat(state);
	}

	/** About once a second while the TV plays. */
	#onTick = (): void => {
		const media = this.#media;
		if (!media || this.#seeking || this.status === 'loading') return;
		const now = media.getEstimatedTime();
		this.position = now;
		if (this.duration > 0) this.#reporter?.onProgress(now, this.duration);
		this.#heartbeat?.update({
			positionSeconds: now,
			durationSeconds: this.duration > 0 ? this.duration : null
		});
		if (now - this.#startedFrom > HEALTHY_SECONDS) this.#restarted = false;
		this.#followMarkers(now);
	};

	#beat(state: PlayerState): void {
		this.#heartbeat?.update({
			state,
			positionSeconds: this.position,
			durationSeconds: this.duration > 0 ? this.duration : null
		});
	}

	#seekTo(seconds: number): void {
		if (!this.#media || !this.#player || !this.#remote) return;
		const end = this.duration > 0 ? this.duration : Infinity;
		this.position = Math.min(end, Math.max(0, seconds));
		this.#seeking = true;
		this.#player.currentTime = this.position;
		this.#remote.seek();
	}

	/** "Skip automatically" works from here, so it also does while the viewer browses. */
	#followMarkers(now: number): void {
		const previous = this.#previousTime;
		this.#previousTime = now;
		const markers = this.playback?.markers;
		const settings = this.#viewer?.playback;
		if (!markers || !settings) return;
		const { intro, credits } = markers;
		if (
			intro?.autoSkip &&
			settings.skipIntro === 'auto' &&
			!this.#introSkipped &&
			enteredByPlayback(previous, now, intro)
		) {
			this.#introSkipped = true;
			this.#seekTo(intro.end);
			return;
		}
		if (
			credits?.autoSkip &&
			settings.skipCredits === 'auto' &&
			!this.#creditsSkipped &&
			enteredByPlayback(previous, now, credits)
		) {
			this.#creditsSkipped = true;
			// Credits with a scene after them: jump to it. Otherwise only ever on to a next episode.
			if (!credits.toEnd) this.#seekTo(credits.end);
			else if (this.#mayAdvance()) this.#autoAdvance();
		}
	}

	#onFinished(): void {
		if (this.duration > 0) {
			this.position = this.duration;
			this.#reporter?.onProgress(this.duration, this.duration);
		}
		if (this.#mayAdvance()) this.#autoAdvance();
		else this.#finish();
	}

	/** Nothing more plays by itself; the TV stays connected. */
	#finish(): void {
		this.#endPlayback();
		this.#forget();
		this.status = 'ended';
	}

	/** Autoplay is on, there is a next episode, and "Still watching?" isn't due. */
	#mayAdvance(): boolean {
		const settings = this.#viewer?.playback;
		return (
			!!settings?.autoplayNext &&
			!!this.next &&
			!stillWatchingDueForEpisode(this.#autoAdvances, settings.stillWatching)
		);
	}

	#autoAdvance(): void {
		this.#autoAdvances++;
		if (this.next) this.#advance(this.next);
	}

	#advance(next: CastTitle): void {
		this.#audioTrackId = null;
		this.#directRefused = false;
		this.#restarted = false;
		if (this.#navigate) {
			// The page's own navigation ends in play(), with the episode's saved position.
			this.#endPlayback();
			this.status = 'loading';
			this.#navigate(next);
		} else {
			void this.#start(next, 0);
		}
	}

	/**
	 * The TV couldn't play what it was given. The original file is worth one try as a
	 * transcode; a transcode is worth one restart, because the device drops one that
	 * was paused for a few minutes.
	 */
	#recover(): void {
		const { title, playback } = this;
		const { host, local } = castHost(this.#deps.origin());
		if (title && playback?.mode === 'direct' && !local) {
			this.#directRefused = true;
			void this.#start(title, this.position);
		} else if (title && !this.#restarted && !local) {
			this.#restarted = true;
			void this.#start(title, this.position);
		} else {
			this.#fail(local ? loopbackText(host) : unreachableText(host));
		}
	}

	#fail(message: string): void {
		this.#endPlayback();
		this.#forget();
		this.error = message;
		this.status = 'error';
	}

	/** Any use of the remote means somebody is watching. */
	#touch(): void {
		this.#autoAdvances = 0;
	}

	#flash(message: string): void {
		this.message = message;
		clearTimeout(this.#messageTimer);
		this.#messageTimer = setTimeout(() => (this.message = null), MESSAGE_MS);
	}

	// ---------- surviving a reload ----------

	#src: string | null = null;

	#save(src: string | null = this.#src): void {
		this.#src = src;
		if (!src || !this.title || !this.playback || !this.#viewer) return;
		const saved: SavedCast = {
			profileId: this.#profileId ?? null,
			src,
			title: this.title,
			viewer: { ...this.#viewer, quality: this.quality },
			playback: this.playback,
			audioTrackId: this.#audioTrackId,
			subtitleId: this.subtitleId,
			directRefused: this.#directRefused
		};
		try {
			this.#deps.storage()?.setItem(STORAGE_KEY, JSON.stringify(saved));
		} catch {
			// Storage full or blocked: a reload then starts the title again.
		}
	}

	#forget(): void {
		this.#src = null;
		try {
			this.#deps.storage()?.removeItem(STORAGE_KEY);
		} catch {
			// Nothing was saved either.
		}
	}

	#readSaved(): SavedCast | null {
		try {
			const raw = this.#deps.storage()?.getItem(STORAGE_KEY);
			return raw ? (JSON.parse(raw) as SavedCast) : null;
		} catch {
			return null;
		}
	}

	/** The TV still plays what this tab started before the reload. */
	#adopt(saved: SavedCast, media: chrome.cast.media.Media): void {
		this.#viewer = saved.viewer;
		this.quality = saved.viewer.quality;
		this.title = saved.title;
		this.playback = saved.playback;
		this.subtitleId = saved.subtitleId;
		this.#audioTrackId = saved.audioTrackId;
		this.#directRefused = saved.directRefused;
		this.#src = saved.src;
		this.status = 'buffering';
		this.#startedFrom = media.getEstimatedTime();
		this.#track(saved.playback.sessionId, {
			kind: saved.title.kind,
			slug: saved.title.slug,
			episodeSlug: saved.title.episodeSlug
		});
		this.#save();
		this.#watch(media);
	}
}

const HEARTBEAT_STATES: Partial<Record<CastStatus, PlayerState>> = {
	playing: 'playing',
	paused: 'paused',
	buffering: 'buffering'
};

function connectFailedText(): string {
	return "Couldn't connect to a TV. Try again.";
}

function subtitlesFailedText(): string {
	return "The TV couldn't switch subtitles.";
}

function loopbackText(host: string): string {
	return `Your TV can't open ${host}, because that address only works on this computer. Open this page at the address your other devices use, then cast again.`;
}

function unreachableText(host: string): string {
	return `Your TV couldn't load the video. It fetches it from ${host} itself, so that address has to work for other devices, with a certificate they trust.`;
}

export const [getCast, setCast] = createContext<CastController>();
