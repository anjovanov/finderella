<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { branding } from '$lib/branding';
	import type { Device } from '$lib/components/devices/types';
	import plural from '$lib/plural';
	import StepBack from './step-back.svelte';

	let {
		devices,
		backHref
	}: {
		devices: Device[];
		/** Where "Back" leads; null = no way back from here. */
		backHref: string | null;
	} = $props();

	const libraryCount = $derived(devices.reduce((n, device) => n + device.libraries.length, 0));
	let finishing = $state(false);
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>You're set</Card.Title>
		<Card.Description>
			{#if libraryCount > 0}
				{plural(libraryCount, [
					'# folder added. Its titles show up on the home page as the scan finds them.',
					'# folders added. Their titles show up on the home page as the scans find them.'
				])}
			{:else if devices.length > 0}
				Your devices are connected. Add their folders under Admin → Devices when you are ready.
			{:else}
				The server is ready. Pair a device under Admin → Devices to start building the catalog.
			{/if}
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<p class="text-sm text-muted-foreground">
			Devices, users, subtitles, branding and everything you chose here are under Admin, in the menu
			at the top right.
		</p>
	</Card.Content>
	<Card.Footer class="justify-end gap-2">
		<StepBack href={backHref} />
		<form
			method="POST"
			action="?/finish"
			use:enhance={() => {
				finishing = true;
				return async ({ update }) => {
					await update();
				};
			}}
		>
			<Button type="submit" disabled={finishing}>Open {branding().appName}</Button>
		</form>
	</Card.Footer>
</Card.Root>
