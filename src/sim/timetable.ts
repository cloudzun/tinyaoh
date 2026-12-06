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
 *
 * 快照中的 assignedTrack 由离线脚本按“窄窗口”着色生成，与仿真物化窗口不一致，
 * 会导致运行期大量列车被动态改道；这里加载后按 getScheduledWindow 重算一次股道分配，
 * 不修改快照文件本身，也不重新联网抓取。
 */
export async function loadSampleTrainsDataset(): Promise<SampleTrainsDataset> {
  const response = await fetch(sampleTrainsUrl);
  if (!response.ok) {
    throw new Error(`加载虹桥时刻表失败: HTTP ${response.status} ${response.statusText}`);
  }
  const dataset = (await response.json()) as SampleTrainsDataset;
  recomputeTrackAssignments(dataset.trains);
  return dataset;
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
 * 按仿真物化窗口（getScheduledWindow）重算静态股道分配：贪心区间着色，
 * 优先车场由快照中的 yard 决定（1–19 高速场 / 20–30 综合场），车场均满时溢出到对侧车场。
 *
 * 只写回股道相关字段（assignedTrack / gateLabel，溢出时含 yard），不改动到发时刻等数据含义。
 * 返回股道发生变化的车次数，便于诊断日志。
 */
export function recomputeTrackAssignments(records: readonly AohTrainRecord[]): number {
  interface ColorItem {
    record: AohTrainRecord;
    spawnMin: number;
    exitEndMin: number;
  }

  const items: ColorItem[] = [];
  for (const record of records) {
    const w = getScheduledWindow(record, 0);
    if (!w) continue;
    items.push({ record, spawnMin: w.spawnMin, exitEndMin: w.exitEndMin });
  }

  // 与离线脚本一致：按上线时刻升序做贪心区间着色
  items.sort(
    (a, b) =>
      a.spawnMin - b.spawnMin || a.record.trainCode.localeCompare(b.record.trainCode),
  );

  const trackEnd = new Array<number>(31).fill(Number.NEGATIVE_INFINITY);
  let changed = 0;

  for (const item of items) {
    const preferredYard = item.record.yard;
    const rangeStart = preferredYard === 'HIGH_SPEED' ? 1 : 20;
    const rangeEnd = preferredYard === 'HIGH_SPEED' ? 19 : 30;

    let chosen = -1;
    for (let tr = rangeStart; tr <= rangeEnd; tr++) {
      if (trackEnd[tr] <= item.spawnMin) {
        chosen = tr;
        break;
      }
    }
    if (chosen === -1) {
      for (let tr = 1; tr <= 30; tr++) {
        if (trackEnd[tr] <= item.spawnMin) {
          chosen = tr;
          break;
        }
      }
    }
    if (chosen === -1) {
      // 30 条股道同时占用时的兜底：复用最早腾空的股道
      let minEnd = Number.POSITIVE_INFINITY;
      for (let tr = 1; tr <= 30; tr++) {
        if (trackEnd[tr] < minEnd) {
          minEnd = trackEnd[tr];
          chosen = tr;
        }
      }
    }

    trackEnd[chosen] = item.exitEndMin;

    const yard = chosen <= 19 ? 'HIGH_SPEED' : 'COMPREHENSIVE';
    if (item.record.assignedTrack !== chosen) {
      item.record.assignedTrack = chosen;
      changed++;
    }
    if (item.record.yard !== yard) {
      item.record.yard = yard;
    }
    item.record.gateLabel = `A${chosen} / B${chosen}`;
  }

  return changed;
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
