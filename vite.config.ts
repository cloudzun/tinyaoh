import { defineConfig, type Plugin } from 'vite';
import {
  fetchEmuPayload,
  fetchMetarPayload,
  fetchStatusPayload,
  validateStatusQuery,
  validateTrainCode,
  type LiveEmuResponse,
  type LiveStatusResponse,
  type MetarApiResponse,
} from './worker/api';

interface CacheEntry<T> {
  timestamp: number;
  payload: T;
}

const METAR_TTL_MS = 5 * 60 * 1000;
const EMU_TTL_MS = 10 * 60 * 1000;
const STATUS_TTL_MS = 2 * 60 * 1000;

function sendJson(
  res: { statusCode: number; setHeader: (name: string, value: string) => void; end: (body: string) => void },
  status: number,
  payload: unknown,
): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

function tinyAohProxyPlugin(): Plugin {
  let metarCache: CacheEntry<MetarApiResponse> | null = null;
  const emuCache = new Map<string, CacheEntry<LiveEmuResponse>>();
  const statusCache = new Map<string, CacheEntry<LiveStatusResponse>>();

  return {
    name: 'tinyaoh-api-proxy',
    configureServer(server) {
      server.middlewares.use('/api/metar', async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        const now = Date.now();
        if (metarCache && now - metarCache.timestamp < METAR_TTL_MS) {
          sendJson(res, 200, metarCache.payload);
          return;
        }

        const payload = await fetchMetarPayload();
        if (payload.source === 'live') {
          metarCache = { timestamp: now, payload };
        }
        sendJson(res, 200, payload);
      });

      server.middlewares.use('/api/live/emu', async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        const url = new URL(req.url ?? '/', 'http://localhost');
        const code = validateTrainCode(url.searchParams.get('code'));
        if (!code) {
          sendJson(res, 400, {
            error: 'Invalid or missing "code" query parameter (expected G/D/C/Z/T/K + 1-4 digits).',
          });
          return;
        }

        const now = Date.now();
        const cached = emuCache.get(code);
        if (cached && now - cached.timestamp < EMU_TTL_MS) {
          sendJson(res, 200, cached.payload);
          return;
        }

        const payload = await fetchEmuPayload(code);
        if (payload.source === 'live') {
          emuCache.set(code, { timestamp: now, payload });
        }
        sendJson(res, 200, payload);
      });

      server.middlewares.use('/api/live/status', async (req, res) => {
        if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }

        const url = new URL(req.url ?? '/', 'http://localhost');
        const validated = validateStatusQuery(url.searchParams);
        if (!validated.ok) {
          sendJson(res, 400, { error: validated.error });
          return;
        }

        const cacheKey = `${validated.code}:${validated.type}:${validated.date}`;
        const now = Date.now();
        const cached = statusCache.get(cacheKey);
        if (cached && now - cached.timestamp < STATUS_TTL_MS) {
          sendJson(res, 200, cached.payload);
          return;
        }

        const payload = await fetchStatusPayload(validated.code, validated.type, validated.date);
        if (payload.source === 'live') {
          statusCache.set(cacheKey, { timestamp: now, payload });
        }
        sendJson(res, 200, payload);
      });
    },
  };
}

export default defineConfig({
  plugins: [tinyAohProxyPlugin()],
});
