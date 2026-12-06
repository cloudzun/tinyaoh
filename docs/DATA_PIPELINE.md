# TinyAOH 数据采集与零成本管道设计（DATA_PIPELINE）

`TinyAOH` 的核心设计原则之一是 **100% 免费、免 API Key、离线优先**。  
所有核心数据源均已在本项目立项阶段实测验证可直连返回真实结构化数据，学员克隆项目后无需任何商业注册或配额申请即可直接运行内置完整快照，或按需执行采集脚本刷新当日车表。

---

## 1. 数据源清单与实测验证状态

| 用途 | 接口端点 | 认证要求 | 立项实测结果（2026-12-06） |
| :--- | :--- | :--- | :--- |
| 1. 全国铁路站名电报码表 | `https://kyfw.12306.cn/otn/resources/js/framework/station_name.js` | 免 Key | `HTTP 200`，长度 `137,800 B`；精确解析 `上海虹桥 = AOH` |
| 2. 全路当日/近期车次总表 | `https://kyfw.12306.cn/otn/resources/js/query/train_list.js` | 免 Key | `HTTP 200`，长度 `15,164,164 B`；包含全路 `G/D/C/Z/T/K` 车次基础清单与 `train_no` |
| 3. 车次关键字检索 | `https://search.12306.cn/search/v1/train/search?keyword={code}&date={YYYYMMDD}` | 免 Key | `HTTP 200`（`G2` 实测 `26,266 B`），返回 `train_no` 与起终到站 |
| 4. 单趟车次全线经停时刻 | `https://kyfw.12306.cn/otn/queryTrainInfo/query?leftTicketDTO.train_no={train_no}&leftTicketDTO.train_date={YYYY-MM-DD}&rand_code=` | 免 Key | `HTTP 200`，返回站序、到/发时刻、跨日天数、车型等级与历时 |
| 5. 动车组实时担当车号/重联 | `https://api.rail.re/train/{train_code}` | 免 Key | `HTTP 200`（`G2` 实测 `2,042 B`），返回真实车号及重联双组编组 |
| 6. 虹桥枢纽实况天气 METAR | `https://aviationweather.gov/api/data/metar?ids=ZSSS&format=json` | 免 Key | `HTTP 200`，提供温度、能见度、云量与风速（与 `TinySHA` 共享同一机场气象站） |

> [!WARNING]
> **已排除的不可用/踩坑接口与环境陷阱**：
> 1. `mobile.12306.cn/weixin/czxx/queryByStation` 实测返回 `HTTP 403`，**不要依赖该微信小程序接口**，请一律走上方 `kyfw.12306.cn` + `search.12306.cn` 组合链路。
> 2. 在 Windows PowerShell 5.1 环境下调试时，`Invoke-WebRequest` 若不加 `-UseBasicParsing` 会因 IE 引擎挂起；日常脚本一律使用 **Node.js 原生 `fetch`**（Node 18+）执行。

---

## 2. 实测接口响应样本（Verified Payloads）

以下样本均来自立项阶段的真实在线探针输出，开发 `scripts/fetch-aoh-timetable.mjs` 时可直接据此编写解析器：

### 2.1 `search.12306.cn/search/v1/train/search`

请求示例：`https://search.12306.cn/search/v1/train/search?keyword=G2&date=20261206`

```json
{
  "data": [
    {
      "date": "20261206",
      "from_station": "上海虹桥",
      "station_train_code": "G2",
      "to_station": "北京南",
      "total_num": "7",
      "train_no": "5l000000G250"
    }
  ]
}
```

### 2.2 `kyfw.12306.cn/otn/queryTrainInfo/query`

请求示例：`https://kyfw.12306.cn/otn/queryTrainInfo/query?leftTicketDTO.train_no=5l000000G250&leftTicketDTO.train_date=2026-12-06&rand_code=`

```json
{
  "status": true,
  "httpstatus": 200,
  "data": {
    "data": [
      {
        "station_name": "上海虹桥",
        "is_start": "Y",
        "start_station_name": "上海虹桥",
        "station_train_code": "G2",
        "arrive_day_str": "当日到达",
        "arrive_day_diff": "0",
        "station_no": "01",
        "arrive_time": "----",
        "start_time": "06:43",
        "train_class_name": "高速",
        "service_type": "2",
        "end_station_name": "北京南",
        "running_time": "00:00"
      },
      {
        "station_name": "苏州北",
        "start_time": "07:06",
        "station_train_code": "G2",
        "arrive_day_diff": "0",
        "station_no": "02",
        "arrive_time": "07:04",
        "running_time": "00:21"
      }
    ]
  }
}
```

### 2.3 `api.rail.re/train/G2`

```json
[
  {
    "date": "2026-12-06 11:32",
    "emu_no": "CR400AFX2543",
    "train_no": "G2"
  },
  {
    "date": "2026-12-06 11:32",
    "emu_no": "CR400AFX2546",
    "train_no": "G2"
  }
]
```

**动车组重联/长编识别规则**：
- 若同一最近日期条目出现 **2 条不同 `emu_no`**（如上例 `CR400AFX2543` + `CR400AFX2546`），判定为 **8+8 重联 `16` 编组**（`carCount = 16`）。
- 若 `emu_no` 型号含长编标识（如 `CR400AF-A` / `CR400BF-A` / `CR400AF-B` / `CRH380AL` / `CRH380BL` / `16` 辆系列后缀），判定为 **长编 `16` 编组**（`carCount = 16`）。
- 其余常规车号默认判定为 **单组 `8` 编组**（`carCount = 8`）；若 `rail.re` 暂无当日记录，则依据 `trainClass` 与干线经验表回退，并在 UI 上标记 `推算编组`。

---

## 3. 离线脚本抓取管线（5 步构建 `sample-aoh-trains.json`）

为了避免每次打开网页都向 12306 发送数百次串行请求造成浏览器端 CORS 或限流阻断，**数据采集一律由构建期/离线 Node 脚本 `scripts/fetch-aoh-timetable.mjs` 完成**，前端运行时仅加载静态快照（+ 可选实时 `ZSSS` 天气）：

```text
[1. station_name.js] ──解析──▶ 验证 "上海虹桥" -> "AOH"
        │
[2. train_list.js (15MB)] ──按日期索引提取 G/D/C 候选集──▶ 筛出经由华东/虹桥走廊候选 train_no
        │   （注：train_list.js 格式为 var train_list = {"2026-12-06": {"G": [...], "D": [...], "C": [...]}}）
        ▼
[3. queryTrainInfo/query] ──限流并发(concurrency=4, delay=120ms)──▶ 过滤 stops 中包含 station_name === "上海虹桥" 的真实 AOH 车次
        │
[4. api.rail.re/train/{code}] ──补充最近动车组担当车号──▶ 判定 emuModel 与 carCount (8 或 16)
        │
[5. 规则引擎映射] ──赋予 HIGH_SPEED(1-19)/COMPREHENSIVE(20-30)、无冲突参考股道与检票口──▶ 输出 data/sample-aoh-trains.json
```

### 3.1 `train_list.js` 初筛优化技巧
全路每日 `G/D/C` 车次逾数千趟，逐个调用 `queryTrainInfo` 约需数分钟。脚本可通过两条加速策略提升教学与调试体验：
1. **前缀/始发终到粗筛**：`train_list.js` 每条记录自带 `station_train_code` 字段，格式如 `"G2(上海虹桥-北京南)"`。凡括号内含 `上海虹桥` 的必为始发/终到车，可直接标为优先队列；跨线经停过路车（如 `南京南-杭州东`、`北京南-宁波`）再由 `queryTrainInfo` 确认是否停靠 `上海虹桥`。
2. **断点续传缓存（`data/.cache/`）**：抓取过程中每完成 50 趟车次即落盘增量缓存（已加入 `.gitignore`），支持增量续跑及 `--limit=120` 快速教学模式与 `--full` 全量单日模式。

---

## 4. 股道与检票口分配启发式规则

12306 公开时刻表接口本身不包含实时检票口与股道号，因此离线生成快照与运行期联锁将结合以下真实运营规律进行确定性分配：

1. **车场归属规则（`YardType`）**：
   - 经由京沪方向、沪宁方向，或始发/终到包含 `北京南`、`天津西`、`济南西`、`青岛`、`徐州东`、`合肥南`、`南京南`、`苏州北` 等北向站点 -> 优先分配 **高速场（Tracks `1–19`）**。
   - 经由沪昆方向、沪苏湖方向，或包含 `杭州东`、`杭州西`、`宁波`、`温州南`、`金华`、`南昌西`、`长沙南`、`广州南`、`昆明南`、`湖州`、`宣城` 等西南方向 -> 优先分配 **综合场（Tracks `20–30`）**。
2. **时间窗冲突消解（Interval Coloring）**：
   - 将每趟列车在站台的占用区间设为与前端仿真 `getScheduledWindow`（`src/sim/timetable.ts`）一致的时间窗：始发车 `[dep - 18min, dep + 4min]`、终到车 `[arr - 4min, arr + 16min]`、经停车 `[arr - 4min, max(arr + 1, dep) + 4min]`；避免离线着色窗口窄于运行期物化窗口而导致大量列车被动态改道。
   - 使用贪心区间着色算法分配 `1–19` 或 `20–30` 内最空闲的股道号。
3. **检票口映射**：
   - 股道 `n`（`1 <= n <= 30`）默认映射到对称的 2F 高架检票口 `A{n} / B{n}`（如 `2` 股道对应 `A2 / B2`），确保界面信息符合旅客真实乘车认知。

---

## 5. 前端运行时策略（零配额焦虑）

- **默认策略**：前端直接 `import` / `fetch('/data/sample-aoh-trains.json')`，页面秒开，教学演示 100% 稳定。
- **可选实时叠加**：仅 `ZSSS` METAR 天气在加载时请求一次公开气象 API（失败时静默降级为“晴 / 18°C / 10km 能见度”），保证断网或内网教室环境下依然丝滑运行。
