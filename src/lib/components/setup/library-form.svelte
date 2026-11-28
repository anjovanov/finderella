<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';

	let {
		gatewayId,
		placeholder,
		error = null,
		rootPath = ''
	}: {
		gatewayId: string;
		/** An example path in this device's own style. */
		placeholder: string;
		/** The server's refusal of the last attempt for this device. */
		error?: string | null;
		/** What was typed in that attempt. */
		rootPath?: string;
	} = $props();

	let kind = $state<'movie' | 'series'>('movie');
	let adding = $state(false);
</script>

<form
	method="POST"
	action="?/addLibrary"
	use:enhance={() => {
		adding = true;
		return async ({ update }) => {
			await update();
			adding = false;
		};
	}}
>
	<input type="hidden" name="gatewayId" value={gatewayId} />
	<input type="hidden" name="kind" value={kind} />
	<Field.Field data-invalid={error ? true : undefined}>
		<Field.Label for="library-path-{gatewayId}">Folder</Field.Label>
		<div class="flex flex-wrap items-center gap-2">
			<Input
				id="library-path-{gatewayId}"
				name="rootPath"
				value={rootPath}
				{placeholder}
				class="min-w-48 flex-1 font-mono"
				required
				autocomplete="off"
				aria-invalid={error ? true : undefined}
			/>
			<ToggleGroup.Root
				type="single"
				variant="outline"
				value={kind}
				onValueChange={(value) => {
					// A second click on the active item would clear it; one is always picked.
					if (value === 'movie' || value === 'series') kind = value;
				}}
				aria-label="What the folder contains"
			>
				<ToggleGroup.Item value="movie">Movies</ToggleGroup.Item>
				<ToggleGroup.Item value="series">Series</ToggleGroup.Item>
			</ToggleGroup.Root>
			<Button type="submit" variant="outline" disabled={adding}>
				{adding ? 'Adding…' : 'Add folder'}
			</Button>
		</div>
		{#if error}<Field.Error>{error}</Field.Error>{/if}
	</Field.Field>
</form>
