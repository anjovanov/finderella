import { existsSync } from 'node:fs';
import { error, fail, redirect } from '@sveltejs/kit';
import { APIError } from 'better-auth/api';
import { LibraryKind } from '@finderella/protocol';
import { authErrorMessage } from '$lib/auth-messages';
import { isAdmin } from '$lib/auth-roles';
import { APP_NAME_MAX } from '$lib/data/branding';
import { addLibraryErrorMessage } from '$lib/data/library-path';
import { isLocale } from '$lib/data/locale';
import { parseMediaChoice, resolveSetupStep, setupQuery } from '$lib/data/setup';
import { accessSummary } from '$lib/server/access';
import { auth } from '$lib/server/auth';
import { listDevices } from '$lib/server/gateways/devices';
import { addLibrary } from '$lib/server/gateways/libraries';
import { localGatewayStatus, startLocalGateway } from '$lib/server/gateways/local';
import { createPairingCode, pendingPairingCodes } from '$lib/server/gateways/pairing';
import { enrichPending } from '$lib/server/metadata';
import { tmdbCredentials, updateMetadataSettings } from '$lib/server/metadata/settings';
import { testTmdbKey } from '$lib/server/metadata/tmdb';
import {
	completeSetup,
	countUsers,
	getSiteSettings,
	updateSiteSettings
} from '$lib/server/site-settings';
import { displayNameFromEmail } from '$lib/server/users';
import type { Actions, PageServerLoad, RequestEvent } from './$types';

const MIN_PASSWORD_LENGTH = 8;

/**
 * hooks.server.ts (setupGate) only lets a request reach /setup while the wizard
 * is pending, and once an account exists only for admins. Every action still
 * checks for itself: a gate that moves must not open them.
 */
function requireAdmin(event: RequestEvent): string {
	if (!isAdmin(event.locals.user)) error(403, 'This area is for administrators only.');
	return event.locals.user!.id;
}

export const load: PageServerLoad = async (event) => {
	const hasUsers = (await countUsers()) > 0;
	const admin = isAdmin(event.locals.user);
	if (hasUsers && !admin) error(403, 'This area is for administrators only.');

	const media = parseMediaChoice(event.url.searchParams.get('media'));
	const step = resolveSetupStep({
		requested: event.url.searchParams.get('step'),
		hasUsers,
		media
	});
	const base = {
		step,
		media,
		/**
		 * How the hub is reached: the addresses it hands out on a home network, or the
		 * one address it is set up for, which the checks compare with the browser's.
		 */
		access: accessSummary(event.url)
	};
	if (!hasUsers) return { ...base, wizard: null };

	const [settings, tmdb, localGateway, devices, pendingCodes] = await Promise.all([
		getSiteSettings(),
		tmdbCredentials(),
		localGatewayStatus(),
		listDevices(),
		pendingPairingCodes()
	]);
	return {
		...base,
		wizard: {
			appName: settings.appName,
			defaultLanguage: settings.defaultLanguage,
			/** Where a TMDB key already comes from, if anywhere. */
			tmdbSource: tmdb?.source ?? null,
			localGateway,
			/** In a container, library folders are the container's paths. */
			docker: existsSync('/.dockerenv'),
			devices,
			pendingCodes
		}
	};
};

export const actions: Actions = {
	/** The first account, which Better Auth makes the administrator. Only on a hub without accounts. */
	createAdmin: async (event) => {
		if ((await countUsers()) > 0) error(403, 'This server already has an administrator.');
		const formData = await event.request.formData();
		const email = formData.get('email')?.toString().trim().toLowerCase() ?? '';
		const password = formData.get('password')?.toString() ?? '';
		if (!email) return fail(400, { message: 'Email is required', email });
		if (password.length < MIN_PASSWORD_LENGTH) {
			return fail(400, {
				message: `Password must be at least ${MIN_PASSWORD_LENGTH} characters`,
				email
			});
		}
		try {
			// Headers: the session's user agent and IP, as in the /register action.
			await auth.api.signUpEmail({
				body: { email, password, name: displayNameFromEmail(email) },
				headers: event.request.headers
			});
		} catch (err) {
			if (err instanceof APIError) {
				return fail(400, { message: authErrorMessage(err.body?.code, 'sign-up'), email });
			}
			return fail(500, { message: 'Unexpected error', email });
		}
		redirect(303, `/setup${setupQuery('basics', null)}`);
	},

	/** Server name, default language and TMDB key; every field is optional. */
	saveBasics: async (event) => {
		requireAdmin(event);
		const formData = await event.request.formData();
		const appName = formData.get('appName')?.toString().trim() ?? '';
		const language = formData.get('language')?.toString() ?? '';
		const tmdbKey = formData.get('tmdbKey')?.toString().trim() ?? '';

		if (appName.length > APP_NAME_MAX) {
			return fail(400, { basicsError: `The name can be at most ${APP_NAME_MAX} characters` });
		}
		await updateSiteSettings({
			...(appName ? { appName } : {}),
			...(isLocale(language) ? { defaultLanguage: language } : {})
		});
		if (tmdbKey) {
			try {
				await testTmdbKey(tmdbKey);
			} catch (err) {
				return fail(400, {
					tmdbError: err instanceof Error ? err.message : 'TMDB rejected the key'
				});
			}
			await updateMetadataSettings({ tmdbApiKey: tmdbKey });
			void enrichPending().catch(() => {});
		}
		redirect(303, `/setup${setupQuery('media', null)}`);
	},

	/** "Media on this machine": the hub runs the bundled gateway itself. */
	startLocal: async (event) => {
		const actorUserId = requireAdmin(event);
		const formData = await event.request.formData();
		const name = formData.get('name')?.toString().trim() || 'This server';
		const result = await startLocalGateway({ actorUserId, name });
		if (!result.ok) {
			return fail(409, { message: 'The storage gateway isn’t included in this install' });
		}
		return { startedLocal: result.gatewayId };
	},

	/** "Media on another machine": a claim code for the install command. */
	createCode: async (event) => {
		const actorUserId = requireAdmin(event);
		const formData = await event.request.formData();
		const gatewayName = formData.get('name')?.toString().trim() || 'New device';
		return createPairingCode(actorUserId, gatewayName);
	},

	addLibrary: async (event) => {
		const actorUserId = requireAdmin(event);
		const formData = await event.request.formData();
		const gatewayId = formData.get('gatewayId')?.toString() ?? '';
		const rootPath = formData.get('rootPath')?.toString().trim() ?? '';
		const kind = LibraryKind.safeParse(formData.get('kind')?.toString() ?? '');
		if (!gatewayId || !rootPath || !kind.success) {
			return fail(400, { libraryError: 'Enter the folder path', gatewayId, rootPath });
		}
		const result = await addLibrary({ gatewayId, rootPath, kind: kind.data, actorUserId });
		if (!result.ok) {
			return fail(result.reason === 'duplicate' ? 409 : 400, {
				libraryError: addLibraryErrorMessage(result.reason),
				gatewayId,
				rootPath
			});
		}
		return { added: result.libraryId };
	},

	/** Finished, or skipped from any step: the wizard never shows again. */
	finish: async (event) => {
		requireAdmin(event);
		await completeSetup();
		redirect(303, '/');
	}
};
