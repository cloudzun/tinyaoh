import type {
  AohTrainRecord,
  CameraPreset,
  PlatformDef,
  RoutePathInfo,
  SignalState,
  TrackNode,
  YardType,
} from '../types/railway.ts';
import {
  buildRouteWithSpans,
  type Point2D,
  type TrackSegmentWithEndpoints,
} from '../utils/math.ts';

export type PortalId =
  | 'N_JINGHU_IN'
  | 'N_JINGHU_OUT'
  | 'N_HUNING_IN'
  | 'N_HUNING_OUT'
  | 'N_COMP_IN'
  | 'N_COMP_OUT'
  | 'S_HS_IN'
  | 'S_HS_OUT'
  | 'S_HUKUN_IN'
  | 'S_HUKUN_OUT'
  | 'DEPOT_OUT_HS'
  | 'DEPOT_IN_HS'
  | 'DEPOT_OUT_COMP'
  | 'DEPOT_IN_COMP';

export const PLATFORM_Y_MIN = -225;
export const PLATFORM_Y_MAX = 225;
export const PLATFORM_LENGTH_M = PLATFORM_Y_MAX - PLATFORM_Y_MIN;

export const DEPOT_SHED = {
  xMin: -54,
  xMax: 84,
  yMin: -1680,
  yMax: -1280,
  label: '虹桥动车所检修库',
} as const;

export const PORTAL_COORDS: Record<PortalId, { x: number; y: number; side: 'NORTH' | 'SOUTH' }> = {
  N_JINGHU_IN: { x: 195, y: 1150, side: 'NORTH' },
  N_JINGHU_OUT: { x: 215, y: 1150, side: 'NORTH' },
  N_HUNING_IN: { x: 75, y: 1150, side: 'NORTH' },
  N_HUNING_OUT: { x: 95, y: 1150, side: 'NORTH' },
  N_COMP_IN: { x: -95, y: 1150, side: 'NORTH' },
  N_COMP_OUT: { x: -75, y: 1150, side: 'NORTH' },
  S_HS_IN: { x: 155, y: -1150, side: 'SOUTH' },
  S_HS_OUT: { x: 175, y: -1150, side: 'SOUTH' },
  S_HUKUN_IN: { x: -105, y: -1150, side: 'SOUTH' },
  S_HUKUN_OUT: { x: -85, y: -1150, side: 'SOUTH' },
  DEPOT_OUT_HS: { x: 48, y: -1680, side: 'SOUTH' },
  DEPOT_IN_HS: { x: 64, y: -1680, side: 'SOUTH' },
  DEPOT_OUT_COMP: { x: -36, y: -1680, side: 'SOUTH' },
  DEPOT_IN_COMP: { x: -20, y: -1680, side: 'SOUTH' },
};

export function getTrackX(trackNumber: number): number {
  const n = Math.max(1, Math.min(30, Math.round(trackNumber)));
  if (n <= 19) {
    const k = 19 - n;
    const pairIdx = Math.floor(k / 2);
    const isUpper = k % 2 === 1;
    return 24 + pairIdx * 24 + (isUpper ? 17 : 0);
  }
  const k = n - 20;
  const pairIdx = Math.floor(k / 2);
  const isUpper = k % 2 === 1;
  return -(24 + pairIdx * 24 + (isUpper ? 17 : 0));
}

export function getTrackYard(trackNumber: number): YardType {
  return trackNumber <= 19 ? 'HIGH_SPEED' : 'COMPREHENSIVE';
}

export const TRACK_X: Readonly<Record<number, number>> = Object.fromEntries(
  Array.from({ length: 30 }, (_, idx) => [idx + 1, getTrackX(idx + 1)]),
);

function buildPlatforms(): PlatformDef[] {
  const list: PlatformDef[] = [];

  // East High-Speed Yard: P1 (side platform east of T1) .. P10 (19/18)
  list.push({
    id: 'P1',
    label: '1站台',
    xCenter: 248,
    width: 9,
    yMin: PLATFORM_Y_MIN,
    yMax: PLATFORM_Y_MAX,
    yard: 'HIGH_SPEED',
    leftTrack: 1,
  });

  for (let p = 2; p <= 10; p++) {
    const rightTrack = (p - 1) * 2;
    const leftTrack = rightTrack + 1;
    const xCenter = (getTrackX(leftTrack) + getTrackX(rightTrack)) / 2;
    list.push({
      id: `P${p}`,
      label: `${p}站台`,
      xCenter,
      width: 11,
      yMin: PLATFORM_Y_MIN,
      yMax: PLATFORM_Y_MAX,
      yard: 'HIGH_SPEED',
      leftTrack,
      rightTrack,
    });
  }

  // West Comprehensive Yard: P11 (21/20) .. P15 (29/28), P16 (side platform west of T30)
  for (let p = 11; p <= 15; p++) {
    const rightTrack = 20 + (p - 11) * 2;
    const leftTrack = rightTrack + 1;
    const xCenter = (getTrackX(leftTrack) + getTrackX(rightTrack)) / 2;
    list.push({
      id: `P${p}`,
      label: `${p}站台`,
      xCenter,
      width: 11,
      yMin: PLATFORM_Y_MIN,
      yMax: PLATFORM_Y_MAX,
      yard: 'COMPREHENSIVE',
      leftTrack,
      rightTrack,
    });
  }

  list.push({
    id: 'P16',
    label: '16站台',
    xCenter: -152,
    width: 9,
    yMin: PLATFORM_Y_MIN,
    yMax: PLATFORM_Y_MAX,
    yard: 'COMPREHENSIVE',
    rightTrack: 30,
  });

  return list;
}

export const PLATFORMS: readonly PlatformDef[] = buildPlatforms();

const NORTH_SWITCH_Y = 860;
const NORTH_GROUP_Y = 560;
const NORTH_LEAD_Y = 285;

const SOUTH_LEAD_Y = -285;
const SOUTH_GROUP_Y = -560;
const SOUTH_SWITCH_Y = -860;
const DEPOT_GATE_Y = -1260;

interface GroupHub {
  id: string;
  x: number;
  y: number;
  northBlock: string;
  southBlock: string;
}

function getNorthGroupForTrack(trackNumber: number): GroupHub {
  if (trackNumber <= 10) {
    return {
      id: 'GRP_N_HS_EAST',
      x: 195,
      y: NORTH_GROUP_Y,
      northBlock: 'THROAT_N_HS_EAST',
      southBlock: 'THROAT_S_HS',
    };
  }
  if (trackNumber <= 19) {
    return {
      id: 'GRP_N_HS_WEST',
      x: 80,
      y: NORTH_GROUP_Y,
      northBlock: 'THROAT_N_HS_WEST',
      southBlock: 'THROAT_S_HS',
    };
  }
  return {
    id: 'GRP_N_COMP',
    x: -85,
    y: NORTH_GROUP_Y,
    northBlock: 'THROAT_N_COMP',
    southBlock: 'THROAT_S_COMP',
  };
}

function getSouthGroupForTrack(trackNumber: number): GroupHub {
  if (trackNumber <= 10) {
    return {
      id: 'GRP_S_HS_EAST',
      x: 165,
      y: SOUTH_GROUP_Y,
      northBlock: 'THROAT_N_HS_EAST',
      southBlock: 'THROAT_S_HS',
    };
  }
  if (trackNumber <= 19) {
    return {
      id: 'GRP_S_HS_WEST',
      x: 56,
      y: SOUTH_GROUP_Y,
      northBlock: 'THROAT_N_HS_WEST',
      southBlock: 'THROAT_S_HS',
    };
  }
  return {
    id: 'GRP_S_COMP',
    x: -85,
    y: SOUTH_GROUP_Y,
    northBlock: 'THROAT_N_COMP',
    southBlock: 'THROAT_S_COMP',
  };
}

function getPortalSwitchPos(portal: PortalId): { id: string; x: number; y: number } {
  const c = PORTAL_COORDS[portal];
  if (c.side === 'NORTH') {
    return { id: `SW_${portal}`, x: c.x, y: NORTH_SWITCH_Y };
  }
  if (portal.startsWith('DEPOT_')) {
    return { id: `SW_${portal}`, x: c.x, y: SOUTH_SWITCH_Y };
  }
  return { id: `SW_${portal}`, x: c.x, y: SOUTH_SWITCH_Y };
}

function getPortalNorthBlock(portal: PortalId): string {
  if (portal === 'N_JINGHU_IN' || portal === 'N_JINGHU_OUT') return 'THROAT_N_HS_EAST';
  if (portal === 'N_HUNING_IN' || portal === 'N_HUNING_OUT') return 'THROAT_N_HS_WEST';
  return 'THROAT_N_COMP';
}

function getPortalSouthBlock(portal: PortalId): string {
  if (portal === 'DEPOT_IN_HS' || portal === 'DEPOT_OUT_HS') return 'THROAT_DEPOT_HS';
  if (portal === 'DEPOT_IN_COMP' || portal === 'DEPOT_OUT_COMP') return 'THROAT_DEPOT_COMP';
  if (portal === 'S_HS_IN' || portal === 'S_HS_OUT') return 'THROAT_S_HS';
  return 'THROAT_S_COMP';
}

const SPEED_MAINLINE_MPS = 80 / 3.6;
const SPEED_TURNOUT_MPS = 45 / 3.6;
const SPEED_PLATFORM_MPS = 25 / 3.6;
const SPEED_DEPOT_MPS = 20 / 3.6;

function makeStraight(
  id: string,
  fromNode: string,
  fromPos: Point2D,
  toNode: string,
  toPos: Point2D,
  speedLimitMps: number,
  blockId: string,
  trackNumber?: number,
): TrackSegmentWithEndpoints {
  return {
    id,
    fromNode,
    toNode,
    fromPos,
    toPos,
    lengthMeters: Math.hypot(toPos.x - fromPos.x, toPos.y - fromPos.y),
    speedLimitMps,
    blockId,
    trackNumber,
  };
}

function makeVerticalSCurve(
  id: string,
  fromNode: string,
  fromPos: Point2D,
  toNode: string,
  toPos: Point2D,
  speedLimitMps: number,
  blockId: string,
): TrackSegmentWithEndpoints {
  const dy = toPos.y - fromPos.y;
  const cp1: Point2D = { x: fromPos.x, y: fromPos.y + dy * 0.48 };
  const cp2: Point2D = { x: toPos.x, y: toPos.y - dy * 0.48 };
  const approxLen = Math.hypot(toPos.x - fromPos.x, dy) * 1.04;
  return {
    id,
    fromNode,
    toNode,
    fromPos,
    toPos,
    controlPoints: [cp1, cp2],
    lengthMeters: approxLen,
    speedLimitMps,
    blockId,
  };
}

function buildNodesAndVisualSegments(): {
  nodes: Record<string, TrackNode>;
  visualSegments: TrackSegmentWithEndpoints[];
} {
  const nodes: Record<string, TrackNode> = {};
  const visualSegments: TrackSegmentWithEndpoints[] = [];

  const registerNode = (node: TrackNode): void => {
    nodes[node.id] = node;
  };

  // Register portals & switch junctions
  (Object.keys(PORTAL_COORDS) as PortalId[]).forEach((pid) => {
    const p = PORTAL_COORDS[pid];
    const isDepot = pid.startsWith('DEPOT_');
    registerNode({
      id: pid,
      x: p.x,
      y: p.y,
      kind: isDepot ? 'DEPOT_STUB' : 'MAINLINE_PORTAL',
    });

    const sw = getPortalSwitchPos(pid);
    registerNode({ id: sw.id, x: sw.x, y: sw.y, kind: 'SWITCH' });

    if (isDepot) {
      const gateId = `GATE_${pid}`;
      const gatePos = { x: p.x, y: DEPOT_GATE_Y };
      registerNode({ id: gateId, x: gatePos.x, y: gatePos.y, kind: 'SWITCH' });
      const depotStubBlock = pid.endsWith('_HS') ? 'DEPOT_STUB_HS' : 'DEPOT_STUB_COMP';
      const depotThroatBlock = pid.endsWith('_HS') ? 'THROAT_DEPOT_HS' : 'THROAT_DEPOT_COMP';
      visualSegments.push(
        makeStraight(`VIS_${pid}_STUB`, pid, p, gateId, gatePos, SPEED_DEPOT_MPS, depotStubBlock),
        makeStraight(
          `VIS_${pid}_LEAD`,
          gateId,
          gatePos,
          sw.id,
          sw,
          SPEED_TURNOUT_MPS,
          depotThroatBlock,
        ),
      );
    } else {
      const approachBlock = `APPROACH_${pid}`;
      visualSegments.push(
        makeStraight(
          `VIS_${pid}_APP`,
          pid,
          p,
          sw.id,
          sw,
          SPEED_MAINLINE_MPS,
          approachBlock,
        ),
      );
    }
  });

  // Register collector hubs
  const northHubs: GroupHub[] = [
    getNorthGroupForTrack(1),
    getNorthGroupForTrack(11),
    getNorthGroupForTrack(20),
  ];
  const southHubs: GroupHub[] = [
    getSouthGroupForTrack(1),
    getSouthGroupForTrack(11),
    getSouthGroupForTrack(20),
  ];

  for (const h of [...northHubs, ...southHubs]) {
    registerNode({ id: h.id, x: h.x, y: h.y, kind: 'SWITCH' });
  }

  // North mainline switches <-> North hubs (including crossovers)
  const northPairs: Array<[PortalId, GroupHub, string]> = [
    ['N_JINGHU_IN', northHubs[0], 'THROAT_N_HS_EAST'],
    ['N_JINGHU_OUT', northHubs[0], 'THROAT_N_HS_EAST'],
    ['N_JINGHU_IN', northHubs[1], 'THROAT_N_HS_EAST'],
    ['N_HUNING_IN', northHubs[1], 'THROAT_N_HS_WEST'],
    ['N_HUNING_OUT', northHubs[1], 'THROAT_N_HS_WEST'],
    ['N_HUNING_OUT', northHubs[0], 'THROAT_N_HS_EAST'],
    ['N_HUNING_IN', northHubs[2], 'THROAT_N_COMP'],
    ['N_COMP_IN', northHubs[2], 'THROAT_N_COMP'],
    ['N_COMP_OUT', northHubs[2], 'THROAT_N_COMP'],
    ['N_COMP_OUT', northHubs[1], 'THROAT_N_HS_WEST'],
  ];
  for (const [pid, hub, blk] of northPairs) {
    const sw = getPortalSwitchPos(pid);
    visualSegments.push(
      makeVerticalSCurve(`VIS_${sw.id}_${hub.id}`, sw.id, sw, hub.id, hub, SPEED_TURNOUT_MPS, blk),
    );
  }

  // South hubs <-> South mainline & depot switches (including crossovers)
  const southPairs: Array<[GroupHub, PortalId, string]> = [
    [southHubs[0], 'S_HS_IN', 'THROAT_S_HS'],
    [southHubs[0], 'S_HS_OUT', 'THROAT_S_HS'],
    [southHubs[1], 'S_HS_IN', 'THROAT_S_HS'],
    [southHubs[1], 'S_HS_OUT', 'THROAT_S_HS'],
    [southHubs[1], 'DEPOT_OUT_HS', 'THROAT_S_HS'],
    [southHubs[1], 'DEPOT_IN_HS', 'THROAT_S_HS'],
    [southHubs[0], 'DEPOT_OUT_HS', 'THROAT_S_HS'],
    [southHubs[0], 'DEPOT_IN_HS', 'THROAT_S_HS'],
    [southHubs[2], 'S_HUKUN_IN', 'THROAT_S_COMP'],
    [southHubs[2], 'S_HUKUN_OUT', 'THROAT_S_COMP'],
    [southHubs[2], 'DEPOT_OUT_COMP', 'THROAT_S_COMP'],
    [southHubs[2], 'DEPOT_IN_COMP', 'THROAT_S_COMP'],
    [southHubs[1], 'S_HUKUN_OUT', 'THROAT_S_HS'],
    [southHubs[2], 'S_HS_OUT', 'THROAT_S_COMP'],
  ];
  for (const [hub, pid, blk] of southPairs) {
    const sw = getPortalSwitchPos(pid);
    visualSegments.push(
      makeVerticalSCurve(`VIS_${hub.id}_${sw.id}`, hub.id, hub, sw.id, sw, SPEED_TURNOUT_MPS, blk),
    );
  }

  // 30 platform tracks + north/south turnout fans
  for (let n = 1; n <= 30; n++) {
    const tx = getTrackX(n);
    const nNode: TrackNode = { id: `T${n}_N`, x: tx, y: PLATFORM_Y_MAX, kind: 'PLATFORM_NORTH' };
    const sNode: TrackNode = { id: `T${n}_S`, x: tx, y: PLATFORM_Y_MIN, kind: 'PLATFORM_SOUTH' };
    const nLead: TrackNode = { id: `T${n}_N_LEAD`, x: tx, y: NORTH_LEAD_Y, kind: 'SWITCH' };
    const sLead: TrackNode = { id: `T${n}_S_LEAD`, x: tx, y: SOUTH_LEAD_Y, kind: 'SWITCH' };
    registerNode(nNode);
    registerNode(sNode);
    registerNode(nLead);
    registerNode(sLead);

    const nHub = getNorthGroupForTrack(n);
    const sHub = getSouthGroupForTrack(n);

    visualSegments.push(
      makeVerticalSCurve(
        `VIS_N_FAN_${n}`,
        nHub.id,
        nHub,
        nLead.id,
        nLead,
        SPEED_TURNOUT_MPS,
        nHub.northBlock,
      ),
      makeStraight(
        `VIS_N_LEAD_${n}`,
        nLead.id,
        nLead,
        nNode.id,
        nNode,
        SPEED_TURNOUT_MPS,
        nHub.northBlock,
      ),
      makeStraight(
        `VIS_PLAT_${n}`,
        nNode.id,
        nNode,
        sNode.id,
        sNode,
        SPEED_PLATFORM_MPS,
        `TRACK_${n}`,
        n,
      ),
      makeStraight(
        `VIS_S_LEAD_${n}`,
        sNode.id,
        sNode,
        sLead.id,
        sLead,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
      makeVerticalSCurve(
        `VIS_S_FAN_${n}`,
        sLead.id,
        sLead,
        sHub.id,
        sHub,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
    );
  }

  // Visual depot storage sidings inside Hongqiao EMU Depot (8 tracks in [-46, +76])
  const depotTrackXs = [-46, -28, -12, 4, 22, 38, 56, 76];
  for (let i = 0; i < depotTrackXs.length; i++) {
    const dx = depotTrackXs[i];
    const gateSource = dx < 10 ? PORTAL_COORDS.DEPOT_IN_COMP : PORTAL_COORDS.DEPOT_OUT_HS;
    const gateId = dx < 10 ? 'GATE_DEPOT_IN_COMP' : 'GATE_DEPOT_OUT_HS';
    const topPos = { x: gateSource.x, y: DEPOT_GATE_Y };
    const sidingTop = { x: dx, y: -1355 };
    const sidingBot = { x: dx, y: -1670 };
    visualSegments.push(
      makeVerticalSCurve(
        `VIS_DEPOT_FAN_${i}`,
        gateId,
        topPos,
        `DEPOT_TOP_${i}`,
        sidingTop,
        SPEED_DEPOT_MPS,
        'DEPOT_YARD_VIS',
      ),
      makeStraight(
        `VIS_DEPOT_TRACK_${i}`,
        `DEPOT_TOP_${i}`,
        sidingTop,
        `DEPOT_BOT_${i}`,
        sidingBot,
        SPEED_DEPOT_MPS,
        'DEPOT_YARD_VIS',
      ),
    );
  }

  return { nodes, visualSegments };
}

const { nodes: TRACK_NODES, visualSegments: ALL_VISUAL_SEGMENTS } = buildNodesAndVisualSegments();

export { TRACK_NODES, ALL_VISUAL_SEGMENTS };

function buildInitialSignals(): SignalState[] {
  const signals: SignalState[] = [];

  // North home signals protecting north throat
  const northHome: Array<{ id: string; portal: PortalId; blockId: string }> = [
    { id: 'SIG_HOME_N_JINGHU', portal: 'N_JINGHU_IN', blockId: 'THROAT_N_HS_EAST' },
    { id: 'SIG_HOME_N_HUNING', portal: 'N_HUNING_IN', blockId: 'THROAT_N_HS_WEST' },
    { id: 'SIG_HOME_N_COMP', portal: 'N_COMP_IN', blockId: 'THROAT_N_COMP' },
  ];
  for (const s of northHome) {
    const p = PORTAL_COORDS[s.portal];
    signals.push({
      signalId: s.id,
      blockId: s.blockId,
      x: p.x,
      y: NORTH_SWITCH_Y + 12,
      facingDir: 1,
      aspect: 'GREEN',
      lockedByTrain: null,
    });
  }

  // South home signals protecting south throat
  const southHome: Array<{ id: string; portal: PortalId; blockId: string }> = [
    { id: 'SIG_HOME_S_HS', portal: 'S_HS_IN', blockId: 'THROAT_S_HS' },
    { id: 'SIG_HOME_S_HUKUN', portal: 'S_HUKUN_IN', blockId: 'THROAT_S_COMP' },
    { id: 'SIG_DEPOT_OUT_HS', portal: 'DEPOT_OUT_HS', blockId: 'THROAT_DEPOT_HS' },
    { id: 'SIG_DEPOT_OUT_COMP', portal: 'DEPOT_OUT_COMP', blockId: 'THROAT_DEPOT_COMP' },
  ];
  for (const s of southHome) {
    const p = PORTAL_COORDS[s.portal];
    const y = s.portal.startsWith('DEPOT_') ? DEPOT_GATE_Y - 10 : SOUTH_SWITCH_Y - 12;
    signals.push({
      signalId: s.id,
      blockId: s.blockId,
      x: p.x,
      y,
      facingDir: -1,
      aspect: 'GREEN',
      lockedByTrain: null,
    });
  }

  // Platform starter signals at north and south ends of all 30 tracks
  for (let n = 1; n <= 30; n++) {
    const tx = getTrackX(n);
    const nHub = getNorthGroupForTrack(n);
    const sHub = getSouthGroupForTrack(n);
    signals.push(
      {
        signalId: `SIG_START_T${n}_N`,
        blockId: nHub.northBlock,
        x: tx,
        y: PLATFORM_Y_MAX + 4,
        facingDir: -1,
        aspect: 'GREEN',
        lockedByTrain: null,
      },
      {
        signalId: `SIG_START_T${n}_S`,
        blockId: sHub.southBlock,
        x: tx,
        y: PLATFORM_Y_MIN - 4,
        facingDir: 1,
        aspect: 'GREEN',
        lockedByTrain: null,
      },
    );
  }

  return signals;
}

export const INITIAL_SIGNALS: SignalState[] = buildInitialSignals();

export const CAMERA_PRESETS: readonly CameraPreset[] = [
  { id: 'overview', label: '16台30线全景', x: 50, y: -150, zoom: 0.27 },
  { id: 'high-speed', label: '东侧高速场', x: 135, y: 0, zoom: 0.72 },
  { id: 'comprehensive', label: '西侧综合场', x: -88, y: 0, zoom: 0.82 },
  { id: 'south-throat', label: '南咽喉道岔', x: 35, y: -620, zoom: 0.68 },
  { id: 'depot', label: '虹桥动车所', x: 15, y: -1440, zoom: 0.78 },
];

const routeMemo = new Map<string, RoutePathInfo>();

function appendEntrySegments(
  segments: TrackSegmentWithEndpoints[],
  fromPortal: PortalId,
  trackNumber: number,
  headingNorth: boolean,
): void {
  const fromPos = PORTAL_COORDS[fromPortal];
  const sw = getPortalSwitchPos(fromPortal);
  const tx = getTrackX(trackNumber);

  if (headingNorth) {
    // Entering from South portal / Depot -> South throat -> PLATFORM_SOUTH
    if (fromPortal.startsWith('DEPOT_')) {
      const gateId = `GATE_${fromPortal}`;
      const gatePos: Point2D = { x: fromPos.x, y: DEPOT_GATE_Y };
      const stubBlock = fromPortal.endsWith('_HS') ? 'DEPOT_STUB_HS' : 'DEPOT_STUB_COMP';
      const depotBlock = getPortalSouthBlock(fromPortal);
      segments.push(
        makeStraight(`E_STUB_${fromPortal}`, fromPortal, fromPos, gateId, gatePos, SPEED_DEPOT_MPS, stubBlock),
        makeStraight(`E_DLEAD_${fromPortal}`, gateId, gatePos, sw.id, sw, SPEED_TURNOUT_MPS, depotBlock),
      );
    } else {
      segments.push(
        makeStraight(
          `E_APP_${fromPortal}`,
          fromPortal,
          fromPos,
          sw.id,
          sw,
          SPEED_MAINLINE_MPS,
          `APPROACH_${fromPortal}`,
        ),
      );
    }

    const sHub = getSouthGroupForTrack(trackNumber);
    const sLeadPos: Point2D = { x: tx, y: SOUTH_LEAD_Y };
    const platSPos: Point2D = { x: tx, y: PLATFORM_Y_MIN };
    segments.push(
      makeVerticalSCurve(
        `E_SW_${fromPortal}_${sHub.id}`,
        sw.id,
        sw,
        sHub.id,
        sHub,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
      makeVerticalSCurve(
        `E_SFAN_${trackNumber}`,
        sHub.id,
        sHub,
        `T${trackNumber}_S_LEAD`,
        sLeadPos,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
      makeStraight(
        `E_SLEAD_${trackNumber}`,
        `T${trackNumber}_S_LEAD`,
        sLeadPos,
        `T${trackNumber}_S`,
        platSPos,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
    );
  } else {
    // Entering from North portal -> North throat -> PLATFORM_NORTH
    const nHub = getNorthGroupForTrack(trackNumber);
    const nLeadPos: Point2D = { x: tx, y: NORTH_LEAD_Y };
    const platNPos: Point2D = { x: tx, y: PLATFORM_Y_MAX };
    const swBlock = getPortalNorthBlock(fromPortal);
    segments.push(
      makeStraight(
        `E_APP_${fromPortal}`,
        fromPortal,
        fromPos,
        sw.id,
        sw,
        SPEED_MAINLINE_MPS,
        `APPROACH_${fromPortal}`,
      ),
      makeVerticalSCurve(
        `E_SW_${fromPortal}_${nHub.id}`,
        sw.id,
        sw,
        nHub.id,
        nHub,
        SPEED_TURNOUT_MPS,
        swBlock,
      ),
      makeVerticalSCurve(
        `E_NFAN_${trackNumber}`,
        nHub.id,
        nHub,
        `T${trackNumber}_N_LEAD`,
        nLeadPos,
        SPEED_TURNOUT_MPS,
        nHub.northBlock,
      ),
      makeStraight(
        `E_NLEAD_${trackNumber}`,
        `T${trackNumber}_N_LEAD`,
        nLeadPos,
        `T${trackNumber}_N`,
        platNPos,
        SPEED_TURNOUT_MPS,
        nHub.northBlock,
      ),
    );
  }
}

function appendExitSegments(
  segments: TrackSegmentWithEndpoints[],
  trackNumber: number,
  toPortal: PortalId,
  headingNorth: boolean,
): void {
  const toPos = PORTAL_COORDS[toPortal];
  const sw = getPortalSwitchPos(toPortal);
  const tx = getTrackX(trackNumber);

  if (headingNorth) {
    // PLATFORM_NORTH -> North throat -> North portal
    const nHub = getNorthGroupForTrack(trackNumber);
    const nLeadPos: Point2D = { x: tx, y: NORTH_LEAD_Y };
    const platNPos: Point2D = { x: tx, y: PLATFORM_Y_MAX };
    const swBlock = getPortalNorthBlock(toPortal);
    segments.push(
      makeStraight(
        `X_NLEAD_${trackNumber}`,
        `T${trackNumber}_N`,
        platNPos,
        `T${trackNumber}_N_LEAD`,
        nLeadPos,
        SPEED_TURNOUT_MPS,
        nHub.northBlock,
      ),
      makeVerticalSCurve(
        `X_NFAN_${trackNumber}`,
        `T${trackNumber}_N_LEAD`,
        nLeadPos,
        nHub.id,
        nHub,
        SPEED_TURNOUT_MPS,
        nHub.northBlock,
      ),
      makeVerticalSCurve(
        `X_SW_${nHub.id}_${toPortal}`,
        nHub.id,
        nHub,
        sw.id,
        sw,
        SPEED_TURNOUT_MPS,
        swBlock,
      ),
      makeStraight(
        `X_EXIT_${toPortal}`,
        sw.id,
        sw,
        toPortal,
        toPos,
        SPEED_MAINLINE_MPS,
        `EXIT_${toPortal}`,
      ),
    );
  } else {
    // PLATFORM_SOUTH -> South throat -> South portal / Depot
    const sHub = getSouthGroupForTrack(trackNumber);
    const sLeadPos: Point2D = { x: tx, y: SOUTH_LEAD_Y };
    const platSPos: Point2D = { x: tx, y: PLATFORM_Y_MIN };
    segments.push(
      makeStraight(
        `X_SLEAD_${trackNumber}`,
        `T${trackNumber}_S`,
        platSPos,
        `T${trackNumber}_S_LEAD`,
        sLeadPos,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
      makeVerticalSCurve(
        `X_SFAN_${trackNumber}`,
        `T${trackNumber}_S_LEAD`,
        sLeadPos,
        sHub.id,
        sHub,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
      makeVerticalSCurve(
        `X_SW_${sHub.id}_${toPortal}`,
        sHub.id,
        sHub,
        sw.id,
        sw,
        SPEED_TURNOUT_MPS,
        sHub.southBlock,
      ),
    );

    if (toPortal.startsWith('DEPOT_')) {
      const gateId = `GATE_${toPortal}`;
      const gatePos: Point2D = { x: toPos.x, y: DEPOT_GATE_Y };
      const stubBlock = toPortal.endsWith('_HS') ? 'DEPOT_STUB_HS' : 'DEPOT_STUB_COMP';
      const depotBlock = getPortalSouthBlock(toPortal);
      segments.push(
        makeStraight(`X_DLEAD_${toPortal}`, sw.id, sw, gateId, gatePos, SPEED_TURNOUT_MPS, depotBlock),
        makeStraight(`X_STUB_${toPortal}`, gateId, gatePos, toPortal, toPos, SPEED_DEPOT_MPS, stubBlock),
      );
    } else {
      segments.push(
        makeStraight(
          `X_EXIT_${toPortal}`,
          sw.id,
          sw,
          toPortal,
          toPos,
          SPEED_MAINLINE_MPS,
          `EXIT_${toPortal}`,
        ),
      );
    }
  }
}

export function getRoutePath(
  fromPortal: PortalId,
  trackNumber: number,
  toPortal: PortalId,
): RoutePathInfo {
  const safeTrack = Math.max(1, Math.min(30, Math.round(trackNumber)));
  const key = `${fromPortal}->T${safeTrack}->${toPortal}`;
  const cached = routeMemo.get(key);
  if (cached) return cached;

  const entrySide = PORTAL_COORDS[fromPortal].side;
  const headingNorth = entrySide === 'SOUTH';
  const effectiveToPortal: PortalId =
    PORTAL_COORDS[toPortal].side !== entrySide
      ? toPortal
      : headingNorth
        ? safeTrack <= 19
          ? 'N_JINGHU_OUT'
          : 'N_COMP_OUT'
        : safeTrack <= 19
          ? 'S_HS_OUT'
          : 'S_HUKUN_OUT';

  const tx = getTrackX(safeTrack);
  const platNPos: Point2D = { x: tx, y: PLATFORM_Y_MAX };
  const platSPos: Point2D = { x: tx, y: PLATFORM_Y_MIN };

  const segments: TrackSegmentWithEndpoints[] = [];
  appendEntrySegments(segments, fromPortal, safeTrack, headingNorth);

  const platformSeg = headingNorth
    ? makeStraight(
        `PLAT_NB_${safeTrack}`,
        `T${safeTrack}_S`,
        platSPos,
        `T${safeTrack}_N`,
        platNPos,
        SPEED_PLATFORM_MPS,
        `TRACK_${safeTrack}`,
        safeTrack,
      )
    : makeStraight(
        `PLAT_SB_${safeTrack}`,
        `T${safeTrack}_N`,
        platNPos,
        `T${safeTrack}_S`,
        platSPos,
        SPEED_PLATFORM_MPS,
        `TRACK_${safeTrack}`,
        safeTrack,
      );
  segments.push(platformSeg);

  appendExitSegments(segments, safeTrack, effectiveToPortal, headingNorth);

  const { path, blockSpans } = buildRouteWithSpans(key, segments, 2.0, TRACK_NODES);
  const trackSpan = blockSpans.find((b) => b.blockId === `TRACK_${safeTrack}`);
  const stopFrontArc = trackSpan
    ? Math.min(trackSpan.endArc - 15, trackSpan.startArc + (PLATFORM_LENGTH_M - 20))
    : path.totalLength * 0.5;

  const info: RoutePathInfo = {
    path,
    blockSpans,
    stopFrontArc,
    portalIn: fromPortal,
    portalOut: effectiveToPortal,
    trackNumber: safeTrack,
  };
  routeMemo.set(key, info);
  return info;
}

const NORTHBOUND_KEYWORDS = [
  '北京',
  '天津',
  '济南',
  '徐州',
  '南京',
  '合肥',
  '蚌埠',
  '苏州',
  '无锡',
  '常州',
  '镇江',
  '扬州',
  '南通',
  '泰州',
  '盐城',
  '连云港',
  '青岛',
  '郑州',
  '西安',
  '太原',
  '石家庄',
  '武汉',
  '汉口',
  '成都',
  '重庆',
  '淮安',
  '宿迁',
  '亳州',
  '阜阳',
];

const SOUTHBOUND_KEYWORDS = [
  '杭州',
  '宁波',
  '温州',
  '金华',
  '义乌',
  '绍兴',
  '嘉兴',
  '湖州',
  '台州',
  '黄山',
  '南昌',
  '长沙',
  '广州',
  '深圳',
  '厦门',
  '福州',
  '昆明',
  '贵阳',
  '南宁',
  '苍南',
  '丽水',
  '衢州',
  '上饶',
  '千岛湖',
];

function inferThroughHeadingNorth(record: AohTrainRecord): boolean {
  const end = record.endStation;
  const start = record.startStation;
  if (NORTHBOUND_KEYWORDS.some((kw) => end.includes(kw))) return true;
  if (SOUTHBOUND_KEYWORDS.some((kw) => end.includes(kw))) return false;
  if (SOUTHBOUND_KEYWORDS.some((kw) => start.includes(kw))) return true;
  if (NORTHBOUND_KEYWORDS.some((kw) => start.includes(kw))) return false;

  // Deterministic tie-breaker by train number parity (even usually northbound in China Rail)
  const digits = record.trainCode.replace(/\D/g, '');
  const num = Number.parseInt(digits, 10);
  return Number.isFinite(num) ? num % 2 === 0 : true;
}

export function choosePortalsForTrain(record: AohTrainRecord): {
  fromPortal: PortalId;
  toPortal: PortalId;
} {
  const isHs = record.yard === 'HIGH_SPEED';
  const corridor = record.corridor;

  if (record.role === 'ORIGINATING') {
    if (corridor === 'HUKUN' || corridor === 'HUSUHU') {
      return {
        fromPortal: isHs ? 'N_HUNING_IN' : 'N_COMP_IN',
        toPortal: isHs ? 'S_HS_OUT' : 'S_HUKUN_OUT',
      };
    }
    return {
      fromPortal: isHs ? 'DEPOT_OUT_HS' : 'DEPOT_OUT_COMP',
      toPortal:
        corridor === 'JINGHU'
          ? 'N_JINGHU_OUT'
          : corridor === 'HUNING'
            ? 'N_HUNING_OUT'
            : isHs
              ? 'N_JINGHU_OUT'
              : 'N_COMP_OUT',
    };
  }

  if (record.role === 'TERMINATING') {
    if (corridor === 'HUKUN' || corridor === 'HUSUHU') {
      return {
        fromPortal: isHs ? 'S_HS_IN' : 'S_HUKUN_IN',
        toPortal: isHs ? 'N_HUNING_OUT' : 'N_COMP_OUT',
      };
    }
    return {
      fromPortal:
        corridor === 'JINGHU'
          ? 'N_JINGHU_IN'
          : corridor === 'HUNING'
            ? 'N_HUNING_IN'
            : isHs
              ? 'N_JINGHU_IN'
              : 'N_COMP_IN',
      toPortal: isHs ? 'DEPOT_IN_HS' : 'DEPOT_IN_COMP',
    };
  }

  // THROUGH
  const northbound = inferThroughHeadingNorth(record);
  if (northbound) {
    return {
      fromPortal: isHs ? 'S_HS_IN' : 'S_HUKUN_IN',
      toPortal: isHs ? 'N_JINGHU_OUT' : 'N_COMP_OUT',
    };
  }
  return {
    fromPortal: isHs ? 'N_JINGHU_IN' : 'N_COMP_IN',
    toPortal: isHs ? 'S_HS_OUT' : 'S_HUKUN_OUT',
  };
}

export const STATION_TOPOLOGY = {
  platforms: PLATFORMS,
  trackX: TRACK_X,
  nodes: TRACK_NODES,
  visualSegments: ALL_VISUAL_SEGMENTS,
  depotShed: DEPOT_SHED,
  portals: PORTAL_COORDS,
  initialSignals: INITIAL_SIGNALS,
  cameraPresets: CAMERA_PRESETS,
  getTrackX,
  getTrackYard,
  getRoutePath,
  choosePortalsForTrain,
} as const;
