import {
  CAR_PITCH_M,
  COUPLER_GAP_M,
  computeCarTransforms,
} from '../render/trainRenderer.ts';
import type {
  ActiveTrain,
  AohTrainRecord,
  BlockSpan,
  DispatchLogEntry,
  RoutePathInfo,
  SampleTrainsDataset,
  SignalState,
} from '../types/railway.ts';
import { clamp, formatMinutesToHHMM, samplePathAtArc } from '../utils/math.ts';
import {
  choosePortalsForTrain,
  getRoutePath,
  PLATFORM_Y_MAX,
  PORTAL_COORDS,
  type PortalId,
} from '../world/topology.ts';
import {
  createInterlockingManager,
  type InterlockingManager,
  type LockedRouteRenderItem,
} from './interlocking.ts';
import {
  getElapsedMinutesInWindow,
  getScheduledWindow,
  getShanghaiTimeOfDaySeconds,
  isMinuteInWindow,
  sortTimetableRecords,
  type ScheduledWindow,
  type SimulationClock,
  type TimePlayMode,
  type TrainScheduleStatus,
} from './timetable.ts';

/** 动车组纵向运动学与联锁常量 */
export const ACCEL_MPS2 = 0.75;
export const DECEL_MPS2 = 0.85;
export const MAINLINE_SPEED_MPS = 22.2; // 80 km/h 进出站正线限速
export const TURNOUT_SPEED_MPS = 12.5;  // 45 km/h 咽喉道岔侧向限速
export const PLATFORM_SPEED_MPS = 7.0;  // 25 km/h 站台股道限速
export const DEPOT_SPEED_MPS = 5.6;     // 20 km/h 动车所存车线限速

const BLOCK_RELEASE_MARGIN_M = 4.0;
const THROAT_REQUEST_LOOKAHEAD_M = 300.0;
const SIGNAL_STOP_MARGIN_M = 15.0;
const SAFE_HEADWAY_M = 80.0;
const MIN_DWELL_SEC = 45;
const MAX_SUBSTEP_SEC = 0.25;
const SECONDS_PER_DAY = 86400;

export interface SimTrainRuntime extends ActiveTrain {
  effectiveTrack: number;
  reroutedFrom?: number;
  approachInfo: RoutePathInfo;
  departInfo: RoutePathInfo;
  needsTurnback: boolean;
  totalLengthMeters: number;
  waitingSignal: boolean;
}

export interface YardOccupancy {
  hsOccupied: number;
  hsTotal: 19;
  compOccupied: number;
  compTotal: 11;
}

interface InternalTrainState {
  runtime: SimTrainRuntime;
  entryBlockIds: string[];
  entryThroatStartArc: number;
  entryRibbonStartArc: number;
  entryRibbonEndArc: number;
  entryRibbonKind: LockedRouteRenderItem['kind'];
  entryLocked: boolean;
  entryRibbonReleased: boolean;
  departBlockIds: string[];
  departRibbonStartArc: number;
  departRibbonEndArc: number;
  departRibbonKind: LockedRouteRenderItem['kind'];
  departLocked: boolean;
  departRibbonReleased: boolean;
  releasedBlocks: Set<string>;
}

interface RoutePlan {
  approachInfo: RoutePathInfo;
  departInfo: RoutePathInfo;
  needsTurnback: boolean;
}

interface LiveEmuOverride {
  emuNos: string[];
  carCount: 8 | 16;
  emuModel: string;
}

interface ScheduleEntry {
  record: AohTrainRecord;
  window: ScheduledWindow | null;
}

const MINUTES_PER_DAY = 1440;

function computeTrainLengthMeters(carCount: 8 | 16): number {
  return carCount * CAR_PITCH_M + (carCount === 16 ? COUPLER_GAP_M : 0);
}

function getBlockSpeedLimitMps(blockId: string): number {
  if (blockId.startsWith('TRACK_')) return PLATFORM_SPEED_MPS;
  if (blockId.startsWith('THROAT_')) return TURNOUT_SPEED_MPS;
  if (blockId.startsWith('DEPOT_STUB_')) return DEPOT_SPEED_MPS;
  return MAINLINE_SPEED_MPS;
}

function getNorthFallbackPortals(trackNumber: number): { inPortal: PortalId; outPortal: PortalId } {
  if (trackNumber <= 10) {
    return { inPortal: 'N_JINGHU_IN', outPortal: 'N_JINGHU_OUT' };
  }
  if (trackNumber <= 19) {
    return { inPortal: 'N_HUNING_IN', outPortal: 'N_HUNING_OUT' };
  }
  return { inPortal: 'N_COMP_IN', outPortal: 'N_COMP_OUT' };
}

/**
 * 构建真实动车所出/入库与立折（Turnback）双段进路：
 * - ORIGINATING（始发）：强制从动车所 DEPOT_OUT_* 出库；若向南发车（沪昆/沪苏湖），则北头入台停靠后立折南端出站。
 * - TERMINATING（终到）：若从南侧进站，则进台清客后立折向南回动车所 DEPOT_IN_*。
 * - THROUGH（经停）：南北贯通单一连续进路，无需折返。
 */
function buildTrainRoutePlan(record: AohTrainRecord, effectiveTrack: number): RoutePlan {
  const isHs = effectiveTrack <= 19;
  const depotOut: PortalId = isHs ? 'DEPOT_OUT_HS' : 'DEPOT_OUT_COMP';
  const depotIn: PortalId = isHs ? 'DEPOT_IN_HS' : 'DEPOT_IN_COMP';
  const northFallback = getNorthFallbackPortals(effectiveTrack);
  const chosen = choosePortalsForTrain(record);

  if (record.role === 'ORIGINATING') {
    if (PORTAL_COORDS[chosen.toPortal].side === 'NORTH') {
      const info = getRoutePath(depotOut, effectiveTrack, chosen.toPortal);
      return { approachInfo: info, departInfo: info, needsTurnback: false };
    }
    const approachInfo = getRoutePath(depotOut, effectiveTrack, northFallback.outPortal);
    const departInfo = getRoutePath(northFallback.inPortal, effectiveTrack, chosen.toPortal);
    return { approachInfo, departInfo, needsTurnback: true };
  }

  if (record.role === 'TERMINATING') {
    if (PORTAL_COORDS[chosen.fromPortal].side === 'NORTH') {
      const info = getRoutePath(chosen.fromPortal, effectiveTrack, depotIn);
      return { approachInfo: info, departInfo: info, needsTurnback: false };
    }
    const approachInfo = getRoutePath(chosen.fromPortal, effectiveTrack, northFallback.outPortal);
    const departInfo = getRoutePath(northFallback.inPortal, effectiveTrack, depotIn);
    return { approachInfo, departInfo, needsTurnback: true };
  }

  const info = getRoutePath(chosen.fromPortal, effectiveTrack, chosen.toPortal);
  return { approachInfo: info, departInfo: info, needsTurnback: false };
}

/**
 * 计算立折换端后新方向车头在 departInfo 上的弧长位置（保证车厢实体像素级零跳变）
 */
function computeTurnbackFrontArc(
  approachInfo: RoutePathInfo,
  approachFrontArc: number,
  departInfo: RoutePathInfo,
  trackNumber: number,
  totalLengthMeters: number,
): number {
  const depTrackSpan = departInfo.blockSpans.find((b) => b.blockId === `TRACK_${trackNumber}`);
  if (!depTrackSpan) {
    return departInfo.stopFrontArc;
  }

  // 原车北端驾驶室坐标 -> 换端后南端驾驶室坐标（y_south_cab = y_north_cab - totalLengthMeters）
  const northCabPos = samplePathAtArc(approachInfo.path, approachFrontArc);
  const southCabY = northCabPos.y - totalLengthMeters;
  const rawArc = depTrackSpan.startArc + (PLATFORM_Y_MAX - southCabY);
  return clamp(
    rawArc,
    depTrackSpan.startArc + totalLengthMeters,
    depTrackSpan.endArc - 10,
  );
}

function extractEntryMeta(
  approachInfo: RoutePathInfo,
  trackNumber: number,
  role: AohTrainRecord['role'],
): {
  entryBlockIds: string[];
  entryThroatStartArc: number;
  entryRibbonStartArc: number;
  entryRibbonEndArc: number;
  entryRibbonKind: LockedRouteRenderItem['kind'];
} {
  const trackIdx = approachInfo.blockSpans.findIndex((b) => b.blockId === `TRACK_${trackNumber}`);
  const limitIdx = trackIdx >= 0 ? trackIdx : approachInfo.blockSpans.length - 1;
  const entrySpans = approachInfo.blockSpans.slice(0, limitIdx + 1);
  const interlockingSpans = entrySpans.filter(
    (s) => s.blockId.startsWith('THROAT_') || s.blockId.startsWith('TRACK_'),
  );
  const firstThroat = interlockingSpans.find((s) => s.blockId.startsWith('THROAT_'));
  const trackSpan = entrySpans[limitIdx];
  const startArc = firstThroat ? firstThroat.startArc : trackSpan.startArc;
  return {
    entryBlockIds: interlockingSpans.map((s) => s.blockId),
    entryThroatStartArc: startArc,
    entryRibbonStartArc: startArc,
    entryRibbonEndArc: trackSpan.endArc,
    entryRibbonKind: role === 'ORIGINATING' ? 'DEPOT' : 'APPROACH',
  };
}

function extractDepartMeta(
  departInfo: RoutePathInfo,
  trackNumber: number,
  role: AohTrainRecord['role'],
): {
  departBlockIds: string[];
  departRibbonStartArc: number;
  departRibbonEndArc: number;
  departRibbonKind: LockedRouteRenderItem['kind'];
} {
  const trackIdx = departInfo.blockSpans.findIndex((b) => b.blockId === `TRACK_${trackNumber}`);
  const afterSpans = trackIdx >= 0 ? departInfo.blockSpans.slice(trackIdx + 1) : [];
  const throatSpans = afterSpans.filter((s) => s.blockId.startsWith('THROAT_'));
  const trackSpan = trackIdx >= 0 ? departInfo.blockSpans[trackIdx] : undefined;
  const firstThroat = throatSpans[0];
  const lastThroat = throatSpans[throatSpans.length - 1];
  return {
    departBlockIds: throatSpans.map((s) => s.blockId),
    departRibbonStartArc: firstThroat ? firstThroat.startArc : (trackSpan?.endArc ?? 0),
    departRibbonEndArc: lastThroat ? lastThroat.endArc : (trackSpan?.endArc ?? 0),
    departRibbonKind: role === 'TERMINATING' ? 'DEPOT' : 'DEPART',
  };
}

/**
 * 基于闭塞进路约束与弧长查找表（LUT）的站场物理调度仿真引擎
 */
export class SimulationEngine {
  readonly clock: SimulationClock;
  private readonly dataset: SampleTrainsDataset;
  private readonly sortedRecords: AohTrainRecord[];
  private readonly recordByCode = new Map<string, AohTrainRecord>();
  private readonly entryByCode = new Map<string, ScheduleEntry>();
  private readonly scheduleEntries: ScheduleEntry[] = [];
  private readonly midnightCrossEntries: ScheduleEntry[] = [];
  private readonly liveDelays = new Map<string, number>();
  private readonly liveEmuOverrides = new Map<string, LiveEmuOverride>();
  private readonly interlocking: InterlockingManager;
  private readonly trains = new Map<string, InternalTrainState>();
  private readonly spawnedCodes = new Set<string>();
  private readonly completedCodes = new Set<string>();
  private readonly lastTrackByCode = new Map<string, number>();
  private readonly lastReroutedByCode = new Map<string, number>();
  private readonly dispatchLogs: DispatchLogEntry[] = [];
  private nextPendingIdx = 0;
  private lastClockDaySec = 0;

  constructor(dataset: SampleTrainsDataset) {
    this.dataset = dataset;
    const clonedRecords = dataset.trains.map((r) => ({ ...r, emuNos: [...r.emuNos] }));
    this.sortedRecords = sortTimetableRecords(clonedRecords);
    for (const record of this.sortedRecords) {
      this.recordByCode.set(record.trainCode, record);
      const entry: ScheduleEntry = {
        record,
        window: getScheduledWindow(record, 0),
      };
      this.entryByCode.set(record.trainCode, entry);
      this.scheduleEntries.push(entry);
    }
    this.refreshScheduleOrder();
    this.interlocking = createInterlockingManager();

    // 默认以北京时间实时同步（LIVE）模式启动，立即物化当前在站/接近/出库列车
    const shanghaiSec = getShanghaiTimeOfDaySeconds();
    this.clock = {
      mode: 'LIVE',
      simSeconds: shanghaiSec,
      speed: 1,
      paused: false,
    };
    this.jumpToSeconds(shanghaiSec);
  }

  private refreshScheduleOrder(): void {
    this.scheduleEntries.sort((a, b) => {
      const sa = a.window?.spawnMin ?? Number.POSITIVE_INFINITY;
      const sb = b.window?.spawnMin ?? Number.POSITIVE_INFINITY;
      if (sa !== sb) return sa - sb;
      return a.record.trainCode.localeCompare(b.record.trainCode);
    });
    this.midnightCrossEntries.length = 0;
    for (const entry of this.scheduleEntries) {
      if (entry.window && entry.window.exitEndMin >= MINUTES_PER_DAY) {
        this.midnightCrossEntries.push(entry);
      }
    }
    this.nextPendingIdx = 0;
  }

  /**
   * 应用实况晚点分钟数：更新排班时间窗；若列车正在站台停靠则顺延停站剩余时间
   */
  applyLiveDelay(trainCode: string, delayMinutes: number): void {
    const clampedDelay = Math.max(0, Math.round(delayMinutes));
    const prevDelay = this.liveDelays.get(trainCode) ?? 0;
    this.liveDelays.set(trainCode, clampedDelay);

    const entry = this.entryByCode.get(trainCode);
    if (entry) {
      entry.window = getScheduledWindow(entry.record, clampedDelay);
      if (clampedDelay !== prevDelay) {
        this.refreshScheduleOrder();
      }

      const currentMin = this.clock.simSeconds / 60;
      if (
        !this.trains.has(trainCode) &&
        !this.spawnedCodes.has(trainCode) &&
        this.completedCodes.has(trainCode) &&
        entry.window &&
        (isMinuteInWindow(currentMin, entry.window.spawnMin, entry.window.exitEndMin) ||
          currentMin < entry.window.spawnMin)
      ) {
        this.completedCodes.delete(trainCode);
      }
    }

    const internal = this.trains.get(trainCode);
    if (internal && internal.runtime.state === 'BOARDING') {
      const rt = internal.runtime;
      const w = entry?.window ?? getScheduledWindow(rt.record, clampedDelay);
      if (w) {
        const currentMin = this.clock.simSeconds / 60;
        const elapsedMin = getElapsedMinutesInWindow(currentMin, w.spawnMin);
        const departOffset = w.departMin - w.spawnMin;
        const minHold = rt.record.role === 'TERMINATING' ? 60 : MIN_DWELL_SEC;
        const rawRemainingSec = (departOffset - elapsedMin) * 60;
        if (clampedDelay > prevDelay) {
          rt.dwellRemainingSec = Math.max(rt.dwellRemainingSec, rawRemainingSec);
        } else if (clampedDelay < prevDelay) {
          rt.dwellRemainingSec = Math.max(minHold, rawRemainingSec);
        }
      }
    }
  }

  /**
   * 应用实时动车组车组号与编组长度（8节/16节重联），若在途则立即重算车长与车厢位姿
   */
  applyLiveEmu(
    trainCode: string,
    emuNos: string[],
    carCount: 8 | 16,
    emuModel: string,
  ): void {
    const nextEmuNos = [...emuNos];
    this.liveEmuOverrides.set(trainCode, {
      emuNos: nextEmuNos,
      carCount,
      emuModel,
    });

    const record = this.recordByCode.get(trainCode);
    if (record) {
      record.emuNos = [...nextEmuNos];
      record.carCount = carCount;
      record.emuModel = emuModel;
      record.emuSource = 'rail.re';
    }

    const internal = this.trains.get(trainCode);
    if (internal) {
      const rt = internal.runtime;
      rt.record.emuNos = [...nextEmuNos];
      rt.record.carCount = carCount;
      rt.record.emuModel = emuModel;
      rt.record.emuSource = 'rail.re';
      rt.totalLengthMeters = computeTrainLengthMeters(carCount);
      rt.carTransforms = computeCarTransforms(
        rt.currentPath,
        rt.frontArcMeters,
        carCount,
      );
    }
  }

  getDataset(): SampleTrainsDataset {
    return this.dataset;
  }

  getClock(): SimulationClock {
    return { ...this.clock };
  }

  setMode(mode: TimePlayMode): void {
    this.clock.mode = mode;
    if (mode === 'LIVE') {
      const shanghaiSec = getShanghaiTimeOfDaySeconds();
      this.jumpToSeconds(shanghaiSec);
    }
  }

  setSpeed(speed: number): void {
    this.clock.speed = clamp(speed, 0.5, 60);
  }

  setPaused(paused: boolean): void {
    this.clock.paused = paused;
  }

  /**
   * 跳转到当日指定分钟数（切换为 SIM 模式）：清空现役状态并立即物化该时刻处于库线、咽喉与站台的所有列车
   */
  jumpToMinutes(minutes: number): void {
    this.clock.mode = 'SIM';
    const wrappedMin = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    this.jumpToSeconds(wrappedMin * 60);
  }

  private jumpToSeconds(targetSeconds: number): void {
    const wrappedSec = ((targetSeconds % SECONDS_PER_DAY) + SECONDS_PER_DAY) % SECONDS_PER_DAY;
    this.clock.simSeconds = wrappedSec;
    this.lastClockDaySec = wrappedSec;

    this.trains.clear();
    this.interlocking.reset();
    this.spawnedCodes.clear();
    this.completedCodes.clear();
    this.dispatchLogs.length = 0;
    this.nextPendingIdx = 0;

    const targetMin = wrappedSec / 60;

    const boardingCandidates: Array<{ record: AohTrainRecord; window: ScheduledWindow }> = [];
    const departingCandidates: Array<{ record: AohTrainRecord; window: ScheduledWindow }> = [];
    const approachingCandidates: Array<{ record: AohTrainRecord; window: ScheduledWindow }> = [];

    for (const entry of this.scheduleEntries) {
      const w = entry.window;
      if (!w) continue;
      if (!isMinuteInWindow(targetMin, w.spawnMin, w.exitEndMin)) {
        if (targetMin >= w.exitEndMin) {
          this.completedCodes.add(entry.record.trainCode);
        }
        continue;
      }

      const elapsedMin = getElapsedMinutesInWindow(targetMin, w.spawnMin);
      const arriveOffset = w.arriveMin - w.spawnMin;
      const departOffset = w.departMin - w.spawnMin;

      if (elapsedMin >= arriveOffset && elapsedMin < departOffset) {
        boardingCandidates.push({ record: entry.record, window: w });
      } else if (elapsedMin >= departOffset) {
        departingCandidates.push({ record: entry.record, window: w });
      } else {
        approachingCandidates.push({ record: entry.record, window: w });
      }
    }

    // 先物化站台停靠列车，再物化出站列车与进站接近列车，保证股道分配与咽喉互斥完全自洽
    for (const item of boardingCandidates) {
      this.materializeTrainAt(item.record, item.window, targetMin, 'BOARDING');
    }
    for (const item of departingCandidates) {
      this.materializeTrainAt(item.record, item.window, targetMin, 'DEPARTING');
    }
    for (const item of approachingCandidates) {
      this.materializeTrainAt(item.record, item.window, targetMin, 'APPROACHING');
    }
  }

  private materializeTrainAt(
    record: AohTrainRecord,
    w: ScheduledWindow,
    targetMin: number,
    phase: 'APPROACHING' | 'BOARDING' | 'DEPARTING',
  ): void {
    const activeList = this.getActiveTrains();
    const alloc = this.interlocking.allocateTrackForTrain(
      record.assignedTrack,
      record.yard,
      activeList,
      record.trainCode,
    );
    const plan = buildTrainRoutePlan(record, alloc.track);
    const internal = this.createInternalTrain(record, alloc.track, alloc.reroutedFrom, plan);
    const elapsedMin = getElapsedMinutesInWindow(targetMin, w.spawnMin);
    const arriveOffset = w.arriveMin - w.spawnMin;
    const departOffset = w.departMin - w.spawnMin;
    const exitOffset = w.exitEndMin - w.spawnMin;

    const rt = internal.runtime;
    const trackBlockId = `TRACK_${alloc.track}`;

    if (phase === 'BOARDING') {
      this.interlocking.reserveRoute(
        [trackBlockId],
        record.trainCode,
        'APPROACH',
        plan.approachInfo.path,
        0,
        0,
      );
      internal.entryLocked = true;
      internal.entryRibbonReleased = true;
      rt.state = 'BOARDING';
      rt.currentPath = plan.approachInfo.path;
      rt.frontArcMeters = plan.approachInfo.stopFrontArc;
      rt.speedMps = 0;
      rt.targetSpeedMps = 0;
      rt.dwellRemainingSec = Math.max(MIN_DWELL_SEC, (departOffset - elapsedMin) * 60);
    } else if (phase === 'DEPARTING') {
      const departRatio = clamp(
        (elapsedMin - departOffset) / Math.max(0.5, exitOffset - departOffset),
        0.05,
        0.92,
      );

      if (plan.needsTurnback) {
        rt.currentPath = plan.departInfo.path;
        rt.frontArcMeters = computeTurnbackFrontArc(
          plan.approachInfo,
          plan.approachInfo.stopFrontArc,
          plan.departInfo,
          alloc.track,
          rt.totalLengthMeters,
        );
      } else {
        rt.currentPath = plan.departInfo.path;
        rt.frontArcMeters = plan.approachInfo.stopFrontArc;
      }

      const startArc = rt.frontArcMeters;
      const desiredArc = Math.min(
        plan.departInfo.path.totalLength - 20,
        startArc + departRatio * (plan.departInfo.path.totalLength - startArc),
      );
      const sTail = desiredArc - rt.totalLengthMeters;

      const depTrackIdx = Math.max(
        0,
        plan.departInfo.blockSpans.findIndex((b) => b.blockId === trackBlockId),
      );
      const activeDepartSpans = plan.departInfo.blockSpans.slice(depTrackIdx);

      // 计算期望位置仍需占据的区段（仅从站台股道至出站咽喉，不含立折虚拟北端进路）
      const neededBlocks = activeDepartSpans
        .filter((sp) => {
          const isLockable = sp.blockId.startsWith('THROAT_') || sp.blockId === trackBlockId;
          if (!isLockable) return false;
          return sp.endArc + BLOCK_RELEASE_MARGIN_M >= sTail && sp.startArc <= desiredArc + 80;
        })
        .map((sp) => sp.blockId);

      if (
        this.interlocking.canReserveRoute(neededBlocks, record.trainCode) &&
        this.isExitClearForMaterialize(plan.departInfo.portalOut, desiredArc, rt.totalLengthMeters, plan.departInfo.path.totalLength)
      ) {
        this.interlocking.reserveRoute(
          neededBlocks,
          record.trainCode,
          internal.departRibbonKind,
          plan.departInfo.path,
          internal.departRibbonStartArc,
          internal.departRibbonEndArc,
        );
        internal.entryLocked = true;
        internal.entryRibbonReleased = true;
        internal.departLocked = true;
        rt.state = record.role === 'TERMINATING' ? 'DEPOT_INBOUND' : 'DEPARTING';
        rt.frontArcMeters = desiredArc;
        rt.speedMps = this.getSpanSpeedLimitAt(activeDepartSpans, desiredArc);
        rt.targetSpeedMps = rt.speedMps;
        rt.dwellRemainingSec = 0;

        // 标记车尾已出清的区段
        for (const sp of activeDepartSpans) {
          if (sTail > sp.endArc + BLOCK_RELEASE_MARGIN_M) {
            internal.releasedBlocks.add(sp.blockId);
          }
        }
        const allDepartThroatCleared = internal.departBlockIds.every((b) =>
          internal.releasedBlocks.has(b),
        );
        if (allDepartThroatCleared) {
          this.interlocking.releaseRibbon(record.trainCode, internal.departRibbonKind);
          internal.departRibbonReleased = true;
        }
      } else {
        // 若咽喉已被其他发车列车占用，先在站台内等待出站信号开放
        this.interlocking.reserveRoute(
          [trackBlockId],
          record.trainCode,
          'APPROACH',
          plan.approachInfo.path,
          0,
          0,
        );
        internal.entryLocked = true;
        internal.entryRibbonReleased = true;
        rt.state = 'BOARDING';
        rt.currentPath = plan.approachInfo.path;
        rt.frontArcMeters = plan.approachInfo.stopFrontArc;
        rt.speedMps = 0;
        rt.targetSpeedMps = 0;
        rt.dwellRemainingSec = 0;
        rt.waitingSignal = true;
      }
    } else {
      // APPROACHING / DEPOT_OUTBOUND
      const appRatio = clamp(elapsedMin / Math.max(0.5, arriveOffset), 0.05, 0.9);
      let desiredArc = Math.min(
        plan.approachInfo.stopFrontArc - 15,
        Math.max(25, appRatio * plan.approachInfo.stopFrontArc),
      );

      // 避免与同入口前车追尾
      const headwayCap = this.getMaterializeHeadwayCap(
        plan.approachInfo.portalIn,
        desiredArc,
      );
      desiredArc = Math.min(desiredArc, headwayCap);

      const needEntryLock = desiredArc >= internal.entryThroatStartArc - THROAT_REQUEST_LOOKAHEAD_M;
      if (needEntryLock) {
        const sTail = desiredArc - rt.totalLengthMeters;
        const remainingEntryBlocks = plan.approachInfo.blockSpans
          .filter(
            (sp) =>
              internal.entryBlockIds.includes(sp.blockId) &&
              sp.endArc + BLOCK_RELEASE_MARGIN_M >= sTail,
          )
          .map((sp) => sp.blockId);

        if (this.interlocking.canReserveRoute(remainingEntryBlocks, record.trainCode)) {
          this.interlocking.reserveRoute(
            remainingEntryBlocks,
            record.trainCode,
            internal.entryRibbonKind,
            plan.approachInfo.path,
            internal.entryRibbonStartArc,
            internal.entryRibbonEndArc,
          );
          internal.entryLocked = true;
          for (const sp of plan.approachInfo.blockSpans) {
            if (
              internal.entryBlockIds.includes(sp.blockId) &&
              sTail > sp.endArc + BLOCK_RELEASE_MARGIN_M
            ) {
              internal.releasedBlocks.add(sp.blockId);
            }
          }
          if (remainingEntryBlocks.length === 1 && remainingEntryBlocks[0] === trackBlockId) {
            this.interlocking.releaseRibbon(record.trainCode, internal.entryRibbonKind);
            internal.entryRibbonReleased = true;
          }
        } else {
          // 咽喉忙，停在进站信号机外方等候
          desiredArc = Math.min(desiredArc, Math.max(15, internal.entryThroatStartArc - SIGNAL_STOP_MARGIN_M));
          rt.waitingSignal = true;
        }
      }

      rt.frontArcMeters = desiredArc;
      rt.state =
        record.role === 'ORIGINATING' && desiredArc < internal.entryThroatStartArc + 380
          ? 'DEPOT_OUTBOUND'
          : 'APPROACHING';
      rt.speedMps = rt.waitingSignal
        ? 0
        : this.getSpanSpeedLimitAt(plan.approachInfo.blockSpans, desiredArc) * 0.75;
      rt.targetSpeedMps = rt.speedMps;
    }

    rt.carTransforms = computeCarTransforms(rt.currentPath, rt.frontArcMeters, rt.record.carCount);
    this.trains.set(record.trainCode, internal);
    this.spawnedCodes.add(record.trainCode);
    this.lastTrackByCode.set(record.trainCode, alloc.track);
    if (alloc.reroutedFrom !== undefined) {
      this.lastReroutedByCode.set(record.trainCode, alloc.reroutedFrom);
      this.pushLog(
        targetMin,
        record.trainCode,
        `股道改道: 原 ${alloc.reroutedFrom}道占用 -> 动态分配 ${alloc.track}道`,
        'reroute',
      );
    }
  }

  private getMaterializeHeadwayCap(portalIn: string, desiredArc: number): number {
    let cap = desiredArc;
    for (const other of this.trains.values()) {
      const ort = other.runtime;
      if (ort.state !== 'APPROACHING' && ort.state !== 'DEPOT_OUTBOUND') continue;
      if (ort.approachInfo.portalIn !== portalIn) continue;
      if (ort.frontArcMeters >= desiredArc - 20) {
        const otherTail = ort.frontArcMeters - ort.totalLengthMeters;
        cap = Math.min(cap, Math.max(15, otherTail - SAFE_HEADWAY_M));
      }
    }
    return cap;
  }

  private isExitClearForMaterialize(
    portalOut: string,
    desiredArc: number,
    totalLength: number,
    pathTotalLength: number,
  ): boolean {
    const distToEnd = pathTotalLength - desiredArc;
    for (const other of this.trains.values()) {
      const ort = other.runtime;
      if (ort.state !== 'DEPARTING' && ort.state !== 'DEPOT_INBOUND') continue;
      if (ort.departInfo.portalOut !== portalOut) continue;
      const otherDistToEnd = ort.departInfo.path.totalLength - ort.frontArcMeters;
      const otherTailDistToEnd = otherDistToEnd + ort.totalLengthMeters;
      if (Math.abs(distToEnd - otherDistToEnd) < SAFE_HEADWAY_M + totalLength) {
        if (otherTailDistToEnd > distToEnd - SAFE_HEADWAY_M) {
          return false;
        }
      }
    }
    return true;
  }

  private createInternalTrain(
    record: AohTrainRecord,
    effectiveTrack: number,
    reroutedFrom: number | undefined,
    plan: RoutePlan,
  ): InternalTrainState {
    const override = this.liveEmuOverrides.get(record.trainCode);
    const effectiveRecord: AohTrainRecord = override
      ? {
          ...record,
          emuNos: [...override.emuNos],
          carCount: override.carCount,
          emuModel: override.emuModel,
          emuSource: 'rail.re',
        }
      : record;
    const totalLengthMeters = computeTrainLengthMeters(effectiveRecord.carCount);
    const entryMeta = extractEntryMeta(plan.approachInfo, effectiveTrack, effectiveRecord.role);
    const departMeta = extractDepartMeta(plan.departInfo, effectiveTrack, effectiveRecord.role);
    const initialState = effectiveRecord.role === 'ORIGINATING' ? 'DEPOT_OUTBOUND' : 'APPROACHING';

    const runtime: SimTrainRuntime = {
      trainCode: effectiveRecord.trainCode,
      record: effectiveRecord,
      state: initialState,
      currentPath: plan.approachInfo.path,
      frontArcMeters: 10,
      speedMps: 0,
      targetSpeedMps: 0,
      dwellRemainingSec: 0,
      carTransforms: [],
      effectiveTrack,
      reroutedFrom,
      approachInfo: plan.approachInfo,
      departInfo: plan.departInfo,
      needsTurnback: plan.needsTurnback,
      totalLengthMeters,
      waitingSignal: false,
    };

    return {
      runtime,
      entryBlockIds: entryMeta.entryBlockIds,
      entryThroatStartArc: entryMeta.entryThroatStartArc,
      entryRibbonStartArc: entryMeta.entryRibbonStartArc,
      entryRibbonEndArc: entryMeta.entryRibbonEndArc,
      entryRibbonKind: entryMeta.entryRibbonKind,
      entryLocked: false,
      entryRibbonReleased: false,
      departBlockIds: departMeta.departBlockIds,
      departRibbonStartArc: departMeta.departRibbonStartArc,
      departRibbonEndArc: departMeta.departRibbonEndArc,
      departRibbonKind: departMeta.departRibbonKind,
      departLocked: false,
      departRibbonReleased: false,
      releasedBlocks: new Set<string>(),
    };
  }

  /**
   * 推进仿真步长：限制单帧最大实时步长 <= 0.1s，并在高倍速（>=15×）下自动子步细分防越标
   */
  step(dtRealSec: number): void {
    const clampedDt = clamp(dtRealSec, 0, 0.1);
    if (this.clock.paused || clampedDt <= 0) {
      return;
    }

    if (this.clock.mode === 'LIVE') {
      const shanghaiSec = getShanghaiTimeOfDaySeconds();
      let drift = shanghaiSec - this.clock.simSeconds;
      if (drift < -SECONDS_PER_DAY / 2) drift += SECONDS_PER_DAY;
      if (drift > SECONDS_PER_DAY / 2) drift -= SECONDS_PER_DAY;
      if (Math.abs(drift) > 30) {
        this.jumpToSeconds(shanghaiSec);
        return;
      }
      this.stepSub(clampedDt);
      this.clock.simSeconds = shanghaiSec;
      return;
    }

    const totalSimDt = clampedDt * this.clock.speed;
    // 当 speed >= 15 或总仿真步长较大时，按 <= 0.25s 细分推进，确保不跳过闭塞检查或越过停车标
    const subSteps =
      this.clock.speed >= 15 || totalSimDt > MAX_SUBSTEP_SEC
        ? Math.max(1, Math.ceil(totalSimDt / MAX_SUBSTEP_SEC))
        : 1;
    const subDt = totalSimDt / subSteps;

    for (let i = 0; i < subSteps; i++) {
      this.stepSub(subDt);
    }
  }

  private stepSub(dtSimSec: number): void {
    this.clock.simSeconds += dtSimSec;
    if (this.clock.simSeconds >= SECONDS_PER_DAY) {
      this.clock.simSeconds -= SECONDS_PER_DAY;
      // 跨零点新一日周期：重置已出行记录，保留当前正在跨午夜运行的在途列车
      this.spawnedCodes.clear();
      this.completedCodes.clear();
      this.nextPendingIdx = 0;
      for (const code of this.trains.keys()) {
        this.spawnedCodes.add(code);
      }
    }
    this.lastClockDaySec = this.clock.simSeconds;

    const currentMin = this.clock.simSeconds / 60;
    this.spawnDueTrains(currentMin);

    const completedNow: string[] = [];
    for (const internal of this.trains.values()) {
      this.stepSingleTrain(internal, dtSimSec, currentMin);
      if (internal.runtime.state === 'COMPLETED') {
        completedNow.push(internal.runtime.trainCode);
      }
    }

    for (const code of completedNow) {
      this.interlocking.releaseAllForTrain(code);
      this.trains.delete(code);
      this.completedCodes.add(code);
    }
  }

  private spawnDueTrains(currentMin: number): void {
    const activeListRef: { list: SimTrainRuntime[] | null } = { list: null };

    for (const entry of this.midnightCrossEntries) {
      this.trySpawnEntry(entry, currentMin, activeListRef);
    }

    for (let i = this.nextPendingIdx; i < this.scheduleEntries.length; i++) {
      const entry = this.scheduleEntries[i];
      const code = entry.record.trainCode;
      const done = this.spawnedCodes.has(code) || this.completedCodes.has(code);
      if (done) {
        if (i === this.nextPendingIdx) {
          this.nextPendingIdx = i + 1;
        }
        continue;
      }
      const w = entry.window;
      if (!w) {
        if (i === this.nextPendingIdx) {
          this.nextPendingIdx = i + 1;
        }
        continue;
      }
      if (w.spawnMin > currentMin) {
        break;
      }
      this.trySpawnEntry(entry, currentMin, activeListRef);
    }
  }

  private trySpawnEntry(
    entry: ScheduleEntry,
    currentMin: number,
    activeListRef: { list: SimTrainRuntime[] | null },
  ): void {
    const { record, window: w } = entry;
    if (!w) return;
    if (this.spawnedCodes.has(record.trainCode) || this.completedCodes.has(record.trainCode)) {
      return;
    }
    if (!isMinuteInWindow(currentMin, w.spawnMin, w.exitEndMin)) {
      return;
    }

    if (!activeListRef.list) {
      activeListRef.list = this.getActiveTrains();
    }
    const alloc = this.interlocking.allocateTrackForTrain(
      record.assignedTrack,
      record.yard,
      activeListRef.list,
      record.trainCode,
    );
    const plan = buildTrainRoutePlan(record, alloc.track);

    // 检查同一入口股道/道口是否已有前车尚未离开出生点，避免车厢出生重叠
    if (!this.isSpawnPortalClear(plan.approachInfo.portalIn, record.role === 'ORIGINATING')) {
      return;
    }

    const internal = this.createInternalTrain(record, alloc.track, alloc.reroutedFrom, plan);
    const rt = internal.runtime;
    if (record.role === 'ORIGINATING') {
      rt.frontArcMeters = Math.min(
        Math.max(40, rt.totalLengthMeters * 0.55),
        internal.entryThroatStartArc - 30,
      );
      rt.speedMps = DEPOT_SPEED_MPS;
    } else {
      rt.frontArcMeters = 10;
      rt.speedMps = MAINLINE_SPEED_MPS * 0.85;
    }
    rt.targetSpeedMps = rt.speedMps;
    rt.carTransforms = computeCarTransforms(rt.currentPath, rt.frontArcMeters, rt.record.carCount);

    this.trains.set(record.trainCode, internal);
    activeListRef.list.push(rt);
    this.spawnedCodes.add(record.trainCode);
    this.lastTrackByCode.set(record.trainCode, alloc.track);

    if (alloc.reroutedFrom !== undefined) {
      this.lastReroutedByCode.set(record.trainCode, alloc.reroutedFrom);
      this.pushLog(
        currentMin,
        record.trainCode,
        `股道改道: 原 ${alloc.reroutedFrom}道占用 -> 动态分配 ${alloc.track}道`,
        'reroute',
      );
    } else {
      this.pushLog(
        currentMin,
        record.trainCode,
        `${record.role === 'ORIGINATING' ? '动车所出库' : '正线接近'}，目标 ${alloc.track}道`,
        'info',
      );
    }
  }

  private isSpawnPortalClear(portalIn: string, isDepot: boolean): boolean {
    const requiredClearTail = isDepot ? 120 : 60;
    for (const other of this.trains.values()) {
      const ort = other.runtime;
      if (ort.state !== 'APPROACHING' && ort.state !== 'DEPOT_OUTBOUND') continue;
      if (ort.approachInfo.portalIn !== portalIn) continue;
      const otherTail = ort.frontArcMeters - ort.totalLengthMeters;
      if (otherTail < requiredClearTail) {
        return false;
      }
    }
    return true;
  }

  private stepSingleTrain(
    internal: InternalTrainState,
    dt: number,
    currentMin: number,
  ): void {
    const rt = internal.runtime;
    const trackBlockId = `TRACK_${rt.effectiveTrack}`;

    if (rt.state === 'DEPOT_OUTBOUND' || rt.state === 'APPROACHING') {
      const appInfo = rt.approachInfo;

      // 1. 接近咽喉前 300m 申请锁闭进站进路（咽喉区段 + 站台股道）
      if (!internal.entryLocked && rt.frontArcMeters >= internal.entryThroatStartArc - THROAT_REQUEST_LOOKAHEAD_M) {
        const reserved = this.interlocking.reserveRoute(
          internal.entryBlockIds,
          rt.trainCode,
          internal.entryRibbonKind,
          appInfo.path,
          internal.entryRibbonStartArc,
          internal.entryRibbonEndArc,
        );
        if (reserved) {
          internal.entryLocked = true;
          rt.waitingSignal = false;
        } else {
          rt.waitingSignal = true;
        }
      }

      // 2. 从动车所牵出线进入南咽喉道岔后，状态切换为 APPROACHING
      if (rt.state === 'DEPOT_OUTBOUND' && rt.frontArcMeters >= internal.entryThroatStartArc + 380) {
        rt.state = 'APPROACHING';
      }

      // 3. 车尾完全出清咽喉各闭塞区段后，及时释放咽喉区段供后续列车使用
      const sTail = rt.frontArcMeters - rt.totalLengthMeters;
      if (internal.entryLocked) {
        for (const span of appInfo.blockSpans) {
          if (span.blockId === trackBlockId) continue;
          if (!internal.entryBlockIds.includes(span.blockId)) continue;
          if (!internal.releasedBlocks.has(span.blockId) && sTail > span.endArc + BLOCK_RELEASE_MARGIN_M) {
            this.interlocking.releaseBlock(span.blockId, rt.trainCode);
            internal.releasedBlocks.add(span.blockId);
          }
        }
        if (!internal.entryRibbonReleased) {
          const allThroatCleared = internal.entryBlockIds
            .filter((b) => b !== trackBlockId)
            .every((b) => internal.releasedBlocks.has(b));
          if (allThroatCleared) {
            this.interlocking.releaseRibbon(rt.trainCode, internal.entryRibbonKind);
            internal.entryRibbonReleased = true;
          }
        }
      }

      // 4. 计算前方限速与停靠约束（进站红灯外方停车点 / 同向跟车安全距 / 站台停靠标）
      let hardStopArc = appInfo.stopFrontArc;
      if (!internal.entryLocked) {
        hardStopArc = Math.min(hardStopArc, Math.max(10, internal.entryThroatStartArc - SIGNAL_STOP_MARGIN_M));
      }
      const headwayArc = this.computeApproachHeadwayStopArc(rt);
      if (headwayArc !== null) {
        hardStopArc = Math.min(hardStopArc, headwayArc);
      }

      this.integrateKinematics(rt, appInfo.blockSpans, hardStopArc, dt);

      // 5. 停稳在站台停靠标后转入 BOARDING
      if (rt.frontArcMeters >= appInfo.stopFrontArc - 0.5 && rt.speedMps <= 0.15) {
        rt.frontArcMeters = appInfo.stopFrontArc;
        rt.speedMps = 0;
        rt.targetSpeedMps = 0;
        rt.waitingSignal = false;
        rt.state = 'BOARDING';

        // 兜底释放所有已出清的入口咽喉区段
        for (const span of appInfo.blockSpans) {
          if (span.blockId === trackBlockId) continue;
          if (internal.entryBlockIds.includes(span.blockId) && !internal.releasedBlocks.has(span.blockId)) {
            this.interlocking.releaseBlock(span.blockId, rt.trainCode);
            internal.releasedBlocks.add(span.blockId);
          }
        }
        if (!internal.entryRibbonReleased) {
          this.interlocking.releaseRibbon(rt.trainCode, internal.entryRibbonKind);
          internal.entryRibbonReleased = true;
        }

        const delay = this.liveDelays.get(rt.trainCode) ?? 0;
        const w = this.entryByCode.get(rt.trainCode)?.window ?? getScheduledWindow(rt.record, delay);
        const minHold = rt.record.role === 'TERMINATING' ? 60 : MIN_DWELL_SEC;
        if (w) {
          const elapsedMin = getElapsedMinutesInWindow(currentMin, w.spawnMin);
          const departOffset = w.departMin - w.spawnMin;
          const remainingMin = departOffset - elapsedMin;
          rt.dwellRemainingSec = Math.max(minHold, remainingMin * 60);
        } else {
          rt.dwellRemainingSec = minHold;
        }
      }

      rt.carTransforms = computeCarTransforms(rt.currentPath, rt.frontArcMeters, rt.record.carCount);
      return;
    }

    if (rt.state === 'BOARDING') {
      rt.speedMps = 0;
      rt.targetSpeedMps = 0;
      rt.dwellRemainingSec = Math.max(0, rt.dwellRemainingSec - dt);

      if (rt.dwellRemainingSec <= 0) {
        const reserved = this.interlocking.reserveRoute(
          internal.departBlockIds,
          rt.trainCode,
          internal.departRibbonKind,
          rt.departInfo.path,
          internal.departRibbonStartArc,
          internal.departRibbonEndArc,
        );

        if (!reserved) {
          rt.waitingSignal = true;
          return;
        }

        rt.waitingSignal = false;
        internal.departLocked = true;
        // 立折后可能经过同名南咽喉区段，重置已释放记录以重新追踪发车出清
        internal.releasedBlocks.clear();

        if (rt.needsTurnback) {
          const flippedArc = computeTurnbackFrontArc(
            rt.approachInfo,
            rt.frontArcMeters,
            rt.departInfo,
            rt.effectiveTrack,
            rt.totalLengthMeters,
          );
          rt.currentPath = rt.departInfo.path;
          rt.frontArcMeters = flippedArc;
        } else {
          rt.currentPath = rt.departInfo.path;
        }

        rt.state = rt.record.role === 'TERMINATING' ? 'DEPOT_INBOUND' : 'DEPARTING';
        rt.carTransforms = computeCarTransforms(rt.currentPath, rt.frontArcMeters, rt.record.carCount);
        this.pushLog(
          currentMin,
          rt.trainCode,
          `${rt.effectiveTrack}道出站信号开放，${rt.record.role === 'TERMINATING' ? '回动车所入库' : '发车出站'}`,
          'info',
        );
      }
      return;
    }

    if (rt.state === 'DEPARTING' || rt.state === 'DEPOT_INBOUND') {
      const depInfo = rt.departInfo;
      const depTrackIdx = Math.max(
        0,
        depInfo.blockSpans.findIndex((b) => b.blockId === trackBlockId),
      );
      const activeDepartSpans = depInfo.blockSpans.slice(depTrackIdx);
      const sTail = rt.frontArcMeters - rt.totalLengthMeters;

      // 车尾出清站台股道及出站咽喉后逐段解锁
      for (const span of activeDepartSpans) {
        const isTrackOrThroat = span.blockId === trackBlockId || span.blockId.startsWith('THROAT_');
        if (!isTrackOrThroat) continue;
        if (!internal.releasedBlocks.has(span.blockId) && sTail > span.endArc + BLOCK_RELEASE_MARGIN_M) {
          this.interlocking.releaseBlock(span.blockId, rt.trainCode);
          internal.releasedBlocks.add(span.blockId);
        }
      }
      if (!internal.departRibbonReleased) {
        const allThroatCleared = internal.departBlockIds.every((b) =>
          internal.releasedBlocks.has(b),
        );
        if (allThroatCleared) {
          this.interlocking.releaseRibbon(rt.trainCode, internal.departRibbonKind);
          internal.departRibbonReleased = true;
        }
      }

      let hardStopArc: number | null = depInfo.path.totalLength;
      const exitHeadway = this.computeDepartHeadwayStopArc(rt);
      if (exitHeadway !== null) {
        hardStopArc = Math.min(hardStopArc, exitHeadway);
      }

      this.integrateKinematics(rt, activeDepartSpans, hardStopArc, dt);
      rt.carTransforms = computeCarTransforms(rt.currentPath, rt.frontArcMeters, rt.record.carCount);

      if (rt.frontArcMeters >= depInfo.path.totalLength - 1.0) {
        rt.state = 'COMPLETED';
      }
    }
  }

  private computeApproachHeadwayStopArc(rt: SimTrainRuntime): number | null {
    let stopArc: number | null = null;
    for (const other of this.trains.values()) {
      const ort = other.runtime;
      if (ort.trainCode === rt.trainCode) continue;
      if (ort.state !== 'APPROACHING' && ort.state !== 'DEPOT_OUTBOUND') continue;
      if (ort.approachInfo.portalIn !== rt.approachInfo.portalIn) continue;
      if (ort.frontArcMeters > rt.frontArcMeters) {
        const candidate = Math.max(0, ort.frontArcMeters - ort.totalLengthMeters - SAFE_HEADWAY_M);
        stopArc = stopArc === null ? candidate : Math.min(stopArc, candidate);
      }
    }
    return stopArc;
  }

  private computeDepartHeadwayStopArc(rt: SimTrainRuntime): number | null {
    let stopArc: number | null = null;
    const myDistToEnd = rt.departInfo.path.totalLength - rt.frontArcMeters;

    for (const other of this.trains.values()) {
      const ort = other.runtime;
      if (ort.trainCode === rt.trainCode) continue;
      if (ort.state !== 'DEPARTING' && ort.state !== 'DEPOT_INBOUND') continue;
      if (ort.departInfo.portalOut !== rt.departInfo.portalOut) continue;

      const otherDistToEnd = ort.departInfo.path.totalLength - ort.frontArcMeters;
      if (otherDistToEnd < myDistToEnd) {
        const otherTailDistToEnd = otherDistToEnd + ort.totalLengthMeters;
        const candidate = Math.max(
          rt.frontArcMeters,
          rt.departInfo.path.totalLength - otherTailDistToEnd - SAFE_HEADWAY_M,
        );
        stopArc = stopArc === null ? candidate : Math.min(stopArc, candidate);
      }
    }
    return stopArc;
  }

  private getSpanSpeedLimitAt(spans: readonly BlockSpan[], arc: number): number {
    for (const sp of spans) {
      if (arc >= sp.startArc && arc <= sp.endArc) {
        return getBlockSpeedLimitMps(sp.blockId);
      }
    }
    return MAINLINE_SPEED_MPS;
  }

  /**
   * 依据当前区段限速、前方低速区段制动距离 v^2/(2*DECEL) 与停车目标，平滑积分速度与弧长
   */
  private integrateKinematics(
    rt: SimTrainRuntime,
    spans: readonly BlockSpan[],
    hardStopArc: number | null,
    dt: number,
  ): void {
    let targetSpeed = this.getSpanSpeedLimitAt(spans, rt.frontArcMeters);

    for (const sp of spans) {
      if (sp.startArc <= rt.frontArcMeters) continue;
      const limit = getBlockSpeedLimitMps(sp.blockId);
      if (limit < targetSpeed) {
        const dist = sp.startArc - rt.frontArcMeters;
        const brakeLimit = Math.sqrt(limit * limit + 2 * DECEL_MPS2 * dist);
        targetSpeed = Math.min(targetSpeed, brakeLimit);
      }
    }

    if (hardStopArc !== null) {
      const distToStop = Math.max(0, hardStopArc - rt.frontArcMeters);
      const stopBrakeLimit = Math.sqrt(2 * DECEL_MPS2 * distToStop);
      targetSpeed = Math.min(targetSpeed, stopBrakeLimit);
    }

    rt.targetSpeedMps = targetSpeed;

    if (rt.speedMps < targetSpeed) {
      rt.speedMps = Math.min(targetSpeed, rt.speedMps + ACCEL_MPS2 * dt);
    } else if (rt.speedMps > targetSpeed) {
      rt.speedMps = Math.max(targetSpeed, rt.speedMps - DECEL_MPS2 * dt);
    }

    const nextArc = rt.frontArcMeters + rt.speedMps * dt;
    if (hardStopArc !== null && nextArc >= hardStopArc) {
      rt.frontArcMeters = hardStopArc;
      rt.speedMps = 0;
    } else {
      rt.frontArcMeters = Math.min(rt.currentPath.totalLength, nextArc);
    }
  }

  private pushLog(
    minuteOfDay: number,
    trainCode: string,
    message: string,
    level: DispatchLogEntry['level'],
  ): void {
    this.dispatchLogs.unshift({
      timeLabel: formatMinutesToHHMM(minuteOfDay),
      trainCode,
      message,
      level,
    });
    if (this.dispatchLogs.length > 80) {
      this.dispatchLogs.length = 80;
    }
  }

  getActiveTrains(): SimTrainRuntime[] {
    return Array.from(this.trains.values()).map((item) => item.runtime);
  }

  getSignals(): SignalState[] {
    return this.interlocking.computeSignals(this.getActiveTrains());
  }

  getLockedRoutes(): LockedRouteRenderItem[] {
    return this.interlocking.getLockedRoutes();
  }

  getAllTrainStatuses(): TrainScheduleStatus[] {
    return this.sortedRecords.map((record) => {
      const delayMinutes = this.liveDelays.get(record.trainCode) ?? 0;
      const active = this.trains.get(record.trainCode)?.runtime ?? null;
      if (active) {
        return {
          record,
          effectiveTrack: active.effectiveTrack,
          reroutedFrom: active.reroutedFrom,
          status: active.state,
          activeTrain: active,
          delayMinutes,
        };
      }
      if (this.completedCodes.has(record.trainCode)) {
        return {
          record,
          effectiveTrack: this.lastTrackByCode.get(record.trainCode) ?? record.assignedTrack,
          reroutedFrom: this.lastReroutedByCode.get(record.trainCode),
          status: 'COMPLETED',
          activeTrain: null,
          delayMinutes,
        };
      }
      return {
        record,
        effectiveTrack: record.assignedTrack,
        status: 'SCHEDULED',
        activeTrain: null,
        delayMinutes,
      };
    });
  }

  getYardOccupancy(): YardOccupancy {
    let hsOccupied = 0;
    let compOccupied = 0;
    for (let n = 1; n <= 19; n++) {
      if (this.interlocking.getBlockOwner(`TRACK_${n}`) !== null) {
        hsOccupied++;
      }
    }
    for (let n = 20; n <= 30; n++) {
      if (this.interlocking.getBlockOwner(`TRACK_${n}`) !== null) {
        compOccupied++;
      }
    }
    return {
      hsOccupied,
      hsTotal: 19,
      compOccupied,
      compTotal: 11,
    };
  }

  getDispatchLogs(): readonly DispatchLogEntry[] {
    return this.dispatchLogs;
  }

  getLastClockSeconds(): number {
    return this.lastClockDaySec;
  }
}

export function createSimulationEngine(dataset: SampleTrainsDataset): SimulationEngine {
  return new SimulationEngine(dataset);
}
