export type TimeOfDayMode = 'auto' | 'day' | 'sunset' | 'night';

export type WeatherCondition = 'CLEAR' | 'CLOUDY' | 'RAIN' | 'STORM' | 'MIST';

export interface WorldPalette {
  modeName: 'day' | 'dawn' | 'sunset' | 'night';
  isDark: boolean;
  landBg: string;
  urbanBlockBg: string;
  yardBedBg: string;
  ballastBg: string;
  sleeperColor: string;
  railSteel: string;
  railHighlight: string;
  platformDeck: string;
  platformEdge: string;
  platformSafetyLine: string;
  concourseBg: string;
  concourseBorder: string;
  roofRib: string;
  depotShedBg: string;
  depotShedBorder: string;
  catenaryColor: string;
  labelText: string;
  mutedText: string;
  pillBg: string;
  pillBorder: string;
  ambientTint: string;
}

export interface ZsssMetar {
  source: 'live' | 'fallback';
  icaoId: string;
  tempC: number;
  dewpC: number;
  windDirDeg: number;
  windSpeedMps: number;
  visibilityLabel: string;
  cover: string;
  rawOb: string;
  condition: WeatherCondition;
}

const PALETTES: Record<'day' | 'dawn' | 'sunset' | 'night', WorldPalette> = {
  day: {
    modeName: 'day',
    isDark: false,
    landBg: '#E4E9EE',
    urbanBlockBg: '#D8E0E8',
    yardBedBg: '#C8D0D8',
    ballastBg: '#9AA5B1',
    sleeperColor: '#6E7A86',
    railSteel: '#334155',
    railHighlight: '#64748B',
    platformDeck: '#E8EDF2',
    platformEdge: '#94A3B8',
    platformSafetyLine: '#EAB308',
    concourseBg: 'rgba(241, 245, 249, 0.78)',
    concourseBorder: 'rgba(51, 65, 85, 0.35)',
    roofRib: 'rgba(100, 116, 139, 0.45)',
    depotShedBg: 'rgba(203, 213, 225, 0.72)',
    depotShedBorder: 'rgba(71, 85, 105, 0.55)',
    catenaryColor: 'rgba(71, 85, 105, 0.36)',
    labelText: '#0F172A',
    mutedText: '#475569',
    pillBg: 'rgba(255, 255, 255, 0.90)',
    pillBorder: 'rgba(15, 23, 42, 0.18)',
    ambientTint: 'rgba(255, 255, 255, 0)',
  },
  dawn: {
    modeName: 'dawn',
    isDark: false,
    landBg: '#CFD8E3',
    urbanBlockBg: '#C1CCD8',
    yardBedBg: '#AEB9C7',
    ballastBg: '#838F9E',
    sleeperColor: '#5B6775',
    railSteel: '#273446',
    railHighlight: '#55657B',
    platformDeck: '#DCE3EC',
    platformEdge: '#7D8DA1',
    platformSafetyLine: '#F59E0B',
    concourseBg: 'rgba(226, 234, 244, 0.75)',
    concourseBorder: 'rgba(51, 65, 85, 0.38)',
    roofRib: 'rgba(100, 116, 139, 0.42)',
    depotShedBg: 'rgba(176, 190, 207, 0.72)',
    depotShedBorder: 'rgba(51, 65, 85, 0.55)',
    catenaryColor: 'rgba(51, 65, 85, 0.36)',
    labelText: '#0F172A',
    mutedText: '#334155',
    pillBg: 'rgba(248, 250, 252, 0.88)',
    pillBorder: 'rgba(15, 23, 42, 0.2)',
    ambientTint: 'rgba(251, 191, 146, 0.13)',
  },
  sunset: {
    modeName: 'sunset',
    isDark: false,
    landBg: '#C8BCC0',
    urbanBlockBg: '#BBAEAF',
    yardBedBg: '#A6999D',
    ballastBg: '#7C7278',
    sleeperColor: '#554E54',
    railSteel: '#2A252E',
    railHighlight: '#5E5363',
    platformDeck: '#E3D5D2',
    platformEdge: '#8E7D80',
    platformSafetyLine: '#FBBF24',
    concourseBg: 'rgba(244, 226, 218, 0.74)',
    concourseBorder: 'rgba(87, 56, 48, 0.4)',
    roofRib: 'rgba(130, 92, 82, 0.45)',
    depotShedBg: 'rgba(182, 165, 163, 0.72)',
    depotShedBorder: 'rgba(87, 56, 48, 0.5)',
    catenaryColor: 'rgba(71, 56, 56, 0.38)',
    labelText: '#1E1B24',
    mutedText: '#4A3F47',
    pillBg: 'rgba(255, 247, 237, 0.88)',
    pillBorder: 'rgba(120, 53, 15, 0.22)',
    ambientTint: 'rgba(249, 115, 22, 0.15)',
  },
  night: {
    modeName: 'night',
    isDark: true,
    landBg: '#0B111C',
    urbanBlockBg: '#101928',
    yardBedBg: '#131E30',
    ballastBg: '#192436',
    sleeperColor: '#253349',
    railSteel: '#51637D',
    railHighlight: '#7E93B2',
    platformDeck: '#1E293B',
    platformEdge: '#334155',
    platformSafetyLine: '#D97706',
    concourseBg: 'rgba(24, 37, 58, 0.74)',
    concourseBorder: 'rgba(96, 165, 250, 0.34)',
    roofRib: 'rgba(148, 163, 184, 0.26)',
    depotShedBg: 'rgba(22, 34, 52, 0.82)',
    depotShedBorder: 'rgba(71, 85, 105, 0.65)',
    catenaryColor: 'rgba(100, 116, 139, 0.34)',
    labelText: '#E2E8F0',
    mutedText: '#94A3B8',
    pillBg: 'rgba(15, 23, 42, 0.88)',
    pillBorder: 'rgba(148, 163, 184, 0.28)',
    ambientTint: 'rgba(8, 14, 30, 0.14)',
  },
};

function getShanghaiMinutesNow(): number {
  const str = new Date().toLocaleTimeString('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  });
  const [h, m] = str.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function resolvePalette(mode: TimeOfDayMode, simMinutes?: number): WorldPalette {
  if (mode === 'day') return PALETTES.day;
  if (mode === 'sunset') return PALETTES.sunset;
  if (mode === 'night') return PALETTES.night;

  const mins =
    simMinutes !== undefined && Number.isFinite(simMinutes)
      ? ((simMinutes % 1440) + 1440) % 1440
      : getShanghaiMinutesNow();
  const h = mins / 60;
  if (h >= 5.5 && h < 7.5) return PALETTES.dawn;
  if (h >= 7.5 && h < 17.0) return PALETTES.day;
  if (h >= 17.0 && h < 19.0) return PALETTES.sunset;
  return PALETTES.night;
}

export const FALLBACK_ZSSS_METAR: ZsssMetar = {
  source: 'fallback',
  icaoId: 'ZSSS',
  tempC: 18,
  dewpC: 12,
  windDirDeg: 40,
  windSpeedMps: 3,
  visibilityLabel: '10km+',
  cover: 'CAVOK',
  rawOb: 'METAR ZSSS 060400Z 04003MPS CAVOK 18/12 Q1016 NOSIG',
  condition: 'CLEAR',
};

function inferWeatherCondition(rawOb: string, cover: string, visLabel: string): WeatherCondition {
  const upper = rawOb.toUpperCase();
  if (/\b(TS|VCTS|SQ)\b/.test(upper)) return 'STORM';
  if (/\b(-?RA|\+RA|DZ|SHRA)\b/.test(upper)) return 'RAIN';
  if (/\b(BR|FG|HZ)\b/.test(upper)) return 'MIST';
  const visNum = Number.parseFloat(visLabel);
  if (Number.isFinite(visNum) && visNum < 3) return 'MIST';
  if (cover === 'OVC' || cover === 'BKN') return 'CLOUDY';
  return 'CLEAR';
}

export async function fetchZsssMetar(): Promise<ZsssMetar> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const res = await fetch('/api/metar', { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return FALLBACK_ZSSS_METAR;

    const payload = (await res.json()) as {
      source?: 'live' | 'fallback';
      metar?: Record<string, unknown>;
    };
    const m = payload.metar;
    if (!m || typeof m !== 'object') return FALLBACK_ZSSS_METAR;

    const rawOb = typeof m.rawOb === 'string' ? m.rawOb : FALLBACK_ZSSS_METAR.rawOb;
    const cover =
      rawOb.includes('CAVOK')
        ? 'CAVOK'
        : typeof m.cover === 'string' && m.cover.length > 0
          ? m.cover
          : 'FEW';
    const rawVis = m.visib;
    const visibilityLabel =
      typeof rawVis === 'string'
        ? rawVis.includes('+')
          ? '10km+'
          : `${rawVis}km`
        : typeof rawVis === 'number'
          ? `${rawVis}km`
          : '10km+';

    const tempC = typeof m.temp === 'number' ? Math.round(m.temp) : FALLBACK_ZSSS_METAR.tempC;
    const dewpC = typeof m.dewp === 'number' ? Math.round(m.dewp) : FALLBACK_ZSSS_METAR.dewpC;
    const windDirDeg =
      typeof m.wdir === 'number' ? Math.round(m.wdir) : FALLBACK_ZSSS_METAR.windDirDeg;
    const windSpeedMps =
      typeof m.wspd === 'number' ? Math.round(m.wspd) : FALLBACK_ZSSS_METAR.windSpeedMps;

    return {
      source: payload.source === 'live' ? 'live' : 'fallback',
      icaoId: typeof m.icaoId === 'string' ? m.icaoId : 'ZSSS',
      tempC,
      dewpC,
      windDirDeg,
      windSpeedMps,
      visibilityLabel,
      cover,
      rawOb,
      condition: inferWeatherCondition(rawOb, cover, visibilityLabel),
    };
  } catch {
    return FALLBACK_ZSSS_METAR;
  }
}
