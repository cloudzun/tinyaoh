export type YardType = 'HIGH_SPEED' | 'COMPREHENSIVE'; // 高速场(1-19) | 综合场(20-30)

export type ViewOrientation = 'vertical' | 'horizontal'; // 纵向(上北下南) | 横向(左北右南调度台)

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
  emuSource?: 'rail.re' | 'inferred';
  corridor?: 'JINGHU' | 'HUNING' | 'HUKUN' | 'HUSUHU' | 'CROSS';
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

export interface SampleTrainsDataset {
  generatedAt: string;
  date: string;
  stationCode: string;
  stationName: string;
  totalCount: number;
  trains: AohTrainRecord[];
}

export interface LayerVisibility {
  b1Metro: boolean;
  f1Tracks: boolean;
  f2Concourse: boolean;
  f3Roof: boolean;
  concourseOpacity: number;
  weatherFx: boolean;
  labels: boolean;
}

export interface PlatformDef {
  id: string;
  label: string;
  xCenter: number;
  width: number;
  yMin: number;
  yMax: number;
  yard: YardType;
  leftTrack?: number;
  rightTrack?: number;
}

export interface BlockSpan {
  blockId: string;
  startArc: number;
  endArc: number;
}

export interface RoutePathInfo {
  path: TrackPath;
  blockSpans: BlockSpan[];
  stopFrontArc: number;
  portalIn: string;
  portalOut: string;
  trackNumber: number;
}

export interface DispatchLogEntry {
  timeLabel: string;
  trainCode: string;
  message: string;
  level: 'info' | 'warn' | 'reroute';
}

export interface CameraPreset {
  id: string;
  label: string;
  x: number;
  y: number;
  zoom: number;
}
