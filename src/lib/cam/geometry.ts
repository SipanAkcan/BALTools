// CAM için 2B geometri: DXF parçalarını kapalı konturlara zincirler, döndürür/taşır,
// çokgene çevirir ve iç içe geçmeye göre dış kontur / iç kontur / delik olarak sınıflar.
import type { Drawing, Seg } from '../dxf';

export interface V {
  x: number;
  y: number;
}

/** Yönlü kontur parçası. Yay: a'dan b'ye, c merkezli, ccw yönünde. */
export type PSeg =
  | { kind: 'line'; a: V; b: V }
  | { kind: 'arc'; a: V; b: V; c: V; r: number; ccw: boolean };

export interface Loop {
  segs: PSeg[];
  /** Kontur bir DXF dairesinden geldiyse */
  circle?: { c: V; r: number };
}

export type LoopRole = 'outer' | 'inner' | 'hole';

export interface ClassifiedLoop extends Loop {
  role: LoopRole;
  depth: number;
  poly: V[];
  area: number;
}

const TAU = Math.PI * 2;
export const EPS = 1e-9;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

export const dist = (p: V, q: V) => Math.hypot(p.x - q.x, p.y - q.y);
export const lerp = (p: V, q: V, t: number): V => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });

export function arcSweepOf(s: PSeg) {
  if (s.kind !== 'arc') return 0;
  const a0 = Math.atan2(s.a.y - s.c.y, s.a.x - s.c.x);
  const a1 = Math.atan2(s.b.y - s.c.y, s.b.x - s.c.x);
  const sw = s.ccw ? norm(a1 - a0) : norm(a0 - a1);
  return sw < 1e-9 ? TAU : sw;
}

export const psegLength = (s: PSeg) => (s.kind === 'line' ? dist(s.a, s.b) : s.r * arcSweepOf(s));

export const reverseSeg = (s: PSeg): PSeg =>
  s.kind === 'line' ? { kind: 'line', a: s.b, b: s.a } : { ...s, a: s.b, b: s.a, ccw: !s.ccw };

export const reverseLoop = (segs: PSeg[]) => segs.map(reverseSeg).reverse();

/** Parçanın t (0..1, uzunluğa göre) noktası. */
export function pointAt(s: PSeg, t: number): V {
  if (s.kind === 'line') return lerp(s.a, s.b, t);
  const a0 = Math.atan2(s.a.y - s.c.y, s.a.x - s.c.x);
  const ang = a0 + (s.ccw ? 1 : -1) * arcSweepOf(s) * t;
  return { x: s.c.x + s.r * Math.cos(ang), y: s.c.y + s.r * Math.sin(ang) };
}

/** Parçanın t noktasındaki birim teğet (hareket yönünde). */
export function tangentAt(s: PSeg, t: number): V {
  if (s.kind === 'line') {
    const l = dist(s.a, s.b) || 1;
    return { x: (s.b.x - s.a.x) / l, y: (s.b.y - s.a.y) / l };
  }
  const p = pointAt(s, t);
  const rx = (p.x - s.c.x) / s.r, ry = (p.y - s.c.y) / s.r;
  return s.ccw ? { x: -ry, y: rx } : { x: ry, y: -rx };
}

/** Parçayı t0..t1 arasında keser. */
export function subSeg(s: PSeg, t0: number, t1: number): PSeg {
  const a = pointAt(s, t0), b = pointAt(s, t1);
  return s.kind === 'line' ? { kind: 'line', a, b } : { ...s, a, b };
}

// ---------------------------------------------------------------------------
// DXF → kapalı konturlar

function fromDxfSeg(g: Seg): PSeg | null {
  if (g.kind === 'line') return dist(g.a, g.b) < 1e-7 ? null : { kind: 'line', a: g.a, b: g.b };
  if (g.kind === 'arc') {
    const a = { x: g.c.x + g.r * Math.cos(g.a0), y: g.c.y + g.r * Math.sin(g.a0) };
    const b = { x: g.c.x + g.r * Math.cos(g.a1), y: g.c.y + g.r * Math.sin(g.a1) };
    return { kind: 'arc', a, b, c: g.c, r: g.r, ccw: true };
  }
  return null;
}

function circleLoop(c: V, r: number): Loop {
  const a = { x: c.x + r, y: c.y };
  const b = { x: c.x - r, y: c.y };
  return {
    circle: { c, r },
    segs: [
      { kind: 'arc', a, b, c, r, ccw: true },
      { kind: 'arc', a: b, b: a, c, r, ccw: true },
    ],
  };
}

export interface ChainResult {
  loops: Loop[];
  /** Kapanmayan zincirlerin uç noktaları (uyarı için). */
  openEnds: V[];
}

/** Uç uca eklenen parçaları kapalı konturlara bağlar. */
export function chainDrawing(drawing: Drawing, tol = 0.02): ChainResult {
  const loops: Loop[] = [];
  const segs: PSeg[] = [];
  for (const s of drawing.shapes)
    for (const g of s.segs) {
      if (g.kind === 'circle') loops.push(circleLoop(g.c, g.r));
      else {
        const p = fromDxfSeg(g);
        if (p) segs.push(p);
      }
    }

  // uç noktalar için ızgara
  const cell = Math.max(tol * 4, 0.1);
  const key = (p: V) => `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
  const grid = new Map<string, number[]>();
  const add = (p: V, i: number) => {
    const k = key(p);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
  };
  segs.forEach((s, i) => {
    add(s.a, i);
    add(s.b, i);
  });
  const used = new Uint8Array(segs.length);
  const near = (p: V): { i: number; flip: boolean } | null => {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    let best: { i: number; flip: boolean; d: number } | null = null;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const i of grid.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (used[i]) continue;
          const da = dist(p, segs[i].a), db = dist(p, segs[i].b);
          if (da <= tol && (!best || da < best.d)) best = { i, flip: false, d: da };
          if (db <= tol && (!best || db < best.d)) best = { i, flip: true, d: db };
        }
    return best;
  };

  const openEnds: V[] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const chain: PSeg[] = [segs[i]];
    // ileri
    for (;;) {
      const end = chain[chain.length - 1].b;
      if (chain.length > 1 && dist(end, chain[0].a) <= tol) break;
      const n = near(end);
      if (!n) break;
      used[n.i] = 1;
      chain.push(n.flip ? reverseSeg(segs[n.i]) : segs[n.i]);
    }
    let closed = chain.length > 0 && dist(chain[chain.length - 1].b, chain[0].a) <= tol;
    // geri (zincirin başına ekle)
    if (!closed) {
      for (;;) {
        const start = chain[0].a;
        const n = near(start);
        if (!n) break;
        used[n.i] = 1;
        chain.unshift(n.flip ? segs[n.i] : reverseSeg(segs[n.i]));
        if (dist(chain[chain.length - 1].b, chain[0].a) <= tol) break;
      }
      closed = dist(chain[chain.length - 1].b, chain[0].a) <= tol;
    }
    if (closed) {
      // küçük boşlukları kapat: her parçanın başını öncekinin sonuna eşitle
      for (let k = 0; k < chain.length; k++) {
        const prev = chain[(k - 1 + chain.length) % chain.length];
        chain[k] = { ...chain[k], a: prev.b };
      }
      // tek parçalı kapalı yay = daire
      if (chain.length === 1 && chain[0].kind === 'arc') loops.push(circleLoop(chain[0].c, chain[0].r));
      else loops.push({ segs: chain });
    } else openEnds.push(chain[0].a, chain[chain.length - 1].b);
  }
  return { loops, openEnds };
}

// ---------------------------------------------------------------------------
// çokgen işlemleri

/** Konturu çokgene çevirir (yaylar kiriş sapması `tol` ile). Son nokta tekrar edilmez. */
export function polygonize(segs: PSeg[], tol = 0.002): V[] {
  const pts: V[] = [];
  for (const s of segs) {
    if (s.kind === 'line') pts.push(s.a);
    else {
      const sw = arcSweepOf(s);
      const step = 2 * Math.acos(Math.max(-1, Math.min(1, 1 - tol / s.r)));
      const n = Math.max(2, Math.ceil(sw / Math.max(step, 1e-4)));
      for (let i = 0; i < n; i++) pts.push(pointAt(s, i / n));
    }
  }
  return pts;
}

export function signedArea(pts: V[]) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j].x * pts[i].y - pts[i].x * pts[j].y);
  return a / 2;
}

export function pointInPoly(p: V, pts: V[]) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function boundsOfPts(list: V[][]): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const pts of list)
    for (const p of pts) {
      if (p.x < b.minX) b.minX = p.x;
      if (p.y < b.minY) b.minY = p.y;
      if (p.x > b.maxX) b.maxX = p.x;
      if (p.y > b.maxY) b.maxY = p.y;
    }
  return b;
}

/** İç içe geçme derinliğine göre rol verir: çift derinlik dış kontur, tek derinlik iç kontur / delik. */
export function classify(loops: Loop[]): ClassifiedLoop[] {
  const items = loops.map((l) => {
    const poly = polygonize(l.segs, 0.01);
    return { loop: l, poly, area: Math.abs(signedArea(poly)) };
  });
  return items.map((it, i) => {
    // konturun bir noktası diğer konturların içinde mi
    const probe = it.poly[0];
    let depth = 0;
    for (let j = 0; j < items.length; j++) {
      if (i === j || items[j].area <= it.area) continue;
      if (pointInPoly(probe, items[j].poly)) depth++;
    }
    const role: LoopRole = depth % 2 === 0 ? 'outer' : it.loop.circle ? 'hole' : 'inner';
    return { ...it.loop, role, depth, poly: it.poly, area: it.area };
  });
}

// ---------------------------------------------------------------------------
// yerleşim dönüşümü

export interface Placement {
  /** derece, saat yönünün tersine */
  rotation: 0 | 90 | 180 | 270;
  dx: number;
  dy: number;
}

export function transformPoint(p: V, pl: Placement): V {
  const r = pl.rotation;
  const q = r === 0 ? p : r === 90 ? { x: -p.y, y: p.x } : r === 180 ? { x: -p.x, y: -p.y } : { x: p.y, y: -p.x };
  return { x: q.x + pl.dx, y: q.y + pl.dy };
}

export function transformLoop(l: Loop, pl: Placement): Loop {
  const tp = (p: V) => transformPoint(p, pl);
  return {
    circle: l.circle ? { c: tp(l.circle.c), r: l.circle.r } : undefined,
    segs: l.segs.map((s) => (s.kind === 'line' ? { kind: 'line', a: tp(s.a), b: tp(s.b) } : { ...s, a: tp(s.a), b: tp(s.b), c: tp(s.c) })),
  };
}

export type ZeroCorner = 'bl' | 'br';
export type RotationChoice = 'auto' | 0 | 90 | 180 | 270;

/** Uzun kenarı Y eksenine çevirir ve seçilen köşeyi sıfıra taşır. */
export function computePlacement(loops: Loop[], rotation: RotationChoice, corner: ZeroCorner): Placement {
  const polys = loops.map((l) => polygonize(l.segs, 0.01));
  const b0 = boundsOfPts(polys);
  const rot: Placement['rotation'] =
    rotation === 'auto' ? (b0.maxX - b0.minX > b0.maxY - b0.minY + 1e-6 ? 90 : 0) : rotation;
  const rotated = polys.map((ps) => ps.map((p) => transformPoint(p, { rotation: rot, dx: 0, dy: 0 })));
  const b = boundsOfPts(rotated);
  return { rotation: rot, dx: corner === 'bl' ? -b.minX : -b.maxX, dy: -b.minY };
}
