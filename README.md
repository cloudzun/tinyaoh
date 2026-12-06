# TinyAOH — 微缩上海虹桥火车站 (Micro Shanghai Hongqiao Railway Station)

> **姊妹教学项目**：与 `TinySHA`（微缩上海虹桥国际机场）共同构成**“虹桥综合交通枢纽”数字孪生教学双子星**。  
> 在同一张纯前端 Canvas / TypeScript 工程画布上，用 **零付费 API Key** 的公开铁路数据与极简轨道交通物理模型，让一列列复兴号/和谐号动车组按真实 12306 时刻表与股道交路在 **16 台 30 线** 间动态进出站、停站检票、折返与进出动车所。

---

## 1. 项目定位与教学价值

| 维度 | TinySHA（虹桥机场） | **TinyAOH（虹桥火车站）** |
| :--- | :--- | :--- |
| 枢纽电报码 / 代码 | `SHA` / `ZSSS` | `AOH`（12306 电报码） |
| 空间拓扑 | 双跑道 + 滑行道 + T1/T2 机坪 | **16 台 30 线**（高速场 `1–19` + 综合场 `20–30`）+ 南端咽喉道岔区 + **虹桥动车所**出入段线 |
| 数据获取门槛 | 需要第三方航旅 API Key（受配额限制） | **100% 免费、免 Key**：12306 公开时刻表接口 + `api.rail.re` 实时动车组配属/重联车号 + AviationWeather 实况天气 |
| 运动学核心 | 自由二维航路点 + 滑行排队 | **轨道路径参数化（Arc-Length Spline / Graph）** + **闭塞信号区段（Block Signal）** + 多节车厢蛇行贴合轨面 |
| 立体纵深表现 | 跑道灯光 + 昼夜天空 | 铁路**三层纵深**（3F 商业夹层 / 2F 高架候车层 `A1–A30`、`B1–B30` 检票口 / 1F 站台股道 / B1 地铁换乘层） |

### 学员通过本项目将掌握的工程能力

1. **真实公开数据源采集与静态快照构建**：编写 Node.js 离线/按需脚本抓取 12306 站名映射、车次全表、经停时刻与动车组配属，固化为离线可复现的 `data/sample-aoh-trains.json`。
2. **一维轨道拓扑图与二维屏幕空间的映射**：将真实经纬度（以 `31.1960° N, 121.3162° E` 为世界原点）转换为对称站场拓扑，用弧长参数化实现多节编组列车（8 编组 / 16 编组长编 / 重联 `8+8`）沿道岔曲线平滑转弯。
3. **信号闭塞与道岔进路调度算法**：模拟铁路联锁（Interlocking）机制——空闲检测、道岔锁闭、绿/黄/红三显信号灯、防追尾与咽喉区冲突消解。
4. **工程防坑实战**：Y 轴翻转画布下的车头旋转对称规则、高频 HUD 刷新不抢输入框焦点、移动端/窄屏工具栏防遮挡布局。

---

## 2. 快速启动（Quick Start）

项目已完成 **M0–M4** 全流程及 **L2 实况接入 / 全天时刻表 / Cloudflare Workers** 能力，内置截至 `2026-12-06` 的 `896` 趟全天真实经停上海虹桥站车次离线快照（[data/sample-aoh-trains.json](file:///d:/github/tinyaoh/data/sample-aoh-trains.json)），无需任何外部 API Key 即可本地运行，并配置了 GitHub Actions 定时任务（[.github/workflows/refresh-timetable.yml](file:///d:/github/tinyaoh/.github/workflows/refresh-timetable.yml)，每日北京时间 `05:30` 自动刷新全天时刻表）：

```bash
# 1. 安装依赖
npm install

# 2. 启动 Vite 开发服务器（内置 /api/metar、/api/live/status、/api/live/emu 本地代理）
npm run dev

# 3. 严格类型检查与生产构建（tsc --noEmit && vite build）
npm run build

# 4. （可选）刷新离线时刻表与动车组配属快照（免费免 Key：12306 + api.rail.re）
npm run fetch:full          # 抓取全天所有经停虹桥站车次（等价于 --full）
npm run fetch:data          # 按默认采样上限抓取
# 或指定抓取上限：
node scripts/fetch-aoh-timetable.mjs --limit=200
```

---

## 3. 已实现功能与交互指南

### 站场与仿真能力
- **16 台 30 线高精度站场拓扑**（[src/world/topology.ts](file:///d:/github/tinyaoh/src/world/topology.ts)）：东侧高速场 `1–19` 道 + 西侧综合场 `20–30` 道、南北端咽喉道岔与 Bezier 曲线进路、南端**虹桥动车所检修库**及出入段线。
- **铁路三层纵深渲染**（[src/render/stationRenderer.ts](file:///d:/github/tinyaoh/src/render/stationRenderer.ts)）：B1 地铁换乘轮廓、1F 站台与道砟股道、2F 高架候车大厅（`A1–A30` / `B1–B30` 检票口，支持滑块实时调节透视透明度）、3F 站房穹顶与天窗。
- **联锁信号与多节编组运行**（[src/sim/interlocking.ts](file:///d:/github/tinyaoh/src/sim/interlocking.ts)、[src/sim/physics.ts](file:///d:/github/tinyaoh/src/sim/physics.ts)、[src/render/trainRenderer.ts](file:///d:/github/tinyaoh/src/render/trainRenderer.ts)）：信号灯绿/黄/红显色与锁闭进路高亮；支持 `CR400AF` / `CR400BF` / `CRH` 涂装、`8` 编组及 `16` 编组 `8+8` 重联按弧长蛇行贴合轨道。
- **默认北京时间实时同步（`LIVE` 模式）**：引擎启动默认同步当前北京时间（`Asia/Shanghai`），立即物化此刻正在出库、进站、停站检票与发车的全站列车；若当前处于夜间检修时段（站内暂无车流），可点击顶部 `06:30 早高峰` / `12:00 午间` / `22:30 回库` 快速跳转演练高峰车流。
- **L2 12306 实时正晚点与 `rail.re` 车组实况**：在画布点击列车或在车次大屏选车后，前端（[src/api/liveRailway.ts](file:///d:/github/tinyaoh/src/api/liveRailway.ts)）并发查询 `/api/live/status`（12306 正晚点预计时刻）与 `/api/live/emu`（`api.rail.re` 实时担当车组与重联编组，支持 2 分钟客户端缓存与手动 `⟳ 刷新实况`），并将晚点分钟数与实况编组实时注入仿真引擎（`applyLiveDelay` / `applyLiveEmu`）及车次大屏徽章。
- **ZSSS 实况气象与昼夜光照**（[vite.config.ts](file:///d:/github/tinyaoh/vite.config.ts)、[worker/api.ts](file:///d:/github/tinyaoh/worker/api.ts)、[src/world/weather.ts](file:///d:/github/tinyaoh/src/world/weather.ts)）：通过 `/api/metar` 代理 `aviationweather.gov` 的 `ZSSS` METAR 实况（失败时自动切换内置兜底报文），驱动昼夜色调（`自动` / `白天` / `黄昏` / `夜景`）与晴/云/雾/雨/雷雨天气特效。

### 视角控制、HUD 交互与快捷键
- **画布导航**：鼠标左键拖拽平移、滚轮以鼠标为中心缩放；移动端支持单指平移、双指捏合缩放与轻触选车。
- **顶部工具栏**（[src/render/hud.ts](file:///d:/github/tinyaoh/src/render/hud.ts)）：
  - **视角预设**：`16台30线全景`、`东侧高速场`、`西侧综合场`、`南咽喉道岔`、`虹桥动车所`
  - **站场朝向切换**：`纵向 / 横向` 切换（纵向为上北下南地图视图；横向为左北右南、`1–30` 道自上而下调度台视图，偏好持久化至 `localStorage`）
  - **时间与倍速**：默认 `实时`（`LIVE`）北京时间模式，也可切换 `1×` / `5×` / `15×` / `60×` 倍速仿真或一键跳转 `06:30 早高峰`、`12:00 午间`、`22:30 回库`
  - **图层开关与透视**：独立开关 `3F 穹顶`、`2F 候车`、`1F 股道`、`B1 地铁`、`标签`、`天气`，并可拖动 `2F透视` 滑块
  - **车次大屏与列车检视**：支持按站场（全部 / 高速场 1-19 / 综合场 20-30）、运行状态及关键词（车次/终到站/股道/车号）检索，实时展示晚点徽章；点击列车或表格行可打开检视卡片查看 12306 实时正晚点、车组实况、经停时刻表并切换 `跟随视角`
- **键盘快捷键**（[src/main.ts](file:///d:/github/tinyaoh/src/main.ts)）：
  - `Space`：暂停 / 继续仿真（焦点位于搜索输入框时自动让位给文本输入）
  - `O`：切换 `纵向 / 横向` 站场视图方向
  - `R`：复位视角至 `16台30线全景`
  - `Esc`：关闭浮动面板（METAR 实况弹窗、车次大屏）并取消列车选中/跟随
- **静态朝向验证模式（`?testHeadings=1`）**：
  - 访问 `http://localhost:5173/?testHeadings=1` 可在站场放置 `G2-NB`（北向 8 编组）、`G18-SB`（南向 16 编组 `8+8`）和 `D-SE45`（南咽喉斜向曲线 8 编组）三列静态测试车，用于直观核验车头、头灯/尾灯与路径切线方向。

---

## 4. Cloudflare Workers 部署（线上地址：https://tinyaoh.huaqloud.com）

TinyAOH 已部署至 Cloudflare Workers 并绑定自定义域名 **https://tinyaoh.huaqloud.com/**，使用 **Cloudflare Workers + Static Assets** 一体化架构：静态资源由 `./dist` 托管，所有 `/api/*` 请求通过 `run_worker_first` 路由到 Worker 入口执行边缘代理与缓存：

- **Worker 配置**：[wrangler.jsonc](file:///d:/github/tinyaoh/wrangler.jsonc)（`routes: [{ pattern: "tinyaoh.huaqloud.com", custom_domain: true }]`、`assets.directory: "./dist"`、`run_worker_first: ["/api/*"]`、`nodejs_compat`、开启 `observability` 与 `traces`）
- **Worker 入口与 API 模块**：[worker/index.ts](file:///d:/github/tinyaoh/worker/index.ts) 与 [worker/api.ts](file:///d:/github/tinyaoh/worker/api.ts)
  - `GET /api/metar`：代理 `ZSSS` METAR 实况（Edge Cache `300s`，失败兜底不缓存）
  - `GET /api/live/emu?code=...`：代理 `api.rail.re` 实时动车组配属（Edge Cache `600s`）
  - `GET /api/live/status?code=...&type=dep|arr&date=YYYY-MM-DD`：代理 12306 正晚点查询（Edge Cache `120s`）

```bash
# 1. Worker 严格 TypeScript 类型检查
npm run typecheck:worker

# 2. 本地启动 Wrangler Workers 开发预览（先执行 npm run build 生成 ./dist）
npm run build
npm run dev:cf

# 3. 构建前端并部署至 Cloudflare Workers
npm run deploy:cf
```

---

## 5. 项目结构与核心模块

- **入口与配置**：[index.html](file:///d:/github/tinyaoh/index.html)、[package.json](file:///d:/github/tinyaoh/package.json)、[tsconfig.json](file:///d:/github/tinyaoh/tsconfig.json)、[vite.config.ts](file:///d:/github/tinyaoh/vite.config.ts)、[wrangler.jsonc](file:///d:/github/tinyaoh/wrangler.jsonc)
- **Cloudflare Worker 与 API 代理**：[worker/index.ts](file:///d:/github/tinyaoh/worker/index.ts)、[worker/api.ts](file:///d:/github/tinyaoh/worker/api.ts)、[src/api/liveRailway.ts](file:///d:/github/tinyaoh/src/api/liveRailway.ts)
- **数据采集与定时快照**：[scripts/fetch-aoh-timetable.mjs](file:///d:/github/tinyaoh/scripts/fetch-aoh-timetable.mjs)、[.github/workflows/refresh-timetable.yml](file:///d:/github/tinyaoh/.github/workflows/refresh-timetable.yml)、[data/sample-aoh-trains.json](file:///d:/github/tinyaoh/data/sample-aoh-trains.json)
- **核心类型与数学工具**：[src/types/railway.ts](file:///d:/github/tinyaoh/src/types/railway.ts)、[src/utils/math.ts](file:///d:/github/tinyaoh/src/utils/math.ts)
- **世界坐标、站场拓扑与气象**：[src/world/projection.ts](file:///d:/github/tinyaoh/src/world/projection.ts)、[src/world/topology.ts](file:///d:/github/tinyaoh/src/world/topology.ts)、[src/world/weather.ts](file:///d:/github/tinyaoh/src/world/weather.ts)
- **时刻表、联锁与物理引擎**：[src/sim/timetable.ts](file:///d:/github/tinyaoh/src/sim/timetable.ts)、[src/sim/interlocking.ts](file:///d:/github/tinyaoh/src/sim/interlocking.ts)、[src/sim/physics.ts](file:///d:/github/tinyaoh/src/sim/physics.ts)
- **渲染管线与响应式 HUD**：[src/main.ts](file:///d:/github/tinyaoh/src/main.ts)、[src/style.css](file:///d:/github/tinyaoh/src/style.css)、[src/render/stationRenderer.ts](file:///d:/github/tinyaoh/src/render/stationRenderer.ts)、[src/render/signalRenderer.ts](file:///d:/github/tinyaoh/src/render/signalRenderer.ts)、[src/render/trainRenderer.ts](file:///d:/github/tinyaoh/src/render/trainRenderer.ts)、[src/render/hud.ts](file:///d:/github/tinyaoh/src/render/hud.ts)

### 外部公开数据源（全部免费、免 Key）
- 站名电报码：`https://kyfw.12306.cn/otn/resources/js/framework/station_name.js`
- 车次基础索引：`https://kyfw.12306.cn/otn/resources/js/query/train_list.js` & `https://search.12306.cn/search/v1/train/search`
- 经停时刻详情：`https://kyfw.12306.cn/otn/queryTrainInfo/query`
- 12306 实时正晚点查询：`https://kyfw.12306.cn/otn/zwdch/query`（经 `/api/live/status` 代理）
- 动车组实时担当车号：`https://api.rail.re/train/{train_code}`（经 `/api/live/emu` 代理）
- 虹桥枢纽实况气象：`https://aviationweather.gov/api/data/metar?ids=ZSSS&format=json`（经 `/api/metar` 代理，与 `TinySHA` 共享同一气象站）

---

## 6. 工程防坑三大守护机制

1. **`ctx.scale(1, -1)` 车头朝向对齐**：世界坐标系以 `+x` 向东、`+y` 向北（主相机应用 `ctx.scale(camera.zoom, -camera.zoom)`）。在 [src/render/trainRenderer.ts](file:///d:/github/tinyaoh/src/render/trainRenderer.ts) 中绘制每节车厢前先执行 `ctx.translate(car.x, car.y)` 与 `ctx.scale(1, -1)` 恢复屏幕右手系，再调用 `ctx.rotate(-car.tangentRad)`，保证车鼻、头灯/尾灯与文字标签方向在直道与道岔弯道中完全对称准确。
2. **焦点安全的 HUD 增量 Diff 更新**：[src/render/hud.ts](file:///d:/github/tinyaoh/src/render/hud.ts) 的 250ms 刷新周期仅对 `#train-list-body`（`tbody`）及文本/状态徽章做签名比对与局部更新，绝不重建 `#train-search-input` 容器，确保用户在车次搜索框打字时永不丢失光标与输入状态。
3. **`--hud-top-offset` 自适应防遮挡布局**：[src/style.css](file:///d:/github/tinyaoh/src/style.css) 与 `ResizeObserver` 联动——`.hud-top-bar` 采用 `flex-wrap`，尺寸变化时自动将顶部栏底缘偏移写入 `#hud-root` 的 `--hud-top-offset` 变量，使 `.metar-popover`、`.train-drawer` 与 `.inspector-card` 统一以 `top: var(--hud-top-offset, 102px)` 定位，同时 `.toast` 置于底部居中（`bottom: 18px`），在 `1440×900` 桌面端与 `390×844` 移动端均实现零重叠、零横向溢出。

---

## 7. 文档导航

`M0–M4` 已全部按设计规范落地，相关设计文档留存于 `docs/` 目录供教学对照与进阶扩展：

| 文档 | 内容说明 |
| :--- | :--- |
| [docs/PRD.md](file:///d:/github/tinyaoh/docs/PRD.md) | 产品需求文档：目标用户、16 台 30 线场景设计、核心玩法与 HUD 交互规范、验收标准 |
| [docs/ARCHITECTURE.md](file:///d:/github/tinyaoh/docs/ARCHITECTURE.md) | 系统架构与物理模型：站场拓扑图、世界坐标与矩阵变换规范、核心 TypeScript 接口、调度联锁引擎设计 |
| [docs/DATA_PIPELINE.md](file:///d:/github/tinyaoh/docs/DATA_PIPELINE.md) | 零成本数据采集管道：已实测验证的 12306 / `rail.re` / METAR 接口契约、采样样本与本地缓存策略 |
| [docs/MILESTONES.md](file:///d:/github/tinyaoh/docs/MILESTONES.md) | 分阶段开发路线图（M0–M4）与从 `TinySHA` 沉淀的工程避坑清单 |
