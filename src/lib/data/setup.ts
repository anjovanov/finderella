/**
 * The first-run wizard at /setup — the pure parts: who is sent there, and which
 * step a visit shows. A hub is "pending" until an admin finishes or skips the
 * wizard (`site_settings.setup_completed_at`).
 */

export const SETUP_PATH = '/setup';

export interface SetupGateInput {
	pathname: string;
	method: string;
	/** The wizard was never finished or skipped. */
	pending: boolean;
	/** At least one account exists. */
	hasUsers: boolean;
	signedIn: boolean;
	isAdmin: boolean;
}

export type SetupGate =
	| { kind: 'pass' }
	/** /setup on a hub without accounts: reachable without signing in. */
	| { kind: 'public' }
	| { kind: 'redirect'; to: string };

const PASS: SetupGate = { kind: 'pass' };

function under(pathname: string, prefix: string): boolean {
	return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/**
 * What the wizard does to a request:
 * - no account yet: every page leads to /setup, which is public;
 * - accounts exist: /setup is the admins', and an admin is sent there until the
 *   wizard is finished or skipped;
 * - done: /setup leads home.
 * API routes, sign-out and the profile picker are never redirected.
 */
export function setupGate(input: SetupGateInput): SetupGate {
	const { pathname } = input;
	const onSetup = under(pathname, SETUP_PATH);
	if (!input.pending) return onSetup ? { kind: 'redirect', to: '/' } : PASS;
	if (under(pathname, '/api')) return PASS;

	const pageRequest = input.method === 'GET' || input.method === 'HEAD';
	if (!input.hasUsers) {
		if (onSetup) return { kind: 'public' };
		return pageRequest ? { kind: 'redirect', to: SETUP_PATH } : PASS;
	}
	if (onSetup) {
		if (!input.signedIn) return { kind: 'redirect', to: '/login' };
		return input.isAdmin ? PASS : { kind: 'redirect', to: '/' };
	}
	if (!input.isAdmin || !pageRequest) return PASS;
	if (under(pathname, '/logout') || under(pathname, '/profiles')) return PASS;
	return { kind: 'redirect', to: SETUP_PATH };
}

export const MEDIA_CHOICES = ['local', 'remote', 'both'] as const;
/** Where the media lives: on the hub's machine, on other machines, or both. */
export type MediaChoice = (typeof MEDIA_CHOICES)[number];

export function parseMediaChoice(value: string | null | undefined): MediaChoice | null {
	return MEDIA_CHOICES.includes(value as MediaChoice) ? (value as MediaChoice) : null;
}

export const SETUP_STEPS = [
	'checks',
	'account',
	'basics',
	'media',
	'local',
	'remote',
	'libraries',
	'done'
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** The steps this run goes through; the device steps follow the media choice (both until it is made). */
export function setupSteps(media: MediaChoice | null): SetupStep[] {
	return SETUP_STEPS.filter((step) => {
		if (step === 'local') return media !== 'remote';
		if (step === 'remote') return media !== 'local';
		return true;
	});
}

/**
 * The step a visit shows. Before the first account only the checks and the
 * account form exist; afterwards those two are behind, and a device step needs
 * the media choice that includes it.
 */
export function resolveSetupStep(input: {
	requested: string | null | undefined;
	hasUsers: boolean;
	media: MediaChoice | null;
}): SetupStep {
	const requested = SETUP_STEPS.find((step) => step === input.requested);
	if (!input.hasUsers) return requested === 'account' ? 'account' : 'checks';
	if (!requested || requested === 'checks' || requested === 'account') return 'basics';
	if (requested === 'local' || requested === 'remote') {
		if (!input.media) return 'media';
		return setupSteps(input.media).includes(requested) ? requested : 'libraries';
	}
	return requested;
}

/** The step after `step` for this media choice (the last step is its own successor). */
export function nextSetupStep(step: SetupStep, media: MediaChoice | null): SetupStep {
	const steps = setupSteps(media);
	const index = steps.indexOf(step);
	return steps[Math.min(index + 1, steps.length - 1)] ?? 'done';
}

/**
 * The step "Back" leads to, or null where there is nothing to go back to: the
 * first step, and the first step after the account was created (an account
 * can't be un-created by going back).
 */
export function previousSetupStep(step: SetupStep, media: MediaChoice | null): SetupStep | null {
	if (step === 'checks' || step === 'basics') return null;
	const steps = setupSteps(media);
	const index = steps.indexOf(step);
	return index > 0 ? steps[index - 1] : null;
}

/** `/setup?step=…&media=…` (the caller resolves the base path). */
export function setupQuery(step: SetupStep, media: MediaChoice | null): string {
	const params = new URLSearchParams({ step });
	if (media) params.set('media', media);
	return `?${params}`;
}
