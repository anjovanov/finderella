<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { InformationCircleIcon, PlayIcon } from '@hugeicons/core-free-icons';
	import { Button } from '$lib/components/ui/button';
	import {
		episodeLabel,
		formatDurationUnits,
		mediaHref,
		playTarget,
		watchHref,
		type MediaItem
	} from '$lib/data';
	import MetaPills from './meta-pills.svelte';
	import PosterArt from './poster-art.svelte';

	/** One title of the home page's Featured section (`HeroBanner` stacks and rotates them). */
	let {
		item,
		artwork = true
	}: {
		item: MediaItem;
		/** false = leave the backdrop out (not downloaded) until the slide is about to show. */
		artwork?: boolean;
	} = $props();

	// Same labels as the detail hero: series resume the viewer's next-in-line episode
	// ("Resume S2E4"), movies their saved position ("Resume at 15m 25s").
	const target = $derived(item.kind === 'series' ? playTarget(item) : undefined);
	const playLabel = $derived(
		item.kind === 'movie'
			? item.resumeSeconds !== undefined
				? `Resume at ${formatDurationUnits(item.resumeSeconds)}`
				: 'Play'
			: target?.resume
				? `Resume ${episodeLabel(target.season, target.episode.number)}`
				: 'Play'
	);
	const canPlay = $derived(item.kind === 'movie' || target !== undefined);
</script>

{#if artwork}
	<!-- Crop anchored to the top edge like the detail hero (the fade hides the bottom). -->
	<PosterArt
		{item}
		variant="backdrop"
		class="absolute inset-0 aspect-auto size-full [&>img]:object-top"
	/>
{/if}
<div class="absolute inset-0 hero-fade-b"></div>
<div class="absolute inset-0 hero-fade-l"></div>
<div class="relative flex min-h-[70vh] max-w-3xl page-gutter flex-col justify-end pt-32 pb-12">
	<!-- Only as tall as the text: pointing at it holds the rotation (see HeroBanner). -->
	<div data-hero-hold class="flex flex-col gap-4">
		<h1 class="text-4xl font-bold tracking-tight text-balance sm:text-6xl">{item.title}</h1>
		{#if item.tagline}
			<p class="text-lg text-muted-foreground italic">{item.tagline}</p>
		{/if}
		<MetaPills {item} size="md" />
		<p class="line-clamp-2 max-w-2xl text-lg text-muted-foreground">{item.synopsis}</p>
		<div class="mt-2 flex flex-wrap items-center gap-3">
			<!-- Same footprint as the detail hero's primary button; on phones it fills what
			     "More info" leaves, which moves to its own line when the label is too long. -->
			<Button
				href={watchHref(item)}
				size="lg"
				disabled={!canPlay}
				class="h-11 grow px-5 text-base font-semibold sm:min-w-72 sm:grow-0 sm:px-8"
			>
				<HugeiconsIcon icon={PlayIcon} data-icon="inline-start" class="size-6" />
				{playLabel}
			</Button>
			<Button href={mediaHref(item)} variant="secondary" size="lg">
				<HugeiconsIcon icon={InformationCircleIcon} data-icon="inline-start" />
				More info
			</Button>
		</div>
	</div>
</div>
