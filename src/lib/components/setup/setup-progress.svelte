<script lang="ts">
	import type { SetupStep } from '$lib/data/setup';

	let { steps, current }: { steps: SetupStep[]; current: SetupStep } = $props();

	const index = $derived(Math.max(0, steps.indexOf(current)));

	function label(step: SetupStep): string {
		const labels: Record<SetupStep, string> = {
			checks: 'Connection',
			account: 'Administrator',
			basics: 'Basics',
			media: 'Your media',
			local: 'This server',
			remote: 'Other devices',
			libraries: 'Libraries',
			done: 'Finish'
		};
		return labels[step];
	}
</script>

<!--
	Setup as a timeline: one chapter per step, like the chapter marks on the
	player's seek bar, with the playhead at the end of the current one.
-->
<nav aria-label="Setup progress" class="flex flex-col gap-2">
	<ol class="flex items-center gap-1">
		{#each steps as step, i (step)}
			<li
				class="relative h-1 flex-1 rounded-full bg-muted"
				aria-current={i === index ? 'step' : undefined}
			>
				<span class="sr-only">{label(step)}</span>
				<span
					class={[
						'absolute inset-0 origin-left rounded-full bg-primary transition-transform duration-500 ease-out motion-reduce:transition-none',
						i <= index ? 'scale-x-100' : 'scale-x-0'
					]}
				></span>
				{#if i === index}
					<span
						class="absolute top-1/2 right-0 size-3 translate-x-1/2 -translate-y-1/2 rounded-full bg-primary ring-4 ring-primary/25"
					></span>
				{/if}
			</li>
		{/each}
	</ol>
	<p class="flex items-baseline justify-between gap-4 text-xs">
		<span class="font-medium tracking-wide text-foreground uppercase">{label(current)}</span>
		<span class="text-muted-foreground tabular-nums">{index + 1} / {steps.length}</span>
	</p>
</nav>
