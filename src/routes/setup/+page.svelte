<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { branding } from '$lib/branding';
	import PageTitle from '$lib/components/page-title.svelte';
	import SetupProgress from '$lib/components/setup/setup-progress.svelte';
	import StepAccount from '$lib/components/setup/step-account.svelte';
	import StepBasics from '$lib/components/setup/step-basics.svelte';
	import StepChecks from '$lib/components/setup/step-checks.svelte';
	import StepDone from '$lib/components/setup/step-done.svelte';
	import StepLibraries from '$lib/components/setup/step-libraries.svelte';
	import StepLocal from '$lib/components/setup/step-local.svelte';
	import StepMedia from '$lib/components/setup/step-media.svelte';
	import StepRemote from '$lib/components/setup/step-remote.svelte';
	import {
		gatewayHubUrl,
		nextSetupStep,
		previousSetupStep,
		setupQuery,
		setupSteps,
		type MediaChoice,
		type SetupStep
	} from '$lib/data/setup';

	let { data, form } = $props();

	const step = $derived(data.step);
	const wizard = $derived(data.wizard);
	const steps = $derived(setupSteps(data.media));

	function href(target: SetupStep, media: MediaChoice | null = data.media): string {
		return resolve('/setup') + setupQuery(target, media);
	}
	const nextHref = $derived(href(nextSetupStep(step, data.media)));
	const backHref = $derived.by(() => {
		const previous = previousSetupStep(step, data.media);
		return previous ? href(previous) : null;
	});

	const localDevice = $derived(wizard?.devices.find((device) => device.managed) ?? null);
	const remoteDevices = $derived(wizard?.devices.filter((device) => !device.managed) ?? []);

	// Devices come online and scans progress on their own: keep those steps current.
	const live = $derived(step === 'local' || step === 'remote' || step === 'libraries');
	$effect(() => {
		if (!live) return;
		const timer = setInterval(() => void invalidateAll(), 3000);
		return () => clearInterval(timer);
	});

	let skipping = $state(false);
</script>

<PageTitle title="Setup" />

<div class="flex min-h-svh flex-col items-center gap-8 bg-background px-4 py-10">
	<p
		class="max-w-full font-heading text-xl font-bold tracking-[0.25em] break-words text-primary uppercase"
	>
		{branding().appName}
	</p>

	<div class="flex w-full max-w-xl flex-col gap-6">
		<SetupProgress {steps} current={step} />

		{#if step === 'checks'}
			<StepChecks access={data.access} nextHref={href('account')} />
		{:else if step === 'account'}
			<StepAccount {form} {backHref} />
		{:else if wizard}
			{#if step === 'basics'}
				<StepBasics
					appName={wizard.appName}
					defaultLanguage={wizard.defaultLanguage}
					tmdbSource={wizard.tmdbSource}
					{form}
				/>
			{:else if step === 'media'}
				<StepMedia
					localAvailable={wizard.localGateway.available}
					hrefs={{
						local: href('local', 'local'),
						remote: href('remote', 'remote'),
						both: href('local', 'both')
					}}
					{backHref}
				/>
			{:else if step === 'local'}
				<StepLocal
					available={wizard.localGateway.available}
					device={localDevice}
					{form}
					{nextHref}
					{backHref}
				/>
			{:else if step === 'remote'}
				<StepRemote
					devices={remoteDevices}
					pendingCodes={wizard.pendingCodes}
					hubUrl={gatewayHubUrl(page.url.origin, data.access)}
					{nextHref}
					{backHref}
				/>
			{:else if step === 'libraries'}
				<StepLibraries
					devices={wizard.devices}
					docker={wizard.docker}
					{form}
					{nextHref}
					{backHref}
				/>
			{:else}
				<StepDone devices={wizard.devices} access={data.access} {backHref} />
			{/if}
		{/if}
	</div>

	{#if wizard && step !== 'done'}
		<form
			method="POST"
			action="?/finish"
			use:enhance={() => {
				skipping = true;
				return async ({ update }) => {
					await update();
					skipping = false;
				};
			}}
		>
			<button
				type="submit"
				class="rounded-sm text-xs text-muted-foreground underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
				disabled={skipping}
			>
				Skip setup and finish later under Admin
			</button>
		</form>
	{/if}
</div>
