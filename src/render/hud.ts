import type { TrainLiveSnapshot } from '../api/liveRailway.ts';
import type { SimTrainRuntime, YardOccupancy } from '../sim/physics.ts';
import {
  getScheduledWindow,
  isMinuteInWindow,
  type TimePlayMode,
  type TrainScheduleStatus,
} from '../sim/timetable.ts';
import type {
  ActiveTrain,
  DispatchLogEntry,
  LayerVisibility,
  TrainOperationalState,
  TrainRole,
  ViewOrientation,
} from '../types/railway.ts';
import { formatClockSeconds, formatMinutesToHHMM } from '../utils/math.ts';
import { CAMERA_PRESETS } from '../world/topology.ts';
import type { TimeOfDayMode, WeatherCondition, ZsssMetar } from '../world/weather.ts';

export type LayerToggleKey =
  | 'f3Roof'
  | 'f2Concourse'
  | 'f1Tracks'
  | 'b1Metro'
  | 'labels'
  | 'weatherFx';

export interface HudActions {
  onPreset: (presetId: string) => void;
  onSetOrientation: (orientation: ViewOrientation) => void;
  onTimeMode: (mode: TimeOfDayMode) => void;
  onTogglePause: () => void;
  onSetPlayMode: (mode: TimePlayMode) => void;
  onSetSpeed: (speed: number) => void;
  onJumpToMinutes: (minutes: number) => void;
  onToggleLayer: (layerKey: LayerToggleKey) => void;
  onSetConcourseOpacity: (opacity: number) => void;
  onSelectTrain: (trainCode: string) => void;
  onToggleFollow: (trainCode: string) => void;
  onRefreshTrainLive: (trainCode: string) => void;
  onCloseInspector: () => void;
}

export interface HudViewModel {
  simSeconds: number;
  playMode: TimePlayMode;
  simSpeed: number;
  paused: boolean;
  timeMode: TimeOfDayMode;
  activePresetId: string;
  orientation: ViewOrientation;
  layers: LayerVisibility;
  metar: ZsssMetar;
  occupancy: YardOccupancy;
  activeCount: number;
  cumulativeCount: number;
  totalCount: number;
  trainStatuses: TrainScheduleStatus[];
  selectedTrainCode: string | null;
  followTrainCode: string | null;
  liveSnapshots: ReadonlyMap<string, TrainLiveSnapshot>;
  liveLoadingCode: string | null;
  dispatchLogs: readonly DispatchLogEntry[];
  cursorWorld: { x: number; y: number };
  cursorLatLon: { lat: number; lon: number };
  zoom: number;
}

type YardFilter = 'ALL' | 'HIGH_SPEED' | 'COMPREHENSIVE';
type StateFilter = 'ALL' | 'ACTIVE' | 'BOARDING' | 'MOVING';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function weatherBadgeInfo(cond: WeatherCondition): { icon: string; label: string } {
  switch (cond) {
    case 'STORM':
      return { icon: '⛈', label: '雷雨' };
    case 'RAIN':
      return { icon: '🌧', label: '小雨' };
    case 'MIST':
      return { icon: '🌫', label: '轻雾' };
    case 'CLOUDY':
      return { icon: '☁', label: '多云' };
    case 'CLEAR':
      return { icon: '☀', label: '晴' };
  }
}

function roleLabelZh(role: TrainRole): string {
  switch (role) {
    case 'ORIGINATING':
      return '虹桥始发';
    case 'TERMINATING':
      return '终到虹桥';
    case 'THROUGH':
      return '经停过路';
  }
}

function stateBadgeInfo(
  status: TrainOperationalState | 'SCHEDULED',
  waitingSignal = false,
): { label: string; tone: 'emerald' | 'amber' | 'sky' | 'slate' | 'dim' } {
  switch (status) {
    case 'DEPOT_OUTBOUND':
      return { label: waitingSignal ? '出库等信号' : '动车所出库', tone: 'sky' };
    case 'APPROACHING':
      return { label: waitingSignal ? '进站等信号' : '进站接近', tone: 'amber' };
    case 'BOARDING':
      return { label: waitingSignal ? '待开放出站' : '站台检票', tone: 'emerald' };
    case 'DEPARTING':
      return { label: '出站发车', tone: 'sky' };
    case 'DEPOT_INBOUND':
      return { label: '回动车所', tone: 'slate' };
    case 'COMPLETED':
      return { label: '已出清', tone: 'dim' };
    case 'SCHEDULED':
      return { label: '计划待发', tone: 'dim' };
  }
}

function isWaitingSignal(activeTrain: ActiveTrain | null): boolean {
  if (!activeTrain || !('waitingSignal' in activeTrain)) return false;
  return Boolean((activeTrain as SimTrainRuntime).waitingSignal);
}

/**
 * 12306 实况是否实际不可用：无预计时刻，或返回“失败 / 暂无 / 未开检”类提示时，
 * 都不应落到绿色“正点”，而应显示中性“无实况”。
 */
function isLiveStatusUnavailable(snap: TrainLiveSnapshot): boolean {
  if (!snap.estimatedTime) {
    return true;
  }
  return /失败|暂无|未开检/.test(snap.statusMessage ?? '');
}

function liveryBadgeClass(emuModel: string): string {
  const upper = emuModel.toUpperCase();
  if (upper.startsWith('CR400AF')) return 'af';
  if (upper.startsWith('CR400BF')) return 'bf';
  return 'crh';
}

function formatAohScheduleCell(item: TrainScheduleStatus): string {
  const { aohArriveMin, aohDepartMin, role } = item.record;
  if (role === 'ORIGINATING') {
    return aohDepartMin !== null ? `发 ${formatMinutesToHHMM(aohDepartMin)}` : '--:--';
  }
  if (role === 'TERMINATING') {
    return aohArriveMin !== null ? `到 ${formatMinutesToHHMM(aohArriveMin)}` : '--:--';
  }
  const arr = aohArriveMin !== null ? formatMinutesToHHMM(aohArriveMin) : '--:--';
  const dep = aohDepartMin !== null ? formatMinutesToHHMM(aohDepartMin) : '--:--';
  return `${arr} / ${dep}`;
}

export class TinyAohHud {
  private readonly root: HTMLElement;
  private readonly actions: HudActions;

  private topBarEl!: HTMLElement;
  private clockEl!: HTMLElement;
  private statsEl!: HTMLElement;
  private occHsTextEl!: HTMLElement;
  private occHsBarEl!: HTMLElement;
  private occCompTextEl!: HTMLElement;
  private occCompBarEl!: HTMLElement;
  private metarBtnEl!: HTMLButtonElement;
  private metarPopoverEl!: HTMLElement;
  private pauseBtnEl!: HTMLButtonElement;
  private opacitySliderEl!: HTMLInputElement;
  private opacityValEl!: HTMLElement;
  private drawerToggleBtnEl!: HTMLButtonElement;
  private trainDrawerEl!: HTMLElement;
  private drawerCountEl!: HTMLElement;
  private truncHintEl!: HTMLElement;
  private searchInputEl!: HTMLInputElement;
  private trainListBodyEl!: HTMLElement;
  private inspectorCardEl!: HTMLElement;
  private dispatchBodyEl!: HTMLElement;
  private dispatchListEl!: HTMLElement;
  private coordReadoutEl!: HTMLElement;
  private toastEl!: HTMLElement;

  private metarPopoverOpen = false;
  private drawerOpen = false;
  private dispatchCollapsed = false;

  private yardFilter: YardFilter = 'ALL';
  private stateFilter: StateFilter = 'ALL';
  private searchQuery = '';

  private latestStatuses: TrainScheduleStatus[] = [];
  private latestSelectedCode: string | null = null;
  private latestSimMinute = 0;
  private currentTrainCode: string | null = null;
  private pendingAutoScroll = false;
  /** 大屏列表窗口起点：打开大屏 / 改筛选 / 改搜索时重算居中，其余时间冻结，避免内容在眼前漂移 */
  private windowStart: number | null = null;

  private lastMetarSig = '';
  private lastTrainListSig = '';
  private lastInspectorStructSig = '';
  private lastDispatchSig = '';
  private toastTimer: number | null = null;

  private resizeObserver: ResizeObserver | null = null;
  private readonly handleWindowResize = (): void => {
    this.syncTopOffset();
  };

  constructor(root: HTMLElement, actions: HudActions, initial: HudViewModel) {
    this.root = root;
    this.actions = actions;
    this.buildDom(initial);
    this.setupTopOffsetObserver();
    this.update(initial);
  }

  private buildDom(initial: HudViewModel): void {
    const opacityPct = Math.round(initial.layers.concourseOpacity * 100);

    this.root.innerHTML = `
      <div class="hud-top-bar" id="hud-top-bar">
        <div class="hud-top-left">
          <div class="pill" id="hud-brand-pill">
            <span class="brand-dot"></span>
            <span class="brand-title">TINY AOH · 上海虹桥</span>
            <span class="mono" id="hud-clock">--:--:--</span>
            <span class="mono muted" id="hud-stats">在站 0 · 累计 0/200</span>
            <div class="occ-wrap">
              <div class="occ-item" title="东侧高速场 (1-19道)">
                <span>高速</span>
                <div class="occ-bar-track"><div class="occ-bar-fill hs" id="occ-hs-bar"></div></div>
                <span class="mono" id="occ-hs-text">0/19</span>
              </div>
              <div class="occ-item" title="西侧综合场 (20-30道)">
                <span>综合</span>
                <div class="occ-bar-track"><div class="occ-bar-fill comp" id="occ-comp-bar"></div></div>
                <span class="mono" id="occ-comp-text">0/11</span>
              </div>
            </div>
          </div>

          <button type="button" class="btn-pill" id="btn-metar" title="查看 ZSSS 虹桥气象实况报文">
            ZSSS 气象...
          </button>
        </div>

        <div class="hud-top-right">
          <div class="pill-group" id="preset-group">
            ${CAMERA_PRESETS.map(
              (p) =>
                `<button type="button" class="btn ${p.id === initial.activePresetId ? 'active' : ''}" data-preset="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`,
            ).join('')}
          </div>

          <div class="pill-group" id="orientation-group" title="切换站场方向（快捷键 O）">
            <button type="button" class="btn ${initial.orientation === 'vertical' ? 'active' : ''}" data-orientation="vertical">纵向</button>
            <button type="button" class="btn ${initial.orientation === 'horizontal' ? 'active' : ''}" data-orientation="horizontal">横向</button>
          </div>

          <div class="pill-group" id="time-group">
            <button type="button" class="btn ${initial.timeMode === 'auto' ? 'active' : ''}" data-time="auto">自动</button>
            <button type="button" class="btn ${initial.timeMode === 'day' ? 'active' : ''}" data-time="day">白天</button>
            <button type="button" class="btn ${initial.timeMode === 'sunset' ? 'active' : ''}" data-time="sunset">黄昏</button>
            <button type="button" class="btn ${initial.timeMode === 'night' ? 'active' : ''}" data-time="night">夜景</button>
          </div>

          <button type="button" class="btn-pill" id="btn-pause" title="空格键切换暂停/继续">⏸ 暂停</button>

          <div class="pill-group" id="speed-group">
            <button type="button" class="btn ${initial.playMode === 'LIVE' ? 'active' : ''}" data-play-mode="LIVE">实时</button>
            <button type="button" class="btn" data-speed="1">1×</button>
            <button type="button" class="btn" data-speed="5">5×</button>
            <button type="button" class="btn" data-speed="15">15×</button>
            <button type="button" class="btn" data-speed="60">60×</button>
          </div>

          <div class="pill-group" id="jump-group">
            <button type="button" class="btn" data-jump="390">06:30 早高峰</button>
            <button type="button" class="btn" data-jump="720">12:00 午间</button>
            <button type="button" class="btn" data-jump="1350">22:30 回库</button>
          </div>

          <div class="pill-group" id="layer-group">
            <button type="button" class="btn ${initial.layers.f3Roof ? 'active' : ''}" data-layer="f3Roof">3F 穹顶</button>
            <button type="button" class="btn ${initial.layers.f2Concourse ? 'active' : ''}" data-layer="f2Concourse">2F 候车</button>
            <button type="button" class="btn ${initial.layers.f1Tracks ? 'active' : ''}" data-layer="f1Tracks">1F 股道</button>
            <button type="button" class="btn ${initial.layers.b1Metro ? 'active' : ''}" data-layer="b1Metro">B1 地铁</button>
            <button type="button" class="btn ${initial.layers.labels ? 'active' : ''}" data-layer="labels">标签</button>
            <button type="button" class="btn ${initial.layers.weatherFx ? 'active' : ''}" data-layer="weatherFx">天气</button>
          </div>

          <div class="pill opacity-pill" title="调节 2F 高架候车层透视透明度">
            <span class="opacity-label">2F透视</span>
            <input class="opacity-slider" id="slider-concourse-opacity" type="range" min="0" max="100" value="${opacityPct}" />
            <span class="mono muted" id="val-concourse-opacity" style="font-size:11px;min-width:30px;">${opacityPct}%</span>
          </div>

          <button type="button" class="btn-pill" id="btn-train-drawer">车次大屏</button>
        </div>
      </div>

      <div class="card metar-popover hidden" id="metar-popover"></div>

      <div class="card train-drawer hidden" id="train-drawer">
        <div class="card-header" style="margin-bottom:2px;">
          <div class="card-title">
            <span>上海虹桥站 · 实时车次调度大屏</span>
            <span class="muted mono" id="train-drawer-count" style="font-size:11px;font-weight:500;">0/0</span>
          </div>
          <button type="button" class="icon-btn" id="btn-close-drawer">✕</button>
        </div>
        <div class="drawer-controls">
          <div class="pill-group" id="yard-filter-group">
            <button type="button" class="btn active" data-yard="ALL">全部</button>
            <button type="button" class="btn" data-yard="HIGH_SPEED">高速场 1-19</button>
            <button type="button" class="btn" data-yard="COMPREHENSIVE">综合场 20-30</button>
          </div>
          <div class="pill-group" id="state-filter-group">
            <button type="button" class="btn active" data-state="ALL">全部</button>
            <button type="button" class="btn" data-state="ACTIVE">在站运行</button>
            <button type="button" class="btn" data-state="BOARDING">停站检票</button>
            <button type="button" class="btn" data-state="MOVING">进出站</button>
          </div>
          <input
            class="search-input"
            id="train-search-input"
            type="text"
            placeholder="搜索车次 (如 G2) / 终到站 / 股道 / 车号..."
            autocomplete="off"
            spellcheck="false"
          />
        </div>
        <div class="drawer-trunc-hint hidden" id="train-drawer-trunc"></div>
        <div class="drawer-table-wrap">
          <table class="drawer-table">
            <thead>
              <tr>
                <th>车次</th>
                <th>交路</th>
                <th>股道</th>
                <th>车型/编组</th>
                <th>时刻</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody id="train-list-body"></tbody>
          </table>
        </div>
      </div>

      <div class="card inspector-card hidden" id="inspector-card"></div>

      <div class="hud-bottom-left">
        <div class="card" style="width:100%;">
          <div class="card-header">
            <div class="card-title">联锁调度日志 · AOH</div>
            <button type="button" class="icon-btn" id="btn-toggle-dispatch">收起</button>
          </div>
          <div id="dispatch-body">
            <div class="dispatch-list" id="dispatch-list"></div>
          </div>
        </div>
      </div>

      <div class="hud-bottom-right">
        <div class="pill coord-pill mono muted" id="coord-readout">(0m, 0m) · 31.1960°N 121.3162°E · 0.27×</div>
      </div>

      <div class="toast hidden" id="hud-toast"></div>
    `;

    this.topBarEl = this.root.querySelector('#hud-top-bar')!;
    this.clockEl = this.root.querySelector('#hud-clock')!;
    this.statsEl = this.root.querySelector('#hud-stats')!;
    this.occHsTextEl = this.root.querySelector('#occ-hs-text')!;
    this.occHsBarEl = this.root.querySelector('#occ-hs-bar')!;
    this.occCompTextEl = this.root.querySelector('#occ-comp-text')!;
    this.occCompBarEl = this.root.querySelector('#occ-comp-bar')!;
    this.metarBtnEl = this.root.querySelector('#btn-metar')!;
    this.metarPopoverEl = this.root.querySelector('#metar-popover')!;
    this.pauseBtnEl = this.root.querySelector('#btn-pause')!;
    this.opacitySliderEl = this.root.querySelector('#slider-concourse-opacity')!;
    this.opacityValEl = this.root.querySelector('#val-concourse-opacity')!;
    this.drawerToggleBtnEl = this.root.querySelector('#btn-train-drawer')!;
    this.trainDrawerEl = this.root.querySelector('#train-drawer')!;
    this.drawerCountEl = this.root.querySelector('#train-drawer-count')!;
    this.truncHintEl = this.root.querySelector('#train-drawer-trunc')!;
    this.searchInputEl = this.root.querySelector('#train-search-input')!;
    this.trainListBodyEl = this.root.querySelector('#train-list-body')!;
    this.inspectorCardEl = this.root.querySelector('#inspector-card')!;
    this.dispatchBodyEl = this.root.querySelector('#dispatch-body')!;
    this.dispatchListEl = this.root.querySelector('#dispatch-list')!;
    this.coordReadoutEl = this.root.querySelector('#coord-readout')!;
    this.toastEl = this.root.querySelector('#hud-toast')!;

    this.bindEvents();
  }

  private bindEvents(): void {
    this.root.querySelector('#preset-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-preset]');
      if (btn?.dataset.preset) this.actions.onPreset(btn.dataset.preset);
    });

    this.root.querySelector('#orientation-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-orientation]');
      if (btn?.dataset.orientation) {
        this.actions.onSetOrientation(btn.dataset.orientation as ViewOrientation);
      }
    });

    this.root.querySelector('#time-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-time]');
      if (btn?.dataset.time) this.actions.onTimeMode(btn.dataset.time as TimeOfDayMode);
    });

    this.pauseBtnEl.addEventListener('click', () => {
      this.actions.onTogglePause();
    });

    this.root.querySelector('#speed-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!btn) return;
      if (btn.dataset.playMode === 'LIVE') {
        this.actions.onSetPlayMode('LIVE');
      } else if (btn.dataset.speed) {
        this.actions.onSetSpeed(Number(btn.dataset.speed));
      }
    });

    this.root.querySelector('#jump-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-jump]');
      if (btn?.dataset.jump) {
        this.actions.onJumpToMinutes(Number(btn.dataset.jump));
      }
    });

    this.root.querySelector('#layer-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-layer]');
      if (btn?.dataset.layer) {
        this.actions.onToggleLayer(btn.dataset.layer as LayerToggleKey);
      }
    });

    this.opacitySliderEl.addEventListener('input', () => {
      const pct = Number(this.opacitySliderEl.value);
      this.opacityValEl.textContent = `${pct}%`;
      this.actions.onSetConcourseOpacity(pct / 100);
    });

    this.metarBtnEl.addEventListener('click', () => {
      const next = !this.metarPopoverOpen;
      this.metarPopoverOpen = next;
      this.metarPopoverEl.classList.toggle('hidden', !next);
      this.metarBtnEl.classList.toggle('active', next);
      if (next && this.drawerOpen && window.innerWidth <= 900) {
        this.setDrawerOpen(false);
      }
    });

    this.drawerToggleBtnEl.addEventListener('click', () => {
      const next = !this.drawerOpen;
      if (next && this.metarPopoverOpen) {
        this.metarPopoverOpen = false;
        this.metarPopoverEl.classList.add('hidden');
        this.metarBtnEl.classList.remove('active');
      }
      this.setDrawerOpen(next);
    });

    this.root.querySelector('#btn-close-drawer')!.addEventListener('click', () => {
      this.setDrawerOpen(false);
    });

    this.root.querySelector('#yard-filter-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-yard]');
      if (!btn?.dataset.yard) return;
      this.yardFilter = btn.dataset.yard as YardFilter;
      this.root.querySelectorAll<HTMLButtonElement>('[data-yard]').forEach((b) => {
        b.classList.toggle('active', b.dataset.yard === this.yardFilter);
      });
      this.windowStart = null;
      this.renderTrainTable();
    });

    this.root.querySelector('#state-filter-group')!.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-state]');
      if (!btn?.dataset.state) return;
      this.stateFilter = btn.dataset.state as StateFilter;
      this.root.querySelectorAll<HTMLButtonElement>('[data-state]').forEach((b) => {
        b.classList.toggle('active', b.dataset.state === this.stateFilter);
      });
      this.windowStart = null;
      this.renderTrainTable();
    });

    // IRON LAW 2: Input listener only filters & diffs tbody; outer container never replaced
    this.searchInputEl.addEventListener('input', () => {
      this.searchQuery = this.searchInputEl.value.trim().toLowerCase();
      this.windowStart = null;
      this.renderTrainTable();
    });

    // Delegated click handler on tbody (never re-bound per row)
    this.trainListBodyEl.addEventListener('click', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('tr[data-train-code]');
      const code = row?.dataset.trainCode;
      if (!code) return;
      this.actions.onSelectTrain(code);
      if (window.innerWidth <= 900) {
        this.setDrawerOpen(false);
      }
    });

    // Delegated click handler on inspector card buttons
    this.inspectorCardEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('#btn-close-inspector')) {
        this.actions.onCloseInspector();
        return;
      }
      if (target.closest('#btn-follow-train') && this.latestSelectedCode) {
        this.actions.onToggleFollow(this.latestSelectedCode);
        return;
      }
      if (target.closest('#btn-refresh-live') && this.latestSelectedCode) {
        this.actions.onRefreshTrainLive(this.latestSelectedCode);
      }
    });

    const toggleDispatchBtn = this.root.querySelector<HTMLButtonElement>('#btn-toggle-dispatch')!;
    toggleDispatchBtn.addEventListener('click', () => {
      this.dispatchCollapsed = !this.dispatchCollapsed;
      this.dispatchBodyEl.classList.toggle('hidden', this.dispatchCollapsed);
      toggleDispatchBtn.textContent = this.dispatchCollapsed ? '展开' : '收起';
    });

    this.dispatchListEl.addEventListener('click', (e) => {
      const item = (e.target as HTMLElement).closest<HTMLElement>('[data-log-train]');
      const code = item?.dataset.logTrain;
      if (code) {
        this.actions.onSelectTrain(code);
      }
    });
  }

  private setupTopOffsetObserver(): void {
    this.syncTopOffset();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.syncTopOffset();
      });
      this.resizeObserver.observe(this.topBarEl);
    }
    window.addEventListener('resize', this.handleWindowResize);
    requestAnimationFrame(() => this.syncTopOffset());
  }

  public syncTopOffset(): void {
    const rect = this.topBarEl.getBoundingClientRect();
    const offset = Math.max(54, Math.ceil(rect.bottom) + 10);
    this.root.style.setProperty('--hud-top-offset', `${offset}px`);
  }

  private setDrawerOpen(open: boolean): void {
    this.drawerOpen = open;
    this.trainDrawerEl.classList.toggle('hidden', !open);
    this.drawerToggleBtnEl.classList.toggle('active', open);
    if (open) {
      // 每次打开大屏都重新居中到当前仿真时刻附近（在站 / 即将到发）
      this.windowStart = null;
      this.pendingAutoScroll = true;
      this.renderTrainTable();
    }
  }

  public closeFloatingPanels(): boolean {
    let closedAny = false;
    if (this.metarPopoverOpen) {
      this.metarPopoverOpen = false;
      this.metarPopoverEl.classList.add('hidden');
      this.metarBtnEl.classList.remove('active');
      closedAny = true;
    }
    if (this.drawerOpen) {
      this.setDrawerOpen(false);
      closedAny = true;
    }
    return closedAny;
  }

  public showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = null;
    }, 3200);
  }

  public destroy(): void {
    this.resizeObserver?.disconnect();
    window.removeEventListener('resize', this.handleWindowResize);
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
  }

  public update(vm: HudViewModel): void {
    this.latestStatuses = vm.trainStatuses;
    this.latestSelectedCode = vm.selectedTrainCode;
    this.latestSimMinute = Math.floor((((vm.simSeconds % 86400) + 86400) % 86400) / 60);

    // 1. Text & mini occupancy bar updates only (no DOM tree replacement in top bar)
    this.clockEl.textContent = `${formatClockSeconds(vm.simSeconds)}${vm.playMode === 'LIVE' ? ' 实时' : ''}`;
    this.statsEl.textContent = `在站 ${vm.activeCount} · 累计 ${vm.cumulativeCount}/${vm.totalCount}`;

    const hsPct = Math.round((vm.occupancy.hsOccupied / vm.occupancy.hsTotal) * 100);
    const compPct = Math.round((vm.occupancy.compOccupied / vm.occupancy.compTotal) * 100);
    this.occHsTextEl.textContent = `${vm.occupancy.hsOccupied}/${vm.occupancy.hsTotal}`;
    this.occHsBarEl.style.width = `${hsPct}%`;
    this.occCompTextEl.textContent = `${vm.occupancy.compOccupied}/${vm.occupancy.compTotal}`;
    this.occCompBarEl.style.width = `${compPct}%`;

    // 2. Active button states
    this.root.querySelectorAll<HTMLButtonElement>('[data-preset]').forEach((b) => {
      b.classList.toggle('active', b.dataset.preset === vm.activePresetId);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-orientation]').forEach((b) => {
      b.classList.toggle('active', b.dataset.orientation === vm.orientation);
    });
    this.root.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((b) => {
      b.classList.toggle('active', b.dataset.time === vm.timeMode);
    });

    this.pauseBtnEl.textContent = vm.paused ? '▶ 继续' : '⏸ 暂停';
    this.pauseBtnEl.classList.toggle('paused', vm.paused);

    this.root.querySelectorAll<HTMLButtonElement>('#speed-group button').forEach((b) => {
      if (b.dataset.playMode === 'LIVE') {
        b.classList.toggle('active', vm.playMode === 'LIVE');
      } else if (b.dataset.speed) {
        b.classList.toggle('active', vm.playMode === 'SIM' && Number(b.dataset.speed) === vm.simSpeed);
      }
    });

    this.root.querySelectorAll<HTMLButtonElement>('[data-layer]').forEach((b) => {
      const key = b.dataset.layer as LayerToggleKey | undefined;
      if (key) {
        b.classList.toggle('active', vm.layers[key]);
      }
    });

    const pct = Math.round(vm.layers.concourseOpacity * 100);
    if (document.activeElement !== this.opacitySliderEl) {
      this.opacitySliderEl.value = String(pct);
    }
    this.opacityValEl.textContent = `${pct}%`;

    // 3. METAR pill & popover
    this.updateMetarUi(vm.metar);

    // 4. Train search drawer (tbody diff only; never touch #train-search-input)
    if (this.drawerOpen) {
      this.renderTrainTable();
    }

    // 5. Train detail inspector card
    this.updateInspector(vm);

    // 6. Dispatch log card
    this.updateDispatchLogs(vm.dispatchLogs);

    // 7. Bottom-right coordinate & zoom readout
    this.coordReadoutEl.textContent = `(${vm.cursorWorld.x.toFixed(0)}m, ${vm.cursorWorld.y.toFixed(0)}m) · ${vm.cursorLatLon.lat.toFixed(4)}°N ${vm.cursorLatLon.lon.toFixed(4)}°E · ${vm.zoom.toFixed(2)}×`;
  }

  private updateMetarUi(m: ZsssMetar): void {
    const wb = weatherBadgeInfo(m.condition);
    this.metarBtnEl.textContent = `${wb.icon} ${m.icaoId} ${m.tempC}°C ${wb.label} ${m.visibilityLabel}`;

    const sig = `${m.source}|${m.rawOb}|${m.tempC}|${m.dewpC}|${m.windDirDeg}|${m.windSpeedMps}|${m.visibilityLabel}|${m.cover}`;
    if (sig === this.lastMetarSig) return;
    this.lastMetarSig = sig;

    const sourceBadge =
      m.source === 'live'
        ? '<span class="source-badge live">live 实况</span>'
        : '<span class="source-badge fallback">fallback 兜底</span>';

    this.metarPopoverEl.innerHTML = `
      <div class="card-header">
        <div class="card-title">ZSSS 上海虹桥气象实况 ${sourceBadge}</div>
      </div>
      <div class="mono muted" style="font-size:11px;word-break:break-all;line-height:1.45;margin-bottom:8px;">${escapeHtml(m.rawOb)}</div>
      <div class="grid-2">
        <div class="kv"><div class="kv-label">天气现象</div><div class="kv-val">${wb.icon} ${wb.label} (${escapeHtml(m.cover)})</div></div>
        <div class="kv"><div class="kv-label">温度 / 露点</div><div class="kv-val mono">${m.tempC}°C / ${m.dewpC}°C</div></div>
        <div class="kv"><div class="kv-label">风向 / 风速</div><div class="kv-val mono">${String(m.windDirDeg).padStart(3, '0')}° · ${m.windSpeedMps} m/s</div></div>
        <div class="kv"><div class="kv-label">能见度</div><div class="kv-val mono">${escapeHtml(m.visibilityLabel)}</div></div>
      </div>
    `;
  }

  private getFilteredTrains(): TrainScheduleStatus[] {
    const q = this.searchQuery;
    return this.latestStatuses.filter((item) => {
      if (this.yardFilter === 'HIGH_SPEED' && item.effectiveTrack > 19) return false;
      if (this.yardFilter === 'COMPREHENSIVE' && item.effectiveTrack < 20) return false;

      if (this.stateFilter === 'ACTIVE') {
        if (item.status === 'SCHEDULED' || item.status === 'COMPLETED') return false;
      } else if (this.stateFilter === 'BOARDING') {
        if (item.status !== 'BOARDING') return false;
      } else if (this.stateFilter === 'MOVING') {
        if (
          item.status !== 'DEPOT_OUTBOUND' &&
          item.status !== 'APPROACHING' &&
          item.status !== 'DEPARTING' &&
          item.status !== 'DEPOT_INBOUND'
        ) {
          return false;
        }
      }

      if (!q) return true;
      const rec = item.record;
      return (
        rec.trainCode.toLowerCase().includes(q) ||
        rec.startStation.toLowerCase().includes(q) ||
        rec.endStation.toLowerCase().includes(q) ||
        `${item.effectiveTrack}道`.includes(q) ||
        String(item.effectiveTrack) === q ||
        rec.emuModel.toLowerCase().includes(q) ||
        rec.gateLabel.toLowerCase().includes(q) ||
        rec.emuNos.some((no) => no.toLowerCase().includes(q))
      );
    });
  }

  private renderTrainTable(): void {
    const filtered = this.getFilteredTrains();
    this.drawerCountEl.textContent = `${filtered.length}/${this.latestStatuses.length} 趟`;

    // 当前仿真时刻“在站 / 即将到发”的车次在全量筛选结果中定位；窗口起点仅在打开大屏、
    // 改筛选/搜索时重算居中，其余时间冻结，避免列表内容在眼前滑动。
    this.currentTrainCode = this.findCurrentTrainCode(filtered);
    const maxStart = Math.max(0, filtered.length - 200);
    // filtered 为空（数据未就绪或无匹配）时不冻结起点，待数据到达后的渲染再居中
    if (filtered.length > 0 && (this.windowStart === null || this.windowStart > maxStart)) {
      const anchor = this.currentTrainCode
        ? Math.max(0, filtered.findIndex((item) => item.record.trainCode === this.currentTrainCode))
        : 0;
      this.windowStart = Math.min(Math.max(0, anchor - 100), maxStart);
    }
    const start = this.windowStart ?? 0;
    const visible = filtered.slice(start, start + 200);
    const truncated = filtered.length > visible.length;
    this.truncHintEl.textContent = truncated
      ? `显示 ${start + 1}–${start + visible.length} / 共 ${filtered.length} 趟，可用筛选/搜索缩小范围`
      : '';
    this.truncHintEl.classList.toggle('hidden', !truncated);

    const sig = `${this.latestSelectedCode ?? ''}|${this.currentTrainCode ?? ''}|${visible
      .map((s) => {
        const speedKmh = s.activeTrain ? Math.round(s.activeTrain.speedMps * 3.6) : -1;
        const waiting = isWaitingSignal(s.activeTrain) ? 'W' : '';
        const delayMin = s.delayMinutes ?? 0;
        return `${s.record.trainCode}|${s.status}${waiting}|${s.effectiveTrack}|${s.reroutedFrom ?? ''}|${speedKmh}|${delayMin}`;
      })
      .join(';')}`;

    if (sig === this.lastTrainListSig) {
      this.applyPendingAutoScroll();
      return;
    }
    this.lastTrainListSig = sig;
    // 行高会随“km/h 速度行 / 改道徽章”出现消失而变化，重渲染前记住视口顶部行，
    // 渲染后按同一行同一偏移恢复，避免内容在眼前上下漂移。
    const topAnchor = this.pendingAutoScroll ? null : this.captureTopRowAnchor();

    if (visible.length === 0) {
      this.trainListBodyEl.innerHTML = `
        <tr>
          <td colspan="6" class="muted" style="text-align:center;padding:18px 8px;">
            当前筛选条件下暂无匹配车次
          </td>
        </tr>
      `;
      this.applyPendingAutoScroll();
      return;
    }

    this.trainListBodyEl.innerHTML = visible
      .map((item) => {
        const rec = item.record;
        const isSel = rec.trainCode === this.latestSelectedCode;
        const isCurrent = rec.trainCode === this.currentTrainCode;
        const st = stateBadgeInfo(item.status, isWaitingSignal(item.activeTrain));
        const yardTag = item.effectiveTrack <= 19 ? '高速' : '综合';
        const rerouteHtml =
          item.reroutedFrom !== undefined
            ? `<div style="margin-top:2px;"><span class="reroute-badge">原${item.reroutedFrom}改道</span></div>`
            : '';
        const speedStr =
          item.activeTrain && item.activeTrain.speedMps > 0.2
            ? `<div class="muted mono" style="font-size:10px;">${Math.round(item.activeTrain.speedMps * 3.6)} km/h</div>`
            : '';

        const delayMin = item.delayMinutes ?? 0;
        const delayBadgeHtml =
          delayMin > 0 ? `<span class="status-badge amber">晚点 +${delayMin}分</span>` : '';

        return `
          <tr class="drawer-row ${isSel ? 'selected' : ''} ${isCurrent ? 'current' : ''}" data-train-code="${escapeHtml(rec.trainCode)}">
            <td class="mono" style="font-weight:700;">
              ${escapeHtml(rec.trainCode)}
              <div class="muted" style="font-size:10px;font-weight:400;">${roleLabelZh(rec.role)}</div>
            </td>
            <td>
              <div>${escapeHtml(rec.startStation)} → ${escapeHtml(rec.endStation)}</div>
              <div class="muted mono" style="font-size:10px;">${escapeHtml(rec.gateLabel)}</div>
            </td>
            <td class="mono">
              <span>${item.effectiveTrack}道</span>
              <span class="muted" style="font-size:10px;"> (${yardTag})</span>
              ${rerouteHtml}
            </td>
            <td>
              <span class="livery-badge ${liveryBadgeClass(rec.emuModel)}">${escapeHtml(rec.emuModel)}</span>
              <div class="muted mono" style="font-size:10px;margin-top:2px;">${rec.carCount === 16 ? '16编 8+8' : '8编组'}</div>
            </td>
            <td class="mono">${escapeHtml(formatAohScheduleCell(item))}</td>
            <td>
              <div class="status-badge-group">
                <span class="status-badge ${st.tone}">${st.label}</span>
                ${delayBadgeHtml}
              </div>
              ${speedStr}
            </td>
          </tr>
        `;
      })
      .join('');

    if (topAnchor) {
      this.restoreTopRowAnchor(topAnchor);
    }
    this.applyPendingAutoScroll();
  }

  private captureTopRowAnchor(): { code: string; offset: number } | null {
    const wrap = this.trainDrawerEl.querySelector<HTMLElement>('.drawer-table-wrap');
    if (!wrap) return null;
    const wrapTop = wrap.getBoundingClientRect().top;
    const rows = this.trainListBodyEl.querySelectorAll<HTMLElement>('tr[data-train-code]');
    for (const row of rows) {
      const rect = row.getBoundingClientRect();
      if (rect.bottom > wrapTop + 1) {
        const code = row.dataset.trainCode;
        return code ? { code, offset: rect.top - wrapTop } : null;
      }
    }
    return null;
  }

  private restoreTopRowAnchor(anchor: { code: string; offset: number }): void {
    const wrap = this.trainDrawerEl.querySelector<HTMLElement>('.drawer-table-wrap');
    if (!wrap) return;
    const rows = this.trainListBodyEl.querySelectorAll<HTMLElement>('tr[data-train-code]');
    const row = Array.from(rows).find((item) => item.dataset.trainCode === anchor.code);
    if (!row) return;
    const delta = row.getBoundingClientRect().top - wrap.getBoundingClientRect().top - anchor.offset;
    wrap.scrollTop = Math.max(0, wrap.scrollTop + delta);
  }

  /**
   * 找到当前仿真时刻“在站 / 即将到发”的车次：优先时间窗命中，否则取上线时刻最近的一趟
   */
  private findCurrentTrainCode(list: readonly TrainScheduleStatus[]): string | null {
    const m = this.latestSimMinute;
    let nearest: { code: string; distance: number } | null = null;
    for (const item of list) {
      const w = getScheduledWindow(item.record, item.delayMinutes ?? 0);
      if (!w) continue;
      if (isMinuteInWindow(m, w.spawnMin, w.exitEndMin)) {
        return item.record.trainCode;
      }
      const distance = Math.abs(w.spawnMin - m);
      if (!nearest || distance < nearest.distance) {
        nearest = { code: item.record.trainCode, distance };
      }
    }
    return nearest?.code ?? null;
  }

  private applyPendingAutoScroll(): void {
    if (!this.pendingAutoScroll) return;
    // 数据未就绪（尚无当前车次 / 行尚未渲染）时保留标记，等数据到达后的下一次渲染再执行
    if (!this.currentTrainCode) return;
    const wrap = this.trainDrawerEl.querySelector<HTMLElement>('.drawer-table-wrap');
    const rows = this.trainListBodyEl.querySelectorAll<HTMLElement>('tr[data-train-code]');
    if (!wrap) return;
    const target = Array.from(rows).find(
      (row) => row.dataset.trainCode === this.currentTrainCode,
    );
    if (!target) return;
    const wrapRect = wrap.getBoundingClientRect();
    const rowRect = target.getBoundingClientRect();
    const delta = rowRect.top - wrapRect.top - (wrap.clientHeight - rowRect.height) / 2;
    wrap.scrollTop = Math.max(0, wrap.scrollTop + delta);
    this.pendingAutoScroll = false;
  }

  private updateInspector(vm: HudViewModel): void {
    const code = vm.selectedTrainCode;
    if (!code) {
      if (this.lastInspectorStructSig !== '') {
        this.lastInspectorStructSig = '';
        this.inspectorCardEl.innerHTML = '';
        this.inspectorCardEl.classList.add('hidden');
      }
      return;
    }

    const found = vm.trainStatuses.find((s) => s.record.trainCode === code);
    if (!found) {
      this.lastInspectorStructSig = '';
      this.inspectorCardEl.innerHTML = '';
      this.inspectorCardEl.classList.add('hidden');
      return;
    }

    this.inspectorCardEl.classList.remove('hidden');
    const rec = found.record;
    const isFollowing = vm.followTrainCode === rec.trainCode;
    const snap = vm.liveSnapshots.get(rec.trainCode);
    const isLiveLoading = vm.liveLoadingCode === rec.trainCode;
    const delayMin = found.delayMinutes ?? 0;
    const structSig = `${rec.trainCode}|${found.effectiveTrack}|${found.reroutedFrom ?? ''}|${isFollowing}|${snap?.fetchedAt ?? ''}|${isLiveLoading ? '1' : '0'}|${delayMin}|${rec.emuNos.join(',')}|${rec.carCount}|${rec.emuModel}`;

    const st = stateBadgeInfo(found.status, isWaitingSignal(found.activeTrain));
    const speedKmh = found.activeTrain ? Math.round(found.activeTrain.speedMps * 3.6) : 0;

    if (structSig !== this.lastInspectorStructSig) {
      this.lastInspectorStructSig = structSig;

      const emuText = rec.emuNos.length > 0 ? rec.emuNos.join(' + ') : '待分配车组';
      const emuSrcBadge =
        rec.emuSource === 'rail.re'
          ? '<span class="source-badge live">rail.re 实况</span>'
          : '<span class="source-badge fallback">推算编组</span>';
      const rerouteBadge =
        found.reroutedFrom !== undefined
          ? `<span class="reroute-badge">原 ${found.reroutedFrom}道 改道</span>`
          : '';
      const liveLoadingHtml = isLiveLoading
        ? `<div class="live-loading-row"><span class="live-spinner"></span><span>正在查询 12306 正晚点与车组实况...</span></div>`
        : '';
      let liveSnapshotHtml = '';
      if (snap) {
        const estLabel = snap.estimatedTime
          ? `${snap.queryType === 'arr' ? '预计到达' : '预计出发'} ${snap.estimatedTime}`
          : '暂无预计时刻';
        const statusBadge =
          snap.statusSource === 'fallback'
            ? '<span class="status-badge dim">快照兜底</span>'
            : isLiveStatusUnavailable(snap)
              ? '<span class="status-badge slate">无实况</span>'
              : snap.delayMinutes > 0
                ? `<span class="status-badge amber">晚点 +${snap.delayMinutes} 分</span>`
                : '<span class="status-badge emerald">正点</span>';
        const msgHtml = snap.statusMessage
          ? `<div class="live-status-sub" title="${escapeHtml(snap.statusMessage)}">${escapeHtml(snap.statusMessage)}</div>`
          : '';
        const emuObsHtml =
          snap.emuSource === 'live' && snap.emuObservedAt
            ? `<div class="live-status-sub mono">rail.re 实况 · ${escapeHtml(snap.emuObservedAt)}</div>`
            : `<div class="live-status-sub">rail.re 冷却中，沿用快照</div>`;
        liveSnapshotHtml = `
          <div class="live-status-row">
            <span class="mono">${escapeHtml(estLabel)}</span>
            ${statusBadge}
          </div>
          ${msgHtml}
          ${emuObsHtml}
        `;
      } else if (!isLiveLoading) {
        liveSnapshotHtml = '<div class="live-status-sub">暂无实况缓存，可点击右侧按钮查询</div>';
      }
      const stopsHtml =
        rec.stops.length > 0
          ? rec.stops
              .map(
                (stop) => `
                <tr class="${stop.isAoh ? 'is-aoh' : ''}">
                  <td class="mono">${escapeHtml(stop.stationNo)}</td>
                  <td>${escapeHtml(stop.stationName)}${stop.isAoh ? ' ★' : ''}</td>
                  <td class="mono">${escapeHtml(stop.arriveTime)}</td>
                  <td class="mono">${escapeHtml(stop.startTime)}</td>
                  <td class="mono">${escapeHtml(stop.runningTime)}</td>
                </tr>
              `,
              )
              .join('')
          : `<tr><td colspan="5" class="muted" style="text-align:center;padding:12px;">暂无经停时刻明细</td></tr>`;

      this.inspectorCardEl.innerHTML = `
        <div class="card-header">
          <div class="card-title">
            <span class="mono" style="font-size:15px;">${escapeHtml(rec.trainCode)}</span>
            <span class="livery-badge ${liveryBadgeClass(rec.emuModel)}">${escapeHtml(rec.emuModel)}</span>
            <span class="status-badge slate">${rec.carCount === 16 ? '16编组 / 8+8重联' : '8编组'}</span>
          </div>
          <div style="display:flex;gap:4px;align-items:center;">
            <button type="button" class="icon-btn ${isFollowing ? 'active' : ''}" id="btn-follow-train">
              跟踪视角: ${isFollowing ? '开' : '关'}
            </button>
            <button type="button" class="icon-btn" id="btn-close-inspector">✕</button>
          </div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
          <div style="font-size:12px;font-weight:600;">
            ${escapeHtml(rec.startStation)} → ${escapeHtml(rec.endStation)}
          </div>
          <span class="muted" style="font-size:11px;">${roleLabelZh(rec.role)}</span>
        </div>

        <div class="grid-2">
          <div class="kv">
            <div class="kv-label">运行状态 / 实时速度</div>
            <div class="kv-val" style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <span class="status-badge ${st.tone}" id="insp-state">${st.label}</span>
              <span class="mono" id="insp-speed">${speedKmh} km/h</span>
            </div>
          </div>
          <div class="kv">
            <div class="kv-label">分配股道 / 检票口</div>
            <div class="kv-val mono" style="display:flex;align-items:center;gap:5px;flex-wrap:wrap;">
              <span>${found.effectiveTrack} 道</span>
              ${rerouteBadge}
              <span class="muted" style="font-weight:500;">· ${escapeHtml(rec.gateLabel)}</span>
            </div>
          </div>
          <div class="kv" style="grid-column: 1 / -1;">
            <div class="kv-label" style="display:flex;justify-content:space-between;align-items:center;">
              <span>担当车组号 (EMU)</span>
              ${emuSrcBadge}
            </div>
            <div class="kv-val mono" style="font-size:11.5px;">${escapeHtml(emuText)}</div>
          </div>
        </div>

        <div class="live-status-box">
          <div class="live-status-header">
            <span class="live-status-title">12306 实时正晚点 · 车组实况</span>
            <button type="button" class="icon-btn" id="btn-refresh-live" ${isLiveLoading ? 'disabled' : ''}>⟳ 刷新实况</button>
          </div>
          ${liveLoadingHtml}
          ${liveSnapshotHtml}
        </div>

        <div class="stops-section-title">
          <span>12306 全程经停时刻表</span>
          <span class="mono muted">${rec.stops.length} 站</span>
        </div>
        <div class="stops-table-wrap">
          <table class="stops-table">
            <thead>
              <tr>
                <th>站序</th>
                <th>站名</th>
                <th>到点</th>
                <th>发点</th>
                <th>历时</th>
              </tr>
            </thead>
            <tbody>${stopsHtml}</tbody>
          </table>
        </div>
      `;
    } else {
      // Update live telemetry in-place so scrolling inside .stops-table-wrap is never disrupted
      const stateEl = this.inspectorCardEl.querySelector<HTMLElement>('#insp-state');
      const speedEl = this.inspectorCardEl.querySelector<HTMLElement>('#insp-speed');
      if (stateEl) {
        stateEl.textContent = st.label;
        stateEl.className = `status-badge ${st.tone}`;
      }
      if (speedEl) {
        speedEl.textContent = `${speedKmh} km/h`;
      }
    }
  }

  private updateDispatchLogs(logs: readonly DispatchLogEntry[]): void {
    const topLogs = logs.slice(0, 12);
    const sig = topLogs.map((l) => `${l.timeLabel}|${l.trainCode}|${l.level}|${l.message}`).join(';');
    if (sig === this.lastDispatchSig) return;
    this.lastDispatchSig = sig;

    if (topLogs.length === 0) {
      this.dispatchListEl.innerHTML =
        '<div class="muted" style="font-size:11px;padding:6px 4px;">等待列车进入虹桥站管辖区段...</div>';
      return;
    }

    this.dispatchListEl.innerHTML = topLogs
      .map((entry) => {
        const badgeCls =
          entry.level === 'reroute'
            ? 'amber'
            : entry.level === 'warn'
              ? 'amber'
              : 'sky';
        const levelText =
          entry.level === 'reroute' ? '改道' : entry.level === 'warn' ? '告警' : '进路';
        return `
          <div class="dispatch-item" data-log-train="${escapeHtml(entry.trainCode)}">
            <div class="dispatch-meta">
              <span class="status-badge ${badgeCls}">${levelText} · ${escapeHtml(entry.trainCode)}</span>
              <span class="mono">${escapeHtml(entry.timeLabel)}</span>
            </div>
            <div style="font-size:11px;color:#e2e8f0;">${escapeHtml(entry.message)}</div>
          </div>
        `;
      })
      .join('');
  }
}
