/// <reference types="vite/client" />

import sampleTrainsUrl from '../../data/sample-aoh-trains.json?url';
import type {
  ActiveTrain,
  AohTrainRecord,
  SampleTrainsDataset,
  TrainOperationalState,
} from '../types/railway.ts';

export type TimePlayMode = 'LIVE' | 'SIM';

export interface SimulationClock {
  mode: TimePlayMode;
  simSeconds: number;
  speed: number;
  paused: boolean;
}

export interface TrainScheduleStatus {
  record: AohTrainRecord;
  effectiveTrack: number;
  reroutedFrom?: number;
  status: TrainOperationalState | 'SCHEDULED';
  activeTrain: ActiveTrain | null;
  delayMinutes?: number;
}

/**
 * 单列车在虹桥站管辖周期内的关键时间窗（单位：当日分钟数，允许 >1440 以支持跨零点）
 */
export interface ScheduledWindow {
  spawnMin: number;
  arriveMin: number;
  departMin: number;
  exitEndMin: number;
}

const MINUTES_PER_DAY = 1440;

/**
 * 加载静态教学时刻表快照（Vite ?url 打包资源，零外部后端依赖）
 */
export async function loadSampleTrainsDataset(): Promise<SampleTrainsDataset> {
  const response = await fetch(sampleTrainsUrl);
  if (!response.ok) {
    throw new Error(`加载虹桥时刻表失败: HTTP ${response.status} ${response.statusText}`);
  }
  return (await response.json()) as SampleTrainsDataset;
}

/**
 * 根据车次作业类型（始发 / 终到 / 经停）推算站场实例化时间窗：
 * - ORIGINATING（始发）：提前 18 分钟从动车所出库，约 12 分钟前上台检票，到点正线发车；
 * - TERMINATING（终到）：提前 4 分钟正线进站，停站 10 分钟清客后回动车所入库；
 * - THROUGH（经停）：提前 4 分钟进站，停靠至 max(到点+1, 发点) 后出站（兜底至少 45s 停时）。
 * 支持叠加实况晚点分钟数（delayMinutes >= 0），平滑顺延到发及上下线时间窗。
 */
export function getScheduledWindow(
  record: AohTrainRecord,
  delayMinutes = 0,
): ScheduledWindow | null {
  const delay = Math.max(0, delayMinutes);

  if (record.role === 'ORIGINATING') {
    if (record.aohDepartMin === null) {
      return null;
    }
    const dep = record.aohDepartMin + delay;
    const spawnMin = Math.max(0, dep - 18);
    const arriveMin = Math.max(spawnMin + 2, dep - 12);
    return {
      spawnMin,
      arriveMin,
      departMin: dep,
      exitEndMin: dep + 4,
    };
  }

  if (record.role === 'TERMINATING') {
    if (record.aohArriveMin === null) {
      return null;
    }
    const arr = record.aohArriveMin + delay;
    const spawnMin = Math.max(0, arr - 4);
    const departMin = arr + 10;
    return {
      spawnMin,
      arriveMin: arr,
      departMin,
      exitEndMin: departMin + 6,
    };
  }

  // THROUGH 经停过路车：支持跨午夜（若发车分钟数小于到达分钟数，自动 +1440）
  if (record.aohArriveMin === null && record.aohDepartMin === null) {
    return null;
  }
  const baseArr = record.aohArriveMin ?? (record.aohDepartMin ?? 0) - 3;
  const arr = baseArr + delay;
  let dep = (record.aohDepartMin ?? baseArr + 3) + delay;
  if (dep < arr) {
    dep += MINUTES_PER_DAY;
  }
  const spawnMin = Math.max(0, arr - 4);
  const departMin = Math.max(arr + 1, dep);
  return {
    spawnMin,
    arriveMin: arr,
    departMin,
    exitEndMin: departMin + 4,
  };
}

/**
 * 判断当日分钟数（[0, 1440)）是否处于 [spawnMin, exitEndMin) 窗口内（支持跨零点回绕）
 */
export function isMinuteInWindow(
  minuteOfDay: number,
  spawnMin: number,
  exitEndMin: number,
): boolean {
  const m = ((minuteOfDay % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  if (m >= spawnMin && m < exitEndMin) {
    return true;
  }
  if (exitEndMin >= MINUTES_PER_DAY && m + MINUTES_PER_DAY >= spawnMin && m + MINUTES_PER_DAY < exitEndMin) {
    return true;
  }
  return false;
}

/**
 * 计算与 spawnMin 对齐的经过分钟数（跨零点时自动折算）
 */
export function getElapsedMinutesInWindow(minuteOfDay: number, spawnMin: number): number {
  const m = ((minuteOfDay % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return m >= spawnMin ? m - spawnMin : m + MINUTES_PER_DAY - spawnMin;
}

/**
 * 获取当前北京时间（Asia/Shanghai）自 00:00:00 起的秒数，供 LIVE 实时模式校准
 */
export function getShanghaiTimeOfDaySeconds(now: Date = new Date()): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(now);

  let hour = 0;
  let minute = 0;
  let second = 0;
  for (const part of parts) {
    if (part.type === 'hour') hour = Number.parseInt(part.value, 10) % 24;
    if (part.type === 'minute') minute = Number.parseInt(part.value, 10);
    if (part.type === 'second') second = Number.parseInt(part.value, 10);
  }
  return hour * 3600 + minute * 60 + second;
}

/**
 * 按上线时刻（spawnMin）升序排列时刻表，保证调度大屏与调度扫描顺序一致
 */
export function sortTimetableRecords(records: readonly AohTrainRecord[]): AohTrainRecord[] {
  return [...records].sort((a, b) => {
    const wa = getScheduledWindow(a);
    const wb = getScheduledWindow(b);
    const spawnA = wa?.spawnMin ?? Number.POSITIVE_INFINITY;
    const spawnB = wb?.spawnMin ?? Number.POSITIVE_INFINITY;
    if (spawnA !== spawnB) {
      return spawnA - spawnB;
    }
    const ta = a.aohDepartMin ?? a.aohArriveMin ?? 0;
    const tb = b.aohDepartMin ?? b.aohArriveMin ?? 0;
    if (ta !== tb) return ta - tb;
    return a.trainCode.localeCompare(b.trainCode);
  });
}
