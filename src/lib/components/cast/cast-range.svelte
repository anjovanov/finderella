<script lang="ts">
	/**
	 * The remote's seek bar and volume: a native range input, so keyboards, touch
	 * and screen readers get it for free. While it is being dragged it shows the
	 * hand's value, not the one the TV keeps reporting.
	 */
	let {
		value,
		max,
		step,
		label,
		valueText,
		disabled = false,
		oncommit
	}: {
		value: number;
		max: number;
		step: number;
		label: string;
		/** The value in words, for screen readers and while dragging ("12:30"). */
		valueText: (value: number) => string;
		disabled?: boolean;
		/** The viewer let go (or pressed a key). */
		oncommit: (value: number) => void;
	} = $props();

	let dragged: number | null = $state(null);
	const shown = $derived(Math.min(max, dragged ?? value));
</script>

<input
	type="range"
	min="0"
	{max}
	{step}
	{disabled}
	value={shown}
	aria-label={label}
	aria-valuetext={valueText(shown)}
	style:--fill="{max > 0 ? (shown / max) * 100 : 0}%"
	oninput={(event) => (dragged = event.currentTarget.valueAsNumber)}
	onchange={(event) => {
		oncommit(event.currentTarget.valueAsNumber);
		dragged = null;
	}}
/>

<style>
	input {
		appearance: none;
		width: 100%;
		height: 1.5rem;
		background: transparent;
		cursor: pointer;
		--track: linear-gradient(
			to right,
			var(--primary) var(--fill),
			color-mix(in oklab, var(--foreground) 22%, transparent) var(--fill)
		);
	}

	input:disabled {
		cursor: default;
		opacity: 0.5;
	}

	input:focus {
		outline: none;
	}

	input::-webkit-slider-runnable-track {
		height: 0.25rem;
		border-radius: 1rem;
		background: var(--track);
	}

	input::-moz-range-track {
		height: 0.25rem;
		border-radius: 1rem;
		background: var(--track);
	}

	input::-webkit-slider-thumb {
		appearance: none;
		width: 1rem;
		height: 1rem;
		margin-top: -0.375rem;
		border-radius: 50%;
		background: var(--foreground);
	}

	input::-moz-range-thumb {
		width: 1rem;
		height: 1rem;
		border: none;
		border-radius: 50%;
		background: var(--foreground);
	}

	input:focus-visible::-webkit-slider-thumb {
		box-shadow: 0 0 0 4px color-mix(in oklab, var(--ring) 60%, transparent);
	}

	input:focus-visible::-moz-range-thumb {
		box-shadow: 0 0 0 4px color-mix(in oklab, var(--ring) 60%, transparent);
	}
</style>
