<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { GitMergeIcon } from '@hugeicons/core-free-icons';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import {
		DUPLICATE_REASONS,
		needsReview,
		type DuplicatePair,
		type DuplicateSide
	} from '$lib/data/library-health';
	import { formatWatchTime } from '$lib/data/time';
	import plural from '$lib/plural';
	import HealthTitle from './health-title.svelte';

	/** Titles TMDB says are the same one: what the hub wouldn't merge without asking. */
	let {
		pairs,
		onmerge,
		onseparate
	}: {
		pairs: DuplicatePair[];
		onmerge: (pair: DuplicatePair) => void;
		onseparate: (pair: DuplicatePair) => void;
	} = $props();
</script>

{#snippet side(label: string, title: DuplicateSide)}
	<div class="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 p-4">
		<div class="flex flex-wrap items-center justify-between gap-2">
			<span class="text-xs font-medium text-muted-foreground">{label}</span>
			<span class="text-xs text-muted-foreground tabular-nums">
				{title.runtimeMs === null ? 'Unknown runtime' : formatWatchTime(title.runtimeMs / 1000)}
			</span>
		</div>
		<ul class="flex flex-col gap-2">
			{#each title.files as file (file.id)}
				<li class="flex min-w-0 flex-col">
					<span class="font-mono text-xs break-all">{file.path}</span>
					<span class="text-xs text-muted-foreground">{file.deviceName}</span>
				</li>
			{/each}
		</ul>
		{#if title.fileCount > title.files.length}
			<span class="text-xs text-muted-foreground">
				{plural(title.fileCount - title.files.length, ['and # more file', 'and # more files'])}
			</span>
		{/if}
	</div>
{/snippet}

<Card.Root>
	<Card.Header>
		<Card.Title>Same title, listed twice</Card.Title>
		<Card.Description>
			TMDB gives both the same ID. Clear cases merge by themselves; these need your decision.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<ul class="flex flex-col divide-y divide-border/60">
			{#each pairs as pair (`${pair.keep.id}:${pair.drop.id}`)}
				<li class="flex flex-col gap-4 py-5 first:pt-0 last:pb-0">
					<div class="flex flex-wrap items-center justify-between gap-3">
						<HealthTitle title={pair} />
						<div class="flex flex-wrap items-center gap-2">
							{#if pair.reason !== 'separated'}
								<Button variant="outline" size="sm" onclick={() => onseparate(pair)}>
									Keep separate
								</Button>
							{/if}
							<Button size="sm" onclick={() => onmerge(pair)}>
								<HugeiconsIcon icon={GitMergeIcon} data-icon="inline-start" />
								Merge
							</Button>
						</div>
					</div>
					<div class="flex flex-wrap items-center gap-2 text-sm">
						<Badge variant={needsReview(pair.reason) ? 'secondary' : 'outline'}>
							{#if needsReview(pair.reason)}
								Needs review
							{:else if pair.reason === 'pending'}
								Merging soon
							{:else}
								Kept separate
							{/if}
						</Badge>
						<span class="text-muted-foreground">{DUPLICATE_REASONS[pair.reason]}</span>
					</div>
					<div class="grid gap-3 md:grid-cols-2">
						{@render side('Added first', pair.keep)}
						{@render side('Added later', pair.drop)}
					</div>
				</li>
			{/each}
		</ul>
	</Card.Content>
</Card.Root>
