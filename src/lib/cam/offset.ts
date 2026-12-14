// Kontur ofseti (Clipper 1) ve çokgenden tekrar doğru/yay parçalarına dönüş (yay uydurma).
import ClipperLib from 'clipper-lib';
import { dist, signedArea, type PSeg, type V } from './geometry';

const SCALE = 10000; // 0.1 µm

type IntPt = { X: number; Y: number };
const toPath = (pts: V[]): IntPt[] => pts.map((p) => ({ X: Math.round(p.x * SCALE), Y: Math.round(p.y * SCALE) }));
const fromPath = (path: IntPt[]): V[] => path.map((p) => ({ x: p.X / SCALE, y: p.Y / SCALE }));

/** Çokgenleri `delta` kadar büyütür (+) ya da küçültür (−). Köşeler yuvarlatılır. */
export function offsetPolys(polys: V[][], delta: number, arcTol = 0.001): V[][] {
  const co = new ClipperLib.ClipperOffset(2, arcTol * SCALE);
  co.AddPaths(polys.map(toPath), ClipperLib.JoinType.jtRound, ClipperLib.EndType.etClosedPolygon);
  const out: IntPt[][] = [];
  co.Execute(out, delta * SCALE);
  return out.map(fromPath).filter((p) => p.length >= 3);
}

/** a'da olup b'de olmayan bölgeler. */
export function differencePolys(a: V[][], b: V[][]): V[][] {
  const c = new ClipperLib.Clipper();
  c.AddPaths(a.map(toPath), ClipperLib.PolyType.ptSubject, true);
  c.AddPaths(b.map(toPath), ClipperLib.PolyType.ptClip, true);
  const out: IntPt[][] = [];
  c.Execute(ClipperLib.ClipType.ctDifference, out, ClipperLib.PolyFillType.pftNonZero, ClipperLib.PolyFillType.pftNonZero);
  return out.map(fromPath);
}

export const polyArea = (p: V[]) => Math.abs(signedArea(p));

// ---------------------------------------------------------------------------
// yay uydurma

function circleFrom3(a: V, b: V, c: V): { c: V; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a.x * a.x + a.y * a.y, b2 = b.x * b.x + b.y * b.y, c2 = c.x * c.x + c.y * c.y;
  const ux = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const uy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const cc = { x: ux, y: uy };
  return { c: cc, r: dist(cc, a) };
}

const cross = (o: V, a: V, b: V) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function distToSegment(p: V, a: V, b: V) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function fitsLine(P: V[], i: number, j: number, tol: number) {
  for (let k = i + 1; k < j; k++) if (distToSegment(P[k], P[i], P[j]) > tol) return false;
  return true;
}

function fitsArc(P: V[], i: number, j: number, tol: number): PSeg | null {
  if (j - i < 3) return null;
  const m = (i + j) >> 1;
  const circ = circleFrom3(P[i], P[m], P[j]);
  if (!circ || circ.r > 2000 || circ.r < 0.05) return null;
  const dir = Math.sign(cross(P[i], P[m], P[j]));
  if (!dir) return null;
  let sweep = 0;
  for (let k = i; k < j; k++) {
    if (Math.abs(dist(P[k], circ.c) - circ.r) > tol) return null;
    // ardışık noktalar aynı yönde dönmeli
    const a0 = Math.atan2(P[k].y - circ.c.y, P[k].x - circ.c.x);
    const a1 = Math.atan2(P[k + 1].y - circ.c.y, P[k + 1].x - circ.c.x);
    let d = a1 - a0;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    if (Math.sign(d) !== dir) return null;
    sweep += Math.abs(d);
    // kiriş ortası da yay üzerinde olmalı (iki nokta arası düz kalmasın)
    const mid = { x: (P[k].x + P[k + 1].x) / 2, y: (P[k].y + P[k + 1].y) / 2 };
    if (circ.r - dist(mid, circ.c) > tol) return null;
  }
  if (sweep > Math.PI * 0.999) return null; // yayları 180°'nin altında tut
  return { kind: 'arc', a: P[i], b: P[j], c: circ.c, r: circ.r, ccw: dir > 0 };
}

/**
 * Kapalı çokgeni doğru ve yay parçalarına çevirir.
 * Başlangıç, yayların ortasında kalmasın diye en keskin köşeden seçilir.
 */
export function fitClosed(pts: V[], tol = 0.005): PSeg[] {
  const n = pts.length;
  if (n < 3) return [];
  let start = 0;
  let sharpest = -1;
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    const v1 = { x: b.x - a.x, y: b.y - a.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    const l = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
    if (!l) continue;
    const turn = 1 - (v1.x * v2.x + v1.y * v2.y) / l;
    if (turn > sharpest + 1e-9) {
      sharpest = turn;
      start = i;
    }
  }
  const P: V[] = [];
  for (let k = 0; k <= n; k++) P.push(pts[(start + k) % n]);

  const out: PSeg[] = [];
  let i = 0;
  while (i < P.length - 1) {
    let lineJ = i + 1;
    while (lineJ + 1 < P.length && fitsLine(P, i, lineJ + 1, tol)) lineJ++;
    let arcJ = -1;
    let arc: PSeg | null = null;
    for (let j = i + 3; j < P.length; j++) {
      const a = fitsArc(P, i, j, tol);
      if (a) {
        arcJ = j;
        arc = a;
      } else if (arcJ > 0 && j > arcJ + 2) break;
    }
    if (arc && arcJ > lineJ) {
      out.push(arc);
      i = arcJ;
    } else {
      out.push({ kind: 'line', a: P[i], b: P[lineJ] });
      i = lineJ;
    }
  }
  return out;
}
