<script lang="ts">
	import { mediaHref } from '$lib/data';
	import PosterThumb from '$lib/components/stats/poster-thumb.svelte';

	/** A movie or show in a health list: poster, linked title and a line under it. */
	let {
		title,
		detail
	}: {
		title: {
			kind: 'movie' | 'series';
			title: string;
			year: number;
			slug: string;
			posterUrl: string | null;
		};
		/** Second line; the year when omitted. */
		detail?: string;
	} = $props();
</script>

<div class="flex min-w-0 items-center gap-3">
	<PosterThumb src={title.posterUrl} class="w-10" />
	<div class="flex min-w-0 flex-col">
		<!-- mediaHref() returns resolve()d paths -->
		<!-- eslint-disable svelte/no-navigation-without-resolve -->
		<a
			href={mediaHref({ kind: title.kind, id: title.slug })}
			class="truncate font-medium hover:underline">{title.title}</a
		>
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
		<span class="truncate text-xs text-muted-foreground">{detail ?? title.year}</span>
	</div>
</div>
