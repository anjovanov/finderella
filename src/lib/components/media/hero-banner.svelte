<script lang="ts">
	import { untrack } from 'svelte';
	import { HugeiconsIcon } from '@hugeicons/svelte';
	import {
		ArrowLeft01Icon,
		ArrowRight01Icon,
		PauseIcon,
		PlayIcon
	} from '@hugeicons/core-free-icons';
	import { Button } from '$lib/components/ui/button';
	import { featuredKey, type MediaItem } from '$lib/data';
	import HeroSlide from './hero-slide.svelte';

	/**
	 * The home page's Featured section: a slideshow of `items` (one title shows
	 * without controls). The 8 s fill of the current dot is the timer: its
	 * `animationend` moves on, and pausing the animation holds the rotation, so
	 * the fill and the rotation can't drift apart.
	 */
	let { items }: { items: MediaItem[] } = $props();

	// By key, not position: a reload that reorders the titles keeps the one on
	// screen. Seeded once; a title that left the list falls back to the first.
	let currentKey = $state(untrack(() => items[0] && featuredKey(items[0])));
	const index = $derived(
		Math.max(
			0,
			items.findIndex((item) => featuredKey(item) === currentKey)
		)
	);
	let paused = $state(false);

	// Backdrops load one slide ahead, or all at once when the viewer reaches for
	// the controls and could jump anywhere.
	let furthest = $state(0);
	let loadAll = $state(false);
	const loadedUpTo = $derived(loadAll ? items.length - 1 : Math.max(furthest, index) + 1);

	function show(position: number) {
		const next = (position + items.length) % items.length;
		currentKey = featuredKey(items[next]);
		furthest = Math.max(furthest, next);
	}
</script>

<section
	class="hero relative -mt-16 grid min-h-[70vh] w-full grid-cols-1"
	aria-roledescription={items.length > 1 ? /* @wc-include */ 'carousel' : undefined}
	aria-label="Featured"
>
	<!-- Every slide sits in the same grid cell, so the section is as tall as the
	     tallest one and the rows below don't move when the title changes. -->
	{#each items as item, i (featuredKey(item))}
		<div
			role="group"
			aria-label={item.title}
			inert={i !== index}
			class={[
				'relative col-start-1 row-start-1 grid grid-cols-1 transition-opacity duration-700 motion-reduce:transition-none',
				i === index ? 'opacity-100' : 'opacity-0'
			]}
		>
			<HeroSlide {item} artwork={i <= loadedUpTo} />
		</div>
	{/each}

	{#if items.length > 1}
		<div
			class="pointer-events-none absolute inset-x-0 bottom-2 flex page-gutter justify-center lg:bottom-13.5 lg:justify-end"
		>
			<div
				data-hero-hold
				role="group"
				aria-label="Featured titles"
				class="pointer-events-auto flex items-center"
				onpointerenter={() => (loadAll = true)}
				onfocusin={() => (loadAll = true)}
			>
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label="Previous title"
					onclick={() => show(index - 1)}
				>
					<HugeiconsIcon icon={ArrowLeft01Icon} />
				</Button>
				{#each items as item, i (featuredKey(item))}
					<button
						type="button"
						aria-label="Show {item.title}"
						aria-current={i === index ? 'true' : undefined}
						onclick={() => show(i)}
						class="group/dot flex h-8 min-w-6 items-center justify-center rounded-full px-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
					>
						<span
							class={[
								'relative block h-1.5 overflow-hidden rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none',
								i === index
									? 'w-8 bg-foreground/25'
									: 'w-1.5 bg-foreground/40 group-hover/dot:bg-foreground/70'
							]}
						>
							{#if i === index}
								<span
									class={['fill absolute inset-0 rounded-full bg-foreground', { paused }]}
									onanimationend={() => show(index + 1)}
								></span>
							{/if}
						</span>
					</button>
				{/each}
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label="Next title"
					onclick={() => show(index + 1)}
				>
					<HugeiconsIcon icon={ArrowRight01Icon} />
				</Button>
				<!-- With reduced motion nothing rotates by itself, so there is nothing to pause. -->
				<Button
					variant="ghost"
					size="icon-sm"
					aria-label={paused ? 'Play slideshow' : 'Pause slideshow'}
					class="motion-reduce:hidden"
					onclick={() => (paused = !paused)}
				>
					{#if paused}
						<HugeiconsIcon icon={PlayIcon} />
					{:else}
						<HugeiconsIcon icon={PauseIcon} />
					{/if}
				</Button>
			</div>
		</div>
	{/if}
</section>

<style>
	.fill {
		animation: hero-fill 8s linear both;
	}

	/* Keyboard focus holds the rotation; a mouse click doesn't leave it held. */
	.fill.paused,
	.hero:has(:global(:focus-visible)) .fill {
		animation-play-state: paused;
	}

	/* So does pointing at the text, the buttons or the controls, but not at the
	   artwork: the section fills most of the screen, and a resting mouse would
	   stop it for good. Touch screens keep :hover after a tap, hence the query. */
	@media (hover: hover) {
		.hero:has(:global([data-hero-hold]:hover)) .fill {
			animation-play-state: paused;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.fill {
			animation: none;
		}
	}

	@keyframes hero-fill {
		from {
			transform: translateX(-100%);
		}
	}
</style>
