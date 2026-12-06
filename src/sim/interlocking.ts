import type {
  ActiveTrain,
  SignalAspect,
  SignalState,
  TrackPath,
  YardType,
} from '../types/railway.ts';
import { samplePathAtArc } from '../utils/math.ts';
import { INITIAL_SIGNALS, PORTAL_COORDS, type PortalId } from '../world/topology.ts';

/**
 * 进路锁闭可视化光带项（供 signalRenderer 渲染咽喉发光轨条）
 */
export interface LockedRouteRenderItem {
  path: TrackPath;
  startArc: number;
  endArc: number;
  kind: 'APPROACH' | 'DEPART' | 'DEPOT';
}

/**
 * 股道动态分配结果：若首选股道被占，则返回同车场最近空闲股道并记录原股道
 */
export interface TrackAllocationResult {
  track: number;
  reroutedFrom?: number;
}

type ActiveTrainWithTrack = ActiveTrain & {
  effectiveTrack?: number;
};

interface HomeSignalMeta {
  portal: PortalId;
}

const HOME_SIGNAL_PORTALS: Readonly<Record<string, HomeSignalMeta>> = {
  SIG_HOME_N_JINGHU: { portal: 'N_JINGHU_IN' },
  SIG_HOME_N_HUNING: { portal: 'N_HUNING_IN' },
  SIG_HOME_N_COMP: { portal: 'N_COMP_IN' },
  SIG_HOME_S_HS: { portal: 'S_HS_IN' },
  SIG_HOME_S_HUKUN: { portal: 'S_HUKUN_IN' },
  SIG_DEPOT_OUT_HS: { portal: 'DEPOT_OUT_HS' },
  SIG_DEPOT_OUT_COMP: { portal: 'DEPOT_OUT_COMP' },
};

/**
 * 从 routeId（形如 "N_JINGHU_IN->T5->S_HS_OUT"）解析入口、股道与出口
 */
function parseRouteId(routeId: string): {
  fromPortal: PortalId | null;
  trackNumber: number | null;
  toPortal: PortalId | null;
} {
  const parts = routeId.split('->');
  if (parts.length !== 3) {
    return { fromPortal: null, trackNumber: null, toPortal: null };
  }
  const fromRaw = parts[0] as PortalId;
  const toRaw = parts[2] as PortalId;
  const trackMatch = /^T(\d+)$/.exec(parts[1]);
  return {
    fromPortal: fromRaw in PORTAL_COORDS ? fromRaw : null,
    trackNumber: trackMatch ? Number.parseInt(trackMatch[1], 10) : null,
    toPortal: toRaw in PORTAL_COORDS ? toRaw : null,
  };
}

function getTrainTrackNumber(train: ActiveTrainWithTrack): number {
  if (typeof train.effectiveTrack === 'number') {
    return train.effectiveTrack;
  }
  const parsed = parseRouteId(train.currentPath.routeId);
  return parsed.trackNumber ?? train.record.assignedTrack;
}

function getTrainHeadY(train: ActiveTrain): number {
  if (train.carTransforms.length > 0) {
    return train.carTransforms[0].y;
  }
  return samplePathAtArc(train.currentPath, train.frontArcMeters).y;
}

/**
 * 车站计算机联锁与闭塞区段管理器（CBI / Block Interlocking）
 *
 * 教学要点：
 * 1. 闭塞区段互斥（blockOwners）：同一咽喉道岔区段或站台股道同一时刻只能归属一列车；
 * 2. 进路原子锁闭（reserveRoute）：所有区段均空闲时才一次性锁闭，杜绝“锁一半互相死锁”；
 * 3. 车尾出清解锁（releaseBlock）：车尾完全越过区段终点后立即释放，供后续列车或交叉进路使用；
 * 4. 信号机常态红灯（RED）：开放接车进路显示黄灯（YELLOW，侧线接车），开放发车进路显示绿灯（GREEN），
 *    车头越过信号机后立即“压入区段自动回红”。
 */
export class InterlockingManager {
  /** 闭塞区段占用表：blockId -> trainCode */
  private readonly blockOwners = new Map<string, string>();
  /** 锁闭进路光带缓存：`${trainCode}:${kind}` -> LockedRouteRenderItem */
  private readonly lockedRoutes = new Map<string, LockedRouteRenderItem>();

  /**
   * 站台股道动态分配器（Static + Dynamic Fallback）
   *
   * 高速场（HIGH_SPEED）：1..19 道
   * 综合场（COMPREHENSIVE）：20..30 道
   * 若首选股道已被占用或被另一列现役列车提前预定，则在同车场按距离由近及远搜寻空闲股道。
   */
  allocateTrackForTrain(
    preferredTrack: number,
    yard: YardType,
    activeTrains: readonly ActiveTrainWithTrack[],
    selfTrainCode?: string,
  ): TrackAllocationResult {
    const minTrack = yard === 'HIGH_SPEED' ? 1 : 20;
    const maxTrack = yard === 'HIGH_SPEED' ? 19 : 30;
    const clampedPreferred = Math.max(minTrack, Math.min(maxTrack, Math.round(preferredTrack)));

    // 统计现役列车已占用的目标股道（含尚在接近区段但已分配的股道）
    const reservedTracks = new Set<number>();
    for (const train of activeTrains) {
      if (train.state === 'COMPLETED') continue;
      if (selfTrainCode && train.trainCode === selfTrainCode) continue;
      reservedTracks.add(getTrainTrackNumber(train));
    }

    const isTrackFree = (track: number): boolean => {
      const blockId = `TRACK_${track}`;
      const owner = this.blockOwners.get(blockId);
      if (owner && owner !== selfTrainCode) {
        return false;
      }
      return !reservedTracks.has(track);
    };

    if (isTrackFree(clampedPreferred)) {
      return { track: clampedPreferred };
    }

    const maxOffset = Math.max(clampedPreferred - minTrack, maxTrack - clampedPreferred);
    for (let offset = 1; offset <= maxOffset; offset++) {
      const lower = clampedPreferred - offset;
      if (lower >= minTrack && isTrackFree(lower)) {
        return { track: lower, reroutedFrom: clampedPreferred };
      }
      const upper = clampedPreferred + offset;
      if (upper <= maxTrack && isTrackFree(upper)) {
        return { track: upper, reroutedFrom: clampedPreferred };
      }
    }

    // 极端满载兜底：仍返回原股道，由进站信号机外方联锁防护等待出清
    return { track: clampedPreferred };
  }

  /**
   * 判断一组闭塞区段是否可被 trainCode 锁闭（未占用或已由本车持有）
   */
  canReserveRoute(blockIds: readonly string[], trainCode: string): boolean {
    for (const blockId of blockIds) {
      const owner = this.blockOwners.get(blockId);
      if (owner !== undefined && owner !== trainCode) {
        return false;
      }
    }
    return true;
  }

  /**
   * 原子锁闭整条进路区段，并登记可视化高亮光带
   */
  reserveRoute(
    blockIds: readonly string[],
    trainCode: string,
    kind: LockedRouteRenderItem['kind'],
    path: TrackPath,
    startArc: number,
    endArc: number,
  ): boolean {
    if (!this.canReserveRoute(blockIds, trainCode)) {
      return false;
    }
    for (const blockId of blockIds) {
      this.blockOwners.set(blockId, trainCode);
    }
    if (endArc > startArc) {
      this.lockedRoutes.set(`${trainCode}:${kind}`, {
        path,
        startArc,
        endArc,
        kind,
      });
    }
    return true;
  }

  /**
   * 释放单个闭塞区段（仅当当前持有者为 trainCode 时生效）
   */
  releaseBlock(blockId: string, trainCode: string): void {
    if (this.blockOwners.get(blockId) === trainCode) {
      this.blockOwners.delete(blockId);
    }
  }

  /**
   * 移除列车某一阶段的进路光带（如进站出清咽喉后清除 APPROACH 光带）
   */
  releaseRibbon(trainCode: string, kind: LockedRouteRenderItem['kind']): void {
    this.lockedRoutes.delete(`${trainCode}:${kind}`);
  }

  /**
   * 释放列车持有的全部闭塞区段与进路光带
   */
  releaseAllForTrain(trainCode: string): void {
    for (const [blockId, owner] of this.blockOwners.entries()) {
      if (owner === trainCode) {
        this.blockOwners.delete(blockId);
      }
    }
    for (const key of Array.from(this.lockedRoutes.keys())) {
      if (key.startsWith(`${trainCode}:`)) {
        this.lockedRoutes.delete(key);
      }
    }
  }

  getBlockOwner(blockId: string): string | null {
    return this.blockOwners.get(blockId) ?? null;
  }

  getLockedRoutes(): LockedRouteRenderItem[] {
    return Array.from(this.lockedRoutes.values());
  }

  /**
   * 根据当前闭塞锁闭状态与列车车头位置，计算全站 67 架色灯信号机灯色
   */
  computeSignals(activeTrains: readonly ActiveTrain[]): SignalState[] {
    const trainByCode = new Map<string, ActiveTrainWithTrack>();
    for (const train of activeTrains) {
      trainByCode.set(train.trainCode, train);
    }

    return INITIAL_SIGNALS.map((baseSig) => {
      const owner = this.blockOwners.get(baseSig.blockId) ?? null;
      const ownerTrain = owner ? trainByCode.get(owner) : undefined;
      let aspect: SignalAspect = 'RED';

      if (ownerTrain && ownerTrain.state !== 'COMPLETED') {
        const parsed = parseRouteId(ownerTrain.currentPath.routeId);
        const headY = getTrainHeadY(ownerTrain);
        const homeMeta = HOME_SIGNAL_PORTALS[baseSig.signalId];

        if (homeMeta) {
          // 进站信号机 / 动车所出库信号机：仅当持锁列车处于接近/出库阶段且来自本信号机方向、
          // 同时车头尚未越过信号机位置时开放黄灯（侧线接车），越过后立即关闭回红灯
          const isEnteringHere =
            (ownerTrain.state === 'APPROACHING' || ownerTrain.state === 'DEPOT_OUTBOUND') &&
            parsed.fromPortal === homeMeta.portal;
          if (isEnteringHere) {
            const notPassedYet =
              baseSig.facingDir === 1 ? headY >= baseSig.y - 2 : headY <= baseSig.y + 2;
            if (notPassedYet) {
              aspect = 'YELLOW';
            }
          }
        } else {
          // 站台出站信号机：SIG_START_T{n}_N 或 SIG_START_T{n}_S
          const starterMatch = /^SIG_START_T(\d+)_(N|S)$/.exec(baseSig.signalId);
          if (starterMatch) {
            const sigTrack = Number.parseInt(starterMatch[1], 10);
            const sigEnd = starterMatch[2] as 'N' | 'S';
            const trainTrack = getTrainTrackNumber(ownerTrain);
            const isDepartingHere =
              trainTrack === sigTrack &&
              (ownerTrain.state === 'DEPARTING' || ownerTrain.state === 'DEPOT_INBOUND') &&
              parsed.toPortal !== null &&
              PORTAL_COORDS[parsed.toPortal].side === (sigEnd === 'N' ? 'NORTH' : 'SOUTH');

            if (isDepartingHere) {
              const notPassedYet =
                sigEnd === 'N' ? headY <= baseSig.y + 2 : headY >= baseSig.y - 2;
              if (notPassedYet) {
                aspect = 'GREEN';
              }
            }
          }
        }
      }

      return {
        ...baseSig,
        aspect,
        lockedByTrain: owner,
      };
    });
  }

  reset(): void {
    this.blockOwners.clear();
    this.lockedRoutes.clear();
  }
}

export function createInterlockingManager(): InterlockingManager {
  return new InterlockingManager();
}
