import type { ActiveTrain, LayerVisibility } from '../types/railway.ts';
import type { TrackSegmentWithEndpoints } from '../utils/math.ts';
import {
  ALL_VISUAL_SEGMENTS,
  DEPOT_SHED,
  PLATFORMS,
  PLATFORM_Y_MAX,
  PLATFORM_Y_MIN,
  PORTAL_COORDS,
  TRACK_NODES,
  getTrackX,
} from '../world/topology.ts';
import type { WorldPalette, ZsssMetar } from '../world/weather.ts';

interface MetroLineSpec {
  id: string;
  name: string;
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

const B1_METRO_LINES: readonly MetroLineSpec[] = [
  {
    id: 'M2',
    name: '2号线',
    color: '#5EBB47',
    width: 14,
    points: [
      { x: -460, y: -56 },
      { x: -160, y: -56 },
      { x: 260, y: -56 },
      { x: 640, y: -56 },
    ],
  },
  {
    id: 'M10',
    name: '10号线',
    color: '#C7A4D5',
    width: 14,
    points: [
      { x: -420, y: 42 },
      { x: -120, y: 42 },
      { x: 260, y: 42 },
      { x: 520, y: 95 },
      { x: 660, y: 170 },
    ],
  },
  {
    id: 'M17',
    name: '17号线',
    color: '#B87353',
    width: 12,
    points: [
      { x: -480, y: -8 },
      { x: -160, y: -8 },
      { x: 48, y: -8 },
    ],
  },
  {
    id: 'AIRPORT_LINK',
    name: '市域机场线',
    color: '#0077C8',
    width: 16,
    points: [
      { x: -460, y: -152 },
      { x: 40, y: -152 },
      { x: 320, y: -152 },
      { x: 660, y: -210 },
    ],
  },
];

interface RainStreak {
  x: number;
  y: number;
  len: number;
  speed: number;
}

const RAIN_STREAKS: RainStreak[] = Array.from({ length: 130 }, (_, i) => ({
  x: ((i * 73) % 1000) / 1000,
  y: ((i * 197) % 1000) / 1000,
  len: 14 + (i % 7) * 3,
  speed: 0.9 + (i % 5) * 0.22,
}));

const MICRO_PASSENGERS: ReadonlyArray<{ x: number; y: number; phase: number; speed: number }> =
  Array.from({ length: 90 }, (_, i) => {
    const rx = ((i * 137) % 390) - 145;
    const ry = ((i * 89) % 310) - 155;
    return {
      x: rx,
      y: ry,
      phase: i * 0.7,
      speed: 0.6 + (i % 4) * 0.25,
    };
  });

function drawWorldText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  font: string,
  color: string,
  align: CanvasTextAlign = 'center',
  baseline: CanvasTextBaseline = 'middle',
  viewRotRad = 0,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, -1);
  if (viewRotRad !== 0) {
    ctx.rotate(-viewRotRad);
  }
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = baseline;
  ctx.fillText(text, 0, 0);
  ctx.restore();
}

function traceSegmentPath(
  ctx: CanvasRenderingContext2D,
  seg: TrackSegmentWithEndpoints,
): void {
  const p0 = seg.fromPos ?? TRACK_NODES[seg.fromNode];
  const pEnd = seg.toPos ?? TRACK_NODES[seg.toNode];
  if (!p0 || !pEnd) return;

  ctx.moveTo(p0.x, p0.y);
  const cps = seg.controlPoints;
  if (!cps || cps.length === 0) {
    ctx.lineTo(pEnd.x, pEnd.y);
  } else if (cps.length === 1) {
    ctx.quadraticCurveTo(cps[0].x, cps[0].y, pEnd.x, pEnd.y);
  } else {
    ctx.bezierCurveTo(cps[0].x, cps[0].y, cps[1].x, cps[1].y, pEnd.x, pEnd.y);
  }
}

export function drawLayer0AndB1(
  ctx: CanvasRenderingContext2D,
  palette: WorldPalette,
  layers: LayerVisibility,
  zoom: number,
  viewRotRad = 0,
): void {
  // Subtle urban blocks flanking AOH
  ctx.fillStyle = palette.urbanBlockBg;
  ctx.fillRect(-540, -1050, 290, 2000);
  ctx.fillRect(320, -1050, 340, 2000);

  // West Hub Plaza & East Skybridge Connection toward TinySHA T2
  ctx.fillStyle = palette.isDark ? 'rgba(30, 41, 59, 0.45)' : 'rgba(203, 213, 225, 0.55)';
  ctx.fillRect(268, -140, 280, 280);

  // Connection arrow toward TinySHA T2 (east)
  ctx.save();
  ctx.strokeStyle = palette.isDark ? 'rgba(96, 165, 250, 0.45)' : 'rgba(37, 99, 235, 0.35)';
  ctx.lineWidth = 3;
  ctx.setLineDash([12, 8]);
  ctx.beginPath();
  ctx.moveTo(276, 0);
  ctx.lineTo(485, 0);
  ctx.stroke();
  ctx.setLineDash([]);
  // Arrowhead pointing +x (East)
  ctx.fillStyle = palette.isDark ? 'rgba(96, 165, 250, 0.7)' : 'rgba(37, 99, 235, 0.55)';
  ctx.beginPath();
  ctx.moveTo(498, 0);
  ctx.lineTo(474, 12);
  ctx.lineTo(474, -12);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  if (layers.labels && zoom >= 0.22) {
    drawWorldText(
      ctx,
      viewRotRad !== 0 ? '↑ TinySHA T2 · 虹桥T2航站楼' : '→ TinySHA T2 · 虹桥T2航站楼',
      385,
      24,
      '600 13px sans-serif',
      palette.mutedText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      '虹桥枢纽西广场',
      -345,
      0,
      '600 14px sans-serif',
      palette.mutedText,
      'center',
      'middle',
      viewRotRad,
    );
  }

  // B1 Underground Metro & Airport Link Transfer Layer
  if (!layers.b1Metro) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const line of B1_METRO_LINES) {
    // Soft underground X-ray glow
    ctx.strokeStyle = line.color;
    ctx.globalAlpha = palette.isDark ? 0.30 : 0.24;
    ctx.lineWidth = line.width;
    ctx.beginPath();
    line.points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();

    // Dashed alignment core
    ctx.globalAlpha = 0.85;
    ctx.lineWidth = 3.2;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    line.points.forEach((p, idx) => (idx === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.stroke();
    ctx.setLineDash([]);

    // Transfer station node ring under AOH concourse
    const transferPt = line.points[1];
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = palette.isDark ? '#0F172A' : '#FFFFFF';
    ctx.strokeStyle = line.color;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.arc(transferPt.x, transferPt.y, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (layers.labels && zoom >= 0.28) {
      drawWorldText(
        ctx,
        `B1 ${line.name}`,
        -255,
        line.points[0].y + 14,
        'bold 11px sans-serif',
        line.color,
        'center',
        'middle',
        viewRotRad,
      );
    }
  }
  ctx.restore();
}

export function drawLayer1TracksAndPlatforms(
  ctx: CanvasRenderingContext2D,
  palette: WorldPalette,
  layers: LayerVisibility,
  zoom: number,
  viewRotRad = 0,
): void {
  if (!layers.f1Tracks) return;

  // Main railway corridor subgrade
  ctx.fillStyle = palette.yardBedBg;
  ctx.fillRect(-176, -245, 448, 490);

  // North throat ballast polygon
  ctx.beginPath();
  ctx.moveTo(-176, 245);
  ctx.lineTo(272, 245);
  ctx.lineTo(245, 1155);
  ctx.lineTo(-125, 1155);
  ctx.closePath();
  ctx.fill();

  // South throat ballast polygon
  ctx.beginPath();
  ctx.moveTo(-176, -245);
  ctx.lineTo(272, -245);
  ctx.lineTo(205, -1155);
  ctx.lineTo(-135, -1155);
  ctx.closePath();
  ctx.fill();

  // Hongqiao EMU Depot apron & lead bed
  ctx.fillStyle = palette.ballastBg;
  ctx.fillRect(DEPOT_SHED.xMin - 18, DEPOT_SHED.yMin - 15, 174, 455);
  ctx.fillRect(-52, -1280, 134, 150);

  // Central yard boundary divider between Comprehensive (20-30) and High-Speed (1-19)
  ctx.fillStyle = palette.isDark ? 'rgba(148, 163, 184, 0.10)' : 'rgba(100, 116, 139, 0.14)';
  ctx.fillRect(-15, PLATFORM_Y_MIN - 15, 30, 480);

  // Sleeper ties on platform tracks (visible when zoomed in)
  if (zoom >= 0.34) {
    ctx.strokeStyle = palette.sleeperColor;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    for (let n = 1; n <= 30; n++) {
      const tx = getTrackX(n);
      for (let y = PLATFORM_Y_MIN + 4; y <= PLATFORM_Y_MAX - 4; y += 4.2) {
        ctx.moveTo(tx - 1.9, y);
        ctx.lineTo(tx + 1.9, y);
      }
    }
    ctx.stroke();
  }

  // Sub-ballast track bed under all segments
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = palette.ballastBg;
  ctx.lineWidth = 3.8;
  ctx.beginPath();
  for (const seg of ALL_VISUAL_SEGMENTS) {
    traceSegmentPath(ctx, seg);
  }
  ctx.stroke();

  // Steel rails
  ctx.strokeStyle = palette.railSteel;
  ctx.lineWidth = 1.9;
  ctx.beginPath();
  for (const seg of ALL_VISUAL_SEGMENTS) {
    traceSegmentPath(ctx, seg);
  }
  ctx.stroke();

  if (zoom >= 0.55) {
    ctx.strokeStyle = palette.railHighlight;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (const seg of ALL_VISUAL_SEGMENTS) {
      traceSegmentPath(ctx, seg);
    }
    ctx.stroke();
  }
  ctx.restore();

  // 16 Platforms with yellow safety lines & numbers
  for (const p of PLATFORMS) {
    const x0 = p.xCenter - p.width / 2;
    const len = p.yMax - p.yMin;

    // Platform concrete slab
    ctx.fillStyle = palette.platformDeck;
    ctx.fillRect(x0, p.yMin, p.width, len);

    // Platform coping border
    ctx.strokeStyle = palette.platformEdge;
    ctx.lineWidth = 0.9;
    ctx.strokeRect(x0, p.yMin, p.width, len);

    // Yellow safety lines on track-facing edges
    ctx.strokeStyle = palette.platformSafetyLine;
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    if (p.leftTrack !== undefined) {
      ctx.moveTo(x0 + 0.9, p.yMin + 4);
      ctx.lineTo(x0 + 0.9, p.yMax - 4);
    }
    if (p.rightTrack !== undefined) {
      ctx.moveTo(x0 + p.width - 0.9, p.yMin + 4);
      ctx.lineTo(x0 + p.width - 0.9, p.yMax - 4);
    }
    ctx.stroke();

    // Platform & Track numbers
    if (layers.labels && zoom >= 0.28) {
      drawWorldText(
        ctx,
        p.id,
        p.xCenter,
        0,
        'bold 8px sans-serif',
        palette.labelText,
        'center',
        'middle',
        viewRotRad,
      );
      if (zoom >= 0.48) {
        if (p.leftTrack !== undefined) {
          drawWorldText(
            ctx,
            `${p.leftTrack}`,
            x0 + 2.4,
            205,
            'bold 7px monospace',
            palette.mutedText,
            'center',
            'middle',
            viewRotRad,
          );
          drawWorldText(
            ctx,
            `${p.leftTrack}`,
            x0 + 2.4,
            -205,
            'bold 7px monospace',
            palette.mutedText,
            'center',
            'middle',
            viewRotRad,
          );
        }
        if (p.rightTrack !== undefined) {
          drawWorldText(
            ctx,
            `${p.rightTrack}`,
            x0 + p.width - 2.4,
            205,
            'bold 7px monospace',
            palette.mutedText,
            'center',
            'middle',
            viewRotRad,
          );
          drawWorldText(
            ctx,
            `${p.rightTrack}`,
            x0 + p.width - 2.4,
            -205,
            'bold 7px monospace',
            palette.mutedText,
            'center',
            'middle',
            viewRotRad,
          );
        }
      }
    }
  }

  // Overhead catenary portal gantries
  ctx.strokeStyle = palette.catenaryColor;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (const gy of [-180, -90, 0, 90, 180]) {
    ctx.moveTo(-158, gy);
    ctx.lineTo(-18, gy);
    ctx.moveTo(18, gy);
    ctx.lineTo(256, gy);
  }
  for (const gy of [360, 680, -360, -680]) {
    ctx.moveTo(-140, gy);
    ctx.lineTo(235, gy);
  }
  ctx.stroke();

  // Hongqiao EMU Depot Inspection Hall
  const shedW = DEPOT_SHED.xMax - DEPOT_SHED.xMin;
  const shedH = DEPOT_SHED.yMax - DEPOT_SHED.yMin;
  ctx.fillStyle = palette.depotShedBg;
  ctx.fillRect(DEPOT_SHED.xMin, DEPOT_SHED.yMin, shedW, shedH);
  ctx.strokeStyle = palette.depotShedBorder;
  ctx.lineWidth = 2;
  ctx.strokeRect(DEPOT_SHED.xMin, DEPOT_SHED.yMin, shedW, shedH);

  // Depot roof bay ribs
  ctx.strokeStyle = palette.roofRib;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let y = DEPOT_SHED.yMin + 32; y < DEPOT_SHED.yMax; y += 36) {
    ctx.moveTo(DEPOT_SHED.xMin, y);
    ctx.lineTo(DEPOT_SHED.xMax, y);
  }
  ctx.stroke();

  if (layers.labels && zoom >= 0.24) {
    drawWorldText(
      ctx,
      DEPOT_SHED.label,
      (DEPOT_SHED.xMin + DEPOT_SHED.xMax) / 2,
      (DEPOT_SHED.yMin + DEPOT_SHED.yMax) / 2,
      'bold 14px sans-serif',
      palette.labelText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      viewRotRad !== 0 ? '高速场 (1–19道 / 1–10台)' : '东侧 · 高速场 (1–19道 / 1–10台)',
      138,
      258,
      'bold 12px sans-serif',
      palette.labelText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      viewRotRad !== 0 ? '综合场 (20–30道 / 11–16台)' : '西侧 · 综合场 (20–30道 / 11–16台)',
      -88,
      258,
      'bold 12px sans-serif',
      palette.labelText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      '京沪高铁方向',
      PORTAL_COORDS.N_JINGHU_OUT.x - 10,
      1182,
      '600 11px sans-serif',
      palette.mutedText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      '沪宁城际方向',
      PORTAL_COORDS.N_HUNING_OUT.x - 10,
      1182,
      '600 11px sans-serif',
      palette.mutedText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      '综合场北咽喉',
      PORTAL_COORDS.N_COMP_OUT.x - 10,
      1182,
      '600 11px sans-serif',
      palette.mutedText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      '南高速联络线',
      PORTAL_COORDS.S_HS_OUT.x - 10,
      -1182,
      '600 11px sans-serif',
      palette.mutedText,
      'center',
      'middle',
      viewRotRad,
    );
    drawWorldText(
      ctx,
      '沪昆 / 沪苏湖方向',
      PORTAL_COORDS.S_HUKUN_OUT.x - 10,
      -1182,
      '600 11px sans-serif',
      palette.mutedText,
      'center',
      'middle',
      viewRotRad,
    );
  }
}

export function drawLayer4ConcourseAndRoof(
  ctx: CanvasRenderingContext2D,
  palette: WorldPalette,
  layers: LayerVisibility,
  trains: readonly ActiveTrain[],
  timeSec: number,
  zoom: number,
  viewRotRad = 0,
): void {
  const boardingTracks = new Set<number>();
  for (const tr of trains) {
    if (tr.state === 'BOARDING') {
      boardingTracks.add(tr.record.assignedTrack);
    }
  }

  // 2F Elevated Concourse Hall
  if (layers.f2Concourse && layers.concourseOpacity > 0.01) {
    ctx.save();
    ctx.globalAlpha = layers.concourseOpacity;

    // Main elevated concourse slab spanning all 16 platforms
    ctx.fillStyle = palette.concourseBg;
    ctx.fillRect(-168, -172, 434, 344);
    ctx.strokeStyle = palette.concourseBorder;
    ctx.lineWidth = 2;
    ctx.strokeRect(-168, -172, 434, 344);

    // East-West skywalk Spine connecting to T2
    ctx.fillRect(266, -34, 95, 68);
    ctx.strokeRect(266, -34, 95, 68);

    // Micro passenger dots circulating in waiting hall
    ctx.fillStyle = palette.isDark ? '#7DD3FC' : '#0284C7';
    for (const pax of MICRO_PASSENGERS) {
      const px = pax.x + Math.sin(timeSec * pax.speed + pax.phase) * 5;
      const py = pax.y + Math.cos(timeSec * pax.speed * 0.8 + pax.phase) * 4;
      ctx.fillRect(px - 0.9, py - 0.9, 1.8, 1.8);
    }

    // A1–A30 / B1–B30 Boarding Gate Badges
    if (layers.labels && zoom >= 0.42) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 5.2);
      for (let n = 1; n <= 30; n++) {
        const gx = getTrackX(n);
        const isBoarding = boardingTracks.has(n);

        for (const [prefix, gy] of [
          ['A', 156],
          ['B', -156],
        ] as const) {
          if (isBoarding) {
            ctx.save();
            ctx.globalAlpha = Math.min(1, layers.concourseOpacity + 0.45);
            ctx.strokeStyle = `rgba(16, 185, 129, ${0.45 + 0.5 * pulse})`;
            ctx.lineWidth = 1.6;
            ctx.beginPath();
            ctx.arc(gx, gy, 5.2 + pulse * 2.2, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
          }

          ctx.fillStyle = isBoarding
            ? '#059669'
            : palette.isDark
              ? 'rgba(15, 23, 42, 0.86)'
              : 'rgba(255, 255, 255, 0.9)';
          ctx.fillRect(gx - 5.2, gy - 3.6, 10.4, 7.2);

          if (zoom >= 0.65) {
            drawWorldText(
              ctx,
              `${prefix}${n}`,
              gx,
              gy,
              'bold 5.2px monospace',
              isBoarding ? '#FFFFFF' : palette.labelText,
              'center',
              'middle',
              viewRotRad,
            );
          }
        }
      }
    }

    if (layers.labels && zoom >= 0.25) {
      const bannerText = '2F 高架候车大厅 (A1–A30 / B1–B30 检票口)';
      ctx.save();
      ctx.translate(48, 173);
      ctx.scale(1, -1);
      if (viewRotRad !== 0) {
        ctx.rotate(-viewRotRad);
      }
      ctx.font = 'bold 13px sans-serif';
      const padX = 8;
      const bw = ctx.measureText(bannerText).width + padX * 2;
      const bh = 18;
      ctx.fillStyle = palette.pillBg;
      ctx.strokeStyle = palette.concourseBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-bw / 2, -bh / 2, bw, bh, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = palette.labelText;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(bannerText, 0, 0);
      ctx.restore();
    }

    ctx.restore();
  }

  // 3F Commercial Mezzanine & Roof Skylight Ribs
  if (layers.f3Roof) {
    ctx.save();
    ctx.fillStyle = palette.isDark
      ? 'rgba(30, 58, 138, 0.18)'
      : 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(-172, -196, 442, 392);
    ctx.strokeStyle = palette.concourseBorder;
    ctx.lineWidth = 2.4;
    ctx.strokeRect(-172, -196, 442, 392);

    // 3F North & South commercial mezzanine strips
    ctx.fillStyle = palette.isDark
      ? 'rgba(56, 189, 248, 0.14)'
      : 'rgba(14, 165, 233, 0.12)';
    ctx.fillRect(-165, 132, 428, 44);
    ctx.fillRect(-165, -176, 428, 44);

    // Skylight steel arch ribs
    ctx.strokeStyle = palette.roofRib;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let y = -180; y <= 180; y += 30) {
      ctx.moveTo(-172, y);
      ctx.lineTo(270, y);
    }
    for (let x = -140; x <= 240; x += 64) {
      ctx.moveTo(x, -196);
      ctx.lineTo(x, 196);
    }
    ctx.stroke();

    if (layers.labels && zoom >= 0.28) {
      drawWorldText(
        ctx,
        '3F 商业夹层 · 穹顶采光天窗',
        48,
        154,
        'bold 12px sans-serif',
        palette.labelText,
        'center',
        'middle',
        viewRotRad,
      );
    }
    ctx.restore();
  }
}

export function drawWeatherOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: WorldPalette,
  weather: ZsssMetar,
  layers: LayerVisibility,
  timeSec: number,
): void {
  if (!layers.weatherFx) return;

  if (palette.ambientTint !== 'rgba(255, 255, 255, 0)') {
    ctx.fillStyle = palette.ambientTint;
    ctx.fillRect(0, 0, width, height);
  }

  if (weather.condition === 'MIST') {
    ctx.fillStyle = palette.isDark
      ? 'rgba(148, 163, 184, 0.12)'
      : 'rgba(226, 232, 240, 0.24)';
    ctx.fillRect(0, 0, width, height);
  }

  if (weather.condition === 'RAIN' || weather.condition === 'STORM') {
    const isStorm = weather.condition === 'STORM';
    ctx.save();
    ctx.strokeStyle = isStorm
      ? 'rgba(186, 230, 253, 0.42)'
      : 'rgba(186, 230, 253, 0.28)';
    ctx.lineWidth = isStorm ? 1.5 : 1.1;
    ctx.beginPath();
    for (const drop of RAIN_STREAKS) {
      const sx = ((drop.x + timeSec * 0.16 * drop.speed) % 1) * width;
      const sy = ((drop.y + timeSec * 0.85 * drop.speed) % 1) * height;
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx - drop.len * 0.24, sy + drop.len);
    }
    ctx.stroke();
    ctx.restore();
  }
}
