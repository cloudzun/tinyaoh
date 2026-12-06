import './style.css';
import { fetchTrainLiveSnapshot, type TrainLiveSnapshot } from './api/liveRailway.ts';
import { TinyAohHud, type HudViewModel, type LayerToggleKey } from './render/hud.ts';
import type { LockedRouteRenderItem } from './render/signalRenderer.ts';
import { drawLockedRoutes, drawSignals } from './render/signalRenderer.ts';
import {
  drawLayer0AndB1,
  drawLayer1TracksAndPlatforms,
  drawLayer4ConcourseAndRoof,
  drawWeatherOverlay,
} from './render/stationRenderer.ts';
import { createHeadingTestTrains, drawTrains } from './render/trainRenderer.ts';
import { createSimulationEngine, type SimulationEngine, type YardOccupancy } from './sim/physics.ts';
import {
  loadSampleTrainsDataset,
  type TimePlayMode,
  type TrainScheduleStatus,
} from './sim/timetable.ts';
import type { ActiveTrain, LayerVisibility, SignalState, ViewOrientation } from './types/railway.ts';
import { clamp, formatMinutesToHHMM } from './utils/math.ts';
import { worldToLatLon } from './world/projection.ts';
import { CAMERA_PRESETS, INITIAL_SIGNALS, STATION_TOPOLOGY } from './world/topology.ts';
import {
  FALLBACK_ZSSS_METAR,
  fetchZsssMetar,
  resolvePalette,
  type TimeOfDayMode,
  type ZsssMetar,
} from './world/weather.ts';

interface CameraState {
  x: number;
  y: number;
  zoom: number;
  targetX: number;
  targetY: number;
  targetZoom: number;
}

const HUD_REFRESH_INTERVAL_MS = 250;
const ORIENTATION_STORAGE_KEY = 'tinyaoh.orientation';

function getViewRotationRad(orientation: ViewOrientation): number {
  return orientation === 'horizontal' ? -Math.PI / 2 : 0;
}

function screenDeltaToWorldDelta(
  dsx: number,
  dsy: number,
  zoom: number,
  viewRotRad: number,
): { x: number; y: number } {
  const cos = Math.cos(viewRotRad);
  const sin = Math.sin(viewRotRad);
  const u = dsx * cos + dsy * sin;
  const v = -dsx * sin + dsy * cos;
  return { x: u / zoom, y: -v / zoom };
}

function loadSavedOrientation(): ViewOrientation {
  try {
    const saved = window.localStorage.getItem(ORIENTATION_STORAGE_KEY);
    return saved === 'horizontal' ? 'horizontal' : 'vertical';
  } catch {
    return 'vertical';
  }
}

function pickTrainAtWorld(
  wx: number,
  wy: number,
  trains: readonly ActiveTrain[],
  zoom: number,
): string | null {
  const pad = Math.max(4, 14 / Math.max(zoom, 0.14));
  const halfLen = 13.0 + pad;
  const halfWid = 2.3 + pad;

  for (const train of trains) {
    for (const car of train.carTransforms) {
      const dx = wx - car.x;
      const dy = wy - car.y;
      const cosT = Math.cos(car.tangentRad);
      const sinT = Math.sin(car.tangentRad);
      const along = dx * cosT + dy * sinT;
      const perp = -dx * sinT + dy * cosT;
      if (Math.abs(along) <= halfLen && Math.abs(perp) <= halfWid) {
        return train.trainCode;
      }
    }
  }
  return null;
}

function getTrainFocusPoint(train: ActiveTrain): { x: number; y: number } | null {
  if (train.carTransforms.length === 0) return null;
  const midIdx = Math.floor(train.carTransforms.length / 2);
  const car = train.carTransforms[midIdx];
  return { x: car.x, y: car.y };
}

function computeStaticYardOccupancy(trains: readonly ActiveTrain[]): YardOccupancy {
  let hsOccupied = 0;
  let compOccupied = 0;
  const seenTracks = new Set<number>();
  for (const tr of trains) {
    const tk = tr.record.assignedTrack;
    if (seenTracks.has(tk)) continue;
    seenTracks.add(tk);
    if (tk <= 19) hsOccupied++;
    else compOccupied++;
  }
  return {
    hsOccupied,
    hsTotal: 19,
    compOccupied,
    compTotal: 11,
  };
}

async function bootstrap(): Promise<void> {
  const canvasEl = document.getElementById('world-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  if (!canvasEl || !hudRoot) return;

  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;

  const canvas: HTMLCanvasElement = canvasEl;
  const context: CanvasRenderingContext2D = ctx;

  const searchParams = new URLSearchParams(window.location.search);
  const isHeadingTestMode = searchParams.get('testHeadings') === '1';

  let orientation: ViewOrientation = loadSavedOrientation();
  const initialPreset = CAMERA_PRESETS[0];
  const initialZoom = orientation === 'horizontal' && initialPreset.id === 'overview' ? 0.48 : initialPreset.zoom;
  const camera: CameraState = {
    x: initialPreset.x,
    y: initialPreset.y,
    zoom: initialZoom,
    targetX: initialPreset.x,
    targetY: initialPreset.y,
    targetZoom: initialZoom,
  };

  const layers: LayerVisibility = {
    b1Metro: true,
    f1Tracks: true,
    f2Concourse: true,
    f3Roof: false,
    concourseOpacity: 0.36,
    weatherFx: true,
    labels: true,
  };

  let timeMode: TimeOfDayMode = 'auto';
  let activePresetId: string = initialPreset.id;
  let metar: ZsssMetar = FALLBACK_ZSSS_METAR;
  let selectedTrainCode: string | null = null;
  let followTrainCode: string | null = null;
  let cursorWorld = { x: 0, y: 0 };
  const liveSnapshots = new Map<string, TrainLiveSnapshot>();
  const inFlightLiveCodes = new Set<string>();
  let liveLoadingCode: string | null = null;

  let testPaused = false;
  let testSimSpeed = 1;
  let testPlayMode: TimePlayMode = 'SIM';
  let testSimSeconds = 12 * 3600;

  let engine: SimulationEngine | null = null;
  let testTrains: ActiveTrain[] = [];

  if (isHeadingTestMode) {
    testTrains = createHeadingTestTrains(STATION_TOPOLOGY);
  } else {
    try {
      const dataset = await loadSampleTrainsDataset();
      engine = createSimulationEngine(dataset);
    } catch (err) {
      console.error('Failed to load sample trains dataset:', err);
    }
  }

  let hud: TinyAohHud | null = null;

  function getActiveTrains(): ActiveTrain[] {
    if (isHeadingTestMode) return testTrains;
    return engine ? engine.getActiveTrains() : [];
  }

  function buildHudViewModel(): HudViewModel {
    if (engine) {
      const clock = engine.getClock();
      const statuses = engine.getAllTrainStatuses();
      let activeCount = 0;
      let cumulativeCount = 0;
      for (const s of statuses) {
        if (s.status !== 'SCHEDULED') {
          cumulativeCount++;
          if (s.status !== 'COMPLETED') {
            activeCount++;
          }
        }
      }
      return {
        simSeconds: clock.simSeconds,
        playMode: clock.mode,
        simSpeed: clock.speed,
        paused: clock.paused,
        timeMode,
        activePresetId,
        orientation,
        layers: { ...layers },
        metar,
        occupancy: engine.getYardOccupancy(),
        activeCount,
        cumulativeCount,
        totalCount: engine.getDataset().totalCount,
        trainStatuses: statuses,
        selectedTrainCode,
        followTrainCode,
        liveSnapshots,
        liveLoadingCode,
        dispatchLogs: engine.getDispatchLogs(),
        cursorWorld,
        cursorLatLon: worldToLatLon(cursorWorld.x, cursorWorld.y),
        zoom: camera.zoom,
      };
    }

    const testStatuses: TrainScheduleStatus[] = testTrains.map((tr) => ({
      record: tr.record,
      effectiveTrack: tr.record.assignedTrack,
      status: tr.state,
      activeTrain: tr,
    }));

    return {
      simSeconds: testSimSeconds,
      playMode: testPlayMode,
      simSpeed: testSimSpeed,
      paused: testPaused,
      timeMode,
      activePresetId,
      orientation,
      layers: { ...layers },
      metar,
      occupancy: computeStaticYardOccupancy(testTrains),
      activeCount: testTrains.length,
      cumulativeCount: testTrains.length,
      totalCount: testTrains.length,
      trainStatuses: testStatuses,
      selectedTrainCode,
      followTrainCode,
      liveSnapshots,
      liveLoadingCode,
      dispatchLogs: [],
      cursorWorld,
      cursorLatLon: worldToLatLon(cursorWorld.x, cursorWorld.y),
      zoom: camera.zoom,
    };
  }

  function refreshHudNow(): void {
    hud?.update(buildHudViewModel());
  }

  async function triggerLiveQuery(trainCode: string, forceRefresh = false): Promise<void> {
    if (isHeadingTestMode || !engine) return;
    const status = engine.getAllTrainStatuses().find((s) => s.record.trainCode === trainCode);
    if (!status) return;
    if (inFlightLiveCodes.has(trainCode)) return;

    const record = status.record;
    inFlightLiveCodes.add(trainCode);
    liveLoadingCode = trainCode;
    refreshHudNow();

    try {
      const snap = await fetchTrainLiveSnapshot(record, forceRefresh);
      liveSnapshots.set(trainCode, snap);
      if (liveLoadingCode === trainCode) {
        liveLoadingCode = null;
      }
      if (snap.statusSource === 'live') {
        engine.applyLiveDelay(trainCode, snap.delayMinutes);
      }
      if (snap.emuSource === 'live' && snap.emuNos.length > 0) {
        engine.applyLiveEmu(
          trainCode,
          snap.emuNos,
          snap.carCount ?? record.carCount,
          snap.emuModel ?? record.emuModel,
        );
      }
    } finally {
      inFlightLiveCodes.delete(trainCode);
      if (liveLoadingCode === trainCode) {
        liveLoadingCode = null;
      }
      refreshHudNow();
    }
  }

  function applyPreset(presetId: string): void {
    const preset = CAMERA_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    followTrainCode = null;
    activePresetId = preset.id;
    camera.targetX = preset.x;
    camera.targetY = preset.y;
    camera.targetZoom =
      orientation === 'horizontal' && preset.id === 'overview' ? 0.48 : preset.zoom;
    refreshHudNow();
  }

  function setOrientation(next: ViewOrientation): void {
    if (orientation === next) return;
    orientation = next;
    try {
      window.localStorage.setItem(ORIENTATION_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
    if (activePresetId === 'overview') {
      camera.targetZoom = next === 'horizontal' ? 0.48 : CAMERA_PRESETS[0].zoom;
    }
    hud?.showToast(
      next === 'horizontal'
        ? '已切换至横向调度视图（左北右南 · 1–30道自上而下）'
        : '已切换至纵向地图视图（上北下南）',
    );
    refreshHudNow();
  }

  function focusOnTrain(trainCode: string, enableFollow: boolean): void {
    selectedTrainCode = trainCode;
    if (enableFollow) {
      followTrainCode = trainCode;
    }

    const active = getActiveTrains().find((t) => t.trainCode === trainCode);
    if (active) {
      const pt = getTrainFocusPoint(active);
      if (pt) {
        activePresetId = '';
        camera.targetX = pt.x;
        camera.targetY = pt.y;
        if (camera.targetZoom < 0.62) {
          camera.targetZoom = 0.72;
        }
      }
    } else if (enableFollow && engine) {
      const st = engine.getAllTrainStatuses().find((s) => s.record.trainCode === trainCode);
      if (st) {
        const msg =
          st.status === 'COMPLETED'
            ? `${trainCode} 今日已出清站场，当前仅展示时刻详情`
            : `${trainCode} 尚未上线（分配 ${st.effectiveTrack}道），上线后将自动跟踪`;
        hud?.showToast(msg);
      }
    }
    void triggerLiveQuery(trainCode, false);
    refreshHudNow();
  }

  hud = new TinyAohHud(
    hudRoot,
    {
      onPreset: (presetId) => {
        applyPreset(presetId);
      },
      onSetOrientation: (next) => {
        setOrientation(next);
      },
      onTimeMode: (mode) => {
        timeMode = mode;
        refreshHudNow();
      },
      onTogglePause: () => {
        if (engine) {
          engine.setPaused(!engine.getClock().paused);
        } else {
          testPaused = !testPaused;
        }
        refreshHudNow();
      },
      onSetPlayMode: (mode) => {
        if (engine) {
          engine.setMode(mode);
          if (mode === 'LIVE') {
            engine.setPaused(false);
            hud?.showToast('已切换至北京时间实时同步模式');
          }
        } else {
          testPlayMode = mode;
        }
        refreshHudNow();
      },
      onSetSpeed: (speed) => {
        if (engine) {
          if (engine.getClock().mode === 'LIVE') {
            engine.setMode('SIM');
          }
          engine.setSpeed(speed);
        } else {
          testPlayMode = 'SIM';
          testSimSpeed = speed;
        }
        refreshHudNow();
      },
      onJumpToMinutes: (minutes) => {
        if (engine) {
          if (engine.getClock().mode === 'LIVE') {
            engine.setMode('SIM');
          }
          engine.jumpToMinutes(minutes);
          followTrainCode = null;
          hud?.showToast(`已跳转至 ${formatMinutesToHHMM(minutes)} 时刻窗口`);
        } else {
          testSimSeconds = minutes * 60;
        }
        refreshHudNow();
      },
      onToggleLayer: (layerKey: LayerToggleKey) => {
        layers[layerKey] = !layers[layerKey];
        refreshHudNow();
      },
      onSetConcourseOpacity: (opacity) => {
        layers.concourseOpacity = clamp(opacity, 0, 1);
        if (layers.concourseOpacity > 0.01 && !layers.f2Concourse) {
          layers.f2Concourse = true;
        }
        refreshHudNow();
      },
      onSelectTrain: (trainCode) => {
        focusOnTrain(trainCode, true);
      },
      onToggleFollow: (trainCode) => {
        if (followTrainCode === trainCode) {
          followTrainCode = null;
          refreshHudNow();
        } else {
          focusOnTrain(trainCode, true);
        }
      },
      onRefreshTrainLive: (trainCode) => {
        void triggerLiveQuery(trainCode, true);
      },
      onCloseInspector: () => {
        selectedTrainCode = null;
        followTrainCode = null;
        refreshHudNow();
      },
    },
    buildHudViewModel(),
  );

  if (isHeadingTestMode) {
    hud.showToast('M1 朝向验证模式已启用 (?testHeadings=1)');
  } else if (!engine) {
    hud.showToast('时刻表数据集加载失败，当前仅显示站场拓扑');
  } else if (engine.getActiveTrains().length === 0) {
    hud.showToast('当前为北京时间夜间检修时段，可点击顶部 06:30 / 12:00 / 22:30 演练高峰车流');
  }

  void fetchZsssMetar().then((data) => {
    metar = data;
    refreshHudNow();
  });

  function screenToWorld(screenX: number, screenY: number): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    const dw = screenDeltaToWorldDelta(
      screenX - rect.width / 2,
      screenY - rect.height / 2,
      camera.zoom,
      getViewRotationRad(orientation),
    );
    return {
      x: camera.x + dw.x,
      y: camera.y + dw.y,
    };
  }

  function zoomAt(factor: number, screenX: number, screenY: number): void {
    const rect = canvas.getBoundingClientRect();
    const viewRotRad = getViewRotationRad(orientation);
    const dsx = screenX - rect.width / 2;
    const dsy = screenY - rect.height / 2;
    const dwBefore = screenDeltaToWorldDelta(dsx, dsy, camera.zoom, viewRotRad);
    const wxBefore = camera.x + dwBefore.x;
    const wyBefore = camera.y + dwBefore.y;
    const nextZoom = clamp(camera.targetZoom * factor, 0.14, 3.2);
    camera.targetZoom = nextZoom;
    camera.zoom = nextZoom;
    if (!followTrainCode) {
      const dwAfter = screenDeltaToWorldDelta(dsx, dsy, nextZoom, viewRotRad);
      camera.targetX = wxBefore - dwAfter.x;
      camera.targetY = wyBefore - dwAfter.y;
      camera.x = camera.targetX;
      camera.y = camera.targetY;
    }
    activePresetId = '';
  }

  function handleCanvasPick(clientX: number, clientY: number): void {
    const w = screenToWorld(clientX, clientY);
    const picked = pickTrainAtWorld(w.x, w.y, getActiveTrains(), camera.zoom);
    if (picked) {
      selectedTrainCode = picked;
      void triggerLiveQuery(picked, false);
    } else {
      selectedTrainCode = null;
      followTrainCode = null;
    }
    refreshHudNow();
  }

  // Mouse pan / click pick / wheel zoom
  let dragging = false;
  let dragMoved = false;
  let lastPointer = { x: 0, y: 0 };

  canvas.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    dragging = true;
    dragMoved = false;
    lastPointer = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener('mousemove', (e) => {
    cursorWorld = screenToWorld(e.clientX, e.clientY);
    if (dragging) {
      const dx = e.clientX - lastPointer.x;
      const dy = e.clientY - lastPointer.y;
      if (Math.hypot(dx, dy) > 3) {
        dragMoved = true;
        followTrainCode = null;
      }
      lastPointer = { x: e.clientX, y: e.clientY };
      const dw = screenDeltaToWorldDelta(dx, dy, camera.zoom, getViewRotationRad(orientation));
      camera.targetX -= dw.x;
      camera.targetY -= dw.y;
      camera.x = camera.targetX;
      camera.y = camera.targetY;
      activePresetId = '';
    }
  });

  window.addEventListener('mouseup', (e) => {
    if (!dragging) return;
    dragging = false;
    if (!dragMoved) {
      handleCanvasPick(e.clientX, e.clientY);
    }
  });

  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(factor, e.clientX, e.clientY);
      cursorWorld = screenToWorld(e.clientX, e.clientY);
      refreshHudNow();
    },
    { passive: false },
  );

  // Touch pan, pinch zoom & single-tap pick
  let touchDragging = false;
  let touchMoved = false;
  let touchStartPos = { x: 0, y: 0 };
  let lastTouchDist = 0;
  let lastTouchCenter = { x: 0, y: 0 };

  canvas.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length === 1) {
        touchDragging = true;
        touchMoved = false;
        const tx = e.touches[0].clientX;
        const ty = e.touches[0].clientY;
        touchStartPos = { x: tx, y: ty };
        lastTouchCenter = { x: tx, y: ty };
      } else if (e.touches.length === 2) {
        touchDragging = false;
        touchMoved = true;
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        lastTouchDist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        lastTouchCenter = {
          x: (t0.clientX + t1.clientX) / 2,
          y: (t0.clientY + t1.clientY) / 2,
        };
      }
    },
    { passive: true },
  );

  canvas.addEventListener(
    'touchmove',
    (e) => {
      e.preventDefault();
      if (e.touches.length === 1 && touchDragging) {
        const tx = e.touches[0].clientX;
        const ty = e.touches[0].clientY;
        const dx = tx - lastTouchCenter.x;
        const dy = ty - lastTouchCenter.y;
        if (Math.hypot(tx - touchStartPos.x, ty - touchStartPos.y) > 6) {
          touchMoved = true;
          followTrainCode = null;
        }
        lastTouchCenter = { x: tx, y: ty };
        const dw = screenDeltaToWorldDelta(dx, dy, camera.zoom, getViewRotationRad(orientation));
        camera.targetX -= dw.x;
        camera.targetY -= dw.y;
        camera.x = camera.targetX;
        camera.y = camera.targetY;
        activePresetId = '';
      } else if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
        const cx = (t0.clientX + t1.clientX) / 2;
        const cy = (t0.clientY + t1.clientY) / 2;
        if (lastTouchDist > 0) {
          zoomAt(dist / lastTouchDist, cx, cy);
        }
        lastTouchDist = dist;
        lastTouchCenter = { x: cx, y: cy };
      }
    },
    { passive: false },
  );

  canvas.addEventListener('touchend', (e) => {
    if (touchDragging && !touchMoved && e.changedTouches.length > 0) {
      const t = e.changedTouches[0];
      handleCanvasPick(t.clientX, t.clientY);
    }
    if (e.touches.length === 0) {
      touchDragging = false;
      lastTouchDist = 0;
    }
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA';

    if (e.key === 'Escape') {
      const closedPanel = hud?.closeFloatingPanels() ?? false;
      if (selectedTrainCode !== null || followTrainCode !== null || closedPanel) {
        selectedTrainCode = null;
        followTrainCode = null;
        refreshHudNow();
      }
      return;
    }

    if (isTyping) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (engine) {
        engine.setPaused(!engine.getClock().paused);
      } else {
        testPaused = !testPaused;
      }
      refreshHudNow();
    } else if (e.key === 'r' || e.key === 'R') {
      applyPreset('overview');
    } else if (e.key === 'o' || e.key === 'O') {
      setOrientation(orientation === 'vertical' ? 'horizontal' : 'vertical');
    }
  });

  let prevTs = performance.now();
  let lastHudSyncTs = 0;

  function frame(ts: number): void {
    const dtRealSec = Math.min(0.05, Math.max(0.001, (ts - prevTs) / 1000));
    prevTs = ts;
    const timeSec = ts / 1000;

    // Step simulation
    if (engine) {
      engine.step(dtRealSec);
    }

    const activeTrains = getActiveTrains();
    const signals: SignalState[] = isHeadingTestMode
      ? INITIAL_SIGNALS
      : engine
        ? engine.getSignals()
        : [];
    const lockedRoutes: LockedRouteRenderItem[] = isHeadingTestMode
      ? []
      : engine
        ? engine.getLockedRoutes()
        : [];

    // Camera follow active train smoothly
    if (followTrainCode) {
      const followed = activeTrains.find((t) => t.trainCode === followTrainCode);
      if (followed) {
        const pt = getTrainFocusPoint(followed);
        if (pt) {
          camera.targetX = pt.x;
          camera.targetY = pt.y;
          activePresetId = '';
        }
      } else if (!isHeadingTestMode && engine) {
        // Clear follow once train exits station control
        const st = engine.getAllTrainStatuses().find((s) => s.record.trainCode === followTrainCode);
        if (st && st.status === 'COMPLETED') {
          followTrainCode = null;
        }
      }
    }

    // DPR-aware canvas resize
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    const targetW = Math.max(1, Math.round(rect.width * dpr));
    const targetH = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    // Smooth camera interpolation
    const damp = 1 - Math.exp(-10 * dtRealSec);
    camera.x += (camera.targetX - camera.x) * damp;
    camera.y += (camera.targetY - camera.y) * damp;
    camera.zoom += (camera.targetZoom - camera.zoom) * damp;

    const simMinutes = engine ? engine.getClock().simSeconds / 60 : testSimSeconds / 60;
    const palette = resolvePalette(timeMode, simMinutes);

    context.save();
    context.scale(dpr, dpr);

    // Clear background
    context.fillStyle = palette.landBg;
    context.fillRect(0, 0, rect.width, rect.height);

    // World camera transform (+x East, +y North => scale Y by -zoom; optional -90deg horizontal rotation)
    const viewRotRad = getViewRotationRad(orientation);
    context.save();
    context.translate(rect.width / 2, rect.height / 2);
    if (viewRotRad !== 0) {
      context.rotate(viewRotRad);
    }
    context.scale(camera.zoom, -camera.zoom);
    context.translate(-camera.x, -camera.y);

    // Strict 7-stage render pipeline
    drawLayer0AndB1(context, palette, layers, camera.zoom, viewRotRad);
    drawLayer1TracksAndPlatforms(context, palette, layers, camera.zoom, viewRotRad);
    drawLockedRoutes(context, lockedRoutes, camera.zoom);
    drawSignals(context, signals, camera.zoom, palette.isDark);
    drawTrains(
      context,
      activeTrains,
      palette,
      selectedTrainCode,
      layers.labels,
      camera.zoom,
      timeSec,
      viewRotRad,
    );
    drawLayer4ConcourseAndRoof(
      context,
      palette,
      layers,
      activeTrains,
      timeSec,
      camera.zoom,
      viewRotRad,
    );

    context.restore(); // exit world transform

    drawWeatherOverlay(context, rect.width, rect.height, palette, metar, layers, timeSec);

    context.restore();

    // Throttle HUD update to 250ms
    if (ts - lastHudSyncTs >= HUD_REFRESH_INTERVAL_MS) {
      lastHudSyncTs = ts;
      refreshHudNow();
    }

    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}

void bootstrap();
