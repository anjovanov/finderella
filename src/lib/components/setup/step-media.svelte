<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import {
		ArrowRight01Icon,
		ComputerIcon,
		HardDriveIcon,
		ServerStack01Icon
	} from '@hugeicons/core-free-icons';
	import * as Card from '$lib/components/ui/card';
	import { branding } from '$lib/branding';
	import StepBack from './step-back.svelte';

	let {
		localAvailable,
		hrefs,
		backHref
	}: {
		/** This install can run the gateway on the server's own machine. */
		localAvailable: boolean;
		/** Where each answer leads (built with resolve()). */
		hrefs: { local: string; remote: string; both: string };
		/** Where "Back" leads; null = no way back from here. */
		backHref: string | null;
	} = $props();
</script>

{#snippet choice(href: string, icon: typeof ComputerIcon, title: string, text: string)}
	<!-- eslint-disable svelte/no-navigation-without-resolve -- built with resolve() by the page -->
	<a
		{href}
		class="group flex items-center gap-4 rounded-2xl border border-border bg-card p-4 transition-colors outline-none hover:border-primary/60 hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
	>
		<span class="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-primary">
			<HugeiconsIcon {icon} class="size-5" />
		</span>
		<span class="flex min-w-0 flex-1 flex-col gap-0.5">
			<span class="text-sm font-medium">{title}</span>
			<span class="text-sm text-muted-foreground">{text}</span>
		</span>
		<HugeiconsIcon
			icon={ArrowRight01Icon}
			class="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
		/>
	</a>
	<!-- eslint-enable svelte/no-navigation-without-resolve -->
{/snippet}

<Card.Root>
	<Card.Header>
		<Card.Title>Where is your media?</Card.Title>
		<Card.Description>
			Nothing is uploaded or copied. Each machine that holds movies and series runs a small gateway,
			and {branding().appName} streams from it.
		</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-3">
		{#if localAvailable}
			{@render choice(
				hrefs.local,
				ServerStack01Icon,
				'On this server',
				'The files are on the machine that runs this server. It reads them itself.'
			)}
		{/if}
		{@render choice(
			hrefs.remote,
			HardDriveIcon,
			'On another device',
			'A NAS or another computer holds the files and connects to this server.'
		)}
		{#if localAvailable}
			{@render choice(
				hrefs.both,
				ComputerIcon,
				'Both',
				'Some here, some elsewhere. This server first, then the other devices.'
			)}
		{:else}
			<p class="text-xs text-muted-foreground">
				This install doesn't include the gateway, so media on this server's own machine needs the
				gateway installed on it like on any other device.
			</p>
		{/if}
	</Card.Content>
	<Card.Footer>
		<StepBack href={backHref} />
	</Card.Footer>
</Card.Root>
