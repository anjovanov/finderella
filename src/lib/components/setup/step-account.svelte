<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import PasswordInput from '$lib/components/password-input.svelte';
	import StepBack from './step-back.svelte';

	let {
		form,
		backHref
	}: {
		form: { message?: string; email?: string } | null;
		/** Where "Back" leads; null = no way back from here. */
		backHref: string | null;
	} = $props();

	let submitting = $state(false);
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Create the administrator account</Card.Title>
		<Card.Description>
			This first account runs the server: devices, users and settings. Everyone else gets an account
			from you, or signs up if you allow it.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<form
			id="setup-account"
			method="POST"
			action="?/createAdmin"
			use:enhance={() => {
				submitting = true;
				return async ({ result, update }) => {
					await update();
					// A redirect navigates away; keep the button disabled until then.
					if (result.type !== 'redirect') submitting = false;
				};
			}}
		>
			<Field.Group>
				<Field.Field>
					<Field.Label for="setup-email">Email</Field.Label>
					<Input
						id="setup-email"
						name="email"
						type="email"
						placeholder="you@example.com"
						autocomplete="email"
						value={form?.email ?? ''}
						required
					/>
				</Field.Field>
				<Field.Field data-invalid={form?.message ? true : undefined}>
					<Field.Label for="setup-password">Password</Field.Label>
					<PasswordInput
						id="setup-password"
						name="password"
						autocomplete="new-password"
						minlength={8}
						aria-invalid={form?.message ? true : undefined}
						required
					/>
					{#if form?.message}
						<Field.Error>{form.message}</Field.Error>
					{:else}
						<Field.Description>Must be at least 8 characters long.</Field.Description>
					{/if}
				</Field.Field>
			</Field.Group>
		</form>
	</Card.Content>
	<Card.Footer class="justify-end gap-2">
		<StepBack href={backHref} />
		<Button type="submit" form="setup-account" disabled={submitting}>
			{submitting ? 'Creating account…' : 'Create account'}
		</Button>
	</Card.Footer>
</Card.Root>
