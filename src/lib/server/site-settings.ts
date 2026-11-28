import { count, eq } from 'drizzle-orm';
import { isRegistrationOpen } from '$lib/auth-roles';
import { normalizeBranding, type Branding } from '$lib/data/branding';
import { pickLocale, type Locale } from '$lib/data/locale';
import { db } from '$lib/server/db';
import { siteSettings, user, type SiteSettingsRow } from '$lib/server/db/schema';

const SETTINGS_ID = 'default';

export type SiteSettings = Pick<
	SiteSettingsRow,
	| 'allowRegistration'
	| 'requireLogin'
	| 'trickplayEnabled'
	| 'trickplayAuto'
	| 'markersEnabled'
	| 'remuxEnabled'
	| 'hardwareAcceleration'
	| 'watchLibraries'
	| 'scanIntervalHours'
	| 'maxSessionsPerAccount'
	| 'maxProfilesPerAccount'
	| 'appName'
	| 'tagline'
	| 'accent'
	| 'bodyFont'
	| 'headingFont'
	| 'defaultLanguage'
	| 'setupCompletedAt'
	| 'updatedAt'
>;
type SiteSettingsPatch = Partial<
	Pick<
		SiteSettingsRow,
		| 'allowRegistration'
		| 'requireLogin'
		| 'trickplayEnabled'
		| 'trickplayAuto'
		| 'markersEnabled'
		| 'remuxEnabled'
		| 'hardwareAcceleration'
		| 'watchLibraries'
		| 'scanIntervalHours'
		| 'maxSessionsPerAccount'
		| 'maxProfilesPerAccount'
		| 'appName'
		| 'tagline'
		| 'accent'
		| 'bodyFont'
		| 'headingFont'
		| 'defaultLanguage'
		| 'setupCompletedAt'
	>
>;

// hooks.server.ts consults the settings on every unauthenticated request; the
// hub is single-process, so a short in-memory cache (cleared on update) is safe.
const CACHE_TTL_MS = 5_000;
let cached: { value: SiteSettings; expiresAt: number } | null = null;

/** The singleton settings row, created with defaults the first time it is read. */
export async function getSiteSettings(): Promise<SiteSettings> {
	if (cached && cached.expiresAt > Date.now()) return cached.value;
	const value = await readSiteSettings();
	cached = { value, expiresAt: Date.now() + CACHE_TTL_MS };
	return value;
}

async function readSiteSettings(): Promise<SiteSettings> {
	const existing = await db.query.siteSettings.findFirst({
		where: eq(siteSettings.id, SETTINGS_ID)
	});
	if (existing) return existing;
	await db.insert(siteSettings).values({ id: SETTINGS_ID }).onConflictDoNothing();
	const created = await db.query.siteSettings.findFirst({
		where: eq(siteSettings.id, SETTINGS_ID)
	});
	if (!created) throw new Error('site_settings row could not be created');
	return created;
}

export async function updateSiteSettings(patch: SiteSettingsPatch): Promise<SiteSettings> {
	await getSiteSettings();
	cached = null;
	const [updated] = await db
		.update(siteSettings)
		.set({ ...patch, updatedAt: new Date() })
		.where(eq(siteSettings.id, SETTINGS_ID))
		.returning();
	cached = { value: updated, expiresAt: Date.now() + CACHE_TTL_MS };
	return updated;
}

/** true = every page outside login/register needs a session (the default). */
export async function loginRequired(): Promise<boolean> {
	return (await getSiteSettings()).requireLogin;
}

/** Admin switch for seek-bar thumbnails (devices can also opt out with FINDERELLA_TRICKPLAY=0). */
export async function trickplayEnabled(): Promise<boolean> {
	return (await getSiteSettings()).trickplayEnabled;
}

/** Background thumbnail generation after scans (only while trickplay itself is on). */
export async function trickplayAutoEnabled(): Promise<boolean> {
	const settings = await getSiteSettings();
	return settings.trickplayEnabled && settings.trickplayAuto;
}

/** Admin switch for Skip intro / Skip credits (devices can opt out of analysis with FINDERELLA_MARKERS=0). */
export async function markersEnabled(): Promise<boolean> {
	return (await getSiteSettings()).markersEnabled;
}

/** Admin switch for in-browser remux; off = everything the browser can't open directly transcodes. */
export async function remuxEnabled(): Promise<boolean> {
	return (await getSiteSettings()).remuxEnabled;
}

/** Admin switch for GPU transcoding; off = every device transcodes on the CPU (sent per `session.start`). */
export async function hardwareAccelerationEnabled(): Promise<boolean> {
	return (await getSiteSettings()).hardwareAcceleration;
}

/** Signed-in devices allowed per account; null = unlimited. */
export async function sessionLimit(): Promise<number | null> {
	return (await getSiteSettings()).maxSessionsPerAccount;
}

/** Profiles allowed per account; null = unlimited. */
export async function profileLimit(): Promise<number | null> {
	return (await getSiteSettings()).maxProfilesPerAccount;
}

/** The hub's name, tagline, accent and fonts (every page reads them). */
/** The UI language for guests and for profiles that follow the hub's default. */
export async function defaultLocale(): Promise<Locale> {
	return pickLocale((await getSiteSettings()).defaultLanguage);
}

export async function getBranding(): Promise<Branding> {
	return normalizeBranding(await getSiteSettings());
}

export async function countUsers(): Promise<number> {
	const [row] = await db.select({ n: count() }).from(user);
	return row?.n ?? 0;
}

export interface RegistrationStatus {
	userCount: number;
	/** No account exists yet: the next sign-up becomes the administrator. */
	firstUser: boolean;
	open: boolean;
}

export async function registrationStatus(): Promise<RegistrationStatus> {
	const [userCount, settings] = await Promise.all([countUsers(), getSiteSettings()]);
	return {
		userCount,
		firstUser: userCount === 0,
		open: isRegistrationOpen({ userCount, allowRegistration: settings.allowRegistration })
	};
}

export async function registrationOpen(): Promise<boolean> {
	return (await registrationStatus()).open;
}

// Accounts never go back to zero (the last admin can't be removed), so one sighting is enough.
let sawUsers = false;

/**
 * Where the first-run wizard (/setup) stands. Read on every request while the
 * wizard is pending; afterwards it costs only the cached settings read.
 */
export async function setupStatus(): Promise<{ pending: boolean; hasUsers: boolean }> {
	const pending = (await getSiteSettings()).setupCompletedAt === null;
	if (!pending) return { pending: false, hasUsers: true };
	if (!sawUsers) sawUsers = (await countUsers()) > 0;
	return { pending: true, hasUsers: sawUsers };
}

/** The wizard was finished or skipped: it never shows again. */
export async function completeSetup(): Promise<void> {
	await updateSiteSettings({ setupCompletedAt: new Date() });
}
