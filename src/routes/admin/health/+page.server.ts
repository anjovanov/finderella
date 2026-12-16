import { fail } from '@sveltejs/kit';
import { z } from 'zod';
import { parseHealthView } from '$lib/data/library-health';
import { keepSeparate, mergeTitles, splitTitle } from '$lib/server/catalog/merge';
import { libraryHealth } from '$lib/server/health/queries';
import { enrichPending } from '$lib/server/metadata';
import type { Actions, PageServerLoad } from './$types';

const Pair = z.object({ kind: z.enum(['movie', 'series']), keep: z.uuid(), drop: z.uuid() });

const pageNumber = (value: string | null) => Math.max(1, Math.floor(Number(value) || 1));

export const load: PageServerLoad = async ({ url }) => {
	const view = parseHealthView(url.searchParams.get('view'));
	const health = await libraryHealth(view, {
		page: pageNumber(url.searchParams.get('page')),
		merged: pageNumber(url.searchParams.get('merged'))
	});
	return { view, ...health };
};

export const actions: Actions = {
	merge: async ({ request }) => {
		const pair = Pair.safeParse(Object.fromEntries(await request.formData()));
		if (!pair.success) return fail(400, { message: 'Pick two titles to merge' });
		const { kind, keep, drop } = pair.data;
		const result = await mergeTitles(kind, keep, drop, { automatic: false });
		if (result.ok) return { merged: true };
		return fail(409, {
			message:
				result.reason === 'playing'
					? 'Someone is watching this right now. Try again when they’re done.'
					: 'These titles have changed. Reload the page and try again.'
		});
	},

	separate: async ({ request }) => {
		const pair = Pair.safeParse(Object.fromEntries(await request.formData()));
		if (!pair.success) return fail(400, { message: 'Pick two titles to keep separate' });
		const { kind, keep, drop } = pair.data;
		if (await keepSeparate(kind, keep, drop)) return { separated: true };
		return fail(409, { message: 'These titles have changed. Reload the page and try again.' });
	},

	split: async ({ request }) => {
		const id = z.uuid().safeParse((await request.formData()).get('id'));
		if (!id.success) return fail(400, { message: 'Pick a merged title to split' });
		const result = await splitTitle(id.data);
		if (result.ok) {
			// The title that came back has no metadata yet.
			void enrichPending().catch(() => {});
			return { split: true };
		}
		return fail(409, {
			message:
				result.reason === 'playing'
					? 'Someone is watching this right now. Try again when they’re done.'
					: result.reason === 'same-name'
						? 'There is nothing to split: the remaining files all have the same name.'
						: 'This title has changed. Reload the page and try again.'
		});
	}
};
