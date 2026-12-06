import {
  fetchEmuPayload,
  fetchMetarPayload,
  fetchStatusPayload,
  validateStatusQuery,
  validateTrainCode,
} from './api';

export interface Env {
  ASSETS: Fetcher;
}

function jsonResponse(body: unknown, status: number, cacheControl: string): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
    },
  });
}

function logApi(route: string, status: number, source: string, startMs: number): void {
  console.log(
    JSON.stringify({
      route,
      status,
      source,
      ms: Date.now() - startMs,
    }),
  );
}

async function handleWithEdgeCache<T extends { source: 'live' | 'fallback' }>(
  cacheUrl: string,
  maxAgeSec: number,
  ctx: ExecutionContext,
  route: string,
  startMs: number,
  fetcher: () => Promise<T>,
): Promise<Response> {
  const cacheKey = new Request(cacheUrl, { method: 'GET' });
  const cache = caches.default;
  const cached = await cache.match(cacheKey);
  if (cached) {
    logApi(route, cached.status, 'cache', startMs);
    return cached;
  }

  const payload = await fetcher();
  const isLive = payload.source === 'live';
  const cacheControl = isLive ? `public, max-age=${maxAgeSec}` : 'no-store';
  const response = jsonResponse(payload, 200, cacheControl);

  if (isLive) {
    ctx.waitUntil(cache.put(cacheKey, response.clone()));
  }

  logApi(route, 200, payload.source, startMs);
  return response;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    const startMs = Date.now();
    const route = url.pathname;

    if (request.method !== 'GET') {
      logApi(route, 405, 'validation', startMs);
      return jsonResponse({ error: 'Method not allowed' }, 405, 'no-store');
    }

    if (route === '/api/metar') {
      return handleWithEdgeCache(
        `${url.origin}/api/metar`,
        300,
        ctx,
        route,
        startMs,
        fetchMetarPayload,
      );
    }

    if (route === '/api/live/emu') {
      const code = validateTrainCode(url.searchParams.get('code'));
      if (!code) {
        logApi(route, 400, 'validation', startMs);
        return jsonResponse(
          { error: 'Invalid or missing "code" query parameter (expected G/D/C/Z/T/K + 1-4 digits).' },
          400,
          'no-store',
        );
      }

      return handleWithEdgeCache(
        `${url.origin}/api/live/emu?code=${encodeURIComponent(code)}`,
        600,
        ctx,
        route,
        startMs,
        () => fetchEmuPayload(code),
      );
    }

    if (route === '/api/live/status') {
      const validated = validateStatusQuery(url.searchParams);
      if (!validated.ok) {
        logApi(route, 400, 'validation', startMs);
        return jsonResponse({ error: validated.error }, 400, 'no-store');
      }

      const canonicalUrl = `${url.origin}/api/live/status?code=${encodeURIComponent(
        validated.code,
      )}&type=${validated.type}&date=${encodeURIComponent(validated.date)}`;

      return handleWithEdgeCache(
        canonicalUrl,
        120,
        ctx,
        route,
        startMs,
        () => fetchStatusPayload(validated.code, validated.type, validated.date),
      );
    }

    logApi(route, 404, 'not-found', startMs);
    return jsonResponse({ error: 'API route not found' }, 404, 'no-store');
  },
} satisfies ExportedHandler<Env>;
