import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { gatewayWsUrl, normalizeHubUrl, probeHub } from './hub-url.js';

describe('normalizeHubUrl', () => {
	it('keeps scheme, host and port', () => {
		expect(normalizeHubUrl('https://stream.example.com')).toBe('https://stream.example.com');
		expect(normalizeHubUrl(' https://stream.example.com/admin/devices?x=1 ')).toBe(
			'https://stream.example.com'
		);
		expect(normalizeHubUrl('http://192.168.1.10:3000/')).toBe('http://192.168.1.10:3000');
	});

	it('refuses what is not an http(s) address', () => {
		expect(normalizeHubUrl('stream.example.com')).toBeNull();
		expect(normalizeHubUrl('localhost:3000')).toBeNull();
		expect(normalizeHubUrl('ftp://stream.example.com')).toBeNull();
		expect(normalizeHubUrl('')).toBeNull();
		expect(normalizeHubUrl(undefined)).toBeNull();
	});
});

describe('gatewayWsUrl', () => {
	it('points at the gateway endpoint over ws or wss', () => {
		expect(gatewayWsUrl('https://stream.example.com')).toBe('wss://stream.example.com/gateway/ws');
		expect(gatewayWsUrl('http://127.0.0.1:3000/some/path?x=1')).toBe(
			'ws://127.0.0.1:3000/gateway/ws'
		);
	});
});

describe('probeHub', () => {
	const cleanup: (() => void)[] = [];
	afterEach(() => {
		for (const fn of cleanup.splice(0)) fn();
	});

	/** A server that answers upgrades as the test says, and records what it was asked. */
	function server(answer: 'ok' | 'other' | 'silent' | number) {
		const wss = new WebSocketServer({ noServer: true });
		const http_ = http.createServer();
		const seen: { url?: string; authorization?: string }[] = [];
		http_.on('upgrade', (req, socket, head) => {
			seen.push({ url: req.url, authorization: req.headers.authorization });
			if (typeof answer === 'number') {
				socket.end(`HTTP/1.1 ${answer} Refused\r\nConnection: close\r\n\r\n`);
				return;
			}
			wss.handleUpgrade(req, socket, head, (ws) => {
				if (answer === 'silent') return;
				ws.send(answer === 'ok' ? 'ok' : 'hello');
				ws.close(1000);
			});
		});
		cleanup.push(() => {
			for (const client of wss.clients) client.terminate();
			http_.close();
		});
		return new Promise<{ url: string; seen: typeof seen }>((resolve) => {
			http_.listen(0, '127.0.0.1', () => {
				const { port } = http_.address() as AddressInfo;
				resolve({ url: `http://127.0.0.1:${port}`, seen });
			});
		});
	}

	it('passes when the hub answers the probe, and sends no token', async () => {
		const hub = await server('ok');
		expect(await probeHub(hub.url)).toEqual({ ok: true });
		expect(hub.seen).toEqual([{ url: '/gateway/ws?probe=1', authorization: undefined }]);
	});

	it('says what answered instead', async () => {
		expect(await probeHub((await server(404)).url)).toEqual({
			ok: false,
			reason: 'it answered HTTP 404'
		});
		expect(await probeHub((await server('other')).url)).toMatchObject({ ok: false });
	});

	it('gives up on a server that never answers', async () => {
		expect(await probeHub((await server('silent')).url, 300)).toEqual({
			ok: false,
			reason: 'no answer in time'
		});
	});

	it('fails when nothing listens there', async () => {
		const hub = await server('ok');
		for (const fn of cleanup.splice(0)) fn();
		const result = await probeHub(hub.url);
		expect(result.ok).toBe(false);
	});
});
