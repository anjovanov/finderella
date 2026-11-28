<script lang="ts">
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { Loading03Icon } from '@hugeicons/core-free-icons';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import type { Device } from '$lib/components/devices/types';
	import plural from '$lib/plural';
	import LibraryForm from './library-form.svelte';
	import StepBack from './step-back.svelte';

	let {
		devices,
		docker,
		form,
		nextHref,
		backHref
	}: {
		devices: Device[];
		/** The server runs in a container: its own folders are container paths. */
		docker: boolean;
		form: { libraryError?: string; gatewayId?: string; rootPath?: string } | null;
		nextHref: string;
		/** Where "Back" leads; null = no way back from here. */
		backHref: string | null;
	} = $props();

	const libraryCount = $derived(devices.reduce((n, device) => n + device.libraries.length, 0));
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Add your folders</Card.Title>
		<Card.Description>
			Point each device at the folders that hold movies or series. A folder is scanned as soon as it
			is added, and its titles join the catalog.
		</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-6">
		{#each devices as device (device.id)}
			<section class="flex flex-col gap-3">
				<h3 class="flex items-center gap-2 text-sm font-medium">
					<span
						class={[
							'size-2 shrink-0 rounded-full',
							device.online ? 'bg-emerald-400' : 'bg-muted-foreground/40'
						]}
						aria-hidden="true"
					></span>
					<span class="truncate">{device.name}</span>
					{#if !device.online}
						<span class="text-xs font-normal text-muted-foreground">
							Offline: folders are scanned when it connects
						</span>
					{/if}
				</h3>
				{#if device.libraries.length > 0}
					<ul class="flex flex-col divide-y divide-border/60 rounded-xl border border-border">
						{#each device.libraries as library (library.id)}
							<li class="flex items-center gap-3 px-4 py-2.5 text-sm">
								<span class="min-w-0 flex-1 truncate font-mono text-xs">{library.rootPath}</span>
								<span class="shrink-0 text-xs text-muted-foreground">
									{#if library.scanState === 'scanning'}
										<span class="flex items-center gap-1.5">
											<HugeiconsIcon
												icon={Loading03Icon}
												class="size-3.5 motion-safe:animate-spin"
											/>
											Scanning · {plural(library.files, ['# file', '# files'])}
										</span>
									{:else if library.scanState === 'queued'}
										Waiting to scan
									{:else if library.lastScanAt}
										{plural(library.files, ['# file', '# files'])}
									{:else}
										Not scanned yet
									{/if}
								</span>
							</li>
						{/each}
					</ul>
				{/if}
				<LibraryForm
					gatewayId={device.id}
					placeholder={device.managed && docker ? '/media/Movies' : '/mnt/media/Movies'}
					error={form?.gatewayId === device.id ? (form.libraryError ?? null) : null}
					rootPath={form?.gatewayId === device.id ? (form.rootPath ?? '') : ''}
				/>
				{#if device.managed && docker}
					<p class="text-xs text-muted-foreground">
						This server runs in a container: use the folder's path inside it, such as
						<code>/media/Movies</code>.
					</p>
				{:else if !device.managed}
					<p class="text-xs text-muted-foreground">
						The full path as that device sees it, such as <code>/mnt/media/Movies</code> or
						<code>D:\Movies</code>.
					</p>
				{/if}
			</section>
		{:else}
			<p class="text-sm text-muted-foreground">
				No device is connected yet, so there is nowhere to add folders. Finish now and pair one
				later under Admin → Devices, or go back a step.
			</p>
		{/each}
	</Card.Content>
	<Card.Footer class="justify-end gap-2">
		<StepBack href={backHref} />
		<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built with resolve() by the page -->
		<Button href={nextHref}>{libraryCount > 0 ? 'Continue' : 'Skip'}</Button>
	</Card.Footer>
</Card.Root>
