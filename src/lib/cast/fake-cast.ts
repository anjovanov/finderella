/**
 * Test double for Google's Cast SDK: the context, one TV and its media, as far as
 * the controller uses them. Enum values are the SDK's.
 */

type Listener = (event: never) => void;

class Emitter {
	#listeners = new Map<string, Set<Listener>>();
	addEventListener(type: string, listener: Listener): void {
		if (!this.#listeners.has(type)) this.#listeners.set(type, new Set());
		this.#listeners.get(type)!.add(listener);
	}
	removeEventListener(type: string, listener: Listener): void {
		this.#listeners.get(type)?.delete(listener);
	}
	emit(type: string, event: unknown = {}): void {
		for (const listener of this.#listeners.get(type) ?? []) listener(event as never);
	}
}

const same = <T extends string>(...names: T[]) =>
	Object.fromEntries(names.map((name) => [name, name])) as Record<T, T>;

class Bag {
	[key: string]: unknown;
}

const chromeCast = {
	AutoJoinPolicy: same('TAB_AND_ORIGIN_SCOPED'),
	Image: class {
		constructor(public url: string) {}
	},
	media: {
		PlayerState: same('IDLE', 'PLAYING', 'PAUSED', 'BUFFERING'),
		IdleReason: same('CANCELLED', 'INTERRUPTED', 'FINISHED', 'ERROR'),
		StreamType: same('BUFFERED'),
		TrackType: same('TEXT'),
		TextTrackType: same('SUBTITLES', 'CAPTIONS'),
		MediaInfo: class extends Bag {
			constructor(
				public contentId: string,
				public contentType: string
			) {
				super();
			}
		},
		MovieMediaMetadata: Bag,
		TvShowMediaMetadata: Bag,
		TextTrackStyle: Bag,
		Track: class extends Bag {
			constructor(public trackId: number) {
				super();
			}
		},
		LoadRequest: class extends Bag {
			constructor(public media: { contentId: string }) {
				super();
			}
		},
		EditTracksInfoRequest: class {
			constructor(public activeTrackIds: number[]) {}
		}
	}
};

export class FakeMedia {
	playerState = 'BUFFERING';
	idleReason: string | null = null;
	time = 0;
	activeTrackIds: number[] = [];
	listeners = new Set<() => void>();
	constructor(public media: { contentId: string; duration?: number }) {}
	addUpdateListener(listener: () => void): void {
		this.listeners.add(listener);
	}
	removeUpdateListener(listener: () => void): void {
		this.listeners.delete(listener);
	}
	getEstimatedTime(): number {
		return this.time;
	}
	editTracksInfo(request: { activeTrackIds: number[] }, ok: () => void): void {
		this.activeTrackIds = request.activeTrackIds;
		ok();
	}
	/** What the TV reports. */
	report(
		state: string,
		over: { time?: number; duration?: number; idleReason?: string } = {}
	): void {
		this.playerState = state;
		this.idleReason = over.idleReason ?? null;
		if (over.time !== undefined) this.time = over.time;
		if (over.duration !== undefined) this.media.duration = over.duration;
		for (const listener of [...this.listeners]) listener();
	}
}

export interface FakeLoad {
	media: { contentId: string; contentType: string; metadata: Record<string, unknown> };
	currentTime: number;
	autoplay: boolean;
	activeTrackIds: number[];
}

export class FakeCast {
	context = new Emitter() as Emitter & Record<string, unknown>;
	remote = new Emitter() as Emitter & Record<string, unknown>;
	player = { volumeLevel: 0.5, isMuted: false, currentTime: 0 };
	loads: FakeLoad[] = [];
	media: FakeMedia | null = null;
	/** Set to make the next loads fail, or the picker be cancelled. */
	refuse: (load: FakeLoad) => boolean = () => false;
	cancelPicker = false;
	commands: string[] = [];
	#session: unknown = null;

	constructor() {
		this.context.setOptions = () => {};
		this.context.requestSession = async () => {
			if (this.cancelPicker) throw 'cancel';
			this.join('SESSION_STARTED');
		};
		this.context.getCurrentSession = () => this.#session;
		this.context.endCurrentSession = () => this.end();
		for (const name of ['playOrPause', 'seek', 'stop', 'setVolumeLevel', 'muteOrUnmute']) {
			this.remote[name] = () => this.commands.push(name);
		}
	}

	/** Puts the SDK's globals in place and returns what loadCastSdk would. */
	async load(): Promise<typeof cast.framework> {
		(globalThis as Record<string, unknown>).chrome = { cast: chromeCast };
		const { context, remote, player } = this;
		return {
			CastContext: { getInstance: () => context },
			RemotePlayer: function () {
				return player;
			},
			RemotePlayerController: function () {
				return remote;
			},
			SessionState: same('SESSION_STARTED', 'SESSION_RESUMED', 'SESSION_ENDED'),
			CastContextEventType: same('SESSION_STATE_CHANGED'),
			RemotePlayerEventType: same(
				'VOLUME_LEVEL_CHANGED',
				'IS_MUTED_CHANGED',
				'CURRENT_TIME_CHANGED'
			)
		} as unknown as typeof cast.framework;
	}

	join(sessionState: string): void {
		this.#session = {
			getCastDevice: () => ({ friendlyName: 'Living room' }),
			getMediaSession: () => this.media,
			loadMedia: async (request: FakeLoad) => {
				this.loads.push(request);
				if (this.refuse(request)) throw 'load_media_failed';
				this.media = new FakeMedia(request.media);
				this.media.time = request.currentTime;
			}
		};
		this.context.emit('SESSION_STATE_CHANGED', { sessionState, session: this.#session });
	}

	end(): void {
		this.#session = null;
		this.context.emit('SESSION_STATE_CHANGED', { sessionState: 'SESSION_ENDED' });
	}

	/** The SDK's once-a-second clock. */
	tick(time: number): void {
		if (this.media) this.media.time = time;
		this.remote.emit('CURRENT_TIME_CHANGED');
	}
}
