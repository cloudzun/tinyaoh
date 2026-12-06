import type { AohTrainRecord } from '../types/railway.ts';

export type DataSourceKind = 'live' | 'fallback';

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

export interface TrainLiveSnapshot {
  trainCode: string;
  fetchedAt: string;
  statusSource: 'live' | 'fallback';
  queryType: 'dep' | 'arr';
  estimatedTime: string | null;
  statusMessage: string | null;
  delayMinutes: number;
  emuSource: 'live' | 'fallback';
  emuNos: string[];
  carCount: 8 | 16 | null;
  emuModel: string | null;
  emuObservedAt: string | null;
}

const CLIENT_CACHE_TTL_MS = 120_000;
const FETCH_TIMEOUT_MS = 5000;
const MINUTES_PER_DAY = 1440;

interface CacheEntry {
  cachedAtMs: number;
  snapshot: TrainLiveSnapshot;
}

const snapshotCache = new Map<string, CacheEntry>();

function getShanghaiTodayDate(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function fetchJsonSafe<T>(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function computeDelayMinutes(
  estimatedTime: string | null,
  scheduledMin: number | null,
): number {
  if (!estimatedTime || scheduledMin === null) {
    return 0;
  }
  const match = /^(\d{2}):(\d{2})$/.exec(estimatedTime.trim());
  if (!match) {
    return 0;
  }
  const h = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  if (!Number.isFinite(h) || !Number.isFinite(m) || h < 0 || h > 23 || m < 0 || m > 59) {
    return 0;
  }
  const estMin = h * 60 + m;
  let diff = estMin - scheduledMin;
  if (diff < -720) {
    diff += MINUTES_PER_DAY;
  }
  return diff > 0 && diff <= 360 ? diff : 0;
}

/**
 * 并发查询指定车次的 12306 实时正晚点状态与 rail.re 动车组担当实况（含 2 分钟内存缓存，永不抛异常）
 */
export async function fetchTrainLiveSnapshot(
  record: AohTrainRecord,
  forceRefresh = false,
): Promise<TrainLiveSnapshot> {
  if (!forceRefresh) {
    const cached = snapshotCache.get(record.trainCode);
    if (cached && Date.now() - cached.cachedAtMs < CLIENT_CACHE_TTL_MS) {
      return cached.snapshot;
    }
  }

  const queryType: 'dep' | 'arr' = record.role === 'TERMINATING' ? 'arr' : 'dep';
  const scheduledMin =
    record.role === 'TERMINATING' ? record.aohArriveMin : record.aohDepartMin;
  const todayShanghai = getShanghaiTodayDate();
  const encodedCode = encodeURIComponent(record.trainCode);

  const statusUrl = `/api/live/status?code=${encodedCode}&type=${queryType}&date=${encodeURIComponent(
    todayShanghai,
  )}`;
  const emuUrl = `/api/live/emu?code=${encodedCode}`;

  const [statusRes, emuRes] = await Promise.all([
    fetchJsonSafe<LiveStatusResponse>(statusUrl),
    fetchJsonSafe<LiveEmuResponse>(emuUrl),
  ]);

  const statusSource: 'live' | 'fallback' =
    statusRes?.source === 'live' ? 'live' : 'fallback';
  const estimatedTime =
    typeof statusRes?.estimatedTime === 'string' ? statusRes.estimatedTime : null;
  const statusMessage =
    typeof statusRes?.message === 'string' ? statusRes.message : null;
  const delayMinutes =
    statusSource === 'live' ? computeDelayMinutes(estimatedTime, scheduledMin) : 0;

  const emuSource: 'live' | 'fallback' = emuRes?.source === 'live' ? 'live' : 'fallback';
  const emuNos = Array.isArray(emuRes?.emuNos)
    ? emuRes.emuNos.filter((no): no is string => typeof no === 'string' && no.trim().length > 0)
    : [];
  const carCount: 8 | 16 | null =
    emuRes?.carCount === 8 || emuRes?.carCount === 16 ? emuRes.carCount : null;
  const emuModel = typeof emuRes?.emuModel === 'string' ? emuRes.emuModel : null;
  const emuObservedAt = typeof emuRes?.observedAt === 'string' ? emuRes.observedAt : null;

  const snapshot: TrainLiveSnapshot = {
    trainCode: record.trainCode,
    fetchedAt:
      typeof statusRes?.fetchedAt === 'string'
        ? statusRes.fetchedAt
        : new Date().toISOString(),
    statusSource,
    queryType,
    estimatedTime,
    statusMessage,
    delayMinutes,
    emuSource,
    emuNos,
    carCount,
    emuModel,
    emuObservedAt,
  };

  snapshotCache.set(record.trainCode, {
    cachedAtMs: Date.now(),
    snapshot,
  });

  return snapshot;
}
