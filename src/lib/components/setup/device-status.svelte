<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { Loading03Icon } from '@hugeicons/core-free-icons';

	let {
		name,
		online,
		waitingLabel
	}: {
		name: string;
		online: boolean;
		/** What "not online yet" means for this device. */
		waitingLabel: string;
	} = $props();
</script>

<div class="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3">
	<span
		class={['size-2.5 shrink-0 rounded-full', online ? 'bg-emerald-400' : 'bg-muted-foreground/40']}
		aria-hidden="true"
	></span>
	<span class="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
	{#if online}
		<span class="text-xs font-medium text-emerald-600 dark:text-emerald-400">Online</span>
	{:else}
		<span class="flex items-center gap-1.5 text-xs text-muted-foreground">
			<HugeiconsIcon icon={Loading03Icon} class="size-3.5 motion-safe:animate-spin" />
			{waitingLabel}
		</span>
	{/if}
</div>
