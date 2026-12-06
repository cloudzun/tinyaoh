export type DataSourceKind = 'live' | 'fallback';

export interface MetarApiResponse {
  source: DataSourceKind;
  fetchedAt: string;
  metar: Record<string, unknown>;
}

export interface LiveEmuResponse {
  source: DataSourceKind;
  code: string;
  emuNos: string[];
  carCount: 8 | 16 | null;
  emuModel: string | null;
  observedAt: string | null;
}

export interface LiveStatusResponse {
  source: DataSourceKind;
  code: string;
  type: 'dep' | 'arr';
  date: string;
  estimatedTime: string | null;
  message: string | null;
  fetchedAt: string;
}

export const UPSTREAM_TIMEOUT_MS = 4000;
export const TRAIN_CODE_REGEX = /^[GDCZTK]\d{1,4}$/i;
export const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const FALLBACK_METAR = {
  icaoId: 'ZSSS',
  name: 'Shanghai/Hongqiao Intl, SH, CN',
  temp: 18,
  dewp: 12,
  wdir: 40,
  wspd: 5,
  visib: '10+',
  altim: 1016,
  cover: 'FEW',
  clouds: [{ cover: 'FEW', base: 3000 }],
  rawOb: 'METAR ZSSS 060400Z 04003MPS CAVOK 18/12 Q1016 NOSIG',
  reportTime: '2026-12-06T04:00:00.000Z',
} as const;

const BROWSER_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Referer: 'https://www.12306.cn/',
} as const;

export function getShanghaiToday(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function validateTrainCode(raw: string | null): string | null {
  const trimmed = raw?.trim() ?? '';
  if (!TRAIN_CODE_REGEX.test(trimmed)) {
    return null;
  }
  return trimmed.toUpperCase();
}

export function validateStatusQuery(
  searchParams: URLSearchParams,
):
  | { ok: true; code: string; type: 'dep' | 'arr'; date: string }
  | { ok: false; error: string } {
  const code = validateTrainCode(searchParams.get('code'));
  if (!code) {
    return { ok: false, error: 'Invalid or missing "code" query parameter (expected G/D/C/Z/T/K + 1-4 digits).' };
  }

  const rawType = searchParams.get('type')?.trim();
  const type: 'dep' | 'arr' = !rawType ? 'dep' : rawType === 'dep' || rawType === 'arr' ? rawType : ('' as 'dep');
  if (rawType && rawType !== 'dep' && rawType !== 'arr') {
    return { ok: false, error: 'Invalid "type" query parameter (expected "dep" or "arr").' };
  }

  const rawDate = searchParams.get('date')?.trim();
  if (rawDate && !DATE_REGEX.test(rawDate)) {
    return { ok: false, error: 'Invalid "date" query parameter (expected YYYY-MM-DD).' };
  }
  const date = rawDate && DATE_REGEX.test(rawDate) ? rawDate : getShanghaiToday();

  return { ok: true, code, type, date };
}

async function fetchJsonWithTimeout(
  url: string,
  headers: Record<string, string>,
  timeoutMs = UPSTREAM_TIMEOUT_MS,
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function extractEmuModel(emuNo: string): string {
  const s = emuNo.toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const patterns: Array<[RegExp, string]> = [
    [/^CR400AF/, 'CR400AF'],
    [/^CR400BF/, 'CR400BF'],
    [/^CR300AF/, 'CR300AF'],
    [/^CR300BF/, 'CR300BF'],
    [/^CR200J/, 'CR200J'],
    [/^CRH380A/, 'CRH380A'],
    [/^CRH380B/, 'CRH380B'],
    [/^CRH380C/, 'CRH380C'],
    [/^CRH380D/, 'CRH380D'],
    [/^CRH2A/, 'CRH2A'],
    [/^CRH2B/, 'CRH2B'],
    [/^CRH2C/, 'CRH2C'],
    [/^CRH2E/, 'CRH2E'],
    [/^CRH1A/, 'CRH1A'],
    [/^CRH1B/, 'CRH1B'],
    [/^CRH1E/, 'CRH1E'],
    [/^CRH3A/, 'CRH3A'],
    [/^CRH3C/, 'CRH3C'],
    [/^CRH5A/, 'CRH5A'],
    [/^CRH5G/, 'CRH5G'],
    [/^CRH6A/, 'CRH6A'],
  ];
  for (const [regex, model] of patterns) {
    if (regex.test(s)) return model;
  }
  const fallback = /^(CR\d+[A-Z]*|CRH\d+[A-Z]?)/.exec(s);
  return fallback ? fallback[1] : 'CR400BF';
}

function isLongSetEmuNo(emuNo: string): boolean {
  const s = emuNo.toUpperCase();
  if (/-(?:A|B)(?:$|[-0-9])/i.test(s)) return true;
  if (/^CR400[AB]F-?(?:A|B|AS|BS|AZ|BZ)\d/.test(s)) return true;
  if (/^CRH380[ABC]L/.test(s)) return true;
  if (/^CRH[12]B/.test(s)) return true;
  if (/(?:AL|BL|16)/.test(s)) return true;
  return false;
}

interface RailReRawRecord {
  date?: unknown;
  emu_no?: unknown;
}

export async function fetchMetarPayload(): Promise<MetarApiResponse> {
  const fetchedAt = new Date().toISOString();
  try {
    const data = await fetchJsonWithTimeout(
      'https://aviationweather.gov/api/data/metar?ids=ZSSS&format=json',
      { 'User-Agent': 'TinyAOH/1.0' },
    );
    const record = Array.isArray(data) && data.length > 0 ? data[0] : null;
    if (!record || typeof record !== 'object') {
      throw new Error('Empty METAR array');
    }
    return {
      source: 'live',
      fetchedAt,
      metar: record as Record<string, unknown>,
    };
  } catch {
    return {
      source: 'fallback',
      fetchedAt,
      metar: {
        ...FALLBACK_METAR,
        reportTime: fetchedAt,
      },
    };
  }
}

export async function fetchEmuPayload(code: string): Promise<LiveEmuResponse> {
  try {
    const data = await fetchJsonWithTimeout(
      `https://api.rail.re/train/${encodeURIComponent(code)}`,
      { 'User-Agent': 'TinyAOH/1.0', Accept: 'application/json' },
    );
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error('Empty rail.re array');
    }

    const valid = (data as RailReRawRecord[])
      .filter(
        (r): r is { date: string; emu_no: string } =>
          Boolean(r) &&
          typeof r.emu_no === 'string' &&
          r.emu_no.trim().length > 0 &&
          typeof r.date === 'string' &&
          r.date.trim().length > 0,
      )
      .sort((a, b) => b.date.localeCompare(a.date));

    if (valid.length === 0) {
      throw new Error('No valid rail.re records');
    }

    const latestDateStr = valid[0].date.trim();
    const latestDay = latestDateStr.slice(0, 10);

    let group = valid.filter((r) => r.date.trim() === latestDateStr);
    if (new Set(group.map((r) => r.emu_no.trim())).size < 2) {
      const sameDay = valid.filter((r) => r.date.trim().slice(0, 10) === latestDay);
      if (sameDay.length >= 2) {
        const t0 = Date.parse(latestDateStr.replace(' ', 'T'));
        const closeSameDay = sameDay.filter((r) => {
          const t = Date.parse(r.date.trim().replace(' ', 'T'));
          return Number.isFinite(t0) && Number.isFinite(t) && Math.abs(t0 - t) <= 90 * 60 * 1000;
        });
        if (new Set(closeSameDay.map((r) => r.emu_no.trim())).size >= 2) {
          group = closeSameDay;
        }
      }
    }

    const emuNos = Array.from(new Set(group.map((r) => r.emu_no.trim())));
    const carCount: 8 | 16 = emuNos.length >= 2 || emuNos.some((no) => isLongSetEmuNo(no)) ? 16 : 8;
    const emuModel = extractEmuModel(emuNos[0]);

    return {
      source: 'live',
      code,
      emuNos,
      carCount,
      emuModel,
      observedAt: latestDateStr,
    };
  } catch {
    return {
      source: 'fallback',
      code,
      emuNos: [],
      carCount: null,
      emuModel: null,
      observedAt: null,
    };
  }
}

export async function fetchStatusPayload(
  code: string,
  type: 'dep' | 'arr',
  date: string,
): Promise<LiveStatusResponse> {
  const fetchedAt = new Date().toISOString();
  const cxlx = type === 'arr' ? 0 : 1;
  const upstreamUrl = `https://kyfw.12306.cn/otn/zwdch/query?cz=%E4%B8%8A%E6%B5%B7%E8%99%B9%E6%A1%A5&cc=${encodeURIComponent(
    code,
  )}&cxlx=${cxlx}&rq=${encodeURIComponent(date)}&czEn=-E4-B8-8A-E6-B5-B7-E8-99-B9-E6-A1-A5`;

  try {
    const json = (await fetchJsonWithTimeout(upstreamUrl, { ...BROWSER_HEADERS })) as {
      data?: { message?: unknown };
    };
    const rawMessage = json?.data?.message;
    if (typeof rawMessage !== 'string' || !rawMessage.trim()) {
      throw new Error('Missing data.message');
    }
    const message = rawMessage.trim();
    const match = /时间为(\d{2}:\d{2})/.exec(message);
    const estimatedTime = match ? match[1] : null;

    return {
      source: 'live',
      code,
      type,
      date,
      estimatedTime,
      message,
      fetchedAt,
    };
  } catch {
    return {
      source: 'fallback',
      code,
      type,
      date,
      estimatedTime: null,
      message: null,
      fetchedAt,
    };
  }
}
