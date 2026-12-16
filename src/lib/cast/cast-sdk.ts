/**
 * Google's Cast sender SDK. It only exists as a script on Google's servers, so it
 * is loaded when a viewer clicks Cast (or comes back to a tab that was casting),
 * never just because a page opened.
 */

import type { CastLoad, CastTextStyle } from '$lib/data/cast';

const SDK_URL = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
const LOAD_TIMEOUT_MS = 10_000;

/**
 * Can this browser cast? The SDK is built on the Presentation API, which only
 * Chromium browsers have, and only on HTTPS (or localhost).
 */
export function castSupported(): boolean {
	return typeof window !== 'undefined' && 'PresentationRequest' in window;
}

let pending: Promise<typeof cast.framework> | null = null;

/** Load the SDK once; a failed load can be tried again. */
export function loadCastSdk(): Promise<typeof cast.framework> {
	pending ??= load().catch((err) => {
		pending = null;
		throw err;
	});
	return pending;
}

async function load(): Promise<typeof cast.framework> {
	await new Promise<void>((resolve, reject) => {
		if (window.chrome?.cast?.isAvailable) {
			resolve();
			return;
		}
		const timer = setTimeout(() => reject(new Error('cast sdk timed out')), LOAD_TIMEOUT_MS);
		window.__onGCastApiAvailable = (available, reason) => {
			clearTimeout(timer);
			if (available) resolve();
			else reject(new Error(reason ?? 'cast sdk unavailable'));
		};
		const script = document.createElement('script');
		script.src = SDK_URL;
		script.onerror = () => {
			clearTimeout(timer);
			script.remove();
			reject(new Error('cast sdk blocked'));
		};
		document.head.append(script);
	});
	// The callback can fire before the framework half has run; defining its button
	// element is the last thing that half does.
	if (!window.cast?.framework) await customElements.whenDefined('google-cast-button');
	return window.cast.framework;
}

/** MediaInfo's HLS fields, which the published types lack. */
type HlsMediaInfo = chrome.cast.media.MediaInfo & {
	hlsSegmentFormat?: string;
	hlsVideoSegmentFormat?: string;
};

export function toLoadRequest(load: CastLoad, style: CastTextStyle): chrome.cast.media.LoadRequest {
	const { media, Image } = chrome.cast;
	const info: HlsMediaInfo = new media.MediaInfo(load.url, load.contentType);
	info.streamType = media.StreamType.BUFFERED;
	if (load.fmp4Hls) {
		info.hlsSegmentFormat = 'fmp4';
		info.hlsVideoSegmentFormat = 'fmp4';
	}

	const { title, episode } = load.title;
	const images = load.imageUrl ? [new Image(load.imageUrl)] : [];
	if (episode) {
		info.metadata = Object.assign(new media.TvShowMediaMetadata(), {
			seriesTitle: title,
			title: episode.title,
			season: episode.season,
			episode: episode.number,
			images
		});
	} else {
		info.metadata = Object.assign(new media.MovieMediaMetadata(), { title, images });
	}

	info.tracks = load.tracks.map((entry) => {
		const track = new media.Track(entry.trackId, media.TrackType.TEXT);
		track.trackContentId = entry.url;
		track.trackContentType = 'text/vtt';
		track.name = entry.label;
		track.language = entry.language;
		track.subtype = entry.captions ? media.TextTrackType.CAPTIONS : media.TextTrackType.SUBTITLES;
		return track;
	});
	info.textTrackStyle = Object.assign(new media.TextTrackStyle(), style);

	const request = new media.LoadRequest(info);
	request.currentTime = load.startSeconds;
	request.autoplay = load.autoplay;
	request.activeTrackIds = load.activeTrackIds;
	return request;
}
