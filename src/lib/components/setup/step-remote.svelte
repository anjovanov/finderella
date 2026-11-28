<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import PairingCodePanel from '$lib/components/devices/pairing-code-panel.svelte';
	import type { Device } from '$lib/components/devices/types';
	import { PairingFlow } from '$lib/pairing-flow.svelte';
	import DeviceStatus from './device-status.svelte';
	import StepBack from './step-back.svelte';

	let {
		devices,
		pendingCodes,
		hubUrl,
		nextHref,
		backHref
	}: {
		/** Devices paired so far, other than the server's own gateway. */
		devices: Device[];
		pendingCodes: { code: string }[];
		/** The server's address as the devices will reach it. */
		hubUrl: string;
		nextHref: string;
		/** Where "Back" leads; null = no way back from here. */
		backHref: string | null;
	} = $props();

	const flow = new PairingFlow(() => pendingCodes);
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Media on another device</Card.Title>
		<Card.Description>
			Name the computer or NAS that holds the files, then run one command on it. It installs the
			gateway there and connects it to this server.
		</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-4">
		{#each devices as device (device.id)}
			<DeviceStatus
				name={device.name}
				online={device.online}
				waitingLabel="Paired, waiting for it to connect"
			/>
		{/each}

		{#if !flow.issued}
			<form id="setup-remote" method="POST" action="?/createCode" use:enhance={flow.submit}>
				<Field.Field>
					<Field.Label for="setup-remote-name">
						{devices.length > 0 ? 'Another device' : 'Device name'}
					</Field.Label>
					<Input
						id="setup-remote-name"
						name="name"
						placeholder="Living-room NAS"
						required
						autocomplete="off"
					/>
					<Field.Description>
						How it appears in the device list. You can rename it later.
					</Field.Description>
				</Field.Field>
			</form>
		{:else if flow.paired}
			<p class="text-sm text-muted-foreground">
				“{flow.issued.name}” is paired. It shows as online above once its gateway has started.
			</p>
		{:else}
			<p class="text-sm font-medium">Code for “{flow.issued.name}”</p>
			<!-- The page refreshes the wizard's data itself. -->
			<PairingCodePanel {flow} {hubUrl} refresh={false} />
		{/if}
	</Card.Content>
	<Card.Footer class="justify-end gap-2">
		<StepBack href={backHref} />
		<!-- eslint-disable svelte/no-navigation-without-resolve -- built with resolve() by the page -->
		{#if !flow.issued}
			<Button href={nextHref} variant="ghost">{devices.length > 0 ? 'Continue' : 'Skip'}</Button>
			<Button type="submit" form="setup-remote" disabled={flow.submitting}>
				{flow.submitting ? 'Generating…' : 'Generate code'}
			</Button>
		{:else}
			<Button type="button" variant="ghost" onclick={flow.reset}>
				{flow.paired ? 'Pair another device' : 'New code'}
			</Button>
			<Button href={nextHref} variant={flow.paired ? 'default' : 'outline'}>Continue</Button>
		{/if}
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</Card.Footer>
</Card.Root>
