<script lang="ts">
	import { enhance } from '$app/forms';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import * as Field from '$lib/components/ui/field';
	import { Input } from '$lib/components/ui/input';
	import * as Select from '$lib/components/ui/select';
	import { APP_NAME_MAX } from '$lib/data/branding';
	import { LOCALES, localeName, pickLocale } from '$lib/data/locale';

	let {
		appName,
		defaultLanguage,
		tmdbSource,
		form
	}: {
		appName: string;
		defaultLanguage: string;
		/** Where a TMDB key already comes from, if anywhere. */
		tmdbSource: 'dashboard' | 'env' | null;
		form: { basicsError?: string; tmdbError?: string } | null;
	} = $props();

	// Follows the saved value; the select writes over it until the form is sent.
	let language = $derived(pickLocale(defaultLanguage));
	let submitting = $state(false);
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>The basics</Card.Title>
		<Card.Description>
			All optional, and all changeable later under Admin. Leave anything as it is and continue.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<!-- autocomplete off: Firefox would restore old picks over the saved values on reload. -->
		<form
			id="setup-basics"
			method="POST"
			action="?/saveBasics"
			autocomplete="off"
			use:enhance={() => {
				submitting = true;
				return async ({ result, update }) => {
					await update({ reset: false });
					if (result.type !== 'redirect') submitting = false;
				};
			}}
		>
			<Field.Group>
				<Field.Field data-invalid={form?.basicsError ? true : undefined}>
					<Field.Label for="setup-name">Server name</Field.Label>
					<Input
						id="setup-name"
						name="appName"
						value={appName}
						maxlength={APP_NAME_MAX}
						aria-invalid={form?.basicsError ? true : undefined}
					/>
					{#if form?.basicsError}
						<Field.Error>{form.basicsError}</Field.Error>
					{:else}
						<Field.Description
							>Shown in the navigation bar and on the sign-in page.</Field.Description
						>
					{/if}
				</Field.Field>
				<Field.Field>
					<Field.Label for="setup-language">Language</Field.Label>
					<Select.Root type="single" name="language" bind:value={language}>
						<Select.Trigger id="setup-language" class="w-full"
							>{localeName(language)}</Select.Trigger
						>
						<Select.Content>
							{#each LOCALES as locale (locale)}
								<Select.Item value={locale} label={localeName(locale)} lang={locale} />
							{/each}
						</Select.Content>
					</Select.Root>
					<Field.Description>
						The default for sign-in pages and new profiles. Each profile can pick its own.
					</Field.Description>
				</Field.Field>
				<Field.Field data-invalid={form?.tmdbError ? true : undefined}>
					<Field.Label for="setup-tmdb">TMDB API key</Field.Label>
					<Input
						id="setup-tmdb"
						name="tmdbKey"
						class="font-mono"
						placeholder={tmdbSource ? '••••••••' : ''}
						spellcheck={false}
						aria-invalid={form?.tmdbError ? true : undefined}
					/>
					{#if form?.tmdbError}
						<Field.Error>{form.tmdbError}</Field.Error>
					{:else if tmdbSource}
						<Field.Description>
							A key is already set. Leave this empty to keep using it.
						</Field.Description>
					{:else}
						<Field.Description>
							Posters, descriptions, cast and ratings come from
							<a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer"
								>TMDB</a
							>, with a free key from your account there. Without one, titles show with plain
							artwork until you add a key under Admin → Site settings.
						</Field.Description>
					{/if}
				</Field.Field>
			</Field.Group>
		</form>
	</Card.Content>
	<Card.Footer class="justify-end">
		<Button type="submit" form="setup-basics" disabled={submitting}>
			{submitting ? 'Saving…' : 'Continue'}
		</Button>
	</Card.Footer>
</Card.Root>
