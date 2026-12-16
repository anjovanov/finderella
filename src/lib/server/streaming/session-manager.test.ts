import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlayableSource } from './source-picker';

vi.mock('$lib/server/db', () => {
	const done = Promise.resolve([{ id: 'sid' }]);
	const query = Object.assign(done, { returning: () => done, where: () => done });
	return {
		db: { insert: () => ({ values: () => query }), update: () => ({ set: () => query }) }
	};
});
vi.mock('$lib/server/gateways/registry', () => ({ registry: { send: () => {} } }));
vi.mock('$lib/server/stats/plays', () => ({
	FLUSH_EVERY_MS: 30_000,
	openPlay: async () => {},
	closePlay: async () => {},
	closeOrphanPlays: async () => {},
	flushPlay: async () => {}
}));

const { sessionManager } = await import('./session-manager');

const source = { file: { id: 'file', relPath: 'film.mp4' }, gatewayId: 'gw' } as PlayableSource;
const MINUTE = 60_000;

describe('SessionManager idle timeout', () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(async () => {
		await sessionManager.stop('sid', 'client');
		vi.useRealTimers();
	});

	it('drops a silent browser session after a minute, a cast after ten', async () => {
		await sessionManager.start(null, source, 'direct');
		vi.advanceTimersByTime(2 * MINUTE);
		expect(sessionManager.get('sid')).toBeUndefined();

		await sessionManager.start(null, source, 'direct', 'original', { device: 'cast' });
		vi.advanceTimersByTime(9 * MINUTE);
		expect(sessionManager.get('sid')).toBeDefined();
		vi.advanceTimersByTime(2 * MINUTE);
		expect(sessionManager.get('sid')).toBeUndefined();
	});

	it('keeps a session the TV is still reading, long after its only request', async () => {
		await sessionManager.start(null, source, 'direct', 'original', { device: 'cast' });
		for (let minute = 0; minute < 90; minute++) {
			vi.advanceTimersByTime(MINUTE);
			sessionManager.addBytes('sid', 1_000);
		}
		expect(sessionManager.get('sid')).toBeDefined();
	});
});
