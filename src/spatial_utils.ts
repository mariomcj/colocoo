import proj4 from "proj4";

// EPSG Projections
const EPSG_4326 = "+proj=longlat +datum=WGS84 +no_defs";
const EPSG_4674 = "+proj=longlat +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +no_defs";
const EPSG_31982 = "+proj=utm +zone=22 +south +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs";

// Register projections in proj4
proj4.defs("EPSG:4326", EPSG_4326);
proj4.defs("EPSG:4674", EPSG_4674);
proj4.defs("EPSG:31982", EPSG_31982);

export interface LatLng {
  lng: number;
  lat: number;
}

export interface DMSVal {
  d: number;
  m: number;
  s: number;
  hemisphere: string;
  formatted: string;
}

// Convert DMS to Decimal Degrees
export function dmsToDecimal(d: number, m: number, s: number, hemisphere: string): number {
  let val = d + m / 60 + s / 3600;
  const h = hemisphere.toUpperCase().trim();
  if (h === "S" || h === "W" || h === "O") {
    val = -val;
  }
  return val;
}

// Convert Decimal Degrees to DMS
export function decimalToDms(val: number, isLat: boolean): DMSVal {
  const absVal = Math.abs(val);
  const d = Math.floor(absVal);
  const remMin = (absVal - d) * 60;
  const m = Math.floor(remMin);
  const s = Number(((remMin - m) * 60).toFixed(2));
  
  const hemisphere = isLat ? (val >= 0 ? "N" : "S") : (val >= 0 ? "E" : "W");
  const formatted = `${d}° ${m}' ${s.toFixed(2)}" ${hemisphere}`;
  
  return { d, m, s, hemisphere, formatted };
}

// Coordinate conversions using proj4
export function convertWgs84ToUtm22S(lng: number, lat: number): { x: number; y: number } {
  const [x, y] = proj4("EPSG:4326", "EPSG:31982", [lng, lat]);
  return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
}

export function convertUtm22SToWgs84(x: number, y: number): { lng: number; lat: number } {
  const [lng, lat] = proj4("EPSG:31982", "EPSG:4326", [x, y]);
  return { lng, lat };
}

// Distance calculation using Haversine formula
export function haversineDistance(p1: LatLng, p2: LatLng): number {
  const R = 6371; // Earth's radius in km
  const dLat = ((p2.lat - p1.lat) * Math.PI) / 180;
  const dLng = ((p2.lng - p1.lng) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos((p1.lat * Math.PI) / 180) * Math.cos((p2.lat * Math.PI) / 180) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Find closest point on segment
export function projectPointOnSegment(
  u: LatLng,
  v1: LatLng,
  v2: LatLng
): { point: LatLng; t: number; dist: number } {
  const dx = v2.lng - v1.lng;
  const dy = v2.lat - v1.lat;
  let t = 0;
  if (dx === 0 && dy === 0) {
    t = 0;
  } else {
    t = ((u.lng - v1.lng) * dx + (u.lat - v1.lat) * dy) / (dx * dx + dy * dy);
    t = Math.max(0, Math.min(1, t));
  }
  const projPoint = {
    lng: v1.lng + t * dx,
    lat: v1.lat + t * dy
  };
  const dist = haversineDistance(u, projPoint);
  return { point: projPoint, t, dist };
}

// Ray-casting for Point-in-Polygon
export function isPointInPolygon(u: LatLng, path: LatLng[]): boolean {
  let isInside = false;
  const n = path.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = path[i].lng, yi = path[i].lat;
    const xj = path[j].lng, yj = path[j].lat;
    
    const intersect = ((yi > u.lat) !== (yj > u.lat))
        && (u.lng < (xj - xi) * (u.lat - yi) / (yj - yi + 1e-10) + xi);
    if (intersect) isInside = !isInside;
  }
  return isInside;
}

// Minimum distance from a point to a polygon boundary
export function distanceToPolygon(u: LatLng, path: LatLng[]): number {
  let minDist = Infinity;
  const n = path.length;
  for (let i = 0; i < n; i++) {
    const v1 = path[i];
    const v2 = path[(i + 1) % n];
    const proj = projectPointOnSegment(u, v1, v2);
    if (proj.dist < minDist) {
      minDist = proj.dist;
    }
  }
  return minDist;
}

// MinHeap for Dijkstra priority queue
export class MinHeap {
  heap: { node: number; dist: number }[] = [];
  push(val: { node: number; dist: number }) {
    this.heap.push(val);
    this.up(this.heap.length - 1);
  }
  pop(): { node: number; dist: number } | undefined {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0];
    const bottom = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = bottom;
      this.down(0);
    }
    return top;
  }
  private up(i: number) {
    while (i > 0) {
      const p = Math.floor((i - 1) / 2);
      if (this.heap[i].dist < this.heap[p].dist) {
        const temp = this.heap[i];
        this.heap[i] = this.heap[p];
        this.heap[p] = temp;
        i = p;
      } else {
        break;
      }
    }
  }
  private down(i: number) {
    const len = this.heap.length;
    while (2 * i + 1 < len) {
      const left = 2 * i + 1;
      const right = 2 * i + 2;
      let best = left;
      if (right < len && this.heap[right].dist < this.heap[left].dist) {
        best = right;
      }
      if (this.heap[best].dist < this.heap[i].dist) {
        const temp = this.heap[i];
        this.heap[i] = this.heap[best];
        this.heap[best] = temp;
        i = best;
      } else {
        break;
      }
    }
  }
}
