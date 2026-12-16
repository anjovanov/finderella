import { error, redirect } from '@sveltejs/kit';
import { resolve } from '$app/paths';
import { getMovieDetail } from '$lib/server/catalog';
import { mergedInto } from '$lib/server/catalog/lookup';
import { applyProgress, loadProgress, movieWatchState } from '$lib/server/progress';
import type { PageServerLoad } from './$types';
import { viewerProfileId } from '$lib/server/profiles';
import { moreLikeThis, resolveRecommended } from '$lib/server/recommendations';

export const load: PageServerLoad = async ({ params, locals, url }) => {
	const movie = await getMovieDetail(params.id);
	if (!movie) {
		const kept = await mergedInto('movie', params.id);
		if (kept) redirect(307, resolve('/movies/[id]', { id: kept }) + url.search);
		error(404, 'Movie not found');
	}
	const profileId = viewerProfileId(locals);
	const [related, progress, resume] = await Promise.all([
		moreLikeThis('movie', movie.id).then(resolveRecommended),
		loadProgress(profileId),
		// Exact position for "Resume at 15m 25s" + the progress line under the poster.
		movieWatchState(profileId, params.id)
	]);
	applyProgress([movie, ...related], progress);
	return { movie, related, resume };
};
