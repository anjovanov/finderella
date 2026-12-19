<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import { gatewayHubUrl, type AccessSummary } from '$lib/data/setup';
	import { PairingFlow } from '$lib/pairing-flow.svelte';
	import PairingCodePanel from './pairing-code-panel.svelte';

	let {
		open = $bindable(false),
		pendingCodes,
		access,
		canRunLocally = false
	}: {
		open?: boolean;
		/** How the hub is reached: decides the address in the install command. */
		access: AccessSummary;
		/** Unclaimed, unexpired codes from the loader — a code leaving this list means it was used. */
		pendingCodes: { code: string }[];
		/** The hub can run the bundled gateway on its own machine, and doesn't yet. */
		canRunLocally?: boolean;
	} = $props();

	const flow = new PairingFlow(() => pendingCodes);
	let startingLocal = $state(false);
	let localError = $state<string | null>(null);
</script>

<Dialog.Root
	bind:open
	onOpenChangeComplete={(isOpen) => {
		if (!isOpen) {
			flow.reset();
			localError = null;
		}
	}}
>
	<Dialog.Content class="sm:max-w-lg">
		{#if !flow.issued}
			<Dialog.Header>
				<Dialog.Title>Pair a device</Dialog.Title>
				<Dialog.Description>
					Any computer or NAS that holds your media can serve it. Name it, then run the one-time
					code on that device.
				</Dialog.Description>
			</Dialog.Header>
			<form
				method="POST"
				action="?/createCode"
				class="flex flex-col gap-6"
				use:enhance={(input) => {
					// "Run it on this server" posts the same name to another action.
					if (input.action.search !== '?/startLocal') return flow.submit(input);
					startingLocal = true;
					localError = null;
					return async ({ result, update }) => {
						startingLocal = false;
						if (result.type === 'success') {
							await update();
							open = false;
						} else if (result.type === 'failure') {
							localError = (result.data?.message as string | undefined) ?? null;
						} else {
							await update();
						}
					};
				}}
			>
				<Field.Field data-invalid={localError ? true : undefined}>
					<Field.Label for="pair-name">Device name</Field.Label>
					<Input id="pair-name" name="name" placeholder="Living-room NAS" autocomplete="off" />
					{#if localError}
						<Field.Error>{localError}</Field.Error>
					{:else}
						<Field.Description>Shown in this list. You can rename it later.</Field.Description>
					{/if}
				</Field.Field>
				{#if canRunLocally}
					<p class="text-sm text-muted-foreground">
						Is the media on this server itself? Then no code is needed: the server can run the
						gateway for you.
					</p>
				{/if}
				<Dialog.Footer>
					{#if canRunLocally}
						<Button
							type="submit"
							variant="outline"
							formaction="?/startLocal"
							disabled={flow.submitting || startingLocal}
						>
							{startingLocal ? 'Starting…' : 'Run it on this server'}
						</Button>
					{/if}
					<Button type="submit" disabled={flow.submitting || startingLocal}>
						{flow.submitting ? 'Generating…' : 'Generate code'}
					</Button>
				</Dialog.Footer>
			</form>
		{:else}
			<Dialog.Header>
				<Dialog.Title>Pair “{flow.issued.name}”</Dialog.Title>
				<Dialog.Description>
					{#if flow.paired}
						Paired. It shows as online once its gateway has started.
					{:else}
						Run this on the device. The code works once.
					{/if}
				</Dialog.Description>
			</Dialog.Header>

			<PairingCodePanel {flow} hubUrl={gatewayHubUrl(page.url.origin, access)} />

			<Dialog.Footer>
				{#if flow.expired}
					<Button type="button" variant="outline" onclick={flow.reset}>New code</Button>
				{/if}
				<Button type="button" onclick={() => (open = false)}>Done</Button>
			</Dialog.Footer>
		{/if}
	</Dialog.Content>
</Dialog.Root>
