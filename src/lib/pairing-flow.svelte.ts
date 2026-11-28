import type { SubmitFunction } from '@sveltejs/kit';

export interface IssuedCode {
	code: string;
	name: string;
	issuedAt: number;
	expiresAt: number;
}

/**
 * One pairing attempt: the code the `createCode` action issued, its countdown,
 * and whether a device has claimed it. Shared by the pairing dialog and the
 * setup wizard; `pairing-code-panel.svelte` renders it and keeps `now` ticking.
 *
 * "Claimed" is read off the page data: a code leaves the loader's list of
 * pending codes when a device used it.
 */
export class PairingFlow {
	issued = $state<IssuedCode | null>(null);
	submitting = $state(false);
	now = $state(Date.now());

	#pendingCodes: () => { code: string }[];

	constructor(pendingCodes: () => { code: string }[]) {
		this.#pendingCodes = pendingCodes;
	}

	readonly remainingMs = $derived(this.issued ? Math.max(0, this.issued.expiresAt - this.now) : 0);
	readonly fraction = $derived(
		this.issued ? this.remainingMs / (this.issued.expiresAt - this.issued.issuedAt) : 0
	);

	// `issued` is only set after the page data reloaded with the new code in it, so the
	// code dropping out of the pending list later means a device claimed it.
	get paired(): boolean {
		const issued = this.issued;
		return (
			!!issued && this.remainingMs > 0 && !this.#pendingCodes().some((c) => c.code === issued.code)
		);
	}

	get expired(): boolean {
		return !!this.issued && !this.paired && this.remainingMs === 0;
	}

	/** Still waiting for a device: the panel ticks and refreshes the page data. */
	get waiting(): boolean {
		return !!this.issued && !this.paired && !this.expired;
	}

	/** `use:enhance` for the form that posts to a `createCode` action. */
	submit: SubmitFunction = () => {
		this.submitting = true;
		return async ({ result, update }) => {
			await update();
			this.submitting = false;
			if (result.type === 'success' && result.data?.code) {
				const data = result.data as { code: string; gatewayName: string; expiresAt: string };
				this.now = Date.now();
				this.issued = {
					code: data.code,
					name: data.gatewayName,
					issuedAt: this.now,
					expiresAt: Date.parse(data.expiresAt)
				};
			}
		};
	};

	reset = () => {
		this.issued = null;
	};
}
