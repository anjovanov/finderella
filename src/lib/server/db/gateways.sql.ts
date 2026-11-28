import { relations } from 'drizzle-orm';
import {
	bigint,
	boolean,
	index,
	integer,
	jsonb,
	pgEnum,
	pgTable,
	real,
	text,
	timestamp,
	unique,
	uuid
} from 'drizzle-orm/pg-core';
import { user } from './auth.schema';
import { episode, movie } from './catalog.sql';
// Relative, not $lib: drizzle-kit loads this file without SvelteKit's aliases.
import { DEVICE_EVENT_TYPES } from '../../data/device-events';

export const libraryKind = pgEnum('library_kind', ['movie', 'series']);
export const mediaFileStatus = pgEnum('media_file_status', ['active', 'missing']);

export interface GatewayCapabilitiesJson {
	ffmpeg: boolean;
	ffmpegVersion?: string;
	hwaccels: string[];
	/** GPU encoder the gateway transcodes with; absent = CPU (or a gateway that predates GPU support). */
	hwEncoder?: string;
	/** `-hwaccel` decode method; absent = software decoding. */
	hwDecoder?: string;
	/** Answers `subtitle.get`; absent/false on gateways that predate subtitles. */
	subtitles?: boolean;
	/** Answers `subtitle.put` (downloaded sidecars). */
	subtitleWrite?: boolean;
	/** Answers `trickplay.ensure` / `trickplay.get` (seek-bar thumbnails). */
	trickplay?: boolean;
	/** Honours `session.start.audioStreamIndex` (older gateways encode the first audio stream). */
	audioSelect?: boolean;
	/** Answers `markers.analyze` (intro/credits detection features). */
	markers?: boolean;
	/** Honours `libraries.watch` (reports `library.changed`). */
	watch?: boolean;
}

/** A container chapter as stored on `media_file.chapters` (mirrors the protocol's ProbedChapter). */
export interface MediaChapterJson {
	startMs: number;
	endMs: number;
	title?: string;
}

/** A paired storage gateway (a device that serves local files to the hub). */
export const gateway = pgTable('gateway', {
	id: uuid('id').primaryKey().defaultRandom(),
	name: text('name').notNull(),
	// sha256 hex of the bearer token minted at pairing; the token itself is
	// only ever held by the gateway.
	tokenHash: text('token_hash').notNull().unique(),
	pairedByUserId: text('paired_by_user_id')
		.notNull()
		.references(() => user.id),
	/**
	 * The hub runs this gateway itself, as a child process on its own machine
	 * ($lib/server/gateways/local). At most one row; its token is re-minted on
	 * every start and handed to the child, so no config file holds it.
	 */
	managed: boolean('managed').notNull().default(false),
	gatewayVersion: text('gateway_version'),
	capabilities: jsonb('capabilities').$type<GatewayCapabilitiesJson>(),
	lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/**
 * Token hashes of revoked devices. The device's `gateway` row is gone, so this
 * is how a gateway that was offline when it was revoked is told so when it next
 * tries to connect (403 + header, $lib/server/gateways/revoked), instead of
 * retrying forever against a plain 401.
 */
export const revokedGatewayToken = pgTable('revoked_gateway_token', {
	tokenHash: text('token_hash').primaryKey(),
	revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull().defaultNow()
});

export const gatewayPairingCode = pgTable('gateway_pairing_code', {
	id: uuid('id').primaryKey().defaultRandom(),
	code: text('code').notNull().unique(),
	gatewayName: text('gateway_name').notNull(),
	createdByUserId: text('created_by_user_id')
		.notNull()
		.references(() => user.id),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	claimedByGatewayId: uuid('claimed_by_gateway_id').references(() => gateway.id, {
		onDelete: 'set null'
	}),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

/** A root folder on an gateway that holds movies or series. */
export const library = pgTable(
	'library',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		gatewayId: uuid('gateway_id')
			.notNull()
			.references(() => gateway.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		rootPath: text('root_path').notNull(),
		kind: libraryKind('kind').notNull(),
		lastScanAt: timestamp('last_scan_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [unique().on(t.gatewayId, t.rootPath)]
);

export const mediaFile = pgTable(
	'media_file',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		libraryId: uuid('library_id')
			.notNull()
			.references(() => library.id, { onDelete: 'cascade' }),
		// Denormalized from library for stream routing without a join.
		gatewayId: uuid('gateway_id')
			.notNull()
			.references(() => gateway.id, { onDelete: 'cascade' }),
		relPath: text('rel_path').notNull(),
		size: bigint('size', { mode: 'number' }).notNull(),
		mtimeMs: bigint('mtime_ms', { mode: 'number' }).notNull(),
		container: text('container').notNull(),
		videoCodec: text('video_codec'),
		audioCodec: text('audio_codec'),
		width: integer('width'),
		height: integer('height'),
		durationMs: integer('duration_ms'),
		bitrate: integer('bitrate'),
		/** OpenSubtitles moviehash of this exact encode; cleared when size/mtime change. */
		moviehash: text('moviehash'),
		moviehashAt: timestamp('moviehash_at', { withTimezone: true }),
		/** Container chapters from the last scan (null = gateway predates chapter discovery). No default: see CLAUDE.md. */
		chapters: jsonb('chapters').$type<MediaChapterJson[]>(),
		/**
		 * Intro/credits analysis: the MARKERS_VERSION this file was last analysed
		 * with (null = pending). Cleared with the analysis markers when size/mtime change.
		 */
		markersVersion: integer('markers_version'),
		markersAnalyzedAt: timestamp('markers_analyzed_at', { withTimezone: true }),
		/** Why the device couldn't analyse the file (the job doesn't retry it until the version changes). */
		markersError: text('markers_error'),
		/** When the device last reported this encode's trickplay sheets ready (null = pending). Cleared when size/mtime change. */
		trickplayAt: timestamp('trickplay_at', { withTimezone: true }),
		/** scanHash() of the last scan's report; an identical report skips re-ingesting the file. */
		scanHash: text('scan_hash'),
		status: mediaFileStatus('status').notNull().default('active'),
		// Set on every upsert during a scan; files not seen by a finished scan
		// are marked missing.
		scanSeenAt: timestamp('scan_seen_at', { withTimezone: true }),
		// A file resolves to at most one catalog item; an item can have many
		// files (same title on several gateways / qualities).
		movieId: uuid('movie_id').references(() => movie.id, { onDelete: 'set null' }),
		episodeId: uuid('episode_id').references(() => episode.id, { onDelete: 'set null' }),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [unique().on(t.libraryId, t.relPath)]
);

/**
 * One subtitle track of a media file, found at scan time: a text stream
 * inside the container (`embedded`, addressed by ffprobe's absolute stream
 * index) or a sidecar file next to it (`sidecar`, library-relative path).
 * Rows are replaced wholesale on every scan that reports the file.
 */
export const mediaSubtitle = pgTable(
	'media_subtitle',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		mediaFileId: uuid('media_file_id')
			.notNull()
			.references(() => mediaFile.id, { onDelete: 'cascade' }),
		source: text('source', { enum: ['embedded', 'sidecar'] }).notNull(),
		streamIndex: integer('stream_index'),
		relPath: text('rel_path'),
		/** Codec name (embedded: subrip/ass/…) or file format (sidecar: srt/vtt/ass/ssa). */
		format: text('format').notNull(),
		/** ISO 639-1, null when unknown. */
		language: text('language'),
		title: text('title'),
		isDefault: boolean('is_default').notNull().default(false),
		forced: boolean('forced').notNull().default(false),
		hearingImpaired: boolean('hearing_impaired').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('media_subtitle_file_idx').on(t.mediaFileId)]
);

/**
 * One audio stream of a media file, found at scan time and addressed by
 * ffprobe's absolute stream index. Container order (`stream_index`) is the
 * display order. Rows are replaced wholesale on every scan that reports the file.
 */
export const mediaAudio = pgTable(
	'media_audio',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		mediaFileId: uuid('media_file_id')
			.notNull()
			.references(() => mediaFile.id, { onDelete: 'cascade' }),
		streamIndex: integer('stream_index').notNull(),
		codec: text('codec').notNull(),
		/** ISO 639-1, null when unknown. */
		language: text('language'),
		title: text('title'),
		channels: integer('channels'),
		isDefault: boolean('is_default').notNull().default(false),
		commentary: boolean('commentary').notNull().default(false),
		/** Audio description for the visually impaired. */
		descriptive: boolean('descriptive').notNull().default(false),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('media_audio_file_idx').on(t.mediaFileId)]
);

/**
 * Intro / credits of a media file, one row per detection source: `chapter`
 * (container chapter titles, replaced by every scan), `fingerprint` (audio
 * shared with other episodes of the season) and `darkframes` (rolling
 * credits on black) — both written by the analysis job. The playback start
 * route resolves them (chapter > fingerprint > darkframes).
 */
export const mediaMarker = pgTable(
	'media_marker',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		mediaFileId: uuid('media_file_id')
			.notNull()
			.references(() => mediaFile.id, { onDelete: 'cascade' }),
		kind: text('kind', { enum: ['intro', 'credits'] }).notNull(),
		source: text('source', { enum: ['chapter', 'fingerprint', 'darkframes'] }).notNull(),
		startMs: integer('start_ms').notNull(),
		endMs: integer('end_ms').notNull(),
		confidence: real('confidence').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [unique().on(t.mediaFileId, t.kind, t.source)]
);

/**
 * Audit log of device/library administration. Names are snapshotted and the
 * references go null on delete, so entries outlive a revoked device or a
 * removed library (and the admin who acted).
 */
export const deviceEvent = pgTable(
	'device_event',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		type: text('type', { enum: DEVICE_EVENT_TYPES }).notNull(),
		/** Who acted; null = the device or the hub itself (scan results, job ends). */
		actorUserId: text('actor_user_id').references(() => user.id, { onDelete: 'set null' }),
		actorName: text('actor_name'),
		gatewayId: uuid('gateway_id').references(() => gateway.id, { onDelete: 'set null' }),
		gatewayName: text('gateway_name'),
		libraryId: uuid('library_id').references(() => library.id, { onDelete: 'set null' }),
		libraryName: text('library_name'),
		/** Type-specific extras: counts, duration, paths, old/new names. */
		detail: jsonb('detail').$type<Record<string, unknown>>(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
	},
	(t) => [index('device_event_created_idx').on(t.createdAt)]
);

export const gatewayRelations = relations(gateway, ({ many }) => ({
	libraries: many(library)
}));

export const libraryRelations = relations(library, ({ one, many }) => ({
	gateway: one(gateway, { fields: [library.gatewayId], references: [gateway.id] }),
	files: many(mediaFile)
}));

export const mediaFileRelations = relations(mediaFile, ({ one, many }) => ({
	library: one(library, { fields: [mediaFile.libraryId], references: [library.id] }),
	gateway: one(gateway, { fields: [mediaFile.gatewayId], references: [gateway.id] }),
	movie: one(movie, { fields: [mediaFile.movieId], references: [movie.id] }),
	episode: one(episode, { fields: [mediaFile.episodeId], references: [episode.id] }),
	subtitles: many(mediaSubtitle),
	markers: many(mediaMarker)
}));

export const mediaMarkerRelations = relations(mediaMarker, ({ one }) => ({
	file: one(mediaFile, { fields: [mediaMarker.mediaFileId], references: [mediaFile.id] })
}));

export const mediaSubtitleRelations = relations(mediaSubtitle, ({ one }) => ({
	file: one(mediaFile, { fields: [mediaSubtitle.mediaFileId], references: [mediaFile.id] })
}));
