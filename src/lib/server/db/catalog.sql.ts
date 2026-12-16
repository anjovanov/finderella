import { relations } from 'drizzle-orm';
import type { CastMember } from '$lib/data/types';
import {
	boolean,
	date,
	integer,
	jsonb,
	pgTable,
	primaryKey,
	real,
	smallint,
	text,
	timestamp,
	unique,
	uuid
} from 'drizzle-orm/pg-core';

/**
 * Catalog tables. Shapes mirror the frontend contract in src/lib/data/types.ts:
 * `slug` is the public ID used in URLs; `hue`/`hue2` feed the generated
 * gradient poster art; genres is a text[] matching the fixed GENRES enum.
 * `tmdb_id` / `metadata_updated_at` track TMDB enrichment (see
 * src/lib/server/metadata): stamped even when unmatched so scans don't retry.
 * `metadata_version` is the enrichment schema the row was filled with; a
 * matched row below `METADATA_VERSION` is re-fetched (by its stored tmdb_id)
 * on the next pass, which is how new TMDB fields backfill. On an unmatched row
 * it holds the `MATCHER_VERSION` that missed; a newer matcher searches again.
 */

/** A TMDB movie collection ("Harry Potter Collection"); rows exist only while a movie points at one. */
export const collection = pgTable('collection', {
	tmdbId: integer('tmdb_id').primaryKey(),
	slug: text('slug').notNull().unique(),
	name: text('name').notNull(),
	posterUrl: text('poster_url'),
	backdropUrl: text('backdrop_url'),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * A network / studio brand. TV networks and movie production companies that
 * belong to one brand (HBO, HBO Max, HBO Films…) share a row — `studioBrand`
 * in metadata/map.ts decides the slug. Titles reference it from `studios`.
 */
export const studio = pgTable('studio', {
	slug: text('slug').primaryKey(),
	name: text('name').notNull(),
	logoUrl: text('logo_url'),
	updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * TMDB signals for the recommendations engine (src/lib/server/recommendations):
 * a function so each table gets its own column builders. Arrays use a runtime
 * `$default`, not a DB default (drizzle-kit would re-propose the ALTERs forever).
 */
function recommendationSignals() {
	return {
		/** TMDB keyword ids. */
		keywords: integer('keywords')
			.array()
			.notNull()
			.$default(() => []),
		/** Raw TMDB genre ids (finer than the mapped `genres`: Animation, Family, Crime…). */
		tmdbGenreIds: integer('tmdb_genre_ids')
			.array()
			.notNull()
			.$default(() => []),
		/** TMDB ids of TMDB's own recommendations (same kind), best first. */
		tmdbRecommendations: integer('tmdb_recommendations')
			.array()
			.notNull()
			.$default(() => []),
		popularity: real('popularity'),
		voteCount: integer('vote_count'),
		/** ISO 639-1 code of the original language. */
		originalLanguage: text('original_language')
	};
}

export const movie = pgTable('movie', {
	id: uuid('id').primaryKey().defaultRandom(),
	slug: text('slug').notNull().unique(),
	title: text('title').notNull(),
	tagline: text('tagline'),
	synopsis: text('synopsis').notNull().default(''),
	year: integer('year').notNull(),
	runtimeMinutes: integer('runtime_minutes').notNull().default(0),
	rating: real('rating').notNull().default(0),
	maturity: text('maturity').notNull().default('PG-13'),
	director: text('director').notNull().default(''),
	/** USD, from TMDB; null when unknown. */
	budget: integer('budget'),
	/** TMDB release date (YYYY-MM-DD); null when unknown or unmatched. Feeds "New releases". */
	releaseDate: date('release_date', { mode: 'string' }),
	// Nullable + runtime default (read as []) so drizzle-kit never has to
	// reconcile a JSON DDL default.
	castPeople: jsonb('cast_people')
		.$type<CastMember[]>()
		.$default(() => []),
	// Runtime $default, not a DB default: drizzle-kit introspects empty-array
	// DDL defaults as '{""}' and re-proposes the same ALTERs on every push.
	genres: text('genres')
		.array()
		.notNull()
		.$default(() => []),
	hue: smallint('hue').notNull(),
	hue2: smallint('hue2').notNull(),
	posterUrl: text('poster_url'),
	backdropUrl: text('backdrop_url'),
	/** YouTube video id of the TMDB trailer; null when TMDB lists none. */
	trailerKey: text('trailer_key'),
	/** Brand slugs (`studio.slug`): production companies for movies, networks for series. */
	studios: text('studios')
		.array()
		.notNull()
		.$default(() => []),
	collectionId: integer('collection_id').references(() => collection.tmdbId, {
		onDelete: 'set null'
	}),
	tmdbId: integer('tmdb_id'),
	...recommendationSignals(),
	metadataUpdatedAt: timestamp('metadata_updated_at', { withTimezone: true }),
	metadataVersion: smallint('metadata_version').notNull().default(0),
	addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow()
});

export const series = pgTable('series', {
	id: uuid('id').primaryKey().defaultRandom(),
	slug: text('slug').notNull().unique(),
	title: text('title').notNull(),
	tagline: text('tagline'),
	synopsis: text('synopsis').notNull().default(''),
	year: integer('year').notNull(),
	endYear: integer('end_year'),
	creator: text('creator').notNull().default(''),
	rating: real('rating').notNull().default(0),
	maturity: text('maturity').notNull().default('TV-14'),
	castPeople: jsonb('cast_people')
		.$type<CastMember[]>()
		.$default(() => []),
	// Runtime $default, not a DB default: drizzle-kit introspects empty-array
	// DDL defaults as '{""}' and re-proposes the same ALTERs on every push.
	genres: text('genres')
		.array()
		.notNull()
		.$default(() => []),
	hue: smallint('hue').notNull(),
	hue2: smallint('hue2').notNull(),
	posterUrl: text('poster_url'),
	backdropUrl: text('backdrop_url'),
	/** YouTube video id of the TMDB trailer; null when TMDB lists none. */
	trailerKey: text('trailer_key'),
	/** Brand slugs (`studio.slug`): production companies for movies, networks for series. */
	studios: text('studios')
		.array()
		.notNull()
		.$default(() => []),
	tmdbId: integer('tmdb_id'),
	...recommendationSignals(),
	metadataUpdatedAt: timestamp('metadata_updated_at', { withTimezone: true }),
	metadataVersion: smallint('metadata_version').notNull().default(0),
	addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow()
});

export const season = pgTable(
	'season',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		seriesId: uuid('series_id')
			.notNull()
			.references(() => series.id, { onDelete: 'cascade' }),
		number: integer('number').notNull(),
		year: integer('year').notNull(),
		posterUrl: text('poster_url')
	},
	(t) => [unique().on(t.seriesId, t.number)]
);

export const episode = pgTable(
	'episode',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		seasonId: uuid('season_id')
			.notNull()
			.references(() => season.id, { onDelete: 'cascade' }),
		// Denormalized: the watch route resolves by (series slug, episode slug).
		seriesId: uuid('series_id')
			.notNull()
			.references(() => series.id, { onDelete: 'cascade' }),
		slug: text('slug').notNull(),
		number: integer('number').notNull(),
		title: text('title').notNull(),
		synopsis: text('synopsis').notNull().default(''),
		runtimeMinutes: integer('runtime_minutes').notNull().default(0),
		stillUrl: text('still_url'),
		// TMDB vote average (0–10, one decimal); null = not rated yet.
		rating: real('rating'),
		/** TMDB air date (YYYY-MM-DD); null when unknown. A series' newest one feeds "New releases". */
		airDate: date('air_date', { mode: 'string' }),
		// Set once a TMDB season fetch has processed this episode (matched or not).
		metadataUpdatedAt: timestamp('metadata_updated_at', { withTimezone: true })
	},
	(t) => [unique().on(t.seriesId, t.slug)]
);

/**
 * The old slug of a title that was merged into another one (same TMDB id,
 * different filenames: $lib/server/catalog/merge). Ingest resolves filenames
 * through it, so a rescan doesn't recreate the duplicate, and old links
 * redirect. Exactly one of movieId / seriesId is set, matching `kind`.
 */
export const titleAlias = pgTable(
	'title_alias',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		kind: text('kind', { enum: ['movie', 'series'] }).notNull(),
		slug: text('slug').notNull(),
		movieId: uuid('movie_id').references(() => movie.id, { onDelete: 'cascade' }),
		seriesId: uuid('series_id').references(() => series.id, { onDelete: 'cascade' }),
		/** Merged by the hub itself; false = an admin pressed Merge. */
		automatic: boolean('automatic').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [unique().on(t.kind, t.slug)]
);

/**
 * Two titles with the same TMDB id that an admin keeps separate. By slug, not
 * id: a title pruned and scanned again stays separate. `slugA` sorts first.
 */
export const titleSeparation = pgTable(
	'title_separation',
	{
		kind: text('kind', { enum: ['movie', 'series'] }).notNull(),
		slugA: text('slug_a').notNull(),
		slugB: text('slug_b').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [primaryKey({ columns: [t.kind, t.slugA, t.slugB] })]
);

export const movieRelations = relations(movie, ({ one }) => ({
	collection: one(collection, { fields: [movie.collectionId], references: [collection.tmdbId] })
}));

export const seriesRelations = relations(series, ({ many }) => ({
	seasons: many(season),
	episodes: many(episode)
}));

export const seasonRelations = relations(season, ({ one, many }) => ({
	series: one(series, { fields: [season.seriesId], references: [series.id] }),
	episodes: many(episode)
}));

export const episodeRelations = relations(episode, ({ one }) => ({
	season: one(season, { fields: [episode.seasonId], references: [season.id] }),
	series: one(series, { fields: [episode.seriesId], references: [series.id] })
}));
