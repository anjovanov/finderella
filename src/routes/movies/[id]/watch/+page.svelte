<script lang="ts">
	import PageTitle from '$lib/components/page-title.svelte';
	import { onDestroy, untrack } from 'svelte';
	import { mediaHref, watchHref } from '$lib/data';
	import WatchPlayer from '$lib/components/media/watch-player.svelte';
	import { exitFullscreen } from '$lib/fullscreen';
	import { lockPageScroll } from '$lib/scroll-lock';
	import {
		beaconStop,
		createHeartbeat,
		createProgressReporter,
		playerKind,
		startPlayback,
		stopPlayback,
		type PlaybackDescriptor
	} from '$lib/playback-client';
	import { loadStoredQuality, storeQuality, type QualityId } from '$lib/playback-quality';
	import {
		DEFAULT_AUDIO_LANGUAGE,
		loadAudioPreference,
		preferenceForAudioTrack,
		saveAudioLanguage,
		storeAudioPreference
	} from '$lib/audio-preference';
	import type { AudioTrack } from '$lib/data';
	import {
		DEFAULT_PLAYBACK_SETTINGS,
		stillWatchingMovieSeconds
	} from '$lib/data/playback-settings';
	import { partySkipMode } from '$lib/data/together';
	import { WatchParty } from '$lib/together/watch-party.svelte';
	import InviteDialog from '$lib/components/together/invite-dialog.svelte';
	import PlayerMessage from '$lib/components/media/player-message.svelte';
	import CastRemote from '$lib/components/cast/cast-remote.svelte';
	import { getCast, type CastViewer } from '$lib/cast/cast-controller.svelte';
	import { castSupported } from '$lib/cast/cast-sdk';
	import { movieCastTitle } from '$lib/data/cast';

	let { data } = $props();

	// The player fullscreens the document so a session restart keeps it; leaving
	// the watch page (Back, "Back to browse") must not carry it to the next page.
	onDestroy(exitFullscreen);
	// For the page's lifetime, not the player's: it unmounts between sessions.
	$effect(lockPageScroll);

	// Guests get the defaults (their autoplay switch is kept per browser).
	const playbackSettings = $derived(data.playbackSettings ?? DEFAULT_PLAYBACK_SETTINGS);

	// Watch together: `?party=<code>` joins that party. A movie party never changes
	// title (the room rejects another slug), so "More like this" is hidden in one.
	const party = new WatchParty(() => {});

	$effect(() => {
		const session = party.session;
		const slug = data.movie.id;
		const title = data.movie.title;
		untrack(() => session?.setPageMedia({ kind: 'movie', slug }, title));
	});

	async function watchTogether() {
		try {
			await party.start({
				kind: 'movie',
				slug: data.movie.id,
				positionSeconds: lastPosition,
				playing
			});
		} catch (err) {
			party.message = (err as Error).message;
		}
	}

	let playback: PlaybackDescriptor | null = $state(null);
	let playbackError: string | null = $state(null);
	let reporter: ReturnType<typeof createProgressReporter> | null = null;
	let heartbeat: ReturnType<typeof createHeartbeat> | null = null;
	let sessionId: string | null = null;

	// Quality is a session-level choice: switching restarts playback at the
	// current position (the effect below re-runs on `quality`).
	let quality: QualityId = $state(loadStoredQuality());
	let playbackStartAt = $state(0);
	let lastPosition = 0;
	let playing = false;
	let restartAt: number | null = null;
	/** Which title `lastPosition` belongs to: this page outlives it. */
	let lastPositionOf: string | null = null;

	function changeQuality(next: QualityId) {
		if (next === quality) return;
		storeQuality(next);
		restartAt = lastPosition;
		quality = next;
	}

	// Audio works the same way: a pick restarts the session with that stream.
	// Keyed by movie: "More like this" moves to another title on this same page.
	let audioPick: { slug: string; trackId: string } | null = $state(null);
	// This page's latest pick wins over the loader's copy (saved in the background).
	let pickedLanguage: string | null = null;

	function changeAudio(track: AudioTrack) {
		if (track.id === playback?.audioTrackId) return;
		const language = preferenceForAudioTrack(track);
		if (language) {
			pickedLanguage = language;
			storeAudioPreference(language);
			if (data.audioLanguage !== null) void saveAudioLanguage(language);
		}
		restartAt = lastPosition;
		audioPick = { slug: data.movie.id, trackId: track.id };
	}

	// On a TV instead of here (Google Cast). The remote replaces the player, and the
	// controller in the root layout runs the session, so it survives leaving this page.
	// A watch party plays in the browser, and joining one ends a running cast.
	const cast = getCast();
	const canCast = castSupported();
	const casting = $derived(cast.connected && !party.code);
	const castTitle = $derived(movieCastTitle(data.movie));
	let wasCasting = false;
	let startPaused = $state(false);

	// Only once joined: a dead party link leaves the TV alone.
	$effect(() => {
		if (party.session?.joined && cast.connected) untrack(() => void cast.release());
	});

	function castViewer(audioLanguage: string): CastViewer {
		return {
			account: data.audioLanguage !== null,
			audioLanguage,
			playback: playbackSettings,
			subtitles: data.subtitleSettings,
			quality
		};
	}

	// Safari: once the viewer asked for AirPlay, every session of this visit is one it can use.
	let airplay = $state(false);

	// A remux this browser turned out unable to play: the title restarts as a
	// transcode at the same position, and stays one for the rest of the visit.
	let remuxBlockedFor: string | null = $state(null);

	function onRemuxFailed(position: number, reason: string) {
		console.warn(`[remux] falling back to transcoding: ${reason}`);
		restartAt = position;
		remuxBlockedFor = data.movie.id;
	}

	$effect(() => {
		// Joining by link: start where the party is, once we know where that is.
		if (party.awaiting) return;
		// Reloaded while casting: the TV may still be playing this.
		if (cast.resuming && !party.code) return;
		const slug = data.movie.id;
		const allowRemux = remuxBlockedFor !== slug;
		const chosenQuality = quality;
		const chosenAudio = audioPick?.slug === slug ? audioPick.trackId : null;
		const audioLanguage =
			pickedLanguage ?? data.audioLanguage ?? loadAudioPreference() ?? DEFAULT_AUDIO_LANGUAGE;
		const audioChannels = playbackSettings.audioChannels;
		if (casting && castTitle) {
			const title = castTitle;
			const castFrom = restartAt ?? (lastPositionOf === slug ? lastPosition : data.resumeFrom);
			restartAt = null;
			playback = null;
			playbackError = null;
			wasCasting = true;
			untrack(() => cast.play(title, castFrom, castViewer(audioLanguage)));
			return;
		}
		// Back from the TV: carry on where it stopped, but not out loud on its own.
		const handoff = untrack(() => castTitle && cast.takeHandoff(castTitle));
		startPaused = wasCasting;
		wasCasting = false;
		const partyAt = untrack(() => (party.session?.joined ? party.session.positionNow() : null));
		const startSeconds = restartAt ?? partyAt ?? handoff ?? data.resumeFrom;
		restartAt = null;
		playbackStartAt = startSeconds;
		playback = null;
		playbackError = null;
		const controller = new AbortController();
		sessionId = null;
		reporter = createProgressReporter({ kind: 'movie', slug });

		startPlayback(
			{
				kind: 'movie',
				slug,
				startSeconds,
				quality: chosenQuality,
				audioTrackId: chosenAudio,
				audioLanguage,
				audioChannels,
				allowRemux,
				device: airplay ? 'airplay' : 'browser'
			},
			controller.signal
		)
			.then((descriptor) => {
				sessionId = descriptor.sessionId;
				heartbeat = createHeartbeat(descriptor.sessionId, onPlaybackError);
				playback = descriptor;
			})
			.catch((err: Error) => {
				if (!controller.signal.aborted) playbackError = err.message;
			});

		const onPageHide = () => {
			reporter?.flush(true);
			beaconStop(sessionId);
		};
		window.addEventListener('pagehide', onPageHide);
		return () => {
			window.removeEventListener('pagehide', onPageHide);
			controller.abort();
			heartbeat?.dispose();
			heartbeat = null;
			reporter?.flush();
			stopPlayback(sessionId);
		};
	});

	// The player can't buffer its way out of a fatal error: drop the session
	// and show the reason in the same panel /api/playback/start failures use.
	function onPlaybackError(message: string) {
		heartbeat?.dispose();
		heartbeat = null;
		reporter?.flush();
		stopPlayback(sessionId);
		sessionId = null;
		playback = null;
		playbackError = message;
	}
</script>

<PageTitle title={`Watch ${data.movie.title}`} />

{#if casting && castTitle}
	<CastRemote title={castTitle} backHref={mediaHref(data.movie)} settings={playbackSettings} />
{:else if playback}
	<WatchPlayer
		title={data.movie.title}
		year={data.movie.year}
		backHref={mediaHref(data.movie)}
		videoSrc={playback.src}
		videoKind={playerKind(playback.mode)}
		remux={playback.remux}
		{onRemuxFailed}
		monoDownmix={playbackSettings.audioChannels === 'mono'}
		startAt={playbackStartAt}
		{startPaused}
		{airplay}
		onAirPlay={() => {
			restartAt = lastPosition;
			airplay = true;
		}}
		onCast={canCast && !party.code ? () => cast.connect() : undefined}
		castConnecting={cast.connecting}
		onProgress={(position, duration) => {
			lastPosition = position;
			lastPositionOf = data.movie.id;
			reporter?.onProgress(position, duration);
			heartbeat?.update({ positionSeconds: position, durationSeconds: duration });
		}}
		onPlaybackState={(snapshot) => {
			if (snapshot.state) playing = snapshot.state === 'playing';
			heartbeat?.update(snapshot);
		}}
		onError={onPlaybackError}
		{quality}
		sourceWidth={playback.source.width}
		onQualityChange={changeQuality}
		stillWatchingAfterSeconds={party.code
			? null
			: stillWatchingMovieSeconds(playbackSettings.stillWatching)}
		audioTracks={playback.audioTracks}
		audioTrackId={playback.audioTrackId}
		onAudioChange={changeAudio}
		tracks={playback.subtitles}
		subtitleSettings={data.subtitleSettings}
		subtitleTarget={{ kind: 'movie', slug: data.movie.id }}
		sessionId={playback.sessionId}
		canFindSubtitles={data.canFindSubtitles}
		trickplaySrc={playback.trickplay?.vttSrc ?? null}
		markers={playback.markers}
		skipIntro={party.code ? partySkipMode(playbackSettings.skipIntro) : playbackSettings.skipIntro}
		skipCredits={party.code
			? partySkipMode(playbackSettings.skipCredits)
			: playbackSettings.skipCredits}
		party={party.session}
		onInvite={() => (party.inviteOpen = true)}
		onLeaveParty={() => party.leave()}
		onWatchTogether={data.canWatchTogether ? watchTogether : undefined}
		similar={party.code ? undefined : data.similar}
		similarHref={watchHref}
		onSubtitlesChanged={(tracks) => {
			// In place: replacing the object would re-source the player's video.
			if (playback) playback.subtitles = tracks;
		}}
	/>
{:else}
	<div class="dark fixed inset-0 z-50 flex items-center justify-center bg-black">
		{#if playbackError}
			<div class="flex max-w-md flex-col items-center gap-4 px-6 text-center">
				<p class="text-lg font-medium text-white">Can't play this right now</p>
				<p class="text-sm text-white/70">{playbackError}</p>
				<!-- mediaHref() returns resolve()d paths -->
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->
				<a href={mediaHref(data.movie)} class="text-sm text-primary hover:underline">
					Back to {data.movie.title}
				</a>
			</div>
		{:else}
			<p class="text-sm text-white/60">
				{#if party.awaiting}
					Joining the watch party…
				{:else if cast.resuming && !party.code}
					Looking for your TV…
				{:else}
					Preparing playback…
				{/if}
			</p>
		{/if}
	</div>
{/if}

{#if party.code}
	<InviteDialog code={party.code} bind:open={party.inviteOpen} />
{/if}
<PlayerMessage message={party.message ?? cast.message} />
