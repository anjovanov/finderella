<script lang="ts">
	import { fly } from 'svelte/transition';
	import { prefersReducedMotion } from 'svelte/motion';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { Cancel01Icon, NextIcon, PauseIcon, PlayIcon } from '@hugeicons/core-free-icons';
	import { getCast } from '$lib/cast/cast-controller.svelte';
	import LoadedImage from '$lib/components/media/loaded-image.svelte';
	import { Button } from '$lib/components/ui/button';
	import { castEpisodeLabel, castStatusText } from '$lib/data/cast';
	import { castHref } from '$lib/data/hrefs';

	/**
	 * What the TV plays while the viewer browses: a bar at the bottom of every page
	 * but the player. Its title leads back to the full remote.
	 */
	const cast = getCast();

	const title = $derived(cast.title);
	const episode = $derived(title && castEpisodeLabel(title));
	const image = $derived(title?.backdropUrl ?? title?.posterUrl);
	const fraction = $derived(cast.duration > 0 ? Math.min(1, cast.position / cast.duration) : 0);
	const ended = $derived(cast.status === 'ended' || cast.status === 'error');
</script>

<!-- A finished title only stays while there is something left to do with it. -->
{#if title && cast.connected && (cast.status !== 'ended' || cast.next)}
	<!-- Keeps the end of the page clear of the bar. -->
	<div class="h-18" aria-hidden="true"></div>
	<section
		aria-label="Playing on your TV"
		class="fixed inset-x-0 bottom-0 z-40 border-t border-border/50 bg-background/95 backdrop-blur"
		transition:fly={{ y: 72, duration: prefersReducedMotion.current ? 0 : 200 }}
	>
		<div class="h-0.5 bg-foreground/15" aria-hidden="true">
			<div class="h-full bg-primary" style:width="{fraction * 100}%"></div>
		</div>
		<div class="flex h-17 page-gutter items-center gap-3">
			<!-- castHref() returns resolve()d paths -->
			<!-- eslint-disable svelte/no-navigation-without-resolve -->
			<a
				href={castHref(title)}
				class="flex min-w-0 flex-1 items-center gap-3 rounded-lg outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
			>
				<span class="relative aspect-video h-11 shrink-0 overflow-hidden rounded-md bg-muted">
					{#if image}
						<LoadedImage src={image} class="absolute inset-0 size-full object-cover" />
					{/if}
				</span>
				<span class="flex min-w-0 flex-col">
					<span class="truncate text-sm font-medium">
						{[title.title, episode].filter(Boolean).join(' · ')}
					</span>
					<span class="truncate text-xs text-muted-foreground" role="status">
						{castStatusText(cast.status, cast.deviceName ?? 'TV')}
					</span>
				</span>
			</a>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->

			{#if ended && cast.next}
				<Button
					variant="ghost"
					size="icon-lg"
					aria-label="Next episode"
					onclick={() => cast.playNext()}
				>
					<HugeiconsIcon icon={NextIcon} class="size-5" />
				</Button>
			{:else if !ended}
				<Button
					variant="ghost"
					size="icon-lg"
					disabled={cast.status === 'loading'}
					aria-label={cast.status === 'paused' ? 'Play' : 'Pause'}
					onclick={() => cast.togglePlay()}
				>
					{#if cast.status === 'paused'}
						<HugeiconsIcon icon={PlayIcon} class="size-5" />
					{:else}
						<HugeiconsIcon icon={PauseIcon} class="size-5" />
					{/if}
				</Button>
			{/if}
			<Button variant="ghost" size="icon-lg" aria-label="Stop casting" onclick={() => cast.stop()}>
				<HugeiconsIcon icon={Cancel01Icon} class="size-5" />
			</Button>
		</div>
	</section>
{/if}
