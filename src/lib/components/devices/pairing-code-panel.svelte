<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { Tick02Icon } from '@hugeicons/core-free-icons';
	import CopyButton from '$lib/components/copy-button.svelte';
	import type { PairingFlow } from '$lib/pairing-flow.svelte';
	import GatewayCommands from './gateway-commands.svelte';

	let {
		flow,
		hubUrl,
		refresh = true
	}: {
		flow: PairingFlow;
		/** The hub's address as the device will reach it. */
		hubUrl: string;
		/** Reload the page data while waiting; off when the page already does. */
		refresh?: boolean;
	} = $props();

	const issued = $derived(flow.issued);
	const remainingLabel = $derived.by(() => {
		const s = Math.ceil(flow.remainingMs / 1000);
		return s >= 60 ? `${Math.ceil(s / 60)} min` : `${s} s`;
	});

	// Tick the countdown, and refresh the page data every few seconds so a device that
	// claims the code shows up here (and in any list on the page) on its own.
	$effect(() => {
		if (!flow.waiting) return;
		const tick = setInterval(() => (flow.now = Date.now()), 1000);
		const reload = refresh ? setInterval(() => invalidateAll(), 3000) : undefined;
		return () => {
			clearInterval(tick);
			clearInterval(reload);
		};
	});
</script>

{#if issued}
	<div class="flex flex-col gap-3">
		<div class="flex items-center gap-3">
			<!-- One tile per character, in two groups of four so it reads aloud easily. -->
			<div
				class={[
					'flex flex-1 items-center justify-center gap-1.5 transition-opacity sm:gap-2',
					(flow.expired || flow.paired) && 'opacity-40'
				]}
				aria-label="Pairing code {issued.code.split('').join(' ')}"
				role="img"
			>
				{#each issued.code.split('') as char, i (i)}
					<span
						class={[
							'grid h-11 w-8 place-items-center rounded-lg border border-border bg-muted font-mono text-xl font-semibold text-foreground shadow-[inset_0_-2px_0_var(--color-border)] sm:h-12 sm:w-9 sm:text-2xl',
							i === 4 && 'ml-2 sm:ml-3'
						]}
					>
						{char}
					</span>
				{/each}
			</div>
			<CopyButton text={issued.code} label="Copy code" />
		</div>

		{#if flow.paired}
			<p class="flex items-center justify-center gap-1.5 text-xs font-medium text-primary">
				<HugeiconsIcon icon={Tick02Icon} class="size-4" /> Code used
			</p>
		{:else if flow.expired}
			<p class="text-center text-xs text-destructive">This code has expired.</p>
		{:else}
			<div class="flex items-center gap-3">
				<div class="h-1 flex-1 overflow-hidden rounded-full bg-muted">
					<div
						class="h-full origin-left rounded-full bg-primary transition-transform duration-1000 ease-linear motion-reduce:transition-none"
						style:transform="scaleX({flow.fraction})"
					></div>
				</div>
				<span class="text-xs text-muted-foreground tabular-nums">
					Expires in {remainingLabel}
				</span>
			</div>
		{/if}
	</div>

	{#if !flow.paired && !flow.expired}
		<GatewayCommands {hubUrl} code={issued.code} />
	{/if}
{/if}
