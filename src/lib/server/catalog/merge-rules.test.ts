import { describe, expect, it } from 'vitest';
import {
	planMerges,
	reviewMovies,
	reviewSeries,
	separationKey,
	type MovieFacts,
	type SeriesFacts
} from './merge-rules';

const MIN = 60_000;

function movie(slug: string, title: string, year: number, minutes: number[]): MovieFacts {
	return { slug, title, year, durationsMs: minutes.map((m) => m * MIN) };
}

function series(slug: string, episodes: Record<string, number>): SeriesFacts {
	return {
		slug,
		episodesMs: new Map(Object.entries(episodes).map(([key, m]) => [key, m * MIN]))
	};
}

describe('reviewMovies', () => {
	it('merges a copy whose filename has no year', () => {
		expect(
			reviewMovies(
				movie('alien-1979', 'Alien', 1979, [117]),
				movie('alien', 'Alien', 1979, [116, 117])
			)
		).toBeNull();
	});

	it('merges different spellings of one title', () => {
		expect(
			reviewMovies(
				movie('fast-furious-2009', 'Fast & Furious', 2009, [107]),
				movie('fast-and-furious-2009', 'Fast & Furious', 2009, [107])
			)
		).toBeNull();
	});

	it('accepts release years one apart', () => {
		expect(
			reviewMovies(
				movie('parasite-2019', 'Parasite', 2019, [132]),
				movie('parasite-2020', 'Parasite', 2019, [132])
			)
		).toBeNull();
	});

	it('asks when the filenames name different years', () => {
		expect(
			reviewMovies(movie('dune-1984', 'Dune', 2021, [155]), movie('dune-2021', 'Dune', 2021, [155]))
		).toBe('year');
	});

	it('does not read a number in the title as a year', () => {
		expect(
			reviewMovies(
				movie('wonder-woman-1984', 'Wonder Woman 1984', 2020, [151]),
				movie('wonder-woman-1984-2020', 'Wonder Woman 1984', 2020, [151])
			)
		).toBeNull();
	});

	it('asks when the runtimes disagree, unless one copy matches', () => {
		const theatrical = movie('the-two-towers-2002', 'The Two Towers', 2002, [179]);
		expect(reviewMovies(theatrical, movie('two-towers', 'The Two Towers', 2002, [235]))).toBe(
			'runtime'
		);
		expect(
			reviewMovies(theatrical, movie('two-towers', 'The Two Towers', 2002, [235, 179]))
		).toBeNull();
	});

	it('asks when a runtime is unknown', () => {
		expect(
			reviewMovies(movie('alien-1979', 'Alien', 1979, [117]), movie('alien', 'Alien', 1979, []))
		).toBe('unknown-runtime');
	});
});

describe('reviewSeries', () => {
	it('merges one show under two names', () => {
		expect(
			reviewSeries(
				series('daredevil', { s1e1: 53, s1e2: 52 }),
				series('marvel-s-daredevil', { s1e1: 53, s1e2: 51, s2e1: 49 })
			)
		).toBeNull();
	});

	it('merges seasons spread over two names', () => {
		expect(
			reviewSeries(
				series('daredevil', { s1e1: 53, s1e2: 52 }),
				series('marvel-s-daredevil', { s2e1: 49, s2e2: 55 })
			)
		).toBeNull();
	});

	it('asks for The Office UK and US', () => {
		expect(
			reviewSeries(
				series('the-office', { s1e1: 29, s1e2: 30 }),
				series('the-office-us', { s1e1: 22, s1e2: 22, s3e1: 22 })
			)
		).toBe('runtime');
	});

	it('is not thrown off by one long episode', () => {
		expect(
			reviewSeries(
				series('a', { s1e1: 45, s1e2: 45, s1e3: 45 }),
				series('b', { s1e1: 90, s1e2: 45, s1e3: 46 })
			)
		).toBeNull();
	});

	it('asks when a runtime is unknown', () => {
		expect(reviewSeries(series('a', { s1e1: 45 }), series('b', {}))).toBe('unknown-runtime');
	});
});

describe('planMerges', () => {
	const titles = [{ slug: 'a' }, { slug: 'b' }, { slug: 'c' }];

	it('merges everything into the oldest title', () => {
		const plan = planMerges(titles, () => null, new Set());
		expect(plan.merges.map((m) => [m.keep.slug, m.drop.slug])).toEqual([
			['a', 'b'],
			['a', 'c']
		]);
		expect(plan.reviews).toEqual([]);
	});

	it('lists doubtful pairs', () => {
		const plan = planMerges(titles.slice(0, 2), () => /* reason */ 'runtime', new Set());
		expect(plan.merges).toEqual([]);
		expect(plan.reviews).toEqual([{ keep: titles[0], drop: titles[1], reason: 'runtime' }]);
	});

	it('leaves separated pairs alone, in either order', () => {
		const separated = new Set([separationKey('b', 'a')]);
		const plan = planMerges(titles, () => null, separated);
		expect(plan.merges.map((m) => [m.keep.slug, m.drop.slug])).toEqual([['a', 'c']]);
		expect(plan.reviews).toEqual([]);
		expect(plan.separated).toEqual([{ keep: titles[0], drop: titles[1] }]);
	});
});
