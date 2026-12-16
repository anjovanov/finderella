import { describe, expect, it } from 'vitest';
import { isDevicePlayable } from './compat';

const file = (over: Partial<Parameters<typeof isDevicePlayable>[0]> = {}) => ({
	container: 'mp4',
	videoCodec: 'h264',
	audioCodec: 'aac',
	width: 1920,
	...over
});

describe('isDevicePlayable', () => {
	it('sends a 1080p H.264 MP4 to either TV as it is', () => {
		expect(isDevicePlayable(file(), 'cast')).toBe(true);
		expect(isDevicePlayable(file(), 'airplay')).toBe(true);
		expect(isDevicePlayable(file({ audioCodec: null }), 'cast')).toBe(true);
	});

	it('keeps a Cast device to 1080p and to files it lists', () => {
		expect(isDevicePlayable(file({ width: 3840 }), 'cast')).toBe(false);
		expect(isDevicePlayable(file({ width: null }), 'cast')).toBe(false);
		expect(isDevicePlayable(file({ container: 'mov' }), 'cast')).toBe(false);
		expect(isDevicePlayable(file({ width: 3840 }), 'airplay')).toBe(true);
		expect(isDevicePlayable(file({ container: 'mov' }), 'airplay')).toBe(true);
	});

	it('turns down other containers and codecs, and files nobody probed', () => {
		for (const device of ['cast', 'airplay'] as const) {
			expect(isDevicePlayable(file({ container: 'mkv' }), device)).toBe(false);
			expect(isDevicePlayable(file({ container: 'webm', videoCodec: 'vp9' }), device)).toBe(false);
			expect(isDevicePlayable(file({ videoCodec: 'hevc' }), device)).toBe(false);
			expect(isDevicePlayable(file({ audioCodec: 'eac3' }), device)).toBe(false);
			expect(isDevicePlayable(file({ videoCodec: null }), device)).toBe(false);
		}
	});
});
