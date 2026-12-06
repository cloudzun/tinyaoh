import type { SignalAspect, SignalState, TrackPath } from '../types/railway.ts';
import { clamp, samplePathAtArc } from '../utils/math.ts';

export interface LockedRouteRenderItem {
  path: TrackPath;
  startArc: number;
  endArc: number;
  kind: 'APPROACH' | 'DEPART' | 'DEPOT';
}

interface RouteStyle {
  stroke: string;
  glow: string;
}

const ROUTE_STYLES: Record<LockedRouteRenderItem['kind'], RouteStyle> = {
  APPROACH: {
    stroke: '#f59e0b',
    glow: 'rgba(245, 158, 11, 0.30)',
  },
  DEPART: {
    stroke: '#22c55e',
    glow: 'rgba(34, 197, 94, 0.30)',
  },
  DEPOT: {
    stroke: '#38bdf8',
    glow: 'rgba(56, 189, 248, 0.30)',
  },
};

const ASPECT_STYLES: Record<SignalAspect, { color: string; rgb: string }> = {
  RED: { color: '#ef4444', rgb: '239, 68, 68' },
  YELLOW: { color: '#f59e0b', rgb: '245, 158, 11' },
  GREEN: { color: '#22c55e', rgb: '34, 197, 94' },
};

/**
 * Finds the first LUT index whose arc length `s` is strictly greater than `targetS`.
 */
function findFirstLutIndexAfter(lut: TrackPath['lut'], targetS: number): number {
  let lo = 0;
  let hi = lut.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (lut[mid].s <= targetS) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  return lo;
}

function buildRouteSpanPath(path: TrackPath, startArc: number, endArc: number): Path2D {
  const path2d = new Path2D();
  const startPt = samplePathAtArc(path, startArc);
  path2d.moveTo(startPt.x, startPt.y);

  let idx = findFirstLutIndexAfter(path.lut, startArc);
  while (idx < path.lut.length && path.lut[idx].s < endArc) {
    const pt = path.lut[idx];
    path2d.lineTo(pt.x, pt.y);
    idx++;
  }

  const endPt = samplePathAtArc(path, endArc);
  path2d.lineTo(endPt.x, endPt.y);
  return path2d;
}

/**
 * Draws glowing interlocked route reservations along each active route's LUT span.
 */
export function drawLockedRoutes(
  ctx: CanvasRenderingContext2D,
  routes: LockedRouteRenderItem[],
  zoom: number,
): void {
  if (routes.length === 0) return;

  const timeSec = performance.now() * 0.001;
  const invZoomScale = clamp(0.65 / Math.max(zoom, 0.15), 1.0, 2.2);
  const pulse = 0.78 + 0.22 * Math.sin(timeSec * 3.4);
  const dashOffset = -((timeSec * 22) % 18);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const route of routes) {
    const { path } = route;
    if (path.lut.length < 2) continue;

    const s0 = clamp(route.startArc, 0, path.totalLength);
    const s1 = clamp(route.endArc, 0, path.totalLength);
    if (s1 - s0 < 0.5) continue;

    const style = ROUTE_STYLES[route.kind];
    const spanPath = buildRouteSpanPath(path, s0, s1);

    // Outer soft reservation halo
    ctx.setLineDash([]);
    ctx.globalAlpha = pulse;
    ctx.strokeStyle = style.glow;
    ctx.lineWidth = 5.4 * invZoomScale;
    ctx.stroke(spanPath);

    // Inner continuous translucent ribbon
    ctx.globalAlpha = 0.42;
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = 2.8 * invZoomScale;
    ctx.stroke(spanPath);

    // Animated directional dash core showing travel direction
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = 1.6 * invZoomScale;
    ctx.setLineDash([10, 8]);
    ctx.lineDashOffset = dashOffset;
    ctx.stroke(spanPath);
  }

  ctx.restore();
}

/**
 * Draws railway color-light signals with aspect halos and non-mirrored directional hoods.
 */
export function drawSignals(
  ctx: CanvasRenderingContext2D,
  signals: SignalState[],
  zoom: number,
  isDark: boolean,
): void {
  if (signals.length === 0) return;

  // Compact dots at overview zoom so signal aspects remain legible without mast clutter
  if (zoom < 0.35) {
    const dotRadius = clamp(1.15 / Math.max(zoom, 0.18), 2.4, 4.0);
    ctx.save();
    for (const sig of signals) {
      const style = ASPECT_STYLES[sig.aspect];
      if (isDark) {
        ctx.fillStyle = `rgba(${style.rgb}, 0.28)`;
        ctx.beginPath();
        ctx.arc(sig.x, sig.y, dotRadius * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = isDark ? '#0f172a' : '#1e293b';
      ctx.beginPath();
      ctx.arc(sig.x, sig.y, dotRadius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = style.color;
      ctx.beginPath();
      ctx.arc(sig.x, sig.y, dotRadius * 0.7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
    return;
  }

  const showHalo = isDark || zoom >= 0.55;
  const housingFill = isDark ? '#0f172a' : '#1e293b';
  const mastColor = isDark ? '#94a3b8' : '#475569';

  for (const sig of signals) {
    const style = ASPECT_STYLES[sig.aspect];
    const tangentRad = sig.facingDir === 1 ? Math.PI / 2 : -Math.PI / 2;

    ctx.save();
    ctx.translate(sig.x, sig.y);
    ctx.scale(1, -1); // CRITICAL RULE 1: restore screen-handed space before rotating
    ctx.rotate(-tangentRad);

    // Local +x points in facingDir (north for +1, south for -1)
    if (showHalo) {
      const haloRadius = isDark ? 6.4 : 4.5;
      const grad = ctx.createRadialGradient(0.5, 0, 0.3, 0.5, 0, haloRadius);
      grad.addColorStop(0, `rgba(${style.rgb}, ${isDark ? 0.56 : 0.34})`);
      grad.addColorStop(1, `rgba(${style.rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0.5, 0, haloRadius, 0, Math.PI * 2);
      ctx.fill();
    }

    // Signal mast & base plate behind the head (-x)
    ctx.strokeStyle = mastColor;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(-3.0, -1.15);
    ctx.lineTo(-3.0, 1.15);
    ctx.moveTo(-3.0, 0);
    ctx.lineTo(-0.8, 0);
    ctx.stroke();

    // Signal head housing
    ctx.fillStyle = housingFill;
    ctx.strokeStyle = sig.lockedByTrain ? '#f8fafc' : mastColor;
    ctx.lineWidth = sig.lockedByTrain ? 0.65 : 0.45;
    ctx.beginPath();
    ctx.roundRect(-1.2, -1.65, 3.3, 3.3, 1.45);
    ctx.fill();
    ctx.stroke();

    // Directional signal hood / visor & facing chevron pointing toward +x
    ctx.fillStyle = housingFill;
    ctx.beginPath();
    ctx.moveTo(1.5, -1.35);
    ctx.lineTo(2.7, -0.95);
    ctx.lineTo(2.7, 0.95);
    ctx.lineTo(1.5, 1.35);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = style.color;
    ctx.beginPath();
    ctx.moveTo(3.55, 0);
    ctx.lineTo(2.15, -0.85);
    ctx.lineTo(2.15, 0.85);
    ctx.closePath();
    ctx.fill();

    // Aspect lens
    ctx.fillStyle = style.color;
    ctx.beginPath();
    ctx.arc(0.45, 0, 1.15, 0, Math.PI * 2);
    ctx.fill();

    // Subtle bright lens core
    ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.beginPath();
    ctx.arc(0.75, -0.3, 0.34, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}
