import { describe, expect, it } from 'vitest';
import {
	devicePath,
	identicalFiles,
	parseHealthView,
	runtimesDiffer,
	spareBytes
} from './library-health';

const file = (id: string, bytes: number, mtimeMs: number) => ({ id, bytes, mtimeMs });

describe('spareBytes', () => {
	it('counts every copy but the one that plays', () => {
		expect(spareBytes([file('a', 100, 1), file('b', 40, 2), file('c', 30, 3)])).toBe(70);
		expect(spareBytes([file('a', 100, 1)])).toBe(0);
	});

	it('leaves out files that may be the same one on a shared drive', () => {
		const files = [file('a', 100, 1), file('b', 100, 1), file('c', 30, 3), file('d', 30, 3)];
		expect([...identicalFiles(files)]).toEqual(['b', 'd']);
		expect(spareBytes(files)).toBe(30);
	});

	it('needs size and time to match', () => {
		expect(identicalFiles([file('a', 100, 1), file('b', 100, 2)]).size).toBe(0);
	});
});

describe('runtimesDiffer', () => {
	const runtimes = (...minutes: (number | null)[]) =>
		minutes.map((m) => ({ durationMs: m === null ? null : m * 60_000 }));

	it('flags different cuts or titles, not small differences', () => {
		expect(runtimesDiffer(runtimes(117, 116))).toBe(false);
		expect(runtimesDiffer(runtimes(179, 235))).toBe(true);
	});

	it('ignores unknown runtimes', () => {
		expect(runtimesDiffer(runtimes(117, null))).toBe(false);
		expect(runtimesDiffer(runtimes(null, null))).toBe(false);
	});
});

describe('devicePath', () => {
	it('joins the way the device writes paths', () => {
		expect(devicePath('/mnt/media', 'Alien/Alien.mkv')).toBe('/mnt/media/Alien/Alien.mkv');
		expect(devicePath('/', 'Alien.mkv')).toBe('/Alien.mkv');
		expect(devicePath('D:\\Movies', 'Alien/Alien.mkv')).toBe('D:\\Movies\\Alien\\Alien.mkv');
		expect(devicePath('E:\\', 'Alien.mkv')).toBe('E:\\Alien.mkv');
		expect(devicePath('\\\\nas\\media', 'a/b.mkv')).toBe('\\\\nas\\media\\a\\b.mkv');
	});
});

describe('parseHealthView', () => {
	it('falls back to duplicates', () => {
		expect(parseHealthView('subtitles')).toBe('subtitles');
		expect(parseHealthView('nope')).toBe('duplicates');
		expect(parseHealthView(null)).toBe('duplicates');
	});
});
