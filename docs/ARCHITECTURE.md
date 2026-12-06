# TinyAOH 系统架构与物理调度设计（ARCHITECTURE）

## 1. 技术栈与项目目录规划

与 `TinySHA` 保持同构技术选型，降低双项目对比学习的认知成本：

- **构建工具**：Vite + TypeScript（严格模式 `strict: true`）
- **渲染引擎**：原生 HTML5 2D Canvas（自研层级渲染管线 + DPR 高分屏适配）
- **样式与 UI**：原生 HTML/CSS HUD 浮层（不引入 React/Vue，直接演示高性能 DOM 局部更新策略）
- **数据工具链**：Node.js ESM 脚本（内置 `fetch`，零第三方爬取重依赖）

### 规划目录结构

```text
tinyaoh/
├── .gitignore
├── README.md
├── package.json                  # 后续 M0 初始化
├── tsconfig.json                 # 后续 M0 初始化
├── index.html                    # Canvas 舞台 + HUD 容器
├── data/
│   ├── sample-aoh-trains.json    # 离线教学完整单日时刻快照（含经停与动车组配属）
│   └── station-geometry.json     # 16台30线站场节点与咽喉道岔拓扑定义（可选导出）
├── scripts/
│   └── fetch-aoh-timetable.mjs   # 零 Key 12306 + api.rail.re 静态抓取脚本
└── src/
    ├── main.ts                   # 入口、循环调度、HUD 事件绑定
    ├── types/
    │   └── railway.ts            # 核心数据结构契约
    ├── world/
    │   ├── projection.ts         # 经纬度 <-> 世界米制坐标转换（Origin: AOH）
    │   ├── topology.ts           # 16台30线股道、道岔矩阵、进路图构建
    │   └── weather.ts            # ZSSS METAR 天气与昼夜光照模型
    ├── sim/
    │   ├── timetable.ts          # 时刻表解析与当日班次实例化
    │   ├── interlocking.ts       # 信号闭塞、咽喉道岔互斥锁闭与股道分配器
    │   └── physics.ts            # 列车加减速曲线、弧长参数化运动学
    ├── render/
    │   ├── stationRenderer.ts    # 3F/2F/1F/B1 四层结构与道砟股道绘制
    │   ├── signalRenderer.ts     # 色灯信号机、道岔尖轨、进路高亮光带
    │   ├── trainRenderer.ts      # 复兴号/和谐号多车厢编组、车灯、车次标牌
    │   └── hud.ts                # 车站大屏、不丢焦点检索列表、详情卡片
    └── utils/
        └── math.ts               # 样条插值、弧长查找表（LUT）、颜色工具
```

---

## 2. 空间坐标系与画布变换规范

### 2.1 真实地理原点与投影（与 TinySHA 对齐）

为使未来可将 `TinyAOH` 与 `TinySHA` 拼接为“大虹桥枢纽一体画布”，世界坐标系统一采用以**上海虹桥火车站中心点**为原点的局部平面直角坐标（单位：**米**）：

- **世界原点（Origin）**：`lat0 = 31.1960° N`，`lon0 = 121.3162° E`
- **轴方向定义**：
  - `+x`：正东方向（从西侧综合场 `30` 道指向东侧高速场 `1` 道，乃至更东侧的 `TinySHA` T2 航站楼）
  - `+y`：正北方向（沿站台正线指向北端京沪/沪宁出站方向；`-y` 指向南端咽喉及虹桥动车所）

```ts
// src/world/projection.ts 约定公式
const METERS_PER_DEG_LAT = 111_320;
const METERS_PER_DEG_LON = 111_320 * Math.cos((31.1960 * Math.PI) / 180); // ≈ 95,214 m/deg

export const AOH_ORIGIN = { lat: 31.1960, lon: 121.3162 } as const;

export function latLonToWorld(lat: number, lon: number): { x: number; y: number } {
  return {
    x: (lon - AOH_ORIGIN.lon) * METERS_PER_DEG_LON,
    y: (lat - AOH_ORIGIN.lat) * METERS_PER_DEG_LAT,
  };
}

export function worldToLatLon(x: number, y: number): { lat: number; lon: number } {
  return {
    lat: AOH_ORIGIN.lat + y / METERS_PER_DEG_LAT,
    lon: AOH_ORIGIN.lon + x / METERS_PER_DEG_LON,
  };
}
```

### 2.2 关键几何尺度（米制抽象）

为了在 2D 俯视图中兼顾真实比例与教学清晰度：
- **标准站台长度**：`450 m`（足以容纳 16 编组约 `415 m` 动车组安全停靠与司机标对齐）。
- **股道中心距**：普通股道间距约 `5.0 m–6.5 m`（含中间站台宽约 `11 m–12 m`）；为确保 `1x` 全景缩放下 30 条股道清晰可辨，可采用 `1.0x` 真实纵横向或适度横向拉宽至 `8–12 m` 视距补偿（通过独立配置常量控制）。
- **两场分界**：
  - **综合场（西，Tracks `20–30`）**：`x < -20 m`
  - **高速场（东，Tracks `1–19`）**：`x > +20 m`
- **咽喉区范围**：北端 `y ∈ [+240 m, +950 m]`，南端 `y ∈ [-1100 m, -240 m]`（含动车所出入段支线延伸至 `y ≈ -1800 m`）。

### 2.3 Y 轴翻转画布下的朝向旋转规范（关键防坑）

在 Canvas 2D 世界相机变换中，由于数学世界 `+y` 朝北（向上），而屏幕像素 `+y` 向下，渲染世界层时必须执行：

```ts
ctx.save();
ctx.translate(screenCenterX, screenCenterY);
ctx.scale(zoom, -zoom); // Y 轴翻转：世界 +y 向上
ctx.translate(-cameraX, -cameraY);
```

> **重要经验法则（沉淀自 TinySHA）**：  
> 当在 `ctx.scale(zoom, -zoom)` 上下文中绘制具有方向性的精灵（如动车组车头流线型鼻锥、前照灯扇形光锥、信号机灯头）时，若切线角度按常规数学角 `rad = Math.atan2(dy, dx)` 计算，**必须先恢复局部右手系翻转再旋转**，否则列车头尾会镜像倒置或向相反斜角偏转！
>
> ```ts
> ctx.save();
> ctx.translate(car.x, car.y);
> ctx.scale(1, -1);       // 抵消世界矩阵的 -y 翻转
> ctx.rotate(-car.headingRad); // 或统一约定 headingRad 在屏幕顺时针/世界逆时针中的符号
> drawCarriageSprite(ctx, car);
> ctx.restore();
> ```
> 具体符号应在 M1 阶段配合单列测试车朝正北（`+y`）、正南（`-y`）、东南斜向道岔做 3 方位目视断言验证。

---

## 3. 核心 TypeScript 类型契约

以下接口定义应作为 `src/types/railway.ts` 的唯一权威基准，确保数据管道、调度引擎与渲染层强类型对齐：

```ts
export type YardType = 'HIGH_SPEED' | 'COMPREHENSIVE'; // 高速场(1-19) | 综合场(20-30)

export type TrainRole =
  | 'ORIGINATING'   // 虹桥始发（含动车所出库->站台->出站）
  | 'TERMINATING'   // 终到虹桥（含进站->站台->回动车所）
  | 'THROUGH';      // 经停过路（北/南正线进站->站台停靠->正线出站）

export type TrainOperationalState =
  | 'DEPOT_OUTBOUND' // 动车所出库走行
  | 'APPROACHING'    // 进站接近（过咽喉道岔）
  | 'BOARDING'       // 站台停靠检票上下客
  | 'DEPARTING'      // 出站发车（过咽喉道岔）
  | 'DEPOT_INBOUND'  // 终到下客后回动车所
  | 'COMPLETED';     // 当日该交路已退出站场管辖

export type SignalAspect = 'GREEN' | 'YELLOW' | 'RED';

export interface TrainStop {
  stationNo: string;        // 站序，如 "01"
  stationName: string;      // 站名，如 "上海虹桥"
  arriveTime: string;       // "HH:MM" 或 "----"
  startTime: string;        // "HH:MM" 或 "----"
  arriveDayDiff: number;    // 跨日偏移（0 为当日）
  runningTime: string;      // 历时 "HH:MM"
  isAoh: boolean;           // 是否为本站（上海虹桥）
}

export interface AohTrainRecord {
  trainCode: string;        // 对外车次号，如 "G2"、"D3101"
  trainNo12306: string;     // 12306 内部唯一编码，如 "5l000000G250"
  trainClass: string;       // "高速" | "动车" | "城际"
  startStation: string;     // 始发站
  endStation: string;       // 终到站
  role: TrainRole;          // 在 AOH 的作业角色
  aohArriveMin: number | null; // 到达 AOH 的当日分钟数（始发为 null）
  aohDepartMin: number | null; // 离开 AOH 的当日分钟数（终到为 null）
  yard: YardType;           // 所属车场（按走廊规则映射或手工覆盖）
  assignedTrack: number;    // 分配股道 1..30
  gateLabel: string;        // 检票口，如 "A2 / B2"
  emuNos: string[];         // 源自 api.rail.re，如 ["CR400AFX2543", "CR400AFX2546"]
  carCount: 8 | 16;         // 编组长度（1 组=8节，重联/长编=16节）
  emuModel: string;         // 机型族，如 "CR400AF" | "CR400BF" | "CRH380B"
  stops: TrainStop[];       // 完整经停站列表
}

export interface TrackNode {
  id: string;
  x: number;
  y: number;
  kind: 'MAINLINE_PORTAL' | 'SWITCH' | 'PLATFORM_NORTH' | 'PLATFORM_SOUTH' | 'DEPOT_STUB';
}

export interface TrackSegment {
  id: string;
  fromNode: string;
  toNode: string;
  controlPoints?: Array<{ x: number; y: number }>; // 三次/二次贝塞尔道岔曲线控制点
  lengthMeters: number;
  speedLimitMps: number;    // 正线 80 km/h 进出站限速 / 道岔侧向 45 km/h / 站台 25 km/h
  blockId: string;          // 所属闭塞区段 ID（用于联锁互斥）
  trackNumber?: number;     // 若为站台股道，对应 1..30
}

export interface TrackPath {
  routeId: string;
  segmentIds: string[];
  totalLength: number;
  /** 预采样弧长查找表：按固定步长(如 2m)缓存位置与切线方向 */
  lut: Array<{ s: number; x: number; y: number; tangentRad: number }>;
}

export interface SignalState {
  signalId: string;
  blockId: string;
  x: number;
  y: number;
  facingDir: 1 | -1;        // +1 面向来车向北，-1 面向来车向南
  aspect: SignalAspect;
  lockedByTrain: string | null;
}

export interface ActiveTrain {
  trainCode: string;
  record: AohTrainRecord;
  state: TrainOperationalState;
  currentPath: TrackPath;
  frontArcMeters: number;   // 列车头端在当前路径上的弧长位置 s
  speedMps: number;         // 当前速度（m/s）
  targetSpeedMps: number;   // 目标速度（受前方信号与停靠标约束）
  dwellRemainingSec: number;// 停站剩余秒数
  carTransforms: Array<{    // 实时算出的每节车厢中心位姿（8 或 16 节）
    carIndex: number;
    x: number;
    y: number;
    tangentRad: number;
    isHead: boolean;
    isTail: boolean;
    isCouplerGapAfter: boolean; // 第 8 节后标识 8+8 重联车钩间隙
  }>;
}
```

---

## 4. 调度与物理仿真引擎设计

### 4.1 轨道弧长参数化（Arc-Length LUT）

铁路列车不能在转弯时“刚体横漂”，每节车厢（单节车长约 `25 m`，车厢中心间距约 `25.5 m`）必须精确落在同一个路径曲线上：

1. 启动时为每条可用进路（例如 `NORTH_MAIN_IN -> TRACK_05 -> SOUTH_MAIN_OUT` 或 `DEPOT_IN -> TRACK_12 -> NORTH_MAIN_OUT`）构建由直线与贝塞尔曲线拼接的连续折线。
2. 对整条 `TrackPath` 执行等弧长重采样（步长 `ds = 2.0 m`），生成均匀分布的 `lut` 数组。
3. 运行时已知列车前端弧长 `s_head`，第 $k$ 节车厢（$k = 0 \dots N-1$）的位置只需查询：
   $$s_k = s_{\text{head}} - \left(k + 0.5\right) \cdot L_{\text{car}} - \mathbb{I}(k \ge 8 \land \text{coupled}) \cdot L_{\text{gap}}$$
   通过二分查找 + 线性插值即可在 $O(1)$ / $O(\log M)$ 内算出任意多节车厢的精确坐标与切线角度。

### 4.2 简易铁路联锁与闭塞机（Interlocking & Block Signals）

为避免列车在咽喉区交叉碰撞或“重叠进同一股道”，引入轻量级区块锁闭器：

1. **站台股道分配规则（Static + Dynamic Fallback）**：
   - 预分配阶段根据列车走向/走廊划分高速场（`1–19`）与综合场（`20–30`），同时间窗内避免冲突。
   - 仿真进站前若预设股道仍被延误前车占用，自动在同车场寻找空闲临近股道并记录动态改道日志（HUD 显示黄色改道徽标）。
2. **咽喉闭塞区段互斥（Block Reservation）**：
   - 将南北咽喉划分成若干逻辑道岔区段（如 `THROAT_EAST_NORTH_A`、`THROAT_WEST_SOUTH_B`）。
   - 列车头端进入咽喉前 `300 m` 申请进路锁闭：只有沿途所有道岔区段及目标股道均为 `FREE` 状态，进站信号机才由 `RED` 转为 `YELLOW`/`GREEN`；否则列车在进站信号机外方按安全制动减速度（`0.8 m/s²`）平稳停候。
3. **车尾出清解锁**：
   - 当**最后一节车厢尾部**（`s_tail = s_head - totalTrainLength`）完全离开某一闭塞区段后，自动释放该区段锁闭，允许下一趟列车发车或交叉穿过。

### 4.3 四层透视与视觉渲染管线（Render Pipeline）

每帧渲染严格遵循由下至上的图层顺序：

1. **Layer 0（昼夜基底 & B1 层）**：根据 `ZSSS` 当地时间太阳高度角计算地面底色与夜间路基暗影；若开启 `B1` 地铁换乘层，绘制 2/10/17 号线与市域机场线半透明地下通道光轨。
2. **Layer 1（1F 路基与股道层）**：道砟灰带、枕木纹、30 条钢轨、道岔尖轨（根据锁闭进路动态偏转方向）、16 座站台边缘黄色安全线与雨棚轮廓。
3. **Layer 2（信号与进路光带）**：咽喉被锁闭进路显示淡绿色/琥珀色发光轨条；色灯信号机立柱及当前灯色光晕。
4. **Layer 3（动车组实体）**：逐节绘制车体（车顶空调导流罩、受电弓闪光微效、头灯白光锥与尾灯红点）、选中态高亮外框与悬浮车次标牌（避让防重叠策略）。
5. **Layer 4（2F 高架候车层 / 3F 商业层叠加）**：在透视滑块（`0%–100%`）控制下叠加 `A1–A30` / `B1–B30` 检票口坐标标注、屋顶桁架网格及检票状态脉冲，并在雨雾天气叠加雨丝/薄雾滤镜。
