<script lang="ts">
	import { Button } from '$lib/components/ui/button';

	/** Goes in a step's footer, at its left edge. Renders nothing on a step with no way back. */
	let { href }: { href: string | null } = $props();
</script>

{#if href}
	<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built with resolve() by the page -->
	<Button {href} variant="ghost" class="mr-auto">Back</Button>
{/if}
