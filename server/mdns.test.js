import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
	addressRecord,
	announceLocalName,
	answeredByAnother,
	answersFor,
	freeLocalName,
	localNameTaken
} from './mdns.js';

const INTERFACES = {
	lo: [{ address: '127.0.0.1', netmask: '255.0.0.0', family: 'IPv4', internal: true }],
	eth0: [{ address: '192.168.1.50', netmask: '255.255.255.0', family: 'IPv4', internal: false }],
	wlan0: [{ address: '10.0.0.8', netmask: '255.255.255.0', family: 'IPv4', internal: false }]
};

/** Stands in for `multicast-dns`: records what each socket sent. */
function fakeNetwork() {
	/** @type {(EventEmitter & { options: any, sent: any[], queries: any[], destroyed: boolean })[]} */
	const sockets = [];
	const create = vi.fn((options) => {
		const socket = Object.assign(new EventEmitter(), {
			options,
			sent: /** @type {any[]} */ ([]),
			queries: /** @type {any[]} */ ([]),
			destroyed: false,
			respond(/** @type {any} */ answers, /** @type {(() => void) | undefined} */ done) {
				socket.sent.push(answers);
				done?.();
			},
			query(/** @type {any} */ name, /** @type {any} */ type) {
				socket.queries.push({ name, type });
			},
			destroy(/** @type {(() => void) | undefined} */ done) {
				socket.destroyed = true;
				done?.();
			}
		});
		sockets.push(socket);
		return socket;
	});
	return { sockets, create: /** @type {any} */ (create) };
}

const ask = (/** @type {string} */ name, type = 'A') => ({ questions: [{ name, type }] });

describe('answersFor', () => {
	it('answers the address question for its own name', () => {
		expect(answersFor(ask('Finderella.local.'), 'finderella.local', '192.168.1.50')).toEqual([
			addressRecord('finderella.local', '192.168.1.50')
		]);
		expect(
			answersFor(ask('finderella.local', 'ANY'), 'finderella.local', '192.168.1.50')
		).not.toBeNull();
	});

	it('stays silent for other names and other questions', () => {
		expect(answersFor(ask('other.local'), 'finderella.local', '192.168.1.50')).toBeNull();
		expect(
			answersFor(ask('finderella.local', 'AAAA'), 'finderella.local', '192.168.1.50')
		).toBeNull();
		expect(answersFor({}, 'finderella.local', '192.168.1.50')).toBeNull();
	});
});

describe('answeredByAnother', () => {
	const own = new Set(['192.168.1.50']);
	const answer = (/** @type {string} */ data) => ({
		answers: [{ name: 'finderella.local', type: 'A', data }]
	});

	it('is another machine answering to the name', () => {
		expect(answeredByAnother(answer('192.168.1.99'), 'finderella.local', own)).toBe(true);
	});

	it("is not this machine's own answer, nor an answer for another name", () => {
		expect(answeredByAnother(answer('192.168.1.50'), 'finderella.local', own)).toBe(false);
		expect(answeredByAnother(answer('192.168.1.99'), 'movies.local', own)).toBe(false);
	});
});

describe('announceLocalName', () => {
	it('opens one responder per home-network interface, bound to every address', () => {
		const { sockets, create } = fakeNetwork();
		const announcer = announceLocalName('finderella', { interfaces: () => INTERFACES, create });
		expect(sockets.map((socket) => socket.options)).toEqual([
			{ interface: '192.168.1.50', bind: '0.0.0.0' },
			{ interface: '10.0.0.8', bind: '0.0.0.0' }
		]);
		expect(announcer.active).toBe(true);
		void announcer.stop();
	});

	it("answers each network with that network's address, and only its own queries", () => {
		const { sockets, create } = fakeNetwork();
		const announcer = announceLocalName('finderella', { interfaces: () => INTERFACES, create });
		const [wired, wifi] = sockets;
		// On Linux both sockets hear a query from the wired network.
		for (const socket of sockets)
			socket.emit('query', ask('finderella.local'), { address: '192.168.1.7' });
		expect(wired.sent).toEqual([[addressRecord('finderella.local', '192.168.1.50')]]);
		expect(wifi.sent).toEqual([]);
		void announcer.stop();
	});

	it('announces itself once ready, and a new name when renamed', () => {
		const { sockets, create } = fakeNetwork();
		const announcer = announceLocalName('finderella', {
			interfaces: () => ({ eth0: INTERFACES.eth0 }),
			create
		});
		sockets[0].emit('ready');
		announcer.rename('movies');
		expect(sockets[0].sent).toEqual([
			[addressRecord('finderella.local', '192.168.1.50')],
			[addressRecord('movies.local', '192.168.1.50')]
		]);
		sockets[0].emit('query', ask('finderella.local'), { address: '192.168.1.7' });
		expect(sockets[0].sent).toHaveLength(2);
		void announcer.stop();
	});

	it('says goodbye and closes on stop', async () => {
		const { sockets, create } = fakeNetwork();
		const announcer = announceLocalName('finderella', {
			interfaces: () => ({ eth0: INTERFACES.eth0 }),
			create
		});
		await announcer.stop();
		expect(sockets[0].sent).toEqual([[addressRecord('finderella.local', '192.168.1.50', 0)]]);
		expect(sockets[0].destroyed).toBe(true);
		expect(announcer.active).toBe(false);
	});

	it('gives up quietly when the port cannot be used', () => {
		const { sockets, create } = fakeNetwork();
		const log = vi.fn();
		const announcer = announceLocalName('finderella', {
			interfaces: () => ({ eth0: INTERFACES.eth0 }),
			create,
			log
		});
		sockets[0].emit('error', new Error('bind EADDRINUSE 0.0.0.0:5353'));
		expect(announcer.active).toBe(false);
		expect(sockets[0].destroyed).toBe(true);
		expect(log).toHaveBeenCalledOnce();
		expect(log.mock.calls[0][0]).toContain('finderella.local');
		void announcer.stop();
	});
});

describe('localNameTaken / freeLocalName', () => {
	it('is taken when another machine answers', async () => {
		const { sockets, create } = fakeNetwork();
		const taken = localNameTaken('finderella', {
			interfaces: () => INTERFACES,
			create,
			timeoutMs: 500
		});
		expect(sockets.map((socket) => socket.queries)).toEqual([
			[{ name: 'finderella.local', type: 'A' }],
			[{ name: 'finderella.local', type: 'A' }]
		]);
		sockets[0].emit('response', {
			answers: [{ name: 'finderella.local', type: 'A', data: '192.168.1.99' }]
		});
		expect(await taken).toBe(true);
		expect(sockets.every((socket) => socket.destroyed)).toBe(true);
	});

	it('is free when nothing answers, and at once without a home network', async () => {
		const { create } = fakeNetwork();
		expect(
			await localNameTaken('finderella', { interfaces: () => INTERFACES, create, timeoutMs: 20 })
		).toBe(false);
		expect(
			await localNameTaken('finderella', { interfaces: () => ({}), create, timeoutMs: 5000 })
		).toBe(false);
	});

	it('moves on to name-2 when the name is taken', async () => {
		const { sockets, create } = fakeNetwork();
		const name = freeLocalName('finderella', {
			interfaces: () => ({ eth0: INTERFACES.eth0 }),
			create,
			timeoutMs: 30
		});
		sockets[0].emit('response', {
			answers: [{ name: 'finderella.local', type: 'A', data: '192.168.1.99' }]
		});
		expect(await name).toBe('finderella-2');
	});
});
