import type { BlockSpan, TrackPath, TrackSegment } from '../types/railway.ts';

export interface Point2D {
  x: number;
  y: number;
}

export type NodeLookup = ReadonlyMap<string, Point2D> | Readonly<Record<string, Point2D>>;

export type TrackSegmentWithEndpoints = TrackSegment & {
  fromPos?: Point2D;
  toPos?: Point2D;
};

interface DenseSample {
  s: number;
  x: number;
  y: number;
  tangentRad: number;
}

export function clamp(v: number, min: number, max: number): number {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function normalizeAngle(rad: number): number {
  let a = (rad + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

/**
 * Shortest-arc angle interpolation across ±π.
 */
export function lerpAngle(a: number, b: number, t: number): number {
  const diff = normalizeAngle(b - a);
  return normalizeAngle(a + diff * t);
}

export function evalQuadBezier(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D {
  const mt = 1 - t;
  return {
    x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
    y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
  };
}

export function evalQuadBezierDeriv(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D {
  const mt = 1 - t;
  return {
    x: 2 * mt * (p1.x - p0.x) + 2 * t * (p2.x - p1.x),
    y: 2 * mt * (p1.y - p0.y) + 2 * t * (p2.y - p1.y),
  };
}

export function evalCubicBezier(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x: mt2 * mt * p0.x + 3 * mt2 * t * p1.x + 3 * mt * t2 * p2.x + t2 * t * p3.x,
    y: mt2 * mt * p0.y + 3 * mt2 * t * p1.y + 3 * mt * t2 * p2.y + t2 * t * p3.y,
  };
}

export function evalCubicBezierDeriv(
  p0: Point2D,
  p1: Point2D,
  p2: Point2D,
  p3: Point2D,
  t: number,
): Point2D {
  const mt = 1 - t;
  return {
    x:
      3 * mt * mt * (p1.x - p0.x) +
      6 * mt * t * (p2.x - p1.x) +
      3 * t * t * (p3.x - p2.x),
    y:
      3 * mt * mt * (p1.y - p0.y) +
      6 * mt * t * (p2.y - p1.y) +
      3 * t * t * (p3.y - p2.y),
  };
}

function resolveNodePoint(nodeId: string, nodeLookup?: NodeLookup): Point2D | undefined {
  if (!nodeLookup) return undefined;
  if (nodeLookup instanceof Map) {
    return nodeLookup.get(nodeId);
  }
  return (nodeLookup as Readonly<Record<string, Point2D>>)[nodeId];
}

function resolveSegmentEndpoints(
  seg: TrackSegmentWithEndpoints,
  nodeLookup?: NodeLookup,
): { p0: Point2D; pEnd: Point2D } {
  const p0 = seg.fromPos ?? resolveNodePoint(seg.fromNode, nodeLookup);
  const pEnd = seg.toPos ?? resolveNodePoint(seg.toNode, nodeLookup);
  if (p0 && pEnd) {
    return { p0, pEnd };
  }
  if (seg.controlPoints && seg.controlPoints.length >= 2) {
    return {
      p0: p0 ?? seg.controlPoints[0],
      pEnd: pEnd ?? seg.controlPoints[seg.controlPoints.length - 1],
    };
  }
  throw new Error(
    `Cannot resolve coordinates for segment "${seg.id}" (${seg.fromNode} -> ${seg.toNode}). Provide nodeLookup or fromPos/toPos.`,
  );
}

function sampleSegmentDense(
  seg: TrackSegmentWithEndpoints,
  p0: Point2D,
  pEnd: Point2D,
): Array<{ x: number; y: number; tangentRad: number }> {
  const cps = seg.controlPoints;
  const approxDist =
    Math.hypot(pEnd.x - p0.x, pEnd.y - p0.y) +
    (cps ? cps.reduce((acc, cp) => acc + Math.hypot(cp.x - p0.x, cp.y - p0.y) * 0.25, 0) : 0);

  if (!cps || cps.length === 0) {
    const dx = pEnd.x - p0.x;
    const dy = pEnd.y - p0.y;
    const tangentRad = Math.atan2(dy, dx);
    const steps = Math.max(2, Math.ceil(approxDist / 2));
    const pts: Array<{ x: number; y: number; tangentRad: number }> = [];
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      pts.push({
        x: lerp(p0.x, pEnd.x, t),
        y: lerp(p0.y, pEnd.y, t),
        tangentRad,
      });
    }
    return pts;
  }

  const steps = Math.max(40, Math.ceil(approxDist / 0.25));
  const rawPts: Point2D[] = [];
  const rawDerivs: Point2D[] = [];

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (cps.length === 1) {
      rawPts.push(evalQuadBezier(p0, cps[0], pEnd, t));
      rawDerivs.push(evalQuadBezierDeriv(p0, cps[0], pEnd, t));
    } else {
      rawPts.push(evalCubicBezier(p0, cps[0], cps[1], pEnd, t));
      rawDerivs.push(evalCubicBezierDeriv(p0, cps[0], cps[1], pEnd, t));
    }
  }

  return rawPts.map((pt, idx) => {
    let dx = rawDerivs[idx].x;
    let dy = rawDerivs[idx].y;
    if (Math.hypot(dx, dy) < 1e-6) {
      const prev = rawPts[Math.max(0, idx - 1)];
      const next = rawPts[Math.min(rawPts.length - 1, idx + 1)];
      dx = next.x - prev.x;
      dy = next.y - prev.y;
    }
    return {
      x: pt.x,
      y: pt.y,
      tangentRad: Math.atan2(dy, dx),
    };
  });
}

function isNodeLookup(val: unknown): val is NodeLookup {
  return typeof val === 'object' && val !== null;
}

export function buildRouteWithSpans(
  routeId: string,
  segments: TrackSegmentWithEndpoints[],
  stepMeters = 2.0,
  nodeLookup?: NodeLookup,
): { path: TrackPath; blockSpans: BlockSpan[] } {
  const step = Math.max(0.25, stepMeters);
  const dense: DenseSample[] = [];
  const rawSpans: BlockSpan[] = [];
  let accumS = 0;

  for (const seg of segments) {
    const { p0, pEnd } = resolveSegmentEndpoints(seg, nodeLookup);
    const pts = sampleSegmentDense(seg, p0, pEnd);
    const spanStart = accumS;

    for (let i = 0; i < pts.length; i++) {
      const cur = pts[i];
      if (dense.length === 0) {
        dense.push({ s: accumS, x: cur.x, y: cur.y, tangentRad: cur.tangentRad });
      } else {
        const prev = dense[dense.length - 1];
        const ds = Math.hypot(cur.x - prev.x, cur.y - prev.y);
        if (ds > 1e-6 || i === pts.length - 1) {
          accumS += ds;
          dense.push({ s: accumS, x: cur.x, y: cur.y, tangentRad: cur.tangentRad });
        }
      }
    }

    rawSpans.push({
      blockId: seg.blockId,
      startArc: spanStart,
      endArc: accumS,
    });
  }

  // Merge contiguous segments sharing the same blockId
  const blockSpans: BlockSpan[] = [];
  for (const span of rawSpans) {
    const last = blockSpans[blockSpans.length - 1];
    if (last && last.blockId === span.blockId) {
      last.endArc = span.endArc;
    } else {
      blockSpans.push({ ...span });
    }
  }

  const totalLength = accumS;
  const lut: TrackPath['lut'] = [];

  if (dense.length > 0) {
    let cursor = 0;
    const count = Math.floor(totalLength / step);
    for (let k = 0; k <= count; k++) {
      const targetS = k * step;
      while (cursor < dense.length - 2 && dense[cursor + 1].s < targetS) {
        cursor++;
      }
      const a = dense[cursor];
      const b = dense[Math.min(dense.length - 1, cursor + 1)];
      const segLen = b.s - a.s;
      const frac = segLen > 1e-9 ? clamp((targetS - a.s) / segLen, 0, 1) : 0;
      lut.push({
        s: targetS,
        x: lerp(a.x, b.x, frac),
        y: lerp(a.y, b.y, frac),
        tangentRad: lerpAngle(a.tangentRad, b.tangentRad, frac),
      });
    }

    const lastLut = lut[lut.length - 1];
    const finalDense = dense[dense.length - 1];
    if (!lastLut || totalLength - lastLut.s > 1e-4) {
      lut.push({
        s: totalLength,
        x: finalDense.x,
        y: finalDense.y,
        tangentRad: finalDense.tangentRad,
      });
    }
  }

  return {
    path: {
      routeId,
      segmentIds: segments.map((s) => s.id),
      totalLength,
      lut,
    },
    blockSpans,
  };
}

export function buildTrackPath(
  routeId: string,
  segments: TrackSegmentWithEndpoints[],
  stepMetersOrLookup: number | NodeLookup = 2.0,
  maybeLookup?: NodeLookup,
): TrackPath {
  const stepMeters = typeof stepMetersOrLookup === 'number' ? stepMetersOrLookup : 2.0;
  const nodeLookup = isNodeLookup(stepMetersOrLookup) ? stepMetersOrLookup : maybeLookup;
  return buildRouteWithSpans(routeId, segments, stepMeters, nodeLookup).path;
}

export function samplePathAtArc(
  path: TrackPath,
  s: number,
): { x: number; y: number; tangentRad: number } {
  const { lut } = path;
  if (lut.length === 0) {
    return { x: 0, y: 0, tangentRad: 0 };
  }
  if (lut.length === 1 || s <= lut[0].s) {
    return { x: lut[0].x, y: lut[0].y, tangentRad: lut[0].tangentRad };
  }
  const last = lut[lut.length - 1];
  if (s >= last.s) {
    return { x: last.x, y: last.y, tangentRad: last.tangentRad };
  }

  let lo = 0;
  let hi = lut.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (lut[mid].s <= s) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const a = lut[lo];
  const b = lut[hi];
  const span = b.s - a.s;
  const t = span > 1e-9 ? clamp((s - a.s) / span, 0, 1) : 0;
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    tangentRad: lerpAngle(a.tangentRad, b.tangentRad, t),
  };
}

export function formatMinutesToHHMM(totalMin: number): string {
  const wrapped = ((Math.floor(totalMin) % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatClockSeconds(totalSec: number): string {
  const wrapped = ((Math.floor(totalSec) % 86400) + 86400) % 86400;
  const hh = Math.floor(wrapped / 3600);
  const mm = Math.floor((wrapped % 3600) / 60);
  const ss = wrapped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}
