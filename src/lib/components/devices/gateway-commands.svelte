<script lang="ts">
	import * as Tabs from '$lib/components/ui/tabs';
	import CopyButton from '$lib/components/copy-button.svelte';
	import { gatewayInstallCommands } from '$lib/data/gateway-install';

	let {
		hubUrl,
		code
	}: {
		/** The hub's address as the device will reach it. */
		hubUrl: string;
		code: string;
	} = $props();

	const commands = $derived(gatewayInstallCommands({ hubUrl, code }));
	let target = $state('unix');
</script>

{#snippet commandLine(text: string, copyLabel: string)}
	<div class="flex items-start gap-1 rounded-xl bg-muted/60 py-1 pr-1 pl-3">
		<code class="min-w-0 flex-1 py-1.5 font-mono text-xs break-all">{text}</code>
		<CopyButton {text} label={copyLabel} />
	</div>
{/snippet}

<Tabs.Root bind:value={target} class="gap-3">
	<Tabs.List class="w-full">
		<Tabs.Trigger value="unix">Linux / macOS</Tabs.Trigger>
		<Tabs.Trigger value="windows">Windows</Tabs.Trigger>
		<Tabs.Trigger value="docker">Docker</Tabs.Trigger>
	</Tabs.List>
	<Tabs.Content value="unix" class="flex flex-col gap-2 text-sm">
		<p class="text-muted-foreground">
			Run this in a terminal on the device. It installs the gateway, pairs it and keeps it running.
		</p>
		{@render commandLine(commands.unix, 'Copy command')}
	</Tabs.Content>
	<Tabs.Content value="windows" class="flex flex-col gap-2 text-sm">
		<p class="text-muted-foreground">
			Run this in PowerShell on the device. It installs the gateway, pairs it and starts it every
			time you log on.
		</p>
		{@render commandLine(commands.windows, 'Copy command')}
	</Tabs.Content>
	<Tabs.Content value="docker" class="flex flex-col gap-2 text-sm">
		<p class="text-muted-foreground">1. Pair</p>
		{@render commandLine(commands.docker.pair, 'Copy pair command')}
		<p class="text-muted-foreground">
			2. Start it, with your media folder in place of <code>/path/to/media</code>
		</p>
		{@render commandLine(commands.docker.run, 'Copy run command')}
		<p class="text-xs text-muted-foreground">
			Library folders are then paths inside the container, such as <code>/media/Movies</code>.
		</p>
	</Tabs.Content>
</Tabs.Root>
<p class="text-xs text-muted-foreground">
	Linux, macOS and Windows devices need Node.js 22 or newer installed first.
</p>
