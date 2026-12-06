#!/usr/bin/env node
/**
 * TinyAOH Zero-Key Offline Timetable & EMU Snapshot Fetcher
 * Data sources:
 *   1. https://kyfw.12306.cn/otn/resources/js/framework/station_name.js
 *   2. https://kyfw.12306.cn/otn/resources/js/query/train_list.js
 *   3. https://search.12306.cn/search/v1/train/search (fallback/ensure G2)
 *   4. https://kyfw.12306.cn/otn/queryTrainInfo/query
 *   5. https://api.rail.re/train/{trainCode}
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'data');
const CACHE_DIR = path.join(DATA_DIR, '.cache');
const OUTPUT_PATH = path.join(DATA_DIR, 'sample-aoh-trains.json');

const STATION_NAME_URL = 'https://kyfw.12306.cn/otn/resources/js/framework/station_name.js';
const TRAIN_LIST_URL = 'https://kyfw.12306.cn/otn/resources/js/query/train_list.js';
const SEARCH_TRAIN_URL = 'https://search.12306.cn/search/v1/train/search';
const QUERY_TRAIN_INFO_URL = 'https://kyfw.12306.cn/otn/queryTrainInfo/query';
const RAIL_RE_URL = 'https://api.rail.re/train';

const BENCHMARK_JINGHU_TRAINS = ['G2', 'G4', 'G6', 'G8', 'G10', 'G12', 'G14'];

const NORTH_CORRIDOR_STATIONS = new Set([
  '北京南', '天津西', '天津南', '廊坊', '沧州西', '德州东', '济南西', '泰安', '曲阜东',
  '滕州东', '枣庄', '徐州东', '宿州东', '蚌埠南', '定远', '滁州', '南京南', '南京',
  '镇江', '镇江南', '丹阳', '丹阳北', '常州', '常州北', '无锡', '无锡东', '无锡新区',
  '惠山', '苏州', '苏州北', '苏州园区', '苏州新区', '昆山南', '阳澄湖', '花桥',
  '安亭北', '南翔北', '青岛', '青岛北', '威海', '烟台', '荣成', '连云港', '盐城',
  '南通', '南通西', '扬州东', '淮安东', '泰州', '合肥南', '合肥', '六安', '汉口',
  '武汉', '郑州东', '西安北', '石家庄', '太原南', '沈阳北', '长春西', '哈尔滨西',
]);

const HUNING_STATIONS = new Set([
  '南京', '南京南', '镇江', '镇江南', '丹阳', '丹阳北', '常州', '常州北', '无锡',
  '无锡东', '无锡新区', '惠山', '苏州', '苏州北', '苏州园区', '苏州新区', '昆山南',
  '阳澄湖', '花桥', '安亭北', '南翔北', '上海西',
]);

const HUKUN_STATIONS = new Set([
  '松江南', '金山北', '嘉善南', '嘉兴南', '桐乡', '海宁西', '临平南', '余杭',
  '杭州东', '杭州', '杭州南', '诸暨', '义乌', '金华', '金华南', '龙游', '衢州',
  '江山', '玉山南', '上饶', '弋阳', '鹰潭北', '抚州东', '进贤南', '南昌西', '南昌',
  '高安', '新余北', '宜春', '萍乡北', '醴陵东', '长沙南', '湘潭北', '韶山南',
  '娄底南', '邵阳北', '新化南', '怀化南', '芷江', '新晃西', '铜仁南', '凯里南',
  '贵定北', '贵阳北', '安顺西', '盘州', '曲靖北', '昆明南',
  '绍兴北', '绍兴东', '余姚北', '庄桥', '宁波', '奉化', '宁海', '三门县', '临海',
  '台州', '台州西', '温岭', '雁荡山', '绅坊', '乐清', '永嘉', '温州南', '瑞安',
  '平阳', '苍南', '福鼎', '太姥山', '霞浦', '福安', '宁德', '罗源', '连江',
  '福州', '福州南', '福清', '涵江', '莆田', '仙游', '惠安', '泉州', '晋江',
  '厦门北', '漳州', '潮汕', '普宁', '惠州南', '深圳北', '广州南', '香港西九龙',
  '南宁东', '桂林北', '黄山北', '千岛湖', '建德', '绩溪北',
]);

const HUSUHU_STATIONS = new Set([
  '上海松江', '练塘', '苏州南', '盛泽', '湖州南浔', '湖州东', '湖州', '安吉',
  '广德南', '郎溪南', '宣城', '芜湖', '杭州西', '富阳西', '桐庐东', '横店', '温州北',
]);

const COMMON_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/javascript, */*; q=0.01',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  Referer: 'https://kyfw.12306.cn/otn/leftTicket/init',
};

function parseCliArgs(argv) {
  let limit = 200;
  let hasExplicitLimit = false;
  let requestedDate = null;
  let useCache = true;
  let full = false;

  for (const arg of argv) {
    if (arg === '--full') {
      full = true;
      if (!hasExplicitLimit) {
        limit = 1000;
      }
    } else if (arg.startsWith('--limit=')) {
      const val = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isFinite(val) && val > 0) {
        limit = val;
        hasExplicitLimit = true;
      }
    } else if (arg.startsWith('--date=')) {
      const d = arg.slice('--date='.length).trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        requestedDate = d;
      }
    } else if (arg === '--no-cache') {
      useCache = false;
    }
  }

  return { limit, requestedDate, useCache, full };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchTextWithRetry(url, { headers = COMMON_HEADERS, timeoutMs = 15000, retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} for ${url}`);
      }
      return await res.text();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await sleep(300 * Math.pow(2, attempt));
      }
    }
  }
  throw lastErr;
}

async function fetchJsonWithRetry(url, options = {}) {
  const text = await fetchTextWithRetry(url, options);
  return JSON.parse(text);
}

async function readJsonCache(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeJsonCache(filePath, data) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(data), 'utf8');
}

async function isFreshFile(filePath, maxAgeMs) {
  try {
    const stat = await fs.stat(filePath);
    return Date.now() - stat.mtimeMs < maxAgeMs;
  } catch {
    return false;
  }
}

async function verifyAohStationCode(useCache) {
  const cachePath = path.join(CACHE_DIR, 'station_name.js');
  let rawText = null;
  if (useCache && (await isFreshFile(cachePath, 24 * 60 * 60 * 1000))) {
    rawText = await fs.readFile(cachePath, 'utf8');
  } else {
    rawText = await fetchTextWithRetry(STATION_NAME_URL, { timeoutMs: 20000 });
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.writeFile(cachePath, rawText, 'utf8');
  }

  const entries = rawText.split('@').slice(1);
  let aohCode = null;
  for (const entry of entries) {
    const parts = entry.split('|');
    if (parts[1] === '上海虹桥') {
      aohCode = parts[2];
      break;
    }
  }
  if (aohCode !== 'AOH') {
    throw new Error(`Expected 上海虹桥 -> AOH in station_name.js, got: ${aohCode}`);
  }
  console.log(`[Step 1] Verified station_name.js: 上海虹桥 -> ${aohCode} (${entries.length} stations)`);
}

function parseStationTrainCode(raw) {
  // Format: "G2(上海虹桥-北京南)"
  const m = /^([A-Z]\d+)\(([^-()]+)-([^-()]+)\)$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  return {
    trainCode: m[1],
    startHint: m[2],
    endHint: m[3],
  };
}

function parseTrainListPayload(rawText) {
  const eqIdx = rawText.indexOf('=');
  if (eqIdx === -1) {
    throw new Error('Unexpected train_list.js format: missing "="');
  }
  let jsonPart = rawText.slice(eqIdx + 1).trim();
  if (jsonPart.endsWith(';')) {
    jsonPart = jsonPart.slice(0, -1).trim();
  }
  return JSON.parse(jsonPart);
}

const SEARCH_PREFIXES = [
  'G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9',
  'G10', 'G11', 'G12', 'G13', 'G14', 'G15', 'G16', 'G17', 'G18', 'G19',
  'G20', 'G21', 'G22', 'G23', 'G24', 'G25', 'G26', 'G27', 'G28', 'G29',
  'G30', 'G31', 'G32', 'G33',
  'G70', 'G71', 'G72', 'G73', 'G74', 'G75', 'G76', 'G77',
  'G82', 'G83', 'G84', 'G85', 'G92', 'G93', 'G94',
  'D21', 'D22', 'D30', 'D31', 'D32', 'D33', 'D54', 'D55', 'D92', 'D95',
  'C24', 'C25', 'C30', 'C31', 'C36', 'C37', 'C38',
];

function getTodayShanghai() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

async function fetchLiveSearchIndex(effectiveDate, useCache) {
  const indexCachePath = path.join(CACHE_DIR, `search-index-${effectiveDate}.json`);
  if (useCache && (await isFreshFile(indexCachePath, 12 * 60 * 60 * 1000))) {
    const cached = await readJsonCache(indexCachePath);
    if (Array.isArray(cached) && cached.length > 0) {
      console.log(`[Step 2] Loaded live search index for ${effectiveDate} from cache (${cached.length} trains)`);
      return cached;
    }
  }

  const dateCompact = effectiveDate.replaceAll('-', '');
  const byCode = new Map();
  console.log(`[Step 2] Querying search.12306.cn across ${SEARCH_PREFIXES.length} G/D/C prefixes for ${effectiveDate}...`);

  await runPool(SEARCH_PREFIXES, 6, 80, async (prefix) => {
    const url = `${SEARCH_TRAIN_URL}?keyword=${encodeURIComponent(prefix)}&date=${dateCompact}`;
    try {
      const json = await fetchJsonWithRetry(url, { timeoutMs: 12000, retries: 2 });
      const items = Array.isArray(json?.data) ? json.data : [];
      for (const item of items) {
        const trainCode = String(item?.station_train_code ?? '').trim();
        const trainNo = String(item?.train_no ?? '').trim();
        if (!trainCode || !trainNo || !/^[GDC]\d+$/.test(trainCode)) continue;
        if (!byCode.has(trainCode)) {
          byCode.set(trainCode, {
            trainCode,
            startHint: String(item.from_station ?? '').trim(),
            endHint: String(item.to_station ?? '').trim(),
            trainClassLetter: trainCode[0],
            trainNo12306: trainNo,
          });
        }
      }
    } catch (err) {
      console.warn(`[Step 2] Prefix search failed for ${prefix}: ${err.message}`);
    }
  });

  const list = Array.from(byCode.values());
  await writeJsonCache(indexCachePath, list);
  console.log(`[Step 2] Indexed ${list.length} unique live G/D/C trains for ${effectiveDate}`);
  return list;
}

async function loadTrainListForDate(requestedDate, useCache) {
  const rawCachePath = path.join(CACHE_DIR, 'train_list.js');
  let rawText;
  if (useCache && (await isFreshFile(rawCachePath, 12 * 60 * 60 * 1000))) {
    rawText = await fs.readFile(rawCachePath, 'utf8');
    console.log('[Step 2] Loaded train_list.js from cache');
  } else {
    console.log('[Step 2] Fetching train_list.js (~12-15MB)...');
    rawText = await fetchTextWithRetry(TRAIN_LIST_URL, { timeoutMs: 45000, retries: 2 });
    await fs.mkdir(CACHE_DIR, { recursive: true });
    await fs.writeFile(rawCachePath, rawText, 'utf8');
    console.log(`[Step 2] Fetched train_list.js (${(rawText.length / 1024 / 1024).toFixed(2)} MB)`);
  }

  const parsed = parseTrainListPayload(rawText);
  const availableDates = Object.keys(parsed).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  if (availableDates.length === 0) {
    throw new Error('No date keys found in train_list.js');
  }

  const latestInTrainList = availableDates[availableDates.length - 1];
  const targetDate = requestedDate ?? getTodayShanghai();

  if (parsed[targetDate]) {
    const dayBucket = parsed[targetDate] ?? {};
    const rawRecords = [];
    for (const cls of ['G', 'D', 'C']) {
      const arr = Array.isArray(dayBucket[cls]) ? dayBucket[cls] : [];
      for (const item of arr) {
        const info = parseStationTrainCode(item.station_train_code);
        if (!info || !item.train_no) continue;
        rawRecords.push({
          ...info,
          trainClassLetter: cls,
          trainNo12306: String(item.train_no),
        });
      }
    }
    const byCode = new Map();
    for (const rec of rawRecords) {
      if (!byCode.has(rec.trainCode)) byCode.set(rec.trainCode, rec);
    }
    return {
      effectiveDate: targetDate,
      allTrains: Array.from(byCode.values()),
    };
  }

  // train_list.js on 12306 CDN can lag behind current schedule dates (e.g. frozen at 2022-09-01).
  // Fall back to search.12306.cn live index for the active target date so queryTrainInfo resolves current train_no.
  console.log(
    `[Step 2] train_list.js latest key is ${latestInTrainList} (does not contain ${targetDate}); resolving live ${targetDate} train_no index via search.12306.cn`,
  );
  const allTrains = await fetchLiveSearchIndex(targetDate, useCache);
  return {
    effectiveDate: targetDate,
    allTrains,
  };
}

function isLikelyThroughPair(startHint, endHint) {
  if (startHint === '上海虹桥' || endHint === '上海虹桥') return false;
  const startNorth = NORTH_CORRIDOR_STATIONS.has(startHint);
  const endNorth = NORTH_CORRIDOR_STATIONS.has(endHint);
  const startSouth = HUKUN_STATIONS.has(startHint) || HUSUHU_STATIONS.has(startHint);
  const endSouth = HUKUN_STATIONS.has(endHint) || HUSUHU_STATIONS.has(endHint);

  if ((startNorth && endSouth) || (startSouth && endNorth)) {
    return true;
  }
  // Huning <-> Shanghai South/Songjiang or Husuhu cross
  if (
    (HUNING_STATIONS.has(startHint) && HUSUHU_STATIONS.has(endHint)) ||
    (HUSUHU_STATIONS.has(startHint) && HUNING_STATIONS.has(endHint))
  ) {
    return true;
  }
  return false;
}

function throughCorridorScore(startHint, endHint) {
  // Higher score = much more likely to pass through 上海虹桥 (vs bypassing via 宁杭高铁)
  const highProbCities = new Set([
    '苏州', '苏州北', '无锡', '无锡东', '常州', '昆山南', '嘉兴南', '嘉善南', '松江南', '上海松江',
    '苏州南', '盛泽', '练塘', '桐乡', '海宁西',
  ]);
  let score = 1;
  if (highProbCities.has(startHint) || highProbCities.has(endHint)) score += 4;
  if (startHint.includes('苏州') || endHint.includes('苏州')) score += 3;
  if (startHint.includes('无锡') || endHint.includes('无锡')) score += 3;
  if (startHint.includes('上海') || endHint.includes('上海')) score += 3;
  if (startHint.includes('北京南') || endHint.includes('北京南')) score += 1;
  if (startHint.includes('杭州') || endHint.includes('杭州')) score += 1;
  if (startHint.includes('宁波') || endHint.includes('宁波')) score += 1;
  if (startHint.includes('温州') || endHint.includes('温州')) score += 1;
  return score;
}

function strideSpread(items) {
  // Reorder items using bit-reversed / golden-ratio stride so slicing any prefix
  // covers all train number blocks (morning/midday/evening & all sub-corridors).
  const n = items.length;
  if (n <= 2) return items.slice();
  const result = [];
  const step = Math.max(1, Math.floor(n * 0.61803398875));
  const used = new Uint8Array(n);
  let idx = 0;
  while (result.length < n) {
    while (used[idx]) {
      idx = (idx + 1) % n;
    }
    used[idx] = 1;
    result.push(items[idx]);
    idx = (idx + step) % n;
  }
  return result;
}

async function ensureG2Candidate(candidates, effectiveDate) {
  if (candidates.some((c) => c.trainCode === 'G2')) {
    return candidates;
  }
  const dateCompact = effectiveDate.replaceAll('-', '');
  const url = `${SEARCH_TRAIN_URL}?keyword=G2&date=${dateCompact}`;
  console.log(`[Step 2] G2 not in candidate list yet; querying ${url}`);
  try {
    const json = await fetchJsonWithRetry(url, { timeoutMs: 12000 });
    const list = Array.isArray(json?.data) ? json.data : [];
    const g2 = list.find((item) => item.station_train_code === 'G2');
    if (g2 && g2.train_no) {
      return [
        {
          trainCode: 'G2',
          startHint: g2.from_station || '上海虹桥',
          endHint: g2.to_station || '北京南',
          trainClassLetter: 'G',
          trainNo12306: String(g2.train_no),
        },
        ...candidates,
      ];
    }
  } catch (err) {
    console.warn(`[Step 2] search.12306.cn G2 lookup failed: ${err.message}`);
  }
  return candidates;
}

function buildCandidateQueue(allTrains) {
  const benchmarks = [];
  const priorityANorth = [];
  const priorityASouth = [];
  const priorityAOther = [];
  const priorityBHigh = [];
  const priorityBStd = [];

  const benchmarkSet = new Set(BENCHMARK_JINGHU_TRAINS);

  for (const t of allTrains) {
    if (benchmarkSet.has(t.trainCode)) {
      benchmarks.push(t);
      continue;
    }
    const isAoh = t.startHint === '上海虹桥' || t.endHint === '上海虹桥';
    if (isAoh) {
      const other = t.startHint === '上海虹桥' ? t.endHint : t.startHint;
      if (NORTH_CORRIDOR_STATIONS.has(other)) {
        priorityANorth.push(t);
      } else if (HUKUN_STATIONS.has(other) || HUSUHU_STATIONS.has(other)) {
        priorityASouth.push(t);
      } else {
        priorityAOther.push(t);
      }
      continue;
    }

    if (isLikelyThroughPair(t.startHint, t.endHint)) {
      const score = throughCorridorScore(t.startHint, t.endHint);
      if (score >= 4) {
        priorityBHigh.push(t);
      } else {
        priorityBStd.push(t);
      }
    }
  }

  benchmarks.sort(
    (a, b) => BENCHMARK_JINGHU_TRAINS.indexOf(a.trainCode) - BENCHMARK_JINGHU_TRAINS.indexOf(b.trainCode),
  );

  // Interleave Priority A across north/south/other with golden-ratio stride
  const spreadAN = strideSpread(priorityANorth);
  const spreadAS = strideSpread(priorityASouth);
  const spreadAO = strideSpread(priorityAOther);
  const priorityA = [];
  const maxA = Math.max(spreadAN.length, spreadAS.length, spreadAO.length);
  for (let i = 0; i < maxA; i++) {
    if (i < spreadAN.length) priorityA.push(spreadAN[i]);
    if (i < spreadAS.length) priorityA.push(spreadAS[i]);
    if (i < spreadAO.length) priorityA.push(spreadAO[i]);
  }

  const priorityB = [...strideSpread(priorityBHigh), ...strideSpread(priorityBStd)];

  // Interleave ~65% Priority A and ~35% Priority B after benchmarks
  const merged = [...benchmarks];
  let ia = 0;
  let ib = 0;
  while (ia < priorityA.length || ib < priorityB.length) {
    for (let k = 0; k < 2 && ia < priorityA.length; k++) {
      merged.push(priorityA[ia++]);
    }
    if (ib < priorityB.length) {
      merged.push(priorityB[ib++]);
    }
  }
  return merged;
}

function parseTimeMinutes(hhmm) {
  if (!hhmm || hhmm === '----') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm).trim());
  if (!m) return null;
  const h = Number.parseInt(m[1], 10);
  const min = Number.parseInt(m[2], 10);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function inferCorridor(stops, role, startStation, endStation) {
  const aohIdx = stops.findIndex((s) => s.isAoh);
  const prevNames = stops.slice(0, aohIdx).map((s) => s.stationName);
  const nextNames = stops.slice(aohIdx + 1).map((s) => s.stationName);
  const allOtherNames = [...prevNames, ...nextNames];

  const hasNorth = (names) => names.some((n) => NORTH_CORRIDOR_STATIONS.has(n));
  const hasHukun = (names) => names.some((n) => HUKUN_STATIONS.has(n));
  const hasHusuhu = (names) => names.some((n) => HUSUHU_STATIONS.has(n));
  const hasLongJinghu = (names) =>
    names.some((n) => NORTH_CORRIDOR_STATIONS.has(n) && !HUNING_STATIONS.has(n));

  if (role === 'THROUGH') {
    const prevN = hasNorth(prevNames);
    const prevS = hasHukun(prevNames) || hasHusuhu(prevNames);
    const nextN = hasNorth(nextNames);
    const nextS = hasHukun(nextNames) || hasHusuhu(nextNames);
    if ((prevN && nextS) || (prevS && nextN)) {
      return 'CROSS';
    }
  }

  if (hasHusuhu(allOtherNames) && !hasHukun([startStation, endStation])) {
    return 'HUSUHU';
  }
  if (hasHukun(allOtherNames) || HUKUN_STATIONS.has(startStation) || HUKUN_STATIONS.has(endStation)) {
    return 'HUKUN';
  }
  if (hasHusuhu(allOtherNames)) {
    return 'HUSUHU';
  }
  if (hasLongJinghu(allOtherNames)) {
    return 'JINGHU';
  }
  if (hasNorth(allOtherNames)) {
    return 'HUNING';
  }
  return 'JINGHU';
}

function mapTrainClass(rawClassName, trainCode) {
  if (rawClassName && typeof rawClassName === 'string' && rawClassName.trim()) {
    return rawClassName.trim();
  }
  if (trainCode.startsWith('G')) return '高速';
  if (trainCode.startsWith('C')) return '城际';
  return '动车';
}

function parseQueryTrainInfo(candidate, json) {
  const rawStops = json?.data?.data;
  if (!Array.isArray(rawStops) || rawStops.length === 0) {
    return null;
  }

  const stops = rawStops.map((s) => ({
    stationNo: String(s.station_no ?? '').padStart(2, '0'),
    stationName: String(s.station_name ?? '').trim(),
    arriveTime: String(s.arrive_time ?? '----').trim(),
    startTime: String(s.start_time ?? '----').trim(),
    arriveDayDiff: Number.parseInt(String(s.arrive_day_diff ?? '0'), 10) || 0,
    runningTime: String(s.running_time ?? '00:00').trim(),
    isAoh: String(s.station_name ?? '').trim() === '上海虹桥',
  }));

  const aohIdx = stops.findIndex((s) => s.isAoh);
  if (aohIdx === -1) {
    return null;
  }

  const firstRaw = rawStops[0];
  const lastStop = stops[stops.length - 1];
  const aohStop = stops[aohIdx];
  const startStation = String(firstRaw.start_station_name ?? stops[0].stationName).trim();
  const endStation = String(firstRaw.end_station_name ?? lastStop.stationName).trim();
  const trainClass = mapTrainClass(firstRaw.train_class_name, candidate.trainCode);

  let role = 'THROUGH';
  let aohArriveMin = parseTimeMinutes(aohStop.arriveTime);
  let aohDepartMin = parseTimeMinutes(aohStop.startTime);

  if (aohIdx === 0 || aohArriveMin === null) {
    role = 'ORIGINATING';
    aohArriveMin = null;
  } else if (aohIdx === stops.length - 1 || aohDepartMin === null) {
    role = 'TERMINATING';
    aohDepartMin = null;
  }

  if (role === 'ORIGINATING' && aohDepartMin === null) return null;
  if (role === 'TERMINATING' && aohArriveMin === null) return null;
  if (role === 'THROUGH' && (aohArriveMin === null || aohDepartMin === null)) return null;

  const corridor = inferCorridor(stops, role, startStation, endStation);

  return {
    trainCode: candidate.trainCode,
    trainNo12306: candidate.trainNo12306,
    trainClass,
    startStation,
    endStation,
    role,
    aohArriveMin,
    aohDepartMin,
    corridor,
    stops,
  };
}

async function runPool(items, concurrency, delayMs, worker) {
  let cursor = 0;
  async function runner() {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) return;
      await worker(items[idx], idx);
      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () =>
    runner(),
  );
  await Promise.all(workers);
}

async function fetchAohTrainStops(candidates, effectiveDate, targetPoolCount, useCache, full = false) {
  const queryCachePath = path.join(CACHE_DIR, 'query-cache.json');
  const cacheObj = useCache ? (await readJsonCache(queryCachePath)) ?? {} : {};
  if (cacheObj._date !== effectiveDate) {
    for (const k of Object.keys(cacheObj)) delete cacheObj[k];
    cacheObj._date = effectiveDate;
  }

  const confirmed = [];
  const toFetch = [];

  for (const cand of candidates) {
    const cached = cacheObj[cand.trainCode];
    if (cached !== undefined) {
      if (cached !== null) {
        confirmed.push(cached);
      }
      if (!full && confirmed.length >= targetPoolCount) break;
    } else {
      toFetch.push(cand);
    }
  }

  // In --full mode, probe ALL uncached candidates (all AOH direct + through-corridor)
  const remainingNeed = Math.max(0, targetPoolCount - confirmed.length);
  const maxProbe = full
    ? toFetch.length
    : Math.min(toFetch.length, Math.max(remainingNeed * 3, remainingNeed + 60));
  const probeList = toFetch.slice(0, maxProbe);

  if (probeList.length > 0 && (full || confirmed.length < targetPoolCount)) {
    console.log(
      `[Step 3] Querying up to ${probeList.length} candidates for ${effectiveDate} (cached AOH: ${confirmed.length}, target pool: ${targetPoolCount}${full ? ', full scan' : ''})...`,
    );

    let processed = 0;
    let stopEarly = false;

    let cursor = 0;
    const concurrency = 6;
    const delayMs = 80;

    async function worker() {
      while (!stopEarly) {
        const idx = cursor++;
        if (idx >= probeList.length) return;
        const cand = probeList[idx];

        const url = `${QUERY_TRAIN_INFO_URL}?leftTicketDTO.train_no=${encodeURIComponent(
          cand.trainNo12306,
        )}&leftTicketDTO.train_date=${effectiveDate}&rand_code=`;

        try {
          const json = await fetchJsonWithRetry(url, { timeoutMs: 12000, retries: 2 });
          const parsed = parseQueryTrainInfo(cand, json);
          cacheObj[cand.trainCode] = parsed;
          if (parsed) {
            confirmed.push(parsed);
            if (!full && confirmed.length >= targetPoolCount) {
              stopEarly = true;
            }
          }
        } catch (err) {
          console.warn(`[Step 3] Failed ${cand.trainCode}: ${err.message}`);
        }

        processed++;
        if (processed % 50 === 0) {
          await writeJsonCache(queryCachePath, cacheObj);
          console.log(
            `[Step 3] Progress: queried ${processed}/${probeList.length}, confirmed AOH: ${confirmed.length}`,
          );
        }

        await sleep(delayMs);
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    await writeJsonCache(queryCachePath, cacheObj);
  }

  // Ensure G2 is present in confirmed if it was queried or fallback via search
  if (!confirmed.some((t) => t.trainCode === 'G2')) {
    const g2Cand = candidates.find((c) => c.trainCode === 'G2');
    if (g2Cand) {
      const url = `${QUERY_TRAIN_INFO_URL}?leftTicketDTO.train_no=${encodeURIComponent(
        g2Cand.trainNo12306,
      )}&leftTicketDTO.train_date=${effectiveDate}&rand_code=`;
      const json = await fetchJsonWithRetry(url, { timeoutMs: 12000, retries: 2 });
      const parsed = parseQueryTrainInfo(g2Cand, json);
      if (parsed) {
        confirmed.unshift(parsed);
        cacheObj['G2'] = parsed;
        await writeJsonCache(queryCachePath, cacheObj);
      }
    }
  }

  console.log(`[Step 3] Confirmed ${confirmed.length} real AOH trains.`);
  return confirmed;
}

function getTimeBucket(train) {
  const t = train.aohArriveMin ?? train.aohDepartMin ?? 0;
  if (t < 12 * 60) return 'MORNING';
  if (t < 18 * 60) return 'MIDDAY';
  return 'EVENING';
}

function selectStratifiedTrains(confirmed, limit) {
  if (confirmed.length <= limit) {
    return confirmed;
  }

  const selected = [];
  const selectedCodes = new Set();
  const benchmarkSet = new Set(BENCHMARK_JINGHU_TRAINS);

  // 1. Always include benchmark trains & G2 first
  for (const code of BENCHMARK_JINGHU_TRAINS) {
    const found = confirmed.find((t) => t.trainCode === code);
    if (found && !selectedCodes.has(found.trainCode) && selected.length < limit) {
      selected.push(found);
      selectedCodes.add(found.trainCode);
    }
  }

  // 2. Bucket remaining trains by (timeBucket x role) to guarantee balanced time & role coverage
  const remaining = confirmed.filter((t) => !selectedCodes.has(t.trainCode) || !benchmarkSet.has(t.trainCode));
  const buckets = new Map();
  const bucketKeys = [
    'MORNING:ORIGINATING',
    'MORNING:THROUGH',
    'MORNING:TERMINATING',
    'MIDDAY:ORIGINATING',
    'MIDDAY:THROUGH',
    'MIDDAY:TERMINATING',
    'EVENING:ORIGINATING',
    'EVENING:THROUGH',
    'EVENING:TERMINATING',
  ];
  for (const k of bucketKeys) buckets.set(k, []);

  for (const t of remaining) {
    if (selectedCodes.has(t.trainCode)) continue;
    const key = `${getTimeBucket(t)}:${t.role}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(t);
  }

  // Round-robin across buckets until limit reached
  let progressed = true;
  while (selected.length < limit && progressed) {
    progressed = false;
    for (const key of bucketKeys) {
      const arr = buckets.get(key);
      if (arr && arr.length > 0 && selected.length < limit) {
        const item = arr.shift();
        if (!selectedCodes.has(item.trainCode)) {
          selected.push(item);
          selectedCodes.add(item.trainCode);
          progressed = true;
        }
      }
    }
  }

  return selected;
}

function extractEmuModel(emuNo) {
  const s = String(emuNo ?? '').toUpperCase().replace(/[^A-Z0-9-]/g, '');
  const patterns = [
    [/^CR400AF/, 'CR400AF'],
    [/^CR400BF/, 'CR400BF'],
    [/^CR300AF/, 'CR300AF'],
    [/^CR300BF/, 'CR300BF'],
    [/^CR200J/, 'CR200J'],
    [/^CRH380A/, 'CRH380A'],
    [/^CRH380B/, 'CRH380B'],
    [/^CRH380C/, 'CRH380C'],
    [/^CRH380D/, 'CRH380D'],
    [/^CRH2A/, 'CRH2A'],
    [/^CRH2B/, 'CRH2B'],
    [/^CRH2C/, 'CRH2C'],
    [/^CRH2E/, 'CRH2E'],
    [/^CRH1A/, 'CRH1A'],
    [/^CRH1B/, 'CRH1B'],
    [/^CRH1E/, 'CRH1E'],
    [/^CRH3A/, 'CRH3A'],
    [/^CRH3C/, 'CRH3C'],
    [/^CRH5A/, 'CRH5A'],
    [/^CRH5G/, 'CRH5G'],
    [/^CRH6A/, 'CRH6A'],
  ];
  for (const [regex, model] of patterns) {
    if (regex.test(s)) return model;
  }
  const fallback = /^(CR\d+[A-Z]*|CRH\d+[A-Z]?)/.exec(s);
  return fallback ? fallback[1] : 'CR400BF';
}

function isLongSetEmuNo(emuNo) {
  const s = String(emuNo ?? '').toUpperCase();
  // Explicit 16/17-car long-set patterns:
  // CR400AF-A / CR400AF-B / CR400BF-A / CR400BF-B / CR400AF-BS / CR400BF-BS /
  // CRH380AL / CRH380BL / CRH380CL / CRH2B / CRH1B / explicit -A / -B / 16
  if (/-(?:A|B)(?:$|[-0-9])/i.test(s)) return true;
  if (/^CR400[AB]F-?(?:A|B|AS|BS|AZ|BZ)\d/.test(s)) return true;
  if (/^CRH380[ABC]L/.test(s)) return true;
  if (/^CRH[12]B/.test(s)) return true;
  if (/(?:AL|BL|16)/.test(s)) return true;
  return false;
}

function inferEmuFallback(train) {
  const isJinghuBenchmark =
    BENCHMARK_JINGHU_TRAINS.includes(train.trainCode) ||
    (train.corridor === 'JINGHU' &&
      train.trainCode.startsWith('G') &&
      Number.parseInt(train.trainCode.slice(1), 10) <= 30);

  if (isJinghuBenchmark) {
    return {
      emuNos: [],
      carCount: 16,
      emuModel: 'CR400AF',
      emuSource: 'inferred',
    };
  }
  return {
    emuNos: [],
    carCount: 8,
    emuModel: train.trainCode.startsWith('G') ? 'CR400BF' : 'CRH2A',
    emuSource: 'inferred',
  };
}

function parseRailReRecords(train, records) {
  if (!Array.isArray(records) || records.length === 0) {
    return inferEmuFallback(train);
  }

  // Sort descending by date string ("YYYY-MM-DD HH:mm")
  const valid = records
    .filter((r) => r && r.emu_no && r.date)
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));

  if (valid.length === 0) {
    return inferEmuFallback(train);
  }

  const latestDateStr = String(valid[0].date);
  const latestDay = latestDateStr.slice(0, 10);

  // Inspect the most recent timestamp group first; if coupled units share the same timestamp
  // or same date within latest group, collect distinct emu_no.
  const sameTimestamp = valid.filter((r) => String(r.date) === latestDateStr);
  let group = sameTimestamp;
  if (new Set(group.map((r) => r.emu_no)).size < 2) {
    const sameDay = valid.filter((r) => String(r.date).slice(0, 10) === latestDay);
    if (sameDay.length >= 2) {
      // Check if two records on same day were within 90 minutes (coupled pair detected at nearby times)
      const t0 = Date.parse(latestDateStr.replace(' ', 'T'));
      const closeSameDay = sameDay.filter((r) => {
        const t = Date.parse(String(r.date).replace(' ', 'T'));
        return Number.isFinite(t0) && Number.isFinite(t) && Math.abs(t0 - t) <= 90 * 60 * 1000;
      });
      if (new Set(closeSameDay.map((r) => r.emu_no)).size >= 2) {
        group = closeSameDay;
      }
    }
  }

  const emuNos = Array.from(new Set(group.map((r) => String(r.emu_no).trim())));
  const carCount =
    emuNos.length >= 2 || emuNos.some((no) => isLongSetEmuNo(no)) ? 16 : 8;
  const emuModel = extractEmuModel(emuNos[0]);

  return {
    emuNos,
    carCount,
    emuModel,
    emuSource: 'rail.re',
  };
}

async function enrichWithRailRe(trains, useCache) {
  const railReCachePath = path.join(CACHE_DIR, 'railre-cache.json');
  const cacheObj = useCache ? (await readJsonCache(railReCachePath)) ?? {} : {};
  const nowMs = Date.now();
  const CACHE_TTL = 12 * 60 * 60 * 1000;

  const missing = trains.filter((t) => {
    const entry = cacheObj[t.trainCode];
    return !entry || nowMs - (entry.fetchedAt ?? 0) > CACHE_TTL;
  });

  if (missing.length > 0) {
    console.log(`[Step 4] Fetching api.rail.re EMU assignments for ${missing.length} trains...`);
    let count = 0;
    await runPool(missing, 6, 80, async (train) => {
      const url = `${RAIL_RE_URL}/${encodeURIComponent(train.trainCode)}`;
      try {
        const records = await fetchJsonWithRetry(url, {
          headers: { 'User-Agent': 'TinyAOH/1.0', Accept: 'application/json' },
          timeoutMs: 10000,
          retries: 1,
        });
        cacheObj[train.trainCode] = {
          fetchedAt: Date.now(),
          records: Array.isArray(records) ? records : [],
        };
      } catch {
        cacheObj[train.trainCode] = {
          fetchedAt: Date.now(),
          records: [],
        };
      }
      count++;
      if (count % 50 === 0) {
        await writeJsonCache(railReCachePath, cacheObj);
        console.log(`[Step 4] Progress: ${count}/${missing.length}`);
      }
    });
    await writeJsonCache(railReCachePath, cacheObj);
  } else {
    console.log('[Step 4] All EMU assignments loaded from railre-cache.json');
  }

  return trains.map((train) => {
    const entry = cacheObj[train.trainCode];
    const emuInfo = parseRailReRecords(train, entry?.records ?? []);
    return {
      ...train,
      ...emuInfo,
    };
  });
}

function assignYardAndTracks(trains) {
  // Yard mapping:
  // HIGH_SPEED (tracks 1-19): JINGHU, HUNING, and CROSS trains coming from/going north
  // COMPREHENSIVE (tracks 20-30): HUKUN, HUSUHU, and remaining CROSS trains
  const withYard = trains.map((t) => {
    let yard = 'HIGH_SPEED';
    if (t.corridor === 'HUKUN' || t.corridor === 'HUSUHU') {
      yard = 'COMPREHENSIVE';
    } else if (t.corridor === 'CROSS') {
      // Split CROSS evenly or favor COMPREHENSIVE when Hukun-originating
      const aohIdx = t.stops.findIndex((s) => s.isAoh);
      const prevStation = aohIdx > 0 ? t.stops[aohIdx - 1].stationName : '';
      yard =
        HUKUN_STATIONS.has(prevStation) || HUSUHU_STATIONS.has(prevStation)
          ? 'COMPREHENSIVE'
          : 'HIGH_SPEED';
    }

    // 占用区间必须与前端仿真 getScheduledWindow（src/sim/timetable.ts）完全一致，否则运行期改道
    let winStart;
    let winEnd;
    if (t.role === 'ORIGINATING') {
      const dep = t.aohDepartMin ?? 0;
      winStart = Math.max(0, dep - 18);
      winEnd = dep + 4;
    } else if (t.role === 'TERMINATING') {
      const arr = t.aohArriveMin ?? 0;
      winStart = Math.max(0, arr - 4);
      winEnd = arr + 16;
    } else {
      const baseArr = t.aohArriveMin ?? (t.aohDepartMin ?? 0) - 3;
      const dep = t.aohDepartMin ?? baseArr + 3;
      winStart = Math.max(0, baseArr - 4);
      winEnd = Math.max(baseArr + 1, dep < baseArr ? dep + 1440 : dep) + 4;
    }

    return {
      train: t,
      yard,
      winStart,
      winEnd,
    };
  });

  // Sort by window start for greedy interval coloring
  withYard.sort((a, b) => a.winStart - b.winStart);

  // Track occupancy intervals per track (1..19 for HIGH_SPEED, 20..30 for COMPREHENSIVE)
  const trackEnd = new Map();
  const trackIntervals = new Map();
  for (let tr = 1; tr <= 30; tr++) {
    trackEnd.set(tr, -Infinity);
    trackIntervals.set(tr, []);
  }

  for (const item of withYard) {
    const rangeStart = item.yard === 'HIGH_SPEED' ? 1 : 20;
    const rangeEnd = item.yard === 'HIGH_SPEED' ? 19 : 30;

    let chosenTrack = -1;
    for (let tr = rangeStart; tr <= rangeEnd; tr++) {
      if ((trackEnd.get(tr) ?? -Infinity) <= item.winStart) {
        chosenTrack = tr;
        break;
      }
    }

    // Overflow to the opposite yard if all tracks in the preferred yard are busy
    if (chosenTrack === -1) {
      for (let tr = 1; tr <= 30; tr++) {
        if ((trackEnd.get(tr) ?? -Infinity) <= item.winStart) {
          chosenTrack = tr;
          break;
        }
      }
    }

    // Last-resort fallback only if all 30 tracks are simultaneously busy
    if (chosenTrack === -1) {
      let minEnd = Infinity;
      for (let tr = 1; tr <= 30; tr++) {
        const end = trackEnd.get(tr) ?? -Infinity;
        if (end < minEnd) {
          minEnd = end;
          chosenTrack = tr;
        }
      }
    }

    trackEnd.set(chosenTrack, item.winEnd);
    trackIntervals.get(chosenTrack).push({
      trainCode: item.train.trainCode,
      winStart: item.winStart,
      winEnd: item.winEnd,
    });
    item.train.yard = chosenTrack <= 19 ? 'HIGH_SPEED' : 'COMPREHENSIVE';
    item.train.assignedTrack = chosenTrack;
    item.train.gateLabel = `A${chosenTrack} / B${chosenTrack}`;
  }

  let trackConflicts = 0;
  for (const [, intervals] of trackIntervals) {
    for (let i = 1; i < intervals.length; i++) {
      if (intervals[i - 1].winEnd > intervals[i].winStart) {
        trackConflicts++;
      }
    }
  }

  return { trains: withYard.map((item) => item.train), trackConflicts };
}

async function main() {
  const { limit, requestedDate, useCache, full } = parseCliArgs(process.argv.slice(2));
  console.log(
    `[TinyAOH] Starting data pipeline (limit=${limit}${full ? ' [--full]' : ''}, date=${
      requestedDate ?? 'latest'
    }, cache=${useCache ? 'on' : 'off'})`,
  );

  await verifyAohStationCode(useCache);
  const { effectiveDate, allTrains } = await loadTrainListForDate(requestedDate, useCache);
  console.log(`[Step 2] Effective date: ${effectiveDate}, total G/D/C trains nationwide: ${allTrains.length}`);

  let candidates = buildCandidateQueue(allTrains);
  candidates = await ensureG2Candidate(candidates, effectiveDate);
  console.log(`[Step 2] Candidate queue size: ${candidates.length}`);

  // Collect slightly more confirmed AOH trains when limit >= 100 so stratified sampling
  // can balance morning/midday/evening and ORIGINATING/TERMINATING/THROUGH cleanly.
  const targetPoolCount = full
    ? candidates.length
    : limit >= 100
      ? Math.min(candidates.length, Math.round(limit * 1.35))
      : limit;
  const confirmed = await fetchAohTrainStops(candidates, effectiveDate, targetPoolCount, useCache, full);
  const sampled = selectStratifiedTrains(confirmed, limit);

  const withEmu = await enrichWithRailRe(sampled, useCache);
  const { trains: assigned, trackConflicts } = assignYardAndTracks(withEmu);

  // Sort chronologically by (aohArriveMin ?? aohDepartMin ?? 0)
  assigned.sort((a, b) => {
    const ta = a.aohArriveMin ?? a.aohDepartMin ?? 0;
    const tb = b.aohArriveMin ?? b.aohDepartMin ?? 0;
    if (ta !== tb) return ta - tb;
    return a.trainCode.localeCompare(b.trainCode);
  });

  // Format final AohTrainRecord field order cleanly
  const finalTrains = assigned.map((t) => ({
    trainCode: t.trainCode,
    trainNo12306: t.trainNo12306,
    trainClass: t.trainClass,
    startStation: t.startStation,
    endStation: t.endStation,
    role: t.role,
    aohArriveMin: t.aohArriveMin,
    aohDepartMin: t.aohDepartMin,
    yard: t.yard,
    assignedTrack: t.assignedTrack,
    gateLabel: t.gateLabel,
    emuNos: t.emuNos,
    carCount: t.carCount,
    emuModel: t.emuModel,
    stops: t.stops,
    emuSource: t.emuSource,
    corridor: t.corridor,
  }));

  const dataset = {
    generatedAt: new Date().toISOString(),
    date: effectiveDate,
    stationCode: 'AOH',
    stationName: '上海虹桥',
    totalCount: finalTrains.length,
    trains: finalTrains,
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(dataset, null, 2), 'utf8');

  // Print summary stats
  const roles = { ORIGINATING: 0, TERMINATING: 0, THROUGH: 0 };
  const yards = { HIGH_SPEED: 0, COMPREHENSIVE: 0 };
  const cars = { 8: 0, 16: 0 };
  const buckets = { MORNING: 0, MIDDAY: 0, EVENING: 0 };
  const sources = { 'rail.re': 0, inferred: 0 };

  for (const t of finalTrains) {
    roles[t.role] = (roles[t.role] ?? 0) + 1;
    yards[t.yard] = (yards[t.yard] ?? 0) + 1;
    cars[t.carCount] = (cars[t.carCount] ?? 0) + 1;
    buckets[getTimeBucket(t)] += 1;
    sources[t.emuSource] = (sources[t.emuSource] ?? 0) + 1;
  }

  console.log(`\n[Step 6] Wrote ${finalTrains.length} trains to ${OUTPUT_PATH}`);
  console.log(`[Stats] Roles: ${JSON.stringify(roles)}`);
  console.log(`[Stats] Yards: ${JSON.stringify(yards)}`);
  console.log(`[Stats] Cars: ${JSON.stringify(cars)} | EMU sources: ${JSON.stringify(sources)}`);
  console.log(`[Stats] Time coverage: ${JSON.stringify(buckets)}`);
  console.log(`[Stats] Track interval conflicts: ${trackConflicts}`);
  console.log(`[Stats] G2 included: ${finalTrains.some((t) => t.trainCode === 'G2')}`);
}

main().catch((err) => {
  console.error('[TinyAOH] Fatal error:', err);
  process.exit(1);
});
