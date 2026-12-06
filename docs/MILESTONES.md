# TinyAOH 分阶段里程碑与工程避坑清单（MILESTONES）

## 1. 开发路线图（M0 – M4）

为了便于后续在独立会话中稳健推进、每步皆可验证，整个项目拆分为五个清晰里程碑：

### M0：Vite 工程初始化与零 Key 数据采集脚本
- **目标**：搭建干净的 TypeScript + Vite 骨架，完成 12306 + `api.rail.re` 离线快照抓取工具并产出首批真实数据集。
- **核心产物**：
  - `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`
  - `src/types/railway.ts`（对齐 [ARCHITECTURE.md](file:///d:/github/tinyaoh/docs/ARCHITECTURE.md) 接口定义）
  - `scripts/fetch-aoh-timetable.mjs`
  - `data/sample-aoh-trains.json`（至少包含 150+ 趟真实虹桥站始发、终到、经停过路车次及 `emuNos`）
- **验收标准**：
  - `npm run build` 零错误通过；
  - `node scripts/fetch-aoh-timetable.mjs --limit=30` 可复现运行且 `sample-aoh-trains.json` 含 `G2` 等真实车次与完整 `stops`。

### M1：16 台 30 线几何拓扑、坐标系与静态站场渲染
- **目标**：构建以 `31.1960° N, 121.3162° E` 为原点的对称站场拓扑图与 `TrackPath` 弧长查找表引擎，并在 Canvas 上完整渲染 1F 站台股道、咽喉道岔与动车所引线。
- **核心产物**：
  - `src/world/projection.ts`、`src/world/topology.ts`、`src/utils/math.ts`
  - `src/render/stationRenderer.ts`
- **验收标准**：
  - 缩放平移流畅；清晰区分东侧高速场（10 台 19 线）与西侧综合场（6 台 11 线）、北正线咽喉、南咽喉及动车所出入段线；
  - 放置 3 组静态朝向测试车（正北、正南、过道岔斜向），验证 `ctx.scale(1, -1)` 后车头尖端、前照灯与运动切线 100% 同向。

### M2：多节编组动车组物理仿真与联锁闭塞调度
- **目标**：打通完整当日时刻表调度器、区块闭塞信号机状态机与弧长参数化多节车厢运动学。
- **核心产物**：
  - `src/sim/timetable.ts`、`src/sim/interlocking.ts`、`src/sim/physics.ts`
  - `src/render/signalRenderer.ts`、`src/render/trainRenderer.ts`
- **验收标准**：
  - 8 编组（红银/金白/蓝白）与 8+8 重联 16 编组列车能沿贝塞尔道岔曲线自然弯曲；
  - 列车在红灯信号机前平稳减速等待，前车尾部出清闭塞区段后信号转绿/黄并放行后车；无同股道重叠或咽喉穿模碰撞。

### M3：四层立体视角（3F / 2F / 1F / B1）、天气光照与交互 HUD
- **目标**：完成教学级 HUD 控制台、可切换透视层、实况 `ZSSS` 昼夜气象与不丢焦点的车次检索/跟踪卡片。
- **核心产物**：
  - `src/world/weather.ts`、`src/render/hud.ts`、`src/main.ts`
- **验收标准**：
  - 支持时间快进（`1x`–`60x`）与早高峰/午间/夜间回库预设跳转；
  - 支持 `3F/2F(A1–A30, B1–B30)/1F/B1(2/10/17/市域机场线)` 图层透视开关；
  - 搜索框连续打字不被定时刷新打断；点击车次可相机锁定追踪并展示 12306 经停明细与真实 `emuNos`。

### M4：浏览器可视化双端验收与教学文档收口
- **目标**：使用真实浏览器在桌面（`1440×900`）与移动端窄屏（`390×844`）双视口实测全流程交互并补齐课堂实验指导。
- **验收标准**：
  - 零 Console Error，工具栏与抽屉零重叠，昼夜切换与跟踪正常；
  - 更新 `README.md` 快速启动命令，产出完整可交付学员的工程仓库。

---

## 2. 传承自 TinySHA 的工程避坑清单（必读）

在构建 `TinySHA` 过程中踩过并解决的关键缺陷，请在编写 `TinyAOH` 代码时**从第一行起直接规避**：

1. **Y 轴翻转画布的车头旋转反向 Bug（极高发）**
   - *现象*：世界坐标 `+y` 朝北而 Canvas 采用 `ctx.scale(zoom, -zoom)` 时，直接调用 `ctx.rotate(headingRad)` 会导致非正交角度下车辆/飞机倒着走或侧滑镜像。
   - *规避铁律*：在所有有向精灵（车厢、车头灯光锥、道岔箭头、信号机）局部坐标系变换前，**必须先插入 `ctx.scale(1, -1)` 恢复局部屏幕右手系**，再执行统一的朝向角旋转，并用正北/正南/45°斜向三个静态测试向量回归验证。
2. **定时刷新 HUD 抢夺输入框焦点（极高发）**
   - *现象*：若每隔 `250ms` 用 `innerHTML` 重建包含 `<input>` 搜索框的侧边栏，会导致学员每打一个字就失去焦点。
   - *规避铁律*：`searchInput` 所在的头部容器只在初始化时挂载一次，高频刷新只允许更新独立的 `<tbody id="train-list-body">` 或纯文本节点。
3. **窄屏顶部工具栏折行遮挡下拉面板**
   - *现象*：当窗口宽度缩窄或控件增多导致顶部栏折成两行（高度从 `54px` 增至 `96px`），写死 `top: 64px` 的弹窗会直接盖住第二行按钮。
   - *规避铁律*：顶部控制栏采用 `flex-wrap: wrap`，所有浮层抽屉使用动态 CSS 变量或预留安全间距（`top >= 102px` 或紧贴容器底部流式定位）。
4. **Windows PowerShell 5.1 调试抓取脚本注意事项**
   - *现象*：PowerShell 5.1 中不带 `-UseBasicParsing` 的 `Invoke-WebRequest` 会因解析 DOM 阻塞挂起。
   - *规避铁律*：测试或抓取 12306 接口一律使用 Node.js 脚本内建 `fetch`，禁止依赖旧版 PowerShell HTML 解析。

---

## 3. 下一次新会话接续指令（Handoff Prompt）

当用户在新的独立对话中继续开发 `TinyAOH` 时，可以直接发送如下指令开启施工：

> 请阅读 `d:\github\tinyaoh` 下的 `README.md` 以及 `docs/PRD.md`、`docs/ARCHITECTURE.md`、`docs/DATA_PIPELINE.md`、`docs/MILESTONES.md`。  
> 我们现在正式开始 **TinyAOH（微缩上海虹桥火车站）** 的代码开发，请按里程碑顺序从 **M0（Vite + TypeScript 初始化 & 12306/rail.re 免费快照抓取脚本）** 开始推进，并在每个里程碑完成后进行构筑或浏览器验收。
