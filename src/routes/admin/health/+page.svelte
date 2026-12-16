<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import {
		ArrowRight01Icon,
		Copy01Icon,
		CpuIcon,
		Film01Icon,
		HelpCircleIcon,
		SubtitleIcon
	} from '@hugeicons/core-free-icons';
	import DuplicatePairs from '$lib/components/health/duplicate-pairs.svelte';
	import ExtraCopies from '$lib/components/health/extra-copies.svelte';
	import IssueTable from '$lib/components/health/issue-table.svelte';
	import MergedTitles from '$lib/components/health/merged-titles.svelte';
	import UnidentifiedTitles from '$lib/components/health/unidentified-titles.svelte';
	import PageTitle from '$lib/components/page-title.svelte';
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { languageLabel } from '$lib/data/languages';
	import type {
		DuplicatePair,
		HealthIssue,
		HealthView,
		MergedTitle
	} from '$lib/data/library-health';
	import { currentLocale } from '$lib/data/locale';
	import { audioCodecLabel, formatBytes, videoCodecLabel } from '$lib/data/media-format';
	import { DialogForm } from '$lib/dialog-form.svelte';
	import plural from '$lib/plural';
	import { cn } from '$lib/utils.js';

	let { data } = $props();

	const merge = new DialogForm<DuplicatePair>();
	const separate = new DialogForm<DuplicatePair>();
	const split = new DialogForm<MergedTitle>();

	const n = (value: number) => value.toLocaleString(currentLocale());
	const languageNames = $derived(data.languages.map((code) => languageLabel(code) ?? code));

	const tiles: {
		view: HealthView;
		label: string;
		value: number;
		hint: string;
		icon: typeof Copy01Icon;
	}[] = $derived([
		{
			view: 'duplicates',
			label: 'Duplicates',
			value: data.counts.copies + data.counts.review,
			hint: data.counts.review
				? plural(data.counts.review, ['# title needs your review', '# titles need your review'])
				: data.counts.spareBytes
					? `${formatBytes(data.counts.spareBytes)} in extra copies`
					: 'Nothing to clean up',
			icon: Copy01Icon
		},
		{
			view: 'unidentified',
			label: 'Not identified',
			value: data.counts.unidentified,
			hint: data.tmdbConfigured ? 'TMDB has no match' : 'No TMDB key set',
			icon: HelpCircleIcon
		},
		{
			view: 'resolution',
			label: 'Low resolution',
			value: data.counts.resolution,
			hint: 'No copy in 720p or better',
			icon: Film01Icon
		},
		{
			view: 'transcoding',
			label: 'Always transcoded',
			value: data.counts.transcoding,
			hint: 'No browser plays them as they are',
			icon: CpuIcon
		},
		{
			view: 'subtitles',
			label: 'Missing subtitles',
			value: data.counts.subtitles,
			hint: languageNames.length ? languageNames.join(', ') : 'No languages chosen',
			icon: SubtitleIcon
		}
	]);

	const resolutions = (issue: HealthIssue) =>
		issue.resolutions.map(({ width, height }) => `${width}×${height}`);
	const formats = (issue: HealthIssue) =>
		issue.formats.map(({ container, video, audio }) =>
			[container.toUpperCase(), videoCodecLabel(video), audio && audioCodecLabel(audio)]
				.filter(Boolean)
				.join(' · ')
		);
	const missing = (issue: HealthIssue) =>
		issue.languages.map((code) => languageLabel(code) ?? code);
</script>

<PageTitle title="Library health" />

<div>
	<h1 class="text-2xl font-semibold">Library health</h1>
	<p class="text-sm text-muted-foreground">
		Duplicates and files that could be better, across all your devices. Nothing on this page changes
		or deletes your media.
	</p>
</div>

<nav aria-label="Library health">
	<ul class="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
		{#each tiles as tile (tile.view)}
			{@const active = tile.view === data.view}
			<li>
				<a
					href="{resolve('/admin/health')}?view={tile.view}"
					aria-current={active ? 'page' : undefined}
					data-sveltekit-noscroll
					class="group block h-full rounded-2xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
				>
					<Card.Root
						size="sm"
						class={cn(
							'h-full transition-colors',
							active ? 'bg-muted/60 ring-primary' : 'group-hover:bg-muted/40'
						)}
					>
						<Card.Header>
							<Card.Description class="flex items-center gap-2">
								<HugeiconsIcon icon={tile.icon} class="size-4" />
								{tile.label}
							</Card.Description>
							<Card.Title class="text-2xl font-semibold tabular-nums">{n(tile.value)}</Card.Title>
							<p class="text-xs text-muted-foreground">{tile.hint}</p>
						</Card.Header>
					</Card.Root>
				</a>
			</li>
		{/each}
	</ul>
</nav>

{#if data.duplicates}
	{#if data.duplicates.pairs.length > 0}
		<DuplicatePairs
			pairs={data.duplicates.pairs}
			onmerge={(pair) => merge.show(pair)}
			onseparate={(pair) => separate.show(pair)}
		/>
	{/if}
	<ExtraCopies copies={data.duplicates.copies} />
	{#if data.duplicates.merged.total > 0}
		<MergedTitles merged={data.duplicates.merged} onsplit={(title) => split.show(title)} />
	{/if}
{:else if data.unidentified}
	<UnidentifiedTitles titles={data.unidentified} tmdbConfigured={data.tmdbConfigured} />
{:else if data.issues && data.view === 'resolution'}
	<IssueTable
		heading="Low resolution"
		description="Titles without a copy in 720p or better. A better copy on any device takes over by itself."
		column="Resolution"
		issues={data.issues}
		details={resolutions}
		emptyTitle="Everything is in 720p or better"
		emptyText="Titles show up here when their best copy is smaller than that."
	/>
{:else if data.issues && data.view === 'transcoding'}
	<IssueTable
		heading="Always transcoded"
		description="No browser can play these formats, so the device converts them during every play. H.264 video with AAC audio avoids that."
		column="Format"
		issues={data.issues}
		details={formats}
		emptyTitle="Nothing needs converting every time"
		emptyText="Some browsers may still need a conversion for formats they don’t support."
	/>
{:else if data.issues && data.view === 'subtitles'}
	<IssueTable
		heading="Missing subtitles"
		description="Titles whose best copy has no subtitles in a language you want. Image subtitles (PGS, VobSub) can’t be shown in a browser and don’t count."
		column="Missing"
		issues={data.issues}
		details={missing}
		emptyTitle={data.languages.length ? 'No subtitles are missing' : 'No languages chosen'}
		emptyText={data.languages.length
			? 'Every title has subtitles in the languages you want.'
			: 'Choose the languages you want on the Subtitles page.'}
	>
		{#snippet action()}
			<Button href={resolve('/admin/subtitles')} variant="ghost" size="sm">
				Subtitles
				<HugeiconsIcon icon={ArrowRight01Icon} data-icon="inline-end" />
			</Button>
		{/snippet}
	</IssueTable>
{/if}

{#snippet pairFields(pair: DuplicatePair)}
	<input type="hidden" name="kind" value={pair.kind} />
	<input type="hidden" name="keep" value={pair.keep.id} />
	<input type="hidden" name="drop" value={pair.drop.id} />
{/snippet}

<!-- Merge -->
<AlertDialog.Root bind:open={merge.open}>
	<AlertDialog.Content>
		{#if merge.target}
			<AlertDialog.Header>
				<AlertDialog.Title>Merge both copies of {merge.target.title}?</AlertDialog.Title>
				<AlertDialog.Description>
					They become one title with all files. Watch progress, watchlists and history are combined;
					where someone has progress on both, the most recent one counts. You can split them again
					later.
				</AlertDialog.Description>
			</AlertDialog.Header>
			{#if merge.error}<p class="text-sm text-destructive">{merge.error}</p>{/if}
			<AlertDialog.Footer>
				<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
				<form method="POST" action="?/merge" use:enhance={merge.submit}>
					{@render pairFields(merge.target)}
					<Button type="submit" class="w-full" disabled={merge.busy}>Merge</Button>
				</form>
			</AlertDialog.Footer>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>

<!-- Keep separate -->
<AlertDialog.Root bind:open={separate.open}>
	<AlertDialog.Content>
		{#if separate.target}
			<AlertDialog.Header>
				<AlertDialog.Title>Keep both {separate.target.title} titles?</AlertDialog.Title>
				<AlertDialog.Description>
					Viewers keep seeing two titles, and they are never merged automatically. You can still
					merge them here later.
				</AlertDialog.Description>
			</AlertDialog.Header>
			{#if separate.error}<p class="text-sm text-destructive">{separate.error}</p>{/if}
			<AlertDialog.Footer>
				<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
				<form method="POST" action="?/separate" use:enhance={separate.submit}>
					{@render pairFields(separate.target)}
					<Button type="submit" class="w-full" disabled={separate.busy}>Keep separate</Button>
				</form>
			</AlertDialog.Footer>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>

<!-- Split -->
<AlertDialog.Root bind:open={split.open}>
	<AlertDialog.Content>
		{#if split.target}
			<AlertDialog.Header>
				<AlertDialog.Title>Split {split.target.title} again?</AlertDialog.Title>
				<AlertDialog.Description>
					Files with the old name become a title of their own, and the two stay separate. Watch
					progress and watchlist entries stay with the title you keep here, except on episodes only
					the other one has.
				</AlertDialog.Description>
			</AlertDialog.Header>
			{#if split.error}<p class="text-sm text-destructive">{split.error}</p>{/if}
			<AlertDialog.Footer>
				<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
				<form method="POST" action="?/split" use:enhance={split.submit}>
					<input type="hidden" name="id" value={split.target.id} />
					<Button type="submit" class="w-full" disabled={split.busy}>Split</Button>
				</form>
			</AlertDialog.Footer>
		{/if}
	</AlertDialog.Content>
</AlertDialog.Root>
