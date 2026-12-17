<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { StarIcon } from '@hugeicons/core-free-icons';
	import { cn } from '$lib/utils.js';
	import { Badge } from '$lib/components/ui/badge';
	import {
		continueTarget,
		episodeLabel,
		episodeWatchHref,
		isJustAdded,
		mediaHref,
		type MediaItem
	} from '$lib/data';
	import { currentLocale } from '$lib/data/locale';
	import plural from '$lib/plural';
	import CardMenu from './card-menu.svelte';
	import PosterArt from './poster-art.svelte';
	import ProgressLine from './progress-line.svelte';

	let {
		item,
		variant = 'poster',
		class: className,
		showKind = false,
		continueWatching = false,
		menu,
		href: hrefOverride,
		onNavigate,
		showMenu = true
	}: {
		item: MediaItem;
		variant?: 'poster' | 'backdrop';
		class?: string;
		/** Label the card Movie/Series (mixed lists such as search results). */
		showKind?: boolean;
		/** Home "Continue watching" tile: a series shows and links to its next-in-line episode. */
		continueWatching?: boolean;
		/** Extra entries for the ⋮ menu (signed-in viewers only). */
		menu?: { continueWatching?: boolean };
		/** Link target instead of the detail page (the player's "More like this" starts the movie). */
		href?: string;
		/** Runs when the link is followed (e.g. to close the sheet holding the card). */
		onNavigate?: () => void;
		/** The ⋮ menu; off inside the player, where its portalled dropdown doesn't belong. */
		showMenu?: boolean;
	} = $props();

	const target = $derived(
		continueWatching && item.kind === 'series' ? continueTarget(item) : undefined
	);
	const href = $derived(
		hrefOverride ?? (target ? episodeWatchHref(item.id, target.episode.id) : mediaHref(item))
	);
	// An episode tile rates the episode; an unrated episode shows no badge rather
	// than the series rating next to its "S2E4" label.
	const rating = $derived(target ? target.episode.rating : item.rating);
	// Not on "Continue watching" tiles: the viewer has already started those.
	const justAdded = $derived(!continueWatching && isJustAdded(item.addedAt));
</script>

<!-- The ⋮ menu button can't live inside the link (interactive content inside
     <a> is invalid), so the card is a wrapper holding the link + the menu. -->
<div
	class={cn(
		'group relative flex shrink-0 snap-start flex-col',
		variant === 'poster' ? 'w-36 sm:w-44' : 'w-80 sm:w-96',
		className
	)}
>
	<!-- mediaHref()/episodeWatchHref() (and callers' hrefs) return resolve()d paths -->
	<!-- eslint-disable svelte/no-navigation-without-resolve -->
	<a {href} class="flex flex-col gap-2 outline-none" onclick={onNavigate}>
		<div
			class="relative overflow-hidden rounded-xl ring-1 ring-border transition-all duration-200 group-focus-within:ring-2 group-focus-within:ring-primary group-hover:scale-[1.015] group-hover:ring-2 group-hover:ring-primary"
		>
			<!-- Posters get the name and year below the card, backdrops on the artwork. -->
			<!-- An episode tile shows the episode's still (without one, PosterArt keeps the series art)
			     and no season count: that counts owned seasons, so "2 seasons" could sit above "S3E8". -->
			<PosterArt
				{item}
				{variant}
				imageUrl={target?.episode.stillUrl}
				showTitle={variant === 'backdrop'}
				showSeasons={variant === 'backdrop' && !target}
			/>
			{#if rating !== undefined}
				<span
					class="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-xs font-medium text-white backdrop-blur-sm"
				>
					<HugeiconsIcon icon={StarIcon} class="size-3 text-yellow-400" />
					{rating.toLocaleString(currentLocale(), {
						minimumFractionDigits: 1,
						maximumFractionDigits: 1
					})}
				</span>
			{/if}
			{#if justAdded}
				<!-- A tag tucked into the corner (the box clips it to the card's rounding), not a pill. -->
				<span
					class="absolute right-0 bottom-0 rounded-tl-md bg-primary px-2 pt-0.5 pb-1 text-[9px] leading-none font-bold tracking-[0.12em] text-primary-foreground uppercase sm:text-[10px]"
				>
					Just Added
				</span>
			{/if}
		</div>
		<ProgressLine fraction={target ? target.episode.progress : item.progress} />
		{#if variant === 'poster' || target}
			<div class="flex flex-col">
				{#if variant === 'poster'}
					<span class="truncate text-sm font-medium group-hover:text-primary">{item.title}</span>
				{/if}
				<span
					class={[
						'flex items-center gap-1.5 text-muted-foreground',
						target ? 'text-sm' : 'text-xs'
					]}
				>
					<span class="truncate">
						{#if target}
							{episodeLabel(target.season, target.episode.number)} · {target.episode.title}
						{:else}
							{item.year}{#if item.kind === 'series'}&nbsp;· {plural(item.seasons.length, [
									'# season',
									'# seasons'
								])}{/if}
						{/if}
					</span>
					{#if showKind}
						<Badge variant="outline" class="h-4 px-1.5 text-[10px]">
							{item.kind === 'movie' ? 'Movie' : 'Series'}
						</Badge>
					{/if}
				</span>
			</div>
		{/if}
	</a>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
	{#if showMenu}
		<CardMenu {item} continueWatching={menu?.continueWatching} />
	{/if}
</div>
