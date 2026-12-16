import { describe, expect, it } from 'vitest';
import { featuredKey, pickFeatured } from './featured';
import type { MediaItem } from './types';

function title(id: string, over: Partial<MediaItem> = {}): MediaItem {
	return { kind: 'movie', id, title: id, backdropUrl: `${id}.jpg`, ...over } as MediaItem;
}

const titles = (...ids: string[]) => ids.map((id) => title(id));
const ids = (items: MediaItem[]) => items.map((item) => item.id);

describe('pickFeatured', () => {
	it('takes one title from each list in turn', () => {
		const picked = pickFeatured([titles('a1', 'a2'), titles('b1', 'b2'), titles('c1', 'c2')], []);
		expect(ids(picked)).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'c2']);
	});

	it('stops at the limit', () => {
		const lists = [titles('a1', 'a2', 'a3'), titles('b1', 'b2', 'b3')];
		expect(ids(pickFeatured(lists, [], 3))).toEqual(['a1', 'b1', 'a2']);
		const long = titles('a', 'b', 'c', 'd', 'e', 'f', 'g', 'h');
		expect(pickFeatured([long], long)).toHaveLength(6);
	});

	it('gives a list its next title when its first one is already picked', () => {
		const picked = pickFeatured([titles('x', 'a2'), titles('x', 'b2')], []);
		expect(ids(picked)).toEqual(['x', 'b2', 'a2']);
	});

	it('keeps a movie and a series that share a slug', () => {
		const show = title('dune', { kind: 'series' });
		const picked = pickFeatured([titles('dune'), [show]], []);
		expect(picked.map(featuredKey)).toEqual(['movie:dune', 'series:dune']);
	});

	it('carries on when one list is shorter or empty', () => {
		expect(ids(pickFeatured([[], titles('b1', 'b2'), titles('c1')], []))).toEqual([
			'b1',
			'c1',
			'b2'
		]);
	});

	it('fills up from the fallback without repeating titles', () => {
		const picked = pickFeatured([titles('a')], titles('top', 'a', 'next', 'last'), 3);
		expect(ids(picked)).toEqual(['a', 'top', 'next']);
	});

	it('leaves out titles without a backdrop', () => {
		const bare = title('bare', { backdropUrl: undefined });
		expect(ids(pickFeatured([[bare, title('a')]], [bare, title('b')]))).toEqual(['a', 'b']);
	});

	it('shows the first fallback title alone when nothing has a backdrop', () => {
		const bare = ['x', 'y'].map((id) => title(id, { backdropUrl: undefined }));
		expect(ids(pickFeatured([bare.toReversed()], bare))).toEqual(['x']);
	});

	it('is empty for an empty library', () => {
		expect(pickFeatured([[], []], [])).toEqual([]);
	});
});
