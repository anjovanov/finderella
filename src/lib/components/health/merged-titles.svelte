<script lang="ts">
	import TablePagination from '$lib/components/stats/table-pagination.svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Table from '$lib/components/ui/table';
	import type { HealthPage, MergedTitle } from '$lib/data/library-health';
	import { currentLocale } from '$lib/data/locale';
	import { formatRelative } from '$lib/data/time';
	import HealthTitle from './health-title.svelte';

	/** Duplicates that were merged, with the way back. */
	let {
		merged,
		onsplit
	}: { merged: HealthPage<MergedTitle>; onsplit: (title: MergedTitle) => void } = $props();
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Merged titles</Card.Title>
		<Card.Description>
			Files with the old name now belong to the title on the left, and old links lead there.
		</Card.Description>
	</Card.Header>
	<Card.Content class="overflow-x-auto">
		<Table.Root>
			<Table.Header>
				<Table.Row>
					<Table.Head>Title</Table.Head>
					<Table.Head>Old name</Table.Head>
					<Table.Head>Merged</Table.Head>
					<Table.Head><span class="sr-only">Actions</span></Table.Head>
				</Table.Row>
			</Table.Header>
			<Table.Body>
				{#each merged.rows as title (title.id)}
					<Table.Row>
						<Table.Cell class="max-w-72"><HealthTitle {title} /></Table.Cell>
						<Table.Cell class="max-w-72 truncate font-mono text-xs" title={title.oldSlug}>
							{title.oldSlug}
						</Table.Cell>
						<Table.Cell>
							<div class="flex flex-col">
								<span title={new Date(title.at).toLocaleString(currentLocale())}>
									{formatRelative(title.at)}
								</span>
								<span class="text-xs text-muted-foreground">
									{#if title.automatic}Automatically{:else}By an administrator{/if}
								</span>
							</div>
						</Table.Cell>
						<Table.Cell class="text-right">
							<Button variant="outline" size="sm" onclick={() => onsplit(title)}>Split</Button>
						</Table.Cell>
					</Table.Row>
				{/each}
			</Table.Body>
		</Table.Root>
	</Card.Content>
	{#if merged.total > merged.perPage}
		<Card.Footer>
			<TablePagination
				total={merged.total}
				perPage={merged.perPage}
				page={merged.page}
				param="merged"
				noScroll
			/>
		</Card.Footer>
	{/if}
</Card.Root>
