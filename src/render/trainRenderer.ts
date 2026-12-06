import type { ActiveTrain, AohTrainRecord, RoutePathInfo, TrackPath } from '../types/railway.ts';
import { samplePathAtArc } from '../utils/math.ts';
import { STATION_TOPOLOGY, type PortalId } from '../world/topology.ts';
import type { WorldPalette } from '../world/weather.ts';

export const CAR_PITCH_M = 25.5;
export const COUPLER_GAP_M = 2.5;

interface LiveryStyle {
  body: string;
  roof: string;
  accent: string;
  noseCap: string;
  border: string;
}

function getLiveryStyle(emuModel: string): LiveryStyle {
  const upper = emuModel.toUpperCase();
  if (upper.startsWith('CR400AF')) {
    return {
      body: '#F1F5F9',
      roof: '#CBD5E1',
      accent: '#DC2626',
      noseCap: '#B91C1C',
      border: 'rgba(15, 23, 42, 0.45)',
    };
  }
  if (upper.startsWith('CR400BF')) {
    return {
      body: '#FAF6EC',
      roof: '#E5DEC9',
      accent: '#D97706',
      noseCap: '#B45309',
      border: 'rgba(69, 26, 3, 0.42)',
    };
  }
  return {
    body: '#F8FAFC',
    roof: '#DCE5F0',
    accent: '#2563EB',
    noseCap: '#1D4ED8',
    border: 'rgba(15, 23, 42, 0.42)',
  };
}

export function computeCarTransforms(
  path: TrackPath,
  frontArcMeters: number,
  carCount: 8 | 16,
): ActiveTrain['carTransforms'] {
  const cars: ActiveTrain['carTransforms'] = [];
  for (let k = 0; k < carCount; k++) {
    const coupledOffset = carCount === 16 && k >= 8 ? COUPLER_GAP_M : 0;
    const s = frontArcMeters - (k + 0.5) * CAR_PITCH_M - coupledOffset;
    const sample = samplePathAtArc(path, s);
    cars.push({
      carIndex: k,
      x: sample.x,
      y: sample.y,
      tangentRad: sample.tangentRad,
      isHead: k === 0,
      isTail: k === carCount - 1,
      isCouplerGapAfter: carCount === 16 && k === 7,
    });
  }
  return cars;
}

function drawCarriageSprite(
  ctx: CanvasRenderingContext2D,
  car: ActiveTrain['carTransforms'][number],
  carCount: 8 | 16,
  livery: LiveryStyle,
  isBoarding: boolean,
  isSelected: boolean,
  isDark: boolean,
  timeSec: number,
): void {
  const halfW = 2.2;
  const halfL = 12.0;
  const isFrontNose = car.isHead || (carCount === 16 && car.carIndex === 8);
  const isRearTail = car.isTail || car.isCouplerGapAfter;

  const frontEnd = isFrontNose ? 6.5 : halfL;
  const rearEnd = isRearTail ? -6.5 : -halfL;
  const noseTip = 13.0;
  const tailTip = -13.0;

  if (isSelected) {
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(
      (isRearTail ? tailTip : rearEnd) - 1.2,
      -halfW - 1.2,
      (isFrontNose ? noseTip : frontEnd) - (isRearTail ? tailTip : rearEnd) + 2.4,
      halfW * 2 + 2.4,
    );
  }

  // Headlight fan projecting forward (+x) from leading cab
  if (car.isHead && !isBoarding) {
    const coneLen = isDark ? 88 : 42;
    const grad = ctx.createLinearGradient(noseTip, 0, noseTip + coneLen, 0);
    grad.addColorStop(0, isDark ? 'rgba(254, 249, 195, 0.58)' : 'rgba(254, 249, 195, 0.30)');
    grad.addColorStop(1, 'rgba(254, 249, 195, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(noseTip - 0.5, -1.2);
    ctx.lineTo(noseTip + coneLen, -13);
    ctx.lineTo(noseTip + coneLen, 13);
    ctx.lineTo(noseTip - 0.5, 1.2);
    ctx.closePath();
    ctx.fill();
  }

  // Main streamlined body silhouette (nose at +x, tail at -x)
  ctx.beginPath();
  ctx.moveTo(rearEnd, -halfW);
  ctx.lineTo(frontEnd, -halfW);
  if (isFrontNose) {
    ctx.quadraticCurveTo(noseTip - 1.5, -halfW * 0.85, noseTip, -0.45);
    ctx.lineTo(noseTip, 0.45);
    ctx.quadraticCurveTo(noseTip - 1.5, halfW * 0.85, frontEnd, halfW);
  } else {
    ctx.lineTo(frontEnd, halfW);
  }
  ctx.lineTo(rearEnd, halfW);
  if (isRearTail) {
    ctx.quadraticCurveTo(tailTip + 1.5, halfW * 0.85, tailTip, 0.45);
    ctx.lineTo(tailTip, -0.45);
    ctx.quadraticCurveTo(tailTip + 1.5, -halfW * 0.85, rearEnd, -halfW);
  } else {
    ctx.lineTo(rearEnd, -halfW);
  }
  ctx.closePath();

  ctx.fillStyle = livery.body;
  ctx.fill();
  ctx.strokeStyle = livery.border;
  ctx.lineWidth = 0.55;
  ctx.stroke();

  // Roof ridge & AC fairing pods
  ctx.fillStyle = livery.roof;
  ctx.fillRect(rearEnd + 1.2, -1.0, frontEnd - rearEnd - 2.4, 2.0);

  // Side livery stripes (Fuxing crimson/gold or CRH cobalt blue)
  ctx.fillStyle = livery.accent;
  ctx.fillRect(rearEnd + 0.6, -halfW + 0.28, frontEnd - rearEnd - 1.2, 0.48);
  ctx.fillRect(rearEnd + 0.6, halfW - 0.76, frontEnd - rearEnd - 1.2, 0.48);

  // Nose / tail painted fairing & wraparound windshield
  if (isFrontNose) {
    ctx.fillStyle = livery.noseCap;
    ctx.beginPath();
    ctx.moveTo(frontEnd + 2.5, -1.35);
    ctx.quadraticCurveTo(noseTip - 1.0, -1.1, noseTip, -0.4);
    ctx.lineTo(noseTip, 0.4);
    ctx.quadraticCurveTo(noseTip - 1.0, 1.1, frontEnd + 2.5, 1.35);
    ctx.closePath();
    ctx.fill();

    // Windshield visor
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(frontEnd + 0.3, -1.45, 2.3, 2.9);

    // Headlight lenses
    if (car.isHead) {
      ctx.fillStyle = '#FEF08A';
      ctx.beginPath();
      ctx.arc(noseTip - 0.8, -0.95, 0.45, 0, Math.PI * 2);
      ctx.arc(noseTip - 0.8, 0.95, 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (isRearTail) {
    ctx.fillStyle = livery.noseCap;
    ctx.beginPath();
    ctx.moveTo(rearEnd - 2.5, -1.35);
    ctx.quadraticCurveTo(tailTip + 1.0, -1.1, tailTip, -0.4);
    ctx.lineTo(tailTip, 0.4);
    ctx.quadraticCurveTo(tailTip + 1.0, 1.1, rearEnd - 2.5, 1.35);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.fillRect(rearEnd - 2.6, -1.45, 2.3, 2.9);

    // Red tail marker lights
    if (car.isTail) {
      ctx.fillStyle = '#EF4444';
      ctx.beginPath();
      ctx.arc(tailTip + 0.8, -0.95, 0.5, 0, Math.PI * 2);
      ctx.arc(tailTip + 0.8, 0.95, 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Coupled 8+8 drawbar link behind car index 7
  if (car.isCouplerGapAfter) {
    ctx.fillStyle = '#334155';
    ctx.fillRect(tailTip - 2.5, -0.35, 2.7, 0.7);
  }

  // Pantograph frame on cars 1, 5, 9, 13
  if (car.carIndex % 4 === 1) {
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 0.55;
    ctx.strokeRect(-2.2, -1.1, 4.4, 2.2);
  }

  // Boarding door indicator LEDs along car sides
  if (isBoarding) {
    const pulse = 0.55 + 0.45 * Math.sin(timeSec * 6.0);
    ctx.fillStyle = `rgba(16, 185, 129, ${pulse})`;
    for (const dx of [-8.2, 8.2]) {
      ctx.fillRect(dx - 0.7, -halfW - 0.35, 1.4, 0.45);
      ctx.fillRect(dx - 0.7, halfW - 0.1, 1.4, 0.45);
    }
  }
}

export function drawTrains(
  ctx: CanvasRenderingContext2D,
  trains: readonly ActiveTrain[],
  palette: WorldPalette,
  selectedTrainCode: string | null,
  showLabels: boolean,
  zoom: number,
  timeSec: number,
  viewRotRad = 0,
): void {
  for (const train of trains) {
    const isSelected = train.trainCode === selectedTrainCode;
    const isBoarding = train.state === 'BOARDING';
    const livery = getLiveryStyle(train.record.emuModel);

    // Draw tail-to-head so leading nose cone sits cleanly on top
    for (let i = train.carTransforms.length - 1; i >= 0; i--) {
      const car = train.carTransforms[i];
      ctx.save();
      ctx.translate(car.x, car.y);
      ctx.scale(1, -1); // CRITICAL RULE 1: restore screen-handed space before rotate(-tangentRad)
      ctx.rotate(-car.tangentRad);
      drawCarriageSprite(
        ctx,
        car,
        train.record.carCount,
        livery,
        isBoarding,
        isSelected,
        palette.isDark,
        timeSec,
      );
      ctx.restore();
    }

    // Upright train label pill
    if (showLabels && (isSelected || zoom >= 0.32) && train.carTransforms.length > 0) {
      const head = train.carTransforms[0];
      const text = `${train.trainCode} · ${train.record.assignedTrack}道`;
      ctx.save();
      ctx.translate(head.x, head.y);
      ctx.scale(1, -1); // Upright text without world Y-flip
      if (viewRotRad !== 0) {
        ctx.rotate(-viewRotRad);
      }
      ctx.font = 'bold 10px monospace';
      const tw = ctx.measureText(text).width;
      const pw = tw + 10;
      const ph = 15;
      const offsetY = -18;
      ctx.fillStyle = isSelected ? 'rgba(245, 158, 11, 0.94)' : palette.pillBg;
      ctx.strokeStyle = isSelected ? '#FFFFFF' : palette.pillBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-pw / 2, offsetY - ph / 2, pw, ph, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isSelected ? '#0F172A' : palette.labelText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 0, offsetY);
      ctx.restore();
    }
  }
}

export interface TopologyLike {
  getRoutePath: (fromPortal: PortalId, trackNumber: number, toPortal: PortalId) => RoutePathInfo;
}

function makeTestRecord(
  trainCode: string,
  emuModel: string,
  carCount: 8 | 16,
  assignedTrack: number,
  role: AohTrainRecord['role'],
): AohTrainRecord {
  return {
    trainCode,
    trainNo12306: `TEST_${trainCode}`,
    trainClass: '高速',
    startStation: '测试始发',
    endStation: '测试终到',
    role,
    aohArriveMin: 540,
    aohDepartMin: 550,
    yard: assignedTrack <= 19 ? 'HIGH_SPEED' : 'COMPREHENSIVE',
    assignedTrack,
    gateLabel: `A${assignedTrack} / B${assignedTrack}`,
    emuNos: [`${emuModel}-TEST`],
    carCount,
    emuModel,
    stops: [],
  };
}

/**
 * Places 3 static heading verification trains:
 * 1. Northbound (+y, tangentRad = +π/2) on Track 2
 * 2. Southbound (-y, tangentRad = -π/2) on Track 18 (16-car coupled 8+8)
 * 3. Southeast diagonal (tangentRad ≈ -π/4) traversing a south throat Bezier turnout
 */
export function createHeadingTestTrains(
  topology: TopologyLike = STATION_TOPOLOGY,
): ActiveTrain[] {
  // 1. Northbound on Track 2 (+y, tangentRad = +π/2)
  const nbRoute = topology.getRoutePath('S_HS_IN', 2, 'N_JINGHU_OUT');
  const nbFrontArc = nbRoute.stopFrontArc - 25;
  const nbRecord = makeTestRecord('G2-NB', 'CR400AF', 8, 2, 'THROUGH');

  // 2. Southbound on Track 18 (-y, tangentRad = -π/2) — 16-car coupled 8+8
  const sbRoute = topology.getRoutePath('N_JINGHU_IN', 18, 'S_HS_OUT');
  const sbFrontArc = sbRoute.stopFrontArc;
  const sbRecord = makeTestRecord('G18-SB', 'CR400BF', 16, 18, 'THROUGH');

  // 3. Southeast diagonal on south throat Bezier curve (tangentRad ≈ -π/4)
  const seRoute = topology.getRoutePath('N_COMP_IN', 20, 'S_HS_OUT');
  let bestArc = seRoute.stopFrontArc + 480;
  let bestErr = Infinity;
  for (const sample of seRoute.path.lut) {
    if (sample.y < -560 && sample.y > -860) {
      const err = Math.abs(sample.tangentRad - -Math.PI / 4);
      if (err < bestErr) {
        bestErr = err;
        bestArc = sample.s;
      }
    }
  }
  const seRecord = makeTestRecord('D-SE45', 'CRH380B', 8, 20, 'THROUGH');

  return [
    {
      trainCode: nbRecord.trainCode,
      record: nbRecord,
      state: 'APPROACHING',
      currentPath: nbRoute.path,
      frontArcMeters: nbFrontArc,
      speedMps: 0,
      targetSpeedMps: 0,
      dwellRemainingSec: 0,
      carTransforms: computeCarTransforms(nbRoute.path, nbFrontArc, nbRecord.carCount),
    },
    {
      trainCode: sbRecord.trainCode,
      record: sbRecord,
      state: 'APPROACHING',
      currentPath: sbRoute.path,
      frontArcMeters: sbFrontArc,
      speedMps: 0,
      targetSpeedMps: 0,
      dwellRemainingSec: 0,
      carTransforms: computeCarTransforms(sbRoute.path, sbFrontArc, sbRecord.carCount),
    },
    {
      trainCode: seRecord.trainCode,
      record: seRecord,
      state: 'DEPARTING',
      currentPath: seRoute.path,
      frontArcMeters: bestArc,
      speedMps: 0,
      targetSpeedMps: 0,
      dwellRemainingSec: 0,
      carTransforms: computeCarTransforms(seRoute.path, bestArc, seRecord.carCount),
    },
  ];
}
