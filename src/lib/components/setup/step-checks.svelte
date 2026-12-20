<script lang="ts">
	import { onMount } from 'svelte';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { branding } from '$lib/branding';
	import { homePort, type AccessSummary } from '$lib/data/setup';
	import { isLoopbackHost, probeWebSocket } from '$lib/setup-checks';
	import HomeAddresses from './home-addresses.svelte';
	import StatusRow from './status-row.svelte';

	let {
		access,
		nextHref
	}: {
		/** How the server is reached: any home-network address, or the one it is set up for. */
		access: AccessSummary;
		nextHref: string;
	} = $props();

	const home = $derived(access.mode === 'home' ? access.home : null);
	/** The one address the server is configured for; null on a home network or without one. */
	const configuredOrigin = $derived(access.mode === 'fixed' ? access.origin : null);
	const homeReachable = $derived(!!home && (home.nameUrl !== null || home.ipUrls.length > 0));
	/** What this computer's firewall, when it has one switched on, has to let in for other devices. */
	const firewallPort = $derived(home ? homePort(home) : null);

	type Status = 'checking' | 'ok' | 'warn' | 'fail';
	let address = $state<Status>('checking');
	let sockets = $state<Status>('checking');
	let insecure = $state(false);
	let browserOrigin = $state('');

	async function run() {
		browserOrigin = location.origin;
		// Plain HTTP is how a home network is meant to be used: nothing to warn about there.
		insecure = !home && location.protocol === 'http:' && !isLoopbackHost(location.hostname);
		let expected: string | null;
		try {
			expected = configuredOrigin ? new URL(configuredOrigin).origin : null;
		} catch {
			// a malformed address can't match anything
			expected = configuredOrigin;
		}
		address = !expected || expected === location.origin ? 'ok' : 'fail';

		sockets = 'checking';
		const [gateways, parties] = await Promise.all([
			probeWebSocket('/gateway/ws'),
			probeWebSocket('/ws/together')
		]);
		sockets = gateways && parties ? 'ok' : 'fail';
	}

	onMount(() => {
		void run();
	});

	const checking = $derived(address === 'checking' || sockets === 'checking');
</script>

<Card.Root>
	<Card.Header>
		<Card.Title>Welcome to {branding().appName}</Card.Title>
		<Card.Description>
			A few minutes of setup: an administrator account, where your media lives, and the first
			folders to scan. First, a look at how this browser reaches the server.
		</Card.Description>
	</Card.Header>
	<Card.Content>
		<ul class="flex flex-col gap-5">
			{#if home}
				<StatusRow status={homeReachable ? 'ok' : 'warn'} title="Home network">
					{#if homeReachable}
						<p>Anyone on your home network can open this server at:</p>
						<HomeAddresses {home} testName />
					{/if}
					{#if home.container}
						<p>
							This server runs in a container, which can't see the addresses of the computer it runs
							on. People at home open that computer's IP address, with this server's port.
						</p>
					{:else if homeReachable}
						<ul class="flex list-disc flex-col gap-1 pl-4">
							<li>
								On this computer, use the IP address or localhost. The name may not open here: some
								systems can't look up a name they announce themselves.
							</li>
							<li>
								If other devices on your network can't connect, you may need to allow incoming
								connections on TCP port {firewallPort} in this computer's firewall.
							</li>
							<li>
								Give this computer a fixed IP address in your router's settings, so the address
								stays the same.
							</li>
						</ul>
					{:else}
						<p>
							No home-network address was found on this computer. Other devices can reach it once it
							is connected to your network.
						</p>
					{/if}
				</StatusRow>
			{:else}
				<StatusRow status={address} title="Site address">
					{#if address === 'checking'}
						<p>Checking…</p>
					{:else if address === 'ok'}
						<p>This server is set up for the address you are using.</p>
					{:else}
						<p>
							This server is set up for <code class="text-foreground">{configuredOrigin}</code>, but
							you opened it at <code class="text-foreground">{browserOrigin}</code>. Signing in and
							saving only work at the address it is set up for.
						</p>
						<p>
							If <code class="text-foreground">{browserOrigin}</code> is the right one, set
							<code class="text-foreground">ORIGIN</code> to it in the server's configuration and restart
							the server.
						</p>
					{/if}
				</StatusRow>
			{/if}
			<StatusRow status={sockets} title="Live connections">
				{#if sockets === 'checking'}
					<p>Checking…</p>
				{:else if sockets === 'ok'}
					<p>Devices and watch parties can connect to this server.</p>
				{:else}
					<p>
						WebSocket connections don't get through. Devices on other machines can't come online
						until the reverse proxy in front of this server forwards upgrade requests for
						<code class="text-foreground">/gateway/ws</code> and
						<code class="text-foreground">/ws/together</code>.
					</p>
					<div>
						<Button type="button" variant="outline" size="sm" onclick={run}>Check again</Button>
					</div>
				{/if}
			</StatusRow>
			{#if insecure}
				<StatusRow status="warn" title="Not encrypted">
					<p>
						This address uses plain HTTP, so passwords travel unprotected. That is fine on a home
						network; put a TLS reverse proxy in front before opening it to the internet.
					</p>
				</StatusRow>
			{/if}
		</ul>
	</Card.Content>
	<Card.Footer class="justify-end gap-2">
		<!-- eslint-disable svelte/no-navigation-without-resolve -- nextHref is built with resolve(); the other is the hub's own configured address -->
		{#if address === 'fail' && configuredOrigin}
			<Button href={nextHref} variant="ghost">Continue anyway</Button>
			<Button href={`${configuredOrigin.replace(/\/$/, '')}/setup`} rel="external">
				Open the configured address
			</Button>
		{:else}
			<!-- A disabled link button isn't dimmed by the component (that style is for real buttons). -->
			<Button
				href={nextHref}
				disabled={checking}
				class="aria-disabled:pointer-events-none aria-disabled:opacity-50"
			>
				Continue
			</Button>
		{/if}
		<!-- eslint-enable svelte/no-navigation-without-resolve -->
	</Card.Footer>
</Card.Root>
