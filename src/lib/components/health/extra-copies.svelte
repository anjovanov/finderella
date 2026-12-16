<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { Alert02Icon, Copy01Icon } from '@hugeicons/core-free-icons';
	import PosterThumb from '$lib/components/stats/poster-thumb.svelte';
	import TablePagination from '$lib/components/stats/table-pagination.svelte';
	import TitleLink from '$lib/components/stats/title-link.svelte';
	import { Badge } from '$lib/components/ui/badge';
	import * as Card from '$lib/components/ui/card';
	import * as Empty from '$lib/components/ui/empty';
	import {
		identicalFiles,
		runtimesDiffer,
		type CopyGroup,
		type HealthFile,
		type HealthPage
	} from '$lib/data/library-health';
	import { audioCodecLabel, formatBytes, videoCodecLabel } from '$lib/data/media-format';
	import { formatWatchTime } from '$lib/data/time';
	import { resolutionLabel } from '$lib/playback-quality';

	/** Movies and episodes with several files: shown once to viewers, stored more than once. */
	let { copies }: { copies: HealthPage<CopyGroup> } = $props();

	function facts(file: HealthFile): string {
		return [
			file.libraryName,
			formatBytes(file.bytes),
			file.width ? resolutionLabel(file.width) : null,
			file.videoCodec ? videoCodecLabel(file.videoCodec) : null,
			file.audioCodec ? audioCodecLabel(file.audioCodec) : null,
			file.durationMs ? formatWatchTime(file.durationMs / 1000) : null
		]
			.filter(Boolean)
			.join(' · ');
	}
</script>

{#snippet warning(text: string)}
	<p class="flex items-start gap-2 text-xs text-muted-foreground">
		<HugeiconsIcon icon={Alert02Icon} class="mt-px size-3.5 shrink-0" />
		{text}
	</p>
{/snippet}

<Card.Root>
	<Card.Header>
		<Card.Title>Extra copies</Card.Title>
		<Card.Description>
			Viewers see each of these once. Playback prefers a copy that browsers play directly, then the
			highest resolution, among the devices that are connected. Which copies to keep is up to you:
			delete them on the device.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		{#if copies.rows.length === 0}
			<Empty.Root class="border border-dashed p-8">
				<Empty.Header>
					<Empty.Media variant="icon"><HugeiconsIcon icon={Copy01Icon} /></Empty.Media>
					<Empty.Title>No extra copies</Empty.Title>
					<Empty.Description>Every movie and episode is stored once.</Empty.Description>
				</Empty.Header>
			</Empty.Root>
		{:else}
			<ul class="flex flex-col divide-y divide-border/60">
				{#each copies.rows as group (group.id)}
					{@const identical = identicalFiles(group.files)}
					<li class="flex gap-4 py-5 first:pt-0 last:pb-0">
						<PosterThumb src={group.title.posterUrl} class="hidden w-12 self-start sm:block" />
						<div class="flex min-w-0 flex-1 flex-col gap-3">
							<div class="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
								<TitleLink title={group.title} />
								{#if group.spareBytes > 0}
									<span class="text-sm text-muted-foreground tabular-nums">
										{formatBytes(group.spareBytes)} in extra copies
									</span>
								{/if}
							</div>
							<ul class="flex flex-col gap-3">
								{#each group.files as file, index (file.id)}
									<li class="flex min-w-0 flex-col gap-1">
										<div class="flex flex-wrap items-center gap-2 text-sm">
											<span class="flex items-center gap-2">
												<span
													class={[
														'inline-block size-2 rounded-full',
														file.online ? 'bg-emerald-400' : 'bg-muted-foreground/50'
													]}
													aria-hidden="true"
												></span>
												{file.deviceName}
												{#if !file.online}<span class="text-muted-foreground">(offline)</span>{/if}
											</span>
											{#if index === 0 && file.online}<Badge variant="secondary">Plays first</Badge
												>{/if}
											{#if identical.has(file.id)}<Badge variant="outline">Identical file</Badge
												>{/if}
										</div>
										<span class="font-mono text-xs break-all">{file.path}</span>
										<span class="text-xs text-muted-foreground">{facts(file)}</span>
									</li>
								{/each}
							</ul>
							{#if identical.size > 0}
								{@render warning(
									'Identical files can be one file on a drive your devices share. Check before you delete one.'
								)}
							{/if}
							{#if runtimesDiffer(group.files)}
								{@render warning(
									'The runtimes differ a lot: these may be different cuts, or different titles with the same name.'
								)}
							{/if}
						</div>
					</li>
				{/each}
			</ul>
		{/if}
	</Card.Content>
	{#if copies.total > copies.perPage}
		<Card.Footer>
			<TablePagination total={copies.total} perPage={copies.perPage} page={copies.page} />
		</Card.Footer>
	{/if}
</Card.Root>
