import { describe, expect, it } from 'vitest';
import { buildMediaPlaylist } from './hls-playlist';

describe('buildMediaPlaylist', () => {
	it('lists every segment of the grid, the last one shortened', () => {
		const lines = buildMediaPlaylist(10_000).split('\n');
		expect(lines.filter((l) => l.startsWith('seg-'))).toEqual([
			'seg-0.m4s',
			'seg-1.m4s',
			'seg-2.m4s'
		]);
		expect(lines).toContain('#EXTINF:2.000000,');
		expect(lines.some((l) => l.startsWith('#EXT-X-START'))).toBe(false);
	});

	it('names the resume position for players that only learn it from the playlist', () => {
		const lines = buildMediaPlaylist(600_000, 125.5).split('\n');
		const start = lines.indexOf('#EXT-X-START:TIME-OFFSET=125.500,PRECISE=YES');
		expect(start).toBeGreaterThan(0);
		expect(start).toBeLessThan(lines.indexOf('seg-0.m4s'));
	});
});
