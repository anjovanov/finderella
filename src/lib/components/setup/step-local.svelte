<script lang="ts">
	import { enhance } from '$app/forms';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import { AlertCircleIcon } from '@hugeicons/core-free-icons';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import type { Device } from '$lib/components/devices/types';
	import DeviceStatus from './device-status.svelte';
	import StepBack from './step-back.svelte';

	let {
		available,
		device,
		form,
		nextHref,
		backHref
	}: {
		/** This install can run the gateway on the server's own machine. */
		available: boolean;
		/** The server's own gateway, once started. */
		device: Device | null;
		form: { message?: string } | null;
		nextHref: string;
		/** Where "Back" leads; null = no way back from here. */
		backHref: string | null;
	} = $props();

	let starting = $state(false);
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Media on this server</Card.Title>
		<Card.Description>
			The server runs its own gateway for the files on this machine: it starts with the server,
			restarts if it stops, and needs nothing installed.
		</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-4">
		{#if device}
			<DeviceStatus name={device.name} online={device.online} waitingLabel="Starting…" />
			{#if !device.online}
				<p class="text-sm text-muted-foreground">
					The first start takes a little while: it looks for ffmpeg and tests the graphics card for
					transcoding.
				</p>
			{/if}
		{:else if !available}
			<Alert.Root>
				<HugeiconsIcon icon={AlertCircleIcon} />
				<Alert.Title>This install doesn't include the gateway</Alert.Title>
				<Alert.Description>
					Continue, and add this machine like any other device in the next step.
				</Alert.Description>
			</Alert.Root>
		{:else}
			<form
				id="setup-local"
				method="POST"
				action="?/startLocal"
				use:enhance={() => {
					starting = true;
					return async ({ update }) => {
						await update();
						starting = false;
					};
				}}
			>
				<Field.Field data-invalid={form?.message ? true : undefined}>
					<Field.Label for="setup-local-name">Name</Field.Label>
					<Input
						id="setup-local-name"
						name="name"
						value="This server"
						required
						autocomplete="off"
						aria-invalid={form?.message ? true : undefined}
					/>
					{#if form?.message}
						<Field.Error>{form.message}</Field.Error>
					{:else}
						<Field.Description>
							How this machine appears in the device list. You can rename it later.
						</Field.Description>
					{/if}
				</Field.Field>
			</form>
		{/if}
	</Card.Content>
	<Card.Footer class="justify-end gap-2">
		<StepBack href={backHref} />
		<!-- eslint-disable svelte/no-navigation-without-resolve -- built with resolve() by the page -->
		{#if device || !available}
			<Button href={nextHref}>Continue</Button>
		{:else}
			<Button href={nextHref} variant="ghost">Skip</Button>
			<Button type="submit" form="setup-local" disabled={starting}>
				{starting ? 'Starting…' : 'Start the gateway'}
			</Button>
		{/if}
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</Card.Footer>
</Card.Root>
