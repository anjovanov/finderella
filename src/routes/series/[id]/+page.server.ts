import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getSeriesDetail } from '$lib/server/catalog';
import { mergedInto } from '$lib/server/catalog/lookup';
import { applyProgress, loadProgress } from '$lib/server/progress';
import type { PageServerLoad } from './$types';
import { viewerProfileId } from '$lib/server/profiles';
import { moreLikeThis, resolveRecommended } from '$lib/server/recommendations';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const show = await getSeriesDetail(params.id);
	if (!show) {
		const kept = await mergedInto('series', params.id);
		if (kept) redirect(307, resolve('/series/[id]', { id: kept }) + url.search);
		error(404, 'Series not found');
	}
	const [related, progress] = await Promise.all([
		moreLikeThis('series', show.id).then(resolveRecommended),
		loadProgress(viewerProfileId(locals))
	]);
	applyProgress([show, ...related], progress);
	return { show, related };
};
