<script lang="ts">
	import type { Snippet } from 'svelte';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { CheckmarkCircle02Icon } from '@hugeicons/core-free-icons';
	import TablePagination from '$lib/components/stats/table-pagination.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import * as Card from '$lib/components/ui/card';
	import * as Empty from '$lib/components/ui/empty';
	import * as Table from '$lib/components/ui/table';
	import type { HealthIssue, HealthPage } from '$lib/data/library-health';
	import { formatBytes } from '$lib/data/media-format';
	import plural from '$lib/plural';
	import HealthTitle from './health-title.svelte';

	/** Titles with one kind of problem; `details` words it for a title. */
	let {
		heading,
		description,
		column,
		issues,
		details,
		emptyTitle,
		emptyText,
		action
	}: {
		heading: string;
		description: string;
		/** Header of the problem column. */
		column: string;
		issues: HealthPage<HealthIssue>;
		details: (issue: HealthIssue) => string[];
		emptyTitle: string;
		emptyText: string;
		action?: Snippet;
	} = $props();

	/** A long-running show can come in many formats; the rest are counted. */
	const MAX_BADGES = 4;
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>{heading}</Card.Title>
		<Card.Description>{description}</Card.Description>
		{#if action}<Card.Action>{@render action()}</Card.Action>{/if}
	</Card.Header>
	<Card.Content class="overflow-x-auto">
		{#if issues.rows.length === 0}
			<Empty.Root class="border border-dashed p-8">
				<Empty.Header>
					<Empty.Media variant="icon"><HugeiconsIcon icon={CheckmarkCircle02Icon} /></Empty.Media>
					<Empty.Title>{emptyTitle}</Empty.Title>
					<Empty.Description>{emptyText}</Empty.Description>
				</Empty.Header>
			</Empty.Root>
		{:else}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						<Table.Head>Title</Table.Head>
						<Table.Head>{column}</Table.Head>
						<Table.Head>Device</Table.Head>
						<Table.Head class="text-right">Size</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each issues.rows as issue (issue.id)}
						{@const found = details(issue)}
						<Table.Row>
							<Table.Cell class="max-w-80">
								<HealthTitle
									title={issue}
									detail={issue.kind === 'series'
										? plural(issue.episodes, ['# episode', '# episodes'])
										: undefined}
								/>
							</Table.Cell>
							<Table.Cell class="whitespace-normal">
								<div class="flex flex-wrap gap-1.5">
									{#each found.slice(0, MAX_BADGES) as detail (detail)}
										<Badge variant="outline">{detail}</Badge>
									{/each}
									{#if found.length > MAX_BADGES}
										<Badge variant="outline">+{found.length - MAX_BADGES}</Badge>
									{/if}
								</div>
							</Table.Cell>
							<Table.Cell>{issue.devices.join(', ')}</Table.Cell>
							<Table.Cell class="text-right tabular-nums">{formatBytes(issue.bytes)}</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
		{/if}
	</Card.Content>
	{#if issues.total > issues.perPage}
		<Card.Footer>
			<TablePagination total={issues.total} perPage={issues.perPage} page={issues.page} />
		</Card.Footer>
	{/if}
</Card.Root>
