/**
 * Where a playback session's video is decoded: this browser, or a TV that
 * fetches the stream itself. Sent with every playback start, because a TV can't
 * use the browser's remux and has limits of its own.
 */
export const PLAYBACK_DEVICES = ['browser', 'cast', 'airplay'] as const;
export type PlaybackDevice = (typeof PLAYBACK_DEVICES)[number];

/**
 * Widest video a Google Cast device gets. Only some models go past 1080p, the
 * default receiver doesn't tell the sender which one it is, and H.264 level 4.1
 * (what `transcodePlan` uses up to this width) plays on all of them.
 */
export const CAST_MAX_WIDTH = 1920;

/** The device's own width limit; undefined = none beyond the transcoder's. */
export function deviceMaxWidth(device: PlaybackDevice): number | undefined {
	return device === 'cast' ? CAST_MAX_WIDTH : undefined;
}
