import { describe, expect, it, vi } from 'vitest';
import { withStreamCors } from './cors';

const URL = 'https://hub.example/api/stream/abc/hls/master.m3u8';
const RECEIVER = 'https://www.gstatic.com';
const ask = (method: string, headers: Record<string, string> = {}) =>
	new Request(URL, { method, headers });

describe('withStreamCors', () => {
	it('answers a preflight itself, allowing what a Cast receiver sends', async () => {
		const respond = vi.fn();
		const res = await withStreamCors(ask('OPTIONS', { origin: RECEIVER }), respond);
		expect(respond).not.toHaveBeenCalled();
		expect(res.status).toBe(204);
		expect(res.headers.get('access-control-allow-origin')).toBe(RECEIVER);
		expect(res.headers.get('access-control-allow-headers')).toMatch(/Range/);
		// Heartbeats are POSTs: only the hub's own pages send them.
		expect(res.headers.get('access-control-allow-methods')).toBe('GET, HEAD');
	});

	it('echoes the origin on media and never allows credentials', async () => {
		const res = await withStreamCors(
			ask('GET', { origin: RECEIVER }),
			() => new Response('x', { headers: { 'content-type': 'text/vtt' } })
		);
		expect(res.headers.get('access-control-allow-origin')).toBe(RECEIVER);
		expect(res.headers.get('access-control-expose-headers')).toMatch(/Content-Range/);
		expect(res.headers.get('access-control-allow-credentials')).toBeNull();
		expect(res.headers.get('vary')).toBe('Origin');
		expect(res.headers.get('content-type')).toBe('text/vtt');
	});

	it('leaves same-origin requests and POSTs alone', async () => {
		const plain = await withStreamCors(ask('GET'), () => new Response('x'));
		expect(plain.headers.get('access-control-allow-origin')).toBeNull();
		const post = await withStreamCors(ask('POST', { origin: RECEIVER }), () => new Response('{}'));
		expect(post.headers.get('access-control-allow-origin')).toBeNull();
	});
});
