// DXF'i ölçüm ve CAM için sade 2B geometriye çevirir.
// Çıktı: her çizim nesnesi düz çizgi, yay ve daire parçalarına ayrılır. Birim her zaman mm.
import DxfParser from 'dxf-parser';

export interface P {
  x: number;
  y: number;
}

export type Seg =
  | { kind: 'line'; a: P; b: P }
  /** Saat yönünün tersine a0'dan a1'e giden yay (radyan). */
  | { kind: 'arc'; c: P; r: number; a0: number; a1: number }
  | { kind: 'circle'; c: P; r: number };

export type ShapeType = 'LINE' | 'ARC' | 'CIRCLE' | 'POLYLINE' | 'SPLINE' | 'ELLIPSE';

export interface Shape {
  id: number;
  type: ShapeType;
  segs: Seg[];
  closed: boolean;
  layer?: string;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface Drawing {
  shapes: Shape[];
  bounds: Bounds;
  /** Dosyadaki birim adı; mm'ye çevrildiyse bilgi notu için. */
  unitNote: string;
}

const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

/** a0'dan a1'e saat yönü tersine yay açıklığı (0..2π]. */
export const arcSweep = (a0: number, a1: number) => {
  const s = norm(a1 - a0);
  return s < 1e-9 ? TAU : s;
};

export const segLength = (s: Seg) =>
  s.kind === 'line'
    ? Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y)
    : s.kind === 'arc'
      ? s.r * arcSweep(s.a0, s.a1)
      : TAU * s.r;

export const arcPoint = (c: P, r: number, a: number): P => ({ x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) });

// ---- dönüşüm (INSERT blokları ve birim için) ----

interface Xf {
  // x' = a*x + b*y + e ; y' = c*x + d*y + f
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

const IDENT: Xf = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };

const mul = (m: Xf, n: Xf): Xf => ({
  a: m.a * n.a + m.b * n.c,
  b: m.a * n.b + m.b * n.d,
  c: m.c * n.a + m.d * n.c,
  d: m.c * n.b + m.d * n.d,
  e: m.a * n.e + m.b * n.f + m.e,
  f: m.c * n.e + m.d * n.f + m.f,
});

const ap = (m: Xf, p: P): P => ({ x: m.a * p.x + m.b * p.y + m.e, y: m.c * p.x + m.d * p.y + m.f });

/** Dönüşüm altında bir yay/daire: eşit ölçekli değilse çokgene çevrilir. */
function xfArc(m: Xf, c: P, r: number, a0: number, a1: number, full: boolean): Seg[] {
  const det = m.a * m.d - m.b * m.c;
  const sx = Math.hypot(m.a, m.c);
  const sy = Math.hypot(m.b, m.d);
  const uniform = Math.abs(sx - sy) < 1e-9 * Math.max(sx, 1);
  if (uniform) {
    const rot = Math.atan2(m.c, m.a);
    const cc = ap(m, c);
    if (full) return [{ kind: 'circle', c: cc, r: r * sx }];
    // aynalama varsa yön değişir
    if (det < 0) return [{ kind: 'arc', c: cc, r: r * sx, a0: norm(rot - a1), a1: norm(rot - a0) }];
    return [{ kind: 'arc', c: cc, r: r * sx, a0: norm(a0 + rot), a1: norm(a1 + rot) }];
  }
  const sweep = full ? TAU : arcSweep(a0, a1);
  const n = Math.max(16, Math.ceil(sweep / 0.05));
  const pts: P[] = [];
  for (let i = 0; i <= n; i++) pts.push(ap(m, arcPoint(c, r, a0 + (sweep * i) / n)));
  return polyToSegs(pts);
}

function polyToSegs(pts: P[]): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < pts.length - 1; i++) out.push({ kind: 'line', a: pts[i], b: pts[i + 1] });
  return out;
}

/** Bulge'lı çoklu çizgi kenarı (DXF LWPOLYLINE). */
function bulgeSeg(m: Xf, p1: P, p2: P, bulge: number): Seg[] {
  if (!bulge || Math.abs(bulge) < 1e-12) return [{ kind: 'line', a: ap(m, p1), b: ap(m, p2) }];
  const th = 4 * Math.atan(bulge);
  const dx = p2.x - p1.x, dy = p2.y - p1.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-12) return [];
  const r = Math.abs(d / (2 * Math.sin(th / 2)));
  const h = d / 2 / Math.tan(th / 2);
  const c = { x: (p1.x + p2.x) / 2 - (dy / d) * h, y: (p1.y + p2.y) / 2 + (dx / d) * h };
  const a1 = Math.atan2(p1.y - c.y, p1.x - c.x);
  const a2 = Math.atan2(p2.y - c.y, p2.x - c.x);
  return bulge > 0 ? xfArc(m, c, r, a1, a2, false) : xfArc(m, c, r, a2, a1, false);
}

/** B-spline'ı de Boor ile örnekleyip çizgilere böler. */
function splineSegs(m: Xf, e: any): Seg[] {
  const ctrl: P[] = e.controlPoints ?? [];
  const knots: number[] = e.knotValues ?? [];
  const deg: number = e.degreeOfSplineCurve ?? 3;
  if (ctrl.length > deg && knots.length === ctrl.length + deg + 1) {
    const t0 = knots[deg], t1 = knots[knots.length - deg - 1];
    const n = Math.max(32, ctrl.length * 12);
    const pts: P[] = [];
    for (let i = 0; i <= n; i++) {
      const t = Math.min(t0 + ((t1 - t0) * i) / n, t1 - 1e-12 * (t1 - t0 || 1));
      let k = deg;
      while (k < ctrl.length - 1 && knots[k + 1] <= t) k++;
      const dP = [] as P[];
      for (let j = 0; j <= deg; j++) dP.push({ ...ctrl[j + k - deg] });
      for (let r = 1; r <= deg; r++) {
        for (let j = deg; j >= r; j--) {
          const den = knots[j + 1 + k - r] - knots[j + k - deg];
          const al = den === 0 ? 0 : (t - knots[j + k - deg]) / den;
          dP[j] = { x: (1 - al) * dP[j - 1].x + al * dP[j].x, y: (1 - al) * dP[j - 1].y + al * dP[j].y };
        }
      }
      pts.push(ap(m, dP[deg]));
    }
    return polyToSegs(pts);
  }
  const fit: P[] = e.fitPoints?.length ? e.fitPoints : ctrl;
  return polyToSegs(fit.map((p) => ap(m, p)));
}

function ellipseSegs(m: Xf, e: any): Seg[] {
  const c: P = e.center;
  const mj: P = e.majorAxisEndPoint;
  const ratio: number = e.axisRatio ?? 1;
  const a = Math.hypot(mj.x, mj.y);
  const rot = Math.atan2(mj.y, mj.x);
  const s = e.startAngle ?? 0;
  let en = e.endAngle ?? TAU;
  if (en <= s) en += TAU;
  const n = Math.max(48, Math.ceil((en - s) / 0.04));
  const pts: P[] = [];
  for (let i = 0; i <= n; i++) {
    const t = s + ((en - s) * i) / n;
    const lx = a * Math.cos(t), ly = a * ratio * Math.sin(t);
    pts.push(ap(m, { x: c.x + lx * Math.cos(rot) - ly * Math.sin(rot), y: c.y + lx * Math.sin(rot) + ly * Math.cos(rot) }));
  }
  return polyToSegs(pts);
}

const UNITS: Record<number, [string, number]> = {
  1: ['inç', 25.4],
  2: ['feet', 304.8],
  4: ['mm', 1],
  5: ['cm', 10],
  6: ['metre', 1000],
};

export function parseDxf(text: string): Drawing {
  const parser = new DxfParser();
  const dxf: any = parser.parseSync(text);
  if (!dxf) throw new Error('DXF okunamadı.');

  const unitCode: number = dxf.header?.$INSUNITS ?? 0;
  const [unitName, scale] = UNITS[unitCode] ?? ['belirtilmemiş', 1];
  const unitNote =
    unitCode === 4
      ? 'Dosya birimi mm.'
      : unitCode in UNITS
        ? `Dosya birimi ${unitName}, mm'ye çevrildi.`
        : 'Dosyada birim yok, mm kabul edildi.';

  const shapes: Shape[] = [];
  let nextId = 1;

  const walk = (entities: any[], m: Xf, depth: number) => {
    for (const e of entities ?? []) {
      if (e.visible === false) continue;
      // OCS normal'i -Z ise (bazı CAD'ler böyle yazar) X ekseni aynalanmış demektir
      const mirrored = (e.extrusionDirectionZ ?? 1) < 0;
      const em = mirrored ? mul(m, { ...IDENT, a: -1 }) : m;
      let segs: Seg[] = [];
      let type: ShapeType | null = null;
      let closed = false;

      switch (e.type) {
        case 'LINE':
          type = 'LINE';
          segs = [{ kind: 'line', a: ap(em, e.vertices[0]), b: ap(em, e.vertices[1]) }];
          break;
        case 'CIRCLE':
          type = 'CIRCLE';
          closed = true;
          segs = xfArc(em, e.center, e.radius, 0, TAU, true);
          break;
        case 'ARC':
          type = 'ARC';
          segs = xfArc(em, e.center, e.radius, e.startAngle, e.endAngle, false);
          break;
        case 'LWPOLYLINE':
        case 'POLYLINE': {
          if (e.is3dPolyline || e.isPolyfaceMesh || e.isPolygonMesh) break;
          type = 'POLYLINE';
          const v: any[] = e.vertices ?? [];
          closed = !!e.shape;
          for (let i = 0; i < v.length - 1; i++) segs.push(...bulgeSeg(em, v[i], v[i + 1], v[i].bulge));
          if (closed && v.length > 2) segs.push(...bulgeSeg(em, v[v.length - 1], v[0], v[v.length - 1].bulge));
          break;
        }
        case 'SPLINE':
          type = 'SPLINE';
          closed = !!e.closed;
          segs = splineSegs(em, e);
          break;
        case 'ELLIPSE':
          type = 'ELLIPSE';
          segs = ellipseSegs(em, e);
          break;
        case 'INSERT': {
          const block = dxf.blocks?.[e.name];
          if (!block || depth > 8) break;
          const rot = ((e.rotation ?? 0) * Math.PI) / 180;
          const sx = e.xScale ?? 1, sy = e.yScale ?? 1;
          const base: P = block.position ?? { x: 0, y: 0 };
          const pos: P = e.position ?? { x: 0, y: 0 };
          const cos = Math.cos(rot), sin = Math.sin(rot);
          const local: Xf = {
            a: cos * sx,
            b: -sin * sy,
            c: sin * sx,
            d: cos * sy,
            e: pos.x - (cos * sx * base.x - sin * sy * base.y),
            f: pos.y - (sin * sx * base.x + cos * sy * base.y),
          };
          walk(block.entities, mul(m, local), depth + 1);
          break;
        }
      }
      if (type && segs.length) shapes.push({ id: nextId++, type, segs, closed, layer: e.layer });
    }
  };

  walk(dxf.entities, { ...IDENT, a: scale, d: scale }, 0);
  if (!shapes.length) throw new Error('DXF içinde çizgi, yay ya da daire bulunamadı.');

  return { shapes, bounds: boundsOf(shapes), unitNote };
}

export function boundsOf(shapes: Shape[]): Bounds {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  const add = (p: P) => {
    b.minX = Math.min(b.minX, p.x);
    b.minY = Math.min(b.minY, p.y);
    b.maxX = Math.max(b.maxX, p.x);
    b.maxY = Math.max(b.maxY, p.y);
  };
  for (const s of shapes)
    for (const g of s.segs) {
      if (g.kind === 'line') {
        add(g.a);
        add(g.b);
      } else if (g.kind === 'circle') {
        add({ x: g.c.x - g.r, y: g.c.y - g.r });
        add({ x: g.c.x + g.r, y: g.c.y + g.r });
      } else {
        add(arcPoint(g.c, g.r, g.a0));
        add(arcPoint(g.c, g.r, g.a1));
        // yayın kapsadığı eksen uçları
        const sw = arcSweep(g.a0, g.a1);
        for (let k = 0; k < 4; k++) {
          const ang = (k * Math.PI) / 2;
          if (norm(ang - g.a0) <= sw) add(arcPoint(g.c, g.r, ang));
        }
      }
    }
  return b;
}

/** Aynı çaptaki daireleri sayar (delik özeti). */
export function holeSummary(shapes: Shape[]) {
  const map = new Map<string, number>();
  for (const s of shapes)
    if (s.type === 'CIRCLE' && s.segs[0].kind === 'circle') {
      const key = (s.segs[0].r * 2).toFixed(2);
      map.set(key, (map.get(key) ?? 0) + 1);
    }
  return [...map.entries()].map(([d, n]) => ({ d: +d, n })).sort((a, b) => a.d - b.d);
}

/** Bir parçaya en yakın mesafe. */
export function distToSeg(p: P, s: Seg): number {
  if (s.kind === 'line') {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - (s.a.x + t * dx), p.y - (s.a.y + t * dy));
  }
  const dc = Math.hypot(p.x - s.c.x, p.y - s.c.y);
  if (s.kind === 'circle') return Math.abs(dc - s.r);
  const ang = Math.atan2(p.y - s.c.y, p.x - s.c.x);
  if (norm(ang - s.a0) <= arcSweep(s.a0, s.a1)) return Math.abs(dc - s.r);
  const e0 = arcPoint(s.c, s.r, s.a0), e1 = arcPoint(s.c, s.r, s.a1);
  return Math.min(Math.hypot(p.x - e0.x, p.y - e0.y), Math.hypot(p.x - e1.x, p.y - e1.y));
}

/** Yakalama noktaları: uç, orta, merkez. */
export function snapPoints(shapes: Shape[]) {
  const pts: { p: P; kind: 'uç' | 'orta' | 'merkez' }[] = [];
  for (const s of shapes)
    for (const g of s.segs) {
      if (g.kind === 'line') {
        pts.push({ p: g.a, kind: 'uç' }, { p: g.b, kind: 'uç' });
        if (s.type !== 'SPLINE' && s.type !== 'ELLIPSE')
          pts.push({ p: { x: (g.a.x + g.b.x) / 2, y: (g.a.y + g.b.y) / 2 }, kind: 'orta' });
      } else if (g.kind === 'arc') {
        pts.push(
          { p: arcPoint(g.c, g.r, g.a0), kind: 'uç' },
          { p: arcPoint(g.c, g.r, g.a1), kind: 'uç' },
          { p: g.c, kind: 'merkez' },
        );
      } else {
        pts.push({ p: g.c, kind: 'merkez' });
        for (let k = 0; k < 4; k++) pts.push({ p: arcPoint(g.c, g.r, (k * Math.PI) / 2), kind: 'uç' });
      }
    }
  return pts;
}
