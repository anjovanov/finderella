<script lang="ts">
	import PageTitle from '$lib/components/page-title.svelte';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import HeroBanner from '$lib/components/media/hero-banner.svelte';
	import MediaRow from '$lib/components/media/media-row.svelte';

	let { data } = $props();
</script>

<PageTitle title="Home" />

{#if data.featured.length > 0}
	<HeroBanner items={data.featured} />
{/if}

<div class="flex flex-col gap-10 py-8">
	{#each data.rows as row (row.title)}
		<MediaRow
			title={row.title}
			items={row.items}
			href={row.href}
			variant="backdrop"
			continueWatching={row.continueWatching}
		/>
	{/each}
	{#if data.featured.length === 0 && data.rows.length === 0}
		<p class="page-gutter py-16 text-center text-muted-foreground">
			{#if page.data.user?.isAdmin}
				Your library is empty. Pair a device and add a media folder in
				<a href={resolve('/admin/devices')} class="text-primary hover:underline">Admin → Devices</a
				>.
			{:else}
				Nothing to watch yet. Ask an administrator to pair a device and add a media folder.
			{/if}
		</p>
	{/if}
</div>
