<script lang="ts">
	import { resolve } from '$app/paths';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { AlertCircleIcon, CheckmarkCircle02Icon } from '@hugeicons/core-free-icons';
	import TablePagination from '$lib/components/stats/table-pagination.svelte';
	import * as Alert from '$lib/components/ui/alert';
	import { Badge } from '$lib/components/ui/badge';
	import * as Card from '$lib/components/ui/card';
	import * as Empty from '$lib/components/ui/empty';
	import * as Table from '$lib/components/ui/table';
	import {
		UNIDENTIFIED_REASONS,
		type HealthPage,
		type UnidentifiedTitle
	} from '$lib/data/library-health';
	import plural from '$lib/plural';
	import HealthTitle from './health-title.svelte';

	/** Titles without a TMDB match: no artwork, and a second copy of one goes unnoticed. */
	let {
		titles,
		tmdbConfigured
	}: { titles: HealthPage<UnidentifiedTitle>; tmdbConfigured: boolean } = $props();
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Not identified</Card.Title>
		<Card.Description>
			Duplicates are recognised by their TMDB match, so two copies of one of these titles can show
			up twice for viewers. Name the file “Title (Year)” to have it searched again after the next
			scan.
		</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-4 overflow-x-auto">
		{#if !tmdbConfigured}
			<Alert.Root>
				<HugeiconsIcon icon={AlertCircleIcon} />
				<Alert.Title>No TMDB key is set</Alert.Title>
				<Alert.Description>
					<span>
						Titles can’t be identified without one. Add it in
						<a href={resolve('/admin/settings')} class="underline underline-offset-4">
							Site settings</a
						>.
					</span>
				</Alert.Description>
			</Alert.Root>
		{/if}
		{#if titles.rows.length === 0}
			<Empty.Root class="border border-dashed p-8">
				<Empty.Header>
					<Empty.Media variant="icon"><HugeiconsIcon icon={CheckmarkCircle02Icon} /></Empty.Media>
					<Empty.Title>Every title is identified</Empty.Title>
					<Empty.Description>
						Titles show up here when TMDB has no match for their filename.
					</Empty.Description>
				</Empty.Header>
			</Empty.Root>
		{:else}
			<Table.Root>
				<Table.Header>
					<Table.Row>
						<Table.Head>Title</Table.Head>
						<Table.Head>File</Table.Head>
						<Table.Head>Status</Table.Head>
					</Table.Row>
				</Table.Header>
				<Table.Body>
					{#each titles.rows as title (title.id)}
						<Table.Row>
							<Table.Cell class="max-w-72"><HealthTitle {title} /></Table.Cell>
							<Table.Cell class="min-w-64 whitespace-normal">
								<div class="flex flex-col gap-0.5">
									<span class="font-mono text-xs break-all">{title.path}</span>
									<span class="text-xs text-muted-foreground">
										{title.deviceName}
										{#if title.fileCount > 1}
											· {plural(title.fileCount, ['# file', '# files'])}
										{/if}
									</span>
								</div>
							</Table.Cell>
							<Table.Cell>
								<Badge variant={title.reason === 'gone' ? 'destructive' : 'outline'}>
									{UNIDENTIFIED_REASONS[title.reason]}
								</Badge>
							</Table.Cell>
						</Table.Row>
					{/each}
				</Table.Body>
			</Table.Root>
			{#if titles.rows.some((title) => title.reason === 'gone')}
				<p class="text-xs text-muted-foreground">
					“File is gone”: the last scan didn’t find it, because it was renamed, moved or deleted.
					Viewers still see the title until the file comes back or its library is removed.
				</p>
			{/if}
		{/if}
	</Card.Content>
	{#if titles.total > titles.perPage}
		<Card.Footer>
			<TablePagination total={titles.total} perPage={titles.perPage} page={titles.page} />
		</Card.Footer>
	{/if}
</Card.Root>
