/**
 * Cross-origin access to /api/stream/*. A Google Cast receiver is a web page on
 * Google's origin that fetches the playlist, segments and subtitles with
 * `fetch()`, so without these headers it can play nothing but a bare MP4.
 *
 * The origin is echoed because Google rules out the `*` wildcard. That grants no
 * more than the URL already does: the session uuid in the path is the whole
 * authorization, and no credentials are allowed along.
 */

const METHODS = 'GET, HEAD';
const REQUEST_HEADERS = 'Accept-Encoding, Content-Type, Range';
const RESPONSE_HEADERS = 'Accept-Ranges, Content-Encoding, Content-Length, Content-Range';

/** Answer a preflight, or run `respond` and open its GET/HEAD response to the asking origin. */
export async function withStreamCors(
	request: Request,
	respond: () => Response | Promise<Response>
): Promise<Response> {
	const origin = request.headers.get('origin');
	if (request.method === 'OPTIONS') {
		const headers = new Headers({ vary: 'Origin' });
		if (origin) {
			headers.set('access-control-allow-origin', origin);
			headers.set('access-control-allow-methods', METHODS);
			headers.set('access-control-allow-headers', REQUEST_HEADERS);
			headers.set('access-control-max-age', '86400');
		}
		return new Response(null, { status: 204, headers });
	}
	const response = await respond();
	if (request.method !== 'GET' && request.method !== 'HEAD') return response;
	// Always: a cached answer to a request without an Origin must not serve one that has it.
	response.headers.append('vary', 'Origin');
	if (origin) {
		response.headers.set('access-control-allow-origin', origin);
		response.headers.set('access-control-expose-headers', RESPONSE_HEADERS);
	}
	return response;
}
