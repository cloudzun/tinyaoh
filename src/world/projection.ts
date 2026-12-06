const METERS_PER_DEG_LAT = 111_320;
const METERS_PER_DEG_LON = 111_320 * Math.cos((31.1960 * Math.PI) / 180);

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
