import { error, redirect, type Handle, type ServerInit } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { building } from '$app/environment';
import { auth } from '$lib/server/auth';
import { isAdmin } from '$lib/auth-roles';
import { defaultLocale, getBranding, loginRequired, setupStatus } from '$lib/server/site-settings';
import { markSeen } from '$lib/server/stats/seen';
import { withStreamCors } from '$lib/server/streaming/cors';
import { markSessionActive } from '$lib/server/account-sessions';
import { setActiveProfile } from '$lib/server/active-profile';
import { ensurePrimaryProfile, listProfiles } from '$lib/server/profiles';
import { pickActiveProfile } from '$lib/data/profiles';
import { brandStyleSheet } from '$lib/data/branding';
import { setupGate } from '$lib/data/setup';
import { svelteKitHandler } from 'better-auth/svelte-kit';
import { loadLocales, runWithLocale } from 'wuchale/load-utils/server';
import { locales } from './locales/data.js';
import * as mainCatalog from './locales/main.loader.server.svelte.js';
import * as jsCatalog from './locales/js.loader.server.js';
import { resolveLocale } from '$lib/data/locale';
import { profileLanguage } from '$lib/server/profile-settings';

// Every locale's wuchale catalogs, loaded once; handleLocale renders each request
// inside runWithLocale (per-request AsyncLocalStorage) with its viewer's catalog.
await loadLocales(mainCatalog.key, mainCatalog.loadCount, mainCatalog.loadCatalog, locales);
await loadLocales(jsCatalog.key, jsCatalog.loadCount, jsCatalog.loadCatalog, locales);

// Bridge the WebSocket handlers out of the SvelteKit bundle so the production
// server (server/index.js) can route /gateway/ws (storage gateways) and
// /ws/together (watch parties) upgrades to them. In dev the Vite plugin in
// vite.config.ts loads the modules directly.
export const init: ServerInit = async () => {
	if (building) return;
	const { handleUpgrade } = await import('$lib/server/gateways/ws');
	(globalThis as Record<string, unknown>).__finderellaGatewayUpgrade = handleUpgrade;
	const together = await import('$lib/server/together/ws');
	(globalThis as Record<string, unknown>).__finderellaTogetherUpgrade = together.handleUpgrade;
	// Playback-session rows left 'active' by a previous process are dead.
	const { sessionManager } = await import('$lib/server/streaming/session-manager');
	await sessionManager.reapOrphans().catch(() => {});
	// Pick up titles that were scanned before a TMDB key was configured.
	const { enrichPending } = await import('$lib/server/metadata');
	void enrichPending().catch(() => {});
	// Installs that predate roles: make sure someone can reach /admin.
	const { ensureAdminExists } = await import('$lib/server/users');
	await ensureAdminExists().catch(() => {});
	// Build the catalog search index now so the first navbar search is instant.
	const { warmSearchIndex } = await import('$lib/server/search');
	warmSearchIndex();
	const { warmRecommendations } = await import('$lib/server/recommendations');
	warmRecommendations();
	// Periodic library rescans (admin → Site settings → Library scanning).
	const { startScanScheduler } = await import('$lib/server/gateways/scan-schedule');
	startScanScheduler();
	// The hub's own gateway (media on this machine), if one was set up. The
	// production server calls the shutdown bridge before it exits.
	const local = await import('$lib/server/gateways/local');
	(globalThis as Record<string, unknown>).__finderellaShutdown = local.stopLocalGateway;
	void local
		.startManagedGateway()
		.catch((err) => console.error('local gateway failed to start', err));
};

// Paths reachable without a session. /api/auth/* is Better Auth's own surface;
// /api/gateway/pair authenticates by claim code; /api/stream/* (Phase 2) by
// playback-session capability id and is short-circuited before session lookup.
const PUBLIC_PREFIXES = ['/login', '/register', '/api/auth', '/api/gateway/pair'];

// Paths that need a session even when the admin has opened the hub to guests.
// /together (watch-party join links) and /api/together: parties are accounts-only.
const ACCOUNT_PREFIXES = [
	'/settings',
	'/logout',
	'/admin',
	'/watchlist',
	'/profiles',
	'/together',
	'/api/together'
];

// Paths a signed-in account can use before picking a profile ("Who's
// watching?"): the picker (which also manages profiles), account settings,
// sign-out and admin. /api/* is never redirected — routes that need a
// profile call requireProfile.
const PROFILE_EXEMPT_PREFIXES = [
	'/profiles',
	'/settings/account',
	'/settings/devices',
	'/logout',
	'/admin',
	'/api'
];

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
	return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function isPublic(pathname: string): boolean {
	return matchesPrefix(pathname, PUBLIC_PREFIXES);
}

/** Everything under /admin (pages, their data requests and form actions) is admin-only. */
function isAdminArea(pathname: string): boolean {
	return pathname === '/admin' || pathname.startsWith('/admin/');
}

const handleBetterAuth: Handle = async ({ event, resolve }) => {
	// Stream URLs authorize by playback-session uuid (checked in the route
	// against the in-memory SessionManager). Skip the per-request Better Auth
	// DB lookup here — video elements fetch ranges/segments every few seconds.
	// Cast receivers fetch them from Google's origin, hence the CORS headers.
	if (event.url.pathname.startsWith('/api/stream/')) {
		return withStreamCors(event.request, () => resolve(event));
	}

	const session = await auth.api.getSession({ headers: event.request.headers });

	if (session) {
		event.locals.session = session.session;
		event.locals.user = session.user;
		markSeen(session.user.id, event.request.headers.get('user-agent'));
		markSessionActive(session.session, event.request.headers.get('user-agent'));

		let profiles = await listProfiles(session.user.id);
		// Every account has a primary profile (created with the user, and by
		// migration 0020 for older accounts); recreate it if it's ever missing.
		if (profiles.length === 0) {
			await ensurePrimaryProfile(session.user.id, session.user.name);
			profiles = await listProfiles(session.user.id);
		}
		const picked = pickActiveProfile(profiles, session.session.activeProfileId);
		// A lone profile is used without asking; remember it on the session.
		if (picked.autoSelect && picked.profile) {
			await setActiveProfile(session.session.token, picked.profile.id);
		}
		event.locals.profiles = profiles;
		event.locals.profile = picked.profile;

		// Several profiles and none chosen on this sign-in: "Who's watching?".
		if (!picked.profile && !matchesPrefix(event.url.pathname, PROFILE_EXEMPT_PREFIXES)) {
			const back = event.url.pathname + event.url.search;
			redirect(
				303,
				back === '/' ? '/profiles' : `/profiles?redirectTo=${encodeURIComponent(back)}`
			);
		}
	}

	// The first-run wizard: a hub without accounts shows /setup to whoever opens it,
	// and an admin is brought back to it until it is finished or skipped.
	const gate = setupGate({
		pathname: event.url.pathname,
		method: event.request.method,
		...(await setupStatus()),
		signedIn: !!event.locals.user,
		isAdmin: isAdmin(event.locals.user)
	});
	if (gate.kind === 'redirect') redirect(303, gate.to);

	if (!event.locals.user && gate.kind !== 'public' && !isPublic(event.url.pathname)) {
		// Site settings decide whether guests may browse; account pages never.
		const needsAccount =
			matchesPrefix(event.url.pathname, ACCOUNT_PREFIXES) || (await loginRequired());
		if (needsAccount) {
			// fetch() callers (player, progress) get a readable 401 body instead
			// of following a redirect into the login page's HTML.
			if (event.url.pathname.startsWith('/api/')) error(401, 'Sign in to continue.');
			redirect(303, '/login');
		}
	}

	// Non-admins never reach /admin form actions, API-style requests or
	// `__data.json`. Page loads run in parallel with the admin layout's, so a
	// data request would otherwise carry every page load that doesn't await
	// parent() next to the layout's 403; the client renders a refused data
	// request as the app's error page. HTML page requests fall through to
	// src/routes/admin/+layout.server.ts, whose 403 renders the app's own error
	// page (an error thrown here would render SvelteKit's bare fallback page).
	if (
		isAdminArea(event.url.pathname) &&
		!isAdmin(event.locals.user) &&
		(event.isDataRequest || (event.request.method !== 'GET' && event.request.method !== 'HEAD'))
	) {
		error(403, 'This area is for administrators only.');
	}

	// Render the viewer's theme into app.html's `<html class="%finderella.theme%">`
	// so the first paint is right. transformPageChunk runs after the loads, so
	// the root layout has set `locals.theme` by then; pages that skip SSR get
	// the dark default and the layout applies the real theme on the client.
	// The branding stylesheet goes into `%finderella.brand%` here rather than
	// only through the root layout, which doesn't render on `ssr = false` pages.
	// app.html has it before `%sveltekit.head%`: this copy never changes, so the
	// layout's copy must come later to win after the branding is saved or reset.
	const resolveWithTheme: typeof resolve = (event, opts) =>
		resolve(event, {
			...opts,
			transformPageChunk: async ({ html, done }) => {
				let out = (await opts?.transformPageChunk?.({ html, done })) ?? html;
				if (out.includes('%finderella.brand%')) {
					const css = brandStyleSheet(await getBranding());
					out = out.replace('%finderella.brand%', `<style>${css}</style>`);
				}
				return out.replace('%finderella.theme%', event.locals.theme === 'light' ? '' : 'dark');
			}
		});

	return svelteKitHandler({ event, resolve: resolveWithTheme, auth, building });
};

// The UI language: the active profile's pick, else the hub's default. Runs after
// handleBetterAuth, which resolves the profile. Everything rendered inside
// runWithLocale uses that catalog; the root layout hands the same locale to the
// client, whose +layout.ts loads its catalogs.
const handleLocale: Handle = async ({ event, resolve }) => {
	// Media bytes carry no text (and skip the lookups, like the auth handle).
	if (event.url.pathname.startsWith('/api/stream/')) return resolve(event);
	const profileId = event.locals.profile?.id;
	const locale = resolveLocale(
		profileId ? await profileLanguage(profileId) : null,
		await defaultLocale()
	);
	event.locals.locale = locale;
	return await runWithLocale(locale, () =>
		resolve(event, {
			transformPageChunk: ({ html }) => html.replace('%finderella.lang%', locale)
		})
	);
};

export const handle: Handle = sequence(handleBetterAuth, handleLocale);
