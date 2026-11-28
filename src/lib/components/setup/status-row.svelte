<script lang="ts">
	import type { Snippet } from 'svelte';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import {
		Alert02Icon,
		AlertCircleIcon,
		CheckmarkCircle02Icon,
		Loading03Icon
	} from '@hugeicons/core-free-icons';

	let {
		status,
		title,
		children
	}: {
		status: 'checking' | 'ok' | 'warn' | 'fail';
		title: string;
		/** The explanation under the title. */
		children: Snippet;
	} = $props();
</script>

<li class="flex gap-3">
	<!-- HugeiconsIcon draws its icon once on mount, so each state is its own element. -->
	<span class="mt-0.5 shrink-0">
		{#if status === 'checking'}
			<HugeiconsIcon
				icon={Loading03Icon}
				class="size-5 text-muted-foreground motion-safe:animate-spin"
			/>
		{:else if status === 'ok'}
			<HugeiconsIcon icon={CheckmarkCircle02Icon} class="size-5 text-primary" />
		{:else if status === 'warn'}
			<HugeiconsIcon icon={Alert02Icon} class="size-5 text-amber-500" />
		{:else}
			<HugeiconsIcon icon={AlertCircleIcon} class="size-5 text-destructive" />
		{/if}
	</span>
	<div class="flex min-w-0 flex-col gap-1">
		<p class="text-sm font-medium">{title}</p>
		<div class="flex flex-col gap-2 text-sm text-muted-foreground">
			{@render children()}
		</div>
	</div>
</li>
