<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import {
		ArrowLeft01Icon,
		ArrowRight01Icon,
		CastIcon,
		GoBackward10SecIcon,
		GoForward10SecIcon,
		Loading03Icon,
		NextIcon,
		PauseIcon,
		PlayIcon,
		PlayListIcon,
		ReplayIcon,
		Settings02Icon,
		SubtitleIcon,
		VolumeHighIcon,
		VolumeOffIcon
	} from '@hugeicons/core-free-icons';
	import { getCast } from '$lib/cast/cast-controller.svelte';
	import EpisodesPanel from '$lib/components/media/episodes-panel.svelte';
	import LoadedImage from '$lib/components/media/loaded-image.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { castEpisodeLabel, castStatusText, type CastTitle } from '$lib/data/cast';
	import { activeMarker, skipTarget } from '$lib/data/markers';
	import type { PlaybackSettings } from '$lib/data/playback-settings';
	import { CAST_MAX_WIDTH } from '$lib/data/playback-target';
	import { formatClock } from '$lib/data/time';
	import { availableQualities, isQualityId } from '$lib/playback-quality';
	import { getScreensaver } from '$lib/screensaver.svelte';
	import CastRange from './cast-range.svelte';

	/**
	 * The watch page while a TV plays its title: this screen becomes the remote.
	 * The picture stands for the TV, lit from behind by the title's own colours
	 * while it plays.
	 */
	let {
		title,
		backHref,
		settings
	}: {
		/** The page's title; the TV is opening it when it isn't playing it yet. */
		title: CastTitle;
		backHref: string;
		settings: PlaybackSettings;
	} = $props();

	const cast = getCast();
	const screensaver = getScreensaver();
	$effect(() => screensaver.inhibit());

	const device = $derived(cast.deviceName ?? 'TV');
	const episode = $derived(castEpisodeLabel(title));
	const image = $derived(title.backdropUrl ?? title.posterUrl);
	const playing = $derived(cast.status === 'playing');
	const busy = $derived(cast.status === 'loading' || cast.status === 'buffering');
	const over = $derived(cast.status === 'ended' || cast.status === 'error');
	const known = $derived(cast.duration > 0);

	const subtitles = $derived(cast.playback?.subtitles ?? []);
	const audioTracks = $derived(cast.playback?.audioTracks ?? []);
	const qualities = $derived(
		availableQualities(Math.min(cast.playback?.source.width ?? CAST_MAX_WIDTH, CAST_MAX_WIDTH))
	);

	const skip = $derived.by((): { label: string; run: () => void } | null => {
		const marker = over ? null : activeMarker(cast.position, cast.playback?.markers ?? null);
		if (!marker) return null;
		if (marker.kind === 'intro') {
			const { end } = marker.span;
			return settings.skipIntro === 'off'
				? null
				: { label: 'Skip intro', run: () => cast.seek(end) };
		}
		if (settings.skipCredits === 'off') return null;
		const { span } = marker;
		return span.toEnd && cast.next
			? { label: 'Next episode', run: () => cast.playNext() }
			: { label: 'Skip credits', run: () => cast.seek(skipTarget(span, cast.duration)) };
	});

	let episodesOpen = $state(false);

	function onpointerdown(event: PointerEvent) {
		const target = event.target as Element | null;
		if (!target?.closest('.episodes-panel, .episodes-trigger')) episodesOpen = false;
	}

	// The player's shortcuts, as long as no control has focus and wants the key itself.
	function onkeydown(event: KeyboardEvent) {
		if (event.key === /* @wc-ignore */ 'Escape') {
			episodesOpen = false;
			return;
		}
		const target = event.target as HTMLElement | null;
		if (over || target?.closest('button, a, input, [role="menu"], [role="dialog"]')) return;
		if (event.code === /* @wc-ignore */ 'Space') {
			event.preventDefault();
			cast.togglePlay();
		} else if (event.key === /* @wc-ignore */ 'ArrowLeft') {
			event.preventDefault();
			cast.seekBy(-10);
		} else if (event.key === /* @wc-ignore */ 'ArrowRight') {
			event.preventDefault();
			cast.seekBy(10);
		}
	}
</script>

<svelte:window {onkeydown} />
<svelte:document onpointerdowncapture={onpointerdown} />

<!-- `dark`: like the player it stands in for. The whole remote scrolls on a screen too low
     for it; a scrolling part inside would cut the glow off at its edges. -->
<div
	class="dark fixed inset-0 z-50 flex flex-col overflow-x-hidden overflow-y-auto bg-background text-foreground select-none"
>
	<header
		class="relative flex items-center justify-between gap-4 px-4 pt-5 sm:px-6 [@media(height<30rem)]:pt-2"
	>
		<!-- callers pass resolve()d paths -->
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<a
			href={backHref}
			aria-label="Back"
			class="flex size-12 shrink-0 items-center justify-center rounded-full transition-colors outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
		>
			<HugeiconsIcon icon={ArrowLeft01Icon} class="size-8" />
		</a>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
		<Button variant="secondary" size="lg" onclick={() => cast.stop()}>
			<HugeiconsIcon icon={CastIcon} data-icon="inline-start" />
			Stop casting
		</Button>
	</header>

	<div
		class="relative flex flex-1 shrink-0 flex-col items-center justify-center gap-6 px-6 py-6 sm:gap-8 [@media(height<30rem)]:py-1"
	>
		<!-- A phone held sideways has room for the controls or the picture, not both. -->
		<div
			class="relative aspect-video w-[min(100%,38rem,calc(42svh*16/9))] shrink-0 [@media(height<30rem)]:hidden"
		>
			{#if image}
				<LoadedImage
					src={image}
					class={[
						'absolute inset-0 size-full scale-110 object-cover blur-3xl saturate-150 duration-1000',
						playing ? 'opacity-70' : 'opacity-20'
					].join(' ')}
				/>
			{/if}
			<div class="relative size-full overflow-hidden rounded-xl bg-muted ring-1 ring-foreground/15">
				{#if image}
					<LoadedImage src={image} class="absolute inset-0 size-full object-cover" />
				{/if}
				{#if busy}
					<div class="absolute inset-0 flex items-center justify-center bg-background/60">
						<HugeiconsIcon
							icon={Loading03Icon}
							class="size-10 animate-spin motion-reduce:animate-none"
						/>
					</div>
				{/if}
			</div>
		</div>

		<div class="relative flex max-w-xl min-w-0 flex-col items-center gap-1.5 text-center">
			<p class="text-sm font-medium text-primary" role="status">
				{castStatusText(cast.status, device)}
			</p>
			<h1 class="line-clamp-2 text-2xl font-semibold text-balance sm:text-3xl">{title.title}</h1>
			{#if episode}
				<p class="line-clamp-1 text-muted-foreground">{episode}</p>
			{:else if title.year}
				<p class="text-muted-foreground">{title.year}</p>
			{/if}
			{#if cast.status === 'error' && cast.error}
				<p class="mt-2 text-sm text-muted-foreground" role="alert">{cast.error}</p>
			{/if}
		</div>
	</div>

	<div
		class="relative mx-auto flex w-full max-w-3xl flex-col gap-3 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 [@media(height<30rem)]:gap-1.5 [@media(height<30rem)]:pb-2"
	>
		{#if over}
			<div class="flex flex-wrap items-center justify-center gap-3 pb-6">
				{#if cast.status === 'error'}
					<Button size="lg" onclick={() => cast.restart()}>
						<HugeiconsIcon icon={ReplayIcon} data-icon="inline-start" />
						Try again
					</Button>
				{:else}
					{#if cast.next}
						<Button size="lg" onclick={() => cast.playNext()}>
							Next episode
							<HugeiconsIcon icon={ArrowRight01Icon} data-icon="inline-end" />
						</Button>
					{/if}
					<Button
						size="lg"
						variant={cast.next ? 'secondary' : 'default'}
						onclick={() => cast.restart(0)}
					>
						<HugeiconsIcon icon={ReplayIcon} data-icon="inline-start" />
						Watch again
					</Button>
				{/if}
			</div>
		{:else}
			<!-- Holds its place, so nothing moves when an intro starts. -->
			<div class="flex h-10 justify-center [@media(height<30rem)]:h-auto">
				{#if skip}
					<Button size="lg" variant="secondary" onclick={skip.run}>
						{skip.label}
						<HugeiconsIcon icon={ArrowRight01Icon} data-icon="inline-end" />
					</Button>
				{/if}
			</div>

			<div class="flex items-center gap-3 text-sm text-muted-foreground tabular-nums">
				<span>{formatClock(cast.position)}</span>
				<CastRange
					label="Position"
					value={Math.floor(cast.position)}
					max={Math.max(1, Math.ceil(cast.duration))}
					step={1}
					valueText={formatClock}
					disabled={!known}
					oncommit={(seconds) => cast.seek(seconds)}
				/>
				<span>{known ? formatClock(cast.duration) : '–:––'}</span>
			</div>

			<div class="flex items-center justify-center gap-4">
				<Button
					variant="ghost"
					class="size-12"
					disabled={!known}
					aria-label="Rewind 10 seconds"
					onclick={() => cast.seekBy(-10)}
				>
					<HugeiconsIcon icon={GoBackward10SecIcon} class="size-6" />
				</Button>
				<Button
					class="size-16"
					disabled={cast.status === 'loading'}
					aria-label={cast.status === 'paused' ? 'Play' : 'Pause'}
					onclick={() => cast.togglePlay()}
				>
					{#if cast.status === 'paused'}
						<HugeiconsIcon icon={PlayIcon} class="size-8" />
					{:else}
						<HugeiconsIcon icon={PauseIcon} class="size-8" />
					{/if}
				</Button>
				<Button
					variant="ghost"
					class="size-12"
					disabled={!known}
					aria-label="Forward 10 seconds"
					onclick={() => cast.seekBy(10)}
				>
					<HugeiconsIcon icon={GoForward10SecIcon} class="size-6" />
				</Button>
			</div>
		{/if}

		<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
			<div class="flex w-36 items-center gap-1 sm:w-44">
				<Button
					variant="ghost"
					size="icon-lg"
					class="shrink-0"
					aria-label={cast.muted ? 'Unmute' : 'Mute'}
					onclick={() => cast.toggleMute()}
				>
					{#if cast.muted}
						<HugeiconsIcon icon={VolumeOffIcon} class="size-5" />
					{:else}
						<HugeiconsIcon icon={VolumeHighIcon} class="size-5" />
					{/if}
				</Button>
				<CastRange
					label="TV volume"
					value={cast.muted ? 0 : Math.round(cast.volume * 100)}
					max={100}
					step={5}
					valueText={(value) => `${value}%`}
					oncommit={(value) => cast.setVolume(value / 100)}
				/>
			</div>

			<div class="flex items-center gap-1">
				{#if title.show}
					<Button
						variant="ghost"
						size="icon-lg"
						class="episodes-trigger"
						aria-label="More episodes"
						aria-expanded={episodesOpen}
						onclick={() => (episodesOpen = !episodesOpen)}
					>
						<HugeiconsIcon icon={PlayListIcon} class="size-5" />
					</Button>
				{/if}
				{#if cast.next && !over}
					<Button
						variant="ghost"
						size="icon-lg"
						aria-label="Next episode"
						onclick={() => cast.playNext()}
					>
						<HugeiconsIcon icon={NextIcon} class="size-5" />
					</Button>
				{/if}

				{#if !over}
					<DropdownMenu.Root>
						<DropdownMenu.Trigger disabled={!cast.playback}>
							{#snippet child({ props })}
								<Button {...props} variant="ghost" size="icon-lg" aria-label="Video quality">
									<HugeiconsIcon icon={Settings02Icon} class="size-5" />
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content class="dark" side="top" align="end">
							<DropdownMenu.RadioGroup
								value={cast.quality}
								onValueChange={(value) => isQualityId(value) && cast.setQuality(value)}
							>
								<DropdownMenu.GroupHeading>Video quality</DropdownMenu.GroupHeading>
								{#each qualities as option (option.id)}
									<DropdownMenu.RadioItem value={option.id}>{option.label}</DropdownMenu.RadioItem>
								{/each}
							</DropdownMenu.RadioGroup>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				{/if}

				{#if subtitles.length > 0 || audioTracks.length > 1}
					<DropdownMenu.Root>
						<DropdownMenu.Trigger disabled={!cast.playback}>
							{#snippet child({ props })}
								<Button
									{...props}
									variant="ghost"
									size="icon-lg"
									class={cast.subtitleId ? 'text-primary' : undefined}
									aria-label={audioTracks.length > 1 ? 'Audio & subtitles' : 'Subtitles'}
								>
									<HugeiconsIcon icon={SubtitleIcon} class="size-5" />
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content class="dark max-h-[50svh]" side="top" align="end">
							{#if audioTracks.length > 1}
								<DropdownMenu.RadioGroup
									value={cast.playback?.audioTrackId ?? undefined}
									onValueChange={(id) => {
										const track = audioTracks.find((entry) => entry.id === id);
										if (track) cast.setAudio(track);
									}}
								>
									<DropdownMenu.GroupHeading>Audio</DropdownMenu.GroupHeading>
									{#each audioTracks as track (track.id)}
										<DropdownMenu.RadioItem value={track.id}>{track.label}</DropdownMenu.RadioItem>
									{/each}
								</DropdownMenu.RadioGroup>
								{#if subtitles.length > 0}
									<DropdownMenu.Separator />
								{/if}
							{/if}
							{#if subtitles.length > 0}
								<DropdownMenu.RadioGroup
									value={cast.subtitleId ?? 'off'}
									onValueChange={(id) =>
										cast.setSubtitle(subtitles.find((entry) => entry.id === id) ?? null)}
								>
									<DropdownMenu.GroupHeading>Subtitles</DropdownMenu.GroupHeading>
									<DropdownMenu.RadioItem value="off">Off</DropdownMenu.RadioItem>
									{#each subtitles as track (track.id)}
										<DropdownMenu.RadioItem value={track.id}>{track.label}</DropdownMenu.RadioItem>
									{/each}
								</DropdownMenu.RadioGroup>
							{/if}
						</DropdownMenu.Content>
					</DropdownMenu.Root>
				{/if}
			</div>
		</div>
	</div>

	{#if episodesOpen && title.show && title.episodeSlug}
		<EpisodesPanel
			show={title.show}
			currentEpisodeId={title.episodeSlug}
			onclose={() => (episodesOpen = false)}
		/>
	{/if}
</div>
