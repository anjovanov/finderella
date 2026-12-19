<script lang="ts">
	import { onMount } from 'svelte';
	import CopyButton from '$lib/components/copy-button.svelte';
	import type { HomeAddresses } from '$lib/data/setup';
	import { canReach } from '$lib/setup-checks';

	let {
		home,
		testName = false
	}: {
		home: HomeAddresses;
		/** Try the `.local` name from this browser and say whether it opens. */
		testName?: boolean;
	} = $props();

	/** Whether this browser can open the name; null until it has tried. */
	let nameWorks = $state<boolean | null>(null);

	onMount(async () => {
		if (!testName || !home.nameUrl) return;
		// Opened by that very name: nothing left to find out.
		nameWorks = new URL(home.nameUrl).host === location.host || (await canReach(home.nameUrl));
	});
</script>

<ul class="flex flex-col gap-2">
	{#if home.nameUrl}
		<li class="flex items-center gap-1 rounded-xl bg-muted/60 py-1 pr-1 pl-3">
			<span class="flex min-w-0 flex-1 flex-col py-1">
				<code class="font-mono text-sm break-all text-foreground">{home.nameUrl}</code>
				<span class="text-xs text-muted-foreground">
					{#if !testName}
						The name, for other devices on your network.
					{:else if nameWorks === null}
						The name, for other devices on your network. Trying it from this browser…
					{:else if nameWorks}
						The name. This browser can open it.
					{:else}
						The name, for other devices on your network. This browser can't open it: use the IP
						address here.
					{/if}
				</span>
			</span>
			<CopyButton text={home.nameUrl} label="Copy address" />
		</li>
	{/if}
	{#each home.ipUrls as url (url)}
		<li class="flex items-center gap-1 rounded-xl bg-muted/60 py-1 pr-1 pl-3">
			<span class="flex min-w-0 flex-1 flex-col py-1">
				<code class="font-mono text-sm break-all text-foreground">{url}</code>
				<span class="text-xs text-muted-foreground">
					This computer's IP address. Works on every device, this computer included.
				</span>
			</span>
			<CopyButton text={url} label="Copy address" />
		</li>
	{/each}
</ul>
