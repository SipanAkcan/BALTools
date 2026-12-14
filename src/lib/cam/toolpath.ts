// Takım yolu üretimi: delikler (dalma / spiral), iç konturlar ve dış kontur.
// Koordinatlar makine koordinatıdır (mm), Z sıfırı malzemenin üstü.
import {
  arcSweepOf,
  dist,
  pointAt,
  polygonize,
  psegLength,
  reverseLoop,
  signedArea,
  subSeg,
  tangentAt,
  type ClassifiedLoop,
  type PSeg,
  type V,
} from './geometry';
import { differencePolys, fitClosed, offsetPolys, polyArea } from './offset';

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export type Move =
  | { t: 'rapid'; to: V3 }
  | { t: 'line'; to: V3; f: number }
  | { t: 'arc'; to: V3; c: V; ccw: boolean; f: number };

export interface CamSettings {
  thickness: number;
  /** Malzemenin altına taşma (tam kesmek için) */
  overcut: number;
  toolDiameter: number;
  spindle: number;
  feed: number;
  plungeFeed: number;
  safeZ: number;
  approachZ: number;
}

export interface ProfileOptions {
  enabled: boolean;
  passes: number;
  climb: boolean;
  rampAngle: number; // derece
  leadRadius: number;
  tabs: number; // 0 = yok
  tabWidth: number;
  tabHeight: number;
}

export interface HoleOptions {
  enabled: boolean;
  /** spiral iniş: tur başına derinlik */
  helixPitch: number;
  climb: boolean;
}

export interface CamJob {
  settings: CamSettings;
  holes: HoleOptions;
  inner: ProfileOptions;
  outer: ProfileOptions;
}

export type OpKind = 'drill' | 'helix' | 'inner' | 'outer';

export interface Operation {
  kind: OpKind;
  label: string;
  moves: Move[];
  /** Önizleme için takım merkezi yolu (2B) */
  path: PSeg[];
}

export type IssueLevel = 'error' | 'warn' | 'info';

export interface Issue {
  level: IssueLevel;
  text: string;
  at?: V;
  /** Kesilemeyen bölgeler (önizlemede işaretlenir) */
  regions?: V[][];
  code?: 'no-outer';
}

export interface CamResult {
  ops: Operation[];
  issues: Issue[];
  stats: { cutLength: number; rapidLength: number; minutes: number };
}

const RAPID_RATE = 5000; // mm/dk tahmini
const f2 = (n: number) => n.toFixed(2);

// ---------------------------------------------------------------------------
// yol yürüme yardımcıları

function totalLength(path: PSeg[]) {
  return path.reduce((s, p) => s + psegLength(p), 0);
}

/** Kapalı yolun s0..s1 (s1 ≤ toplam) arasındaki parçaları. */
function slice(path: PSeg[], s0: number, s1: number): PSeg[] {
  const out: PSeg[] = [];
  let acc = 0;
  for (const p of path) {
    const L = psegLength(p);
    const a = acc, b = acc + L;
    acc = b;
    if (b <= s0 + 1e-9 || a >= s1 - 1e-9 || L < 1e-9) continue;
    const t0 = Math.max(0, (s0 - a) / L);
    const t1 = Math.min(1, (s1 - a) / L);
    out.push(t0 <= 1e-9 && t1 >= 1 - 1e-9 ? p : subSeg(p, t0, t1));
  }
  return out;
}

class Emitter {
  moves: Move[] = [];
  pos: V3;
  constructor(start: V3) {
    this.pos = { ...start };
  }
  rapid(to: Partial<V3>) {
    const t = { ...this.pos, ...to };
    if (dist(t, this.pos) < 1e-9 && Math.abs(t.z - this.pos.z) < 1e-9) return;
    this.moves.push({ t: 'rapid', to: t });
    this.pos = t;
  }
  line(to: Partial<V3>, f: number) {
    const t = { ...this.pos, ...to };
    if (dist(t, this.pos) < 1e-7 && Math.abs(t.z - this.pos.z) < 1e-7) return;
    this.moves.push({ t: 'line', to: t, f });
    this.pos = t;
  }
  seg(s: PSeg, z: number, f: number) {
    if (s.kind === 'line') this.line({ x: s.b.x, y: s.b.y, z }, f);
    else {
      if (psegLength(s) < 1e-6) return;
      const t = { x: s.b.x, y: s.b.y, z };
      this.moves.push({ t: 'arc', to: t, c: s.c, ccw: s.ccw, f });
      this.pos = t;
    }
  }
  /** Parçaları Z'yi z0'dan z1'e doğrusal değiştirerek izler (rampa). */
  ramp(segs: PSeg[], z0: number, z1: number, f: number) {
    const L = totalLength(segs) || 1;
    let acc = 0;
    for (const s of segs) {
      acc += psegLength(s);
      this.seg(s, z0 + (z1 - z0) * (acc / L), f);
    }
  }
}

function leftNormal(t: V): V {
  return { x: -t.y, y: t.x };
}

/** Yolun başına teğet çeyrek yay (giriş). `away`: talaş tarafını gösteren birim normal. */
function leadIn(start: V, t: V, away: V, R: number) {
  const c = { x: start.x + away.x * R, y: start.y + away.y * R };
  const a = { x: c.x - t.x * R, y: c.y - t.y * R };
  const ccw = (a.x - c.x) * (start.y - c.y) - (a.y - c.y) * (start.x - c.x) > 0;
  return { from: a, seg: { kind: 'arc', a, b: start, c, r: R, ccw } as PSeg };
}

function leadOut(end: V, t: V, away: V, R: number): PSeg {
  const c = { x: end.x + away.x * R, y: end.y + away.y * R };
  const b = { x: c.x + t.x * R, y: c.y + t.y * R };
  const ccw = (end.x - c.x) * (b.y - c.y) - (end.y - c.y) * (b.x - c.x) > 0;
  return { kind: 'arc', a: end, b, c, r: R, ccw };
}

/** Yolu en uzun düz parçanın ortasından başlatır (giriş izi köşede kalmasın). */
function startOnLongestLine(path: PSeg[]): PSeg[] {
  let best = -1;
  let bestL = 0;
  path.forEach((p, i) => {
    const L = psegLength(p);
    if (p.kind === 'line' && L > bestL) {
      bestL = L;
      best = i;
    }
  });
  if (best < 0 || bestL < 2) return path;
  const p = path[best];
  return [subSeg(p, 0.5, 1), ...path.slice(best + 1), ...path.slice(0, best), subSeg(p, 0, 0.5)];
}

// ---------------------------------------------------------------------------
// profil (iç ya da dış kontur) kesimi

function profileMoves(
  em: Emitter,
  path: PSeg[],
  s: CamSettings,
  o: ProfileOptions,
  finalZ: number,
) {
  const L = totalLength(path);
  const passes = Math.max(1, Math.round(o.passes));
  const depths = Array.from({ length: passes }, (_, k) => (finalZ * (k + 1)) / passes);
  const zTop = 0.5;
  const tan = Math.tan((Math.max(0.5, Math.min(45, o.rampAngle)) * Math.PI) / 180);
  const rampLens = depths.map((d, k) => Math.min(L * 0.9, ((k === 0 ? zTop : depths[k - 1]) - d) / tan));
  const rampMax = Math.max(...rampLens);

  const start = path[0].a;
  const t0 = tangentAt(path[0], 0);
  const away = o.climb ? leftNormal(t0) : { x: -leftNormal(t0).x, y: -leftNormal(t0).y };
  const R = Math.max(0, o.leadRadius);
  const lead = R > 0.01 ? leadIn(start, t0, away, R) : null;

  em.rapid({ z: s.safeZ });
  const entry = lead ? lead.from : start;
  em.rapid({ x: entry.x, y: entry.y });
  em.rapid({ z: s.approachZ });
  em.line({ z: zTop }, s.plungeFeed);
  if (lead) em.seg(lead.seg, zTop, s.feed);

  // tutucu tablar: rampa bölgesinin dışında eşit aralıklı
  const tabZ = finalZ + o.tabHeight;
  const tabSpan = o.tabWidth + s.toolDiameter;
  const tabs: [number, number][] = [];
  if (o.tabs > 0 && o.tabHeight > 0 && tabZ < 0) {
    const usable = L - rampMax - tabSpan;
    if (usable > tabSpan * o.tabs) {
      for (let k = 0; k < o.tabs; k++) {
        const mid = rampMax + tabSpan / 2 + (usable * (k + 0.5)) / o.tabs;
        tabs.push([mid - tabSpan / 2, mid + tabSpan / 2]);
      }
    }
  }

  const runAt = (from: number, to: number, z: number) => {
    if (!tabs.length || z >= tabZ) {
      for (const p of slice(path, from, to)) em.seg(p, z, s.feed);
      return;
    }
    let cur = from;
    for (const [a, b] of tabs) {
      if (b <= cur || a >= to) continue;
      for (const p of slice(path, cur, Math.max(cur, a))) em.seg(p, z, s.feed);
      em.line({ z: tabZ }, s.plungeFeed);
      for (const p of slice(path, Math.max(cur, a), Math.min(b, to))) em.seg(p, tabZ, s.feed);
      em.line({ z }, s.plungeFeed);
      cur = Math.min(b, to);
    }
    for (const p of slice(path, cur, to)) em.seg(p, z, s.feed);
  };

  let prevZ = zTop;
  depths.forEach((d, k) => {
    em.ramp(slice(path, 0, rampLens[k]), prevZ, d, s.feed);
    runAt(rampLens[k], L, d);
    prevZ = d;
  });
  // son derinlikte rampa bölgesini temizle
  runAt(0, rampLens[rampLens.length - 1], prevZ);

  if (R > 0.01) {
    // takım şu an temizleme geçişinin sonunda (rampa bitimi) duruyor
    const cleaned = slice(path, 0, rampLens[rampLens.length - 1]);
    const last = cleaned.length ? cleaned[cleaned.length - 1] : path[path.length - 1];
    const tEnd = tangentAt(last, 1);
    const awayEnd = o.climb ? leftNormal(tEnd) : { x: -leftNormal(tEnd).x, y: -leftNormal(tEnd).y };
    em.seg(leadOut(last.b, tEnd, awayEnd, R), prevZ, s.feed);
  }
  em.rapid({ z: s.safeZ });
  return { tabs: tabs.length };
}

// ---------------------------------------------------------------------------
// delikler

function drillMoves(em: Emitter, c: V, s: CamSettings, finalZ: number) {
  em.rapid({ z: s.safeZ });
  em.rapid({ x: c.x, y: c.y });
  em.rapid({ z: s.approachZ });
  em.line({ z: finalZ }, s.plungeFeed);
  em.rapid({ z: s.safeZ });
}

function helixMoves(em: Emitter, c: V, rho: number, s: CamSettings, h: HoleOptions, finalZ: number): PSeg[] {
  const zTop = 0.5;
  const ccw = h.climb; // iç kesimde saat yönü tersi = karşı yönlü (climb) kesim
  const start = { x: c.x + rho, y: c.y };
  const quarter = (k: number): PSeg => {
    const a0 = ((k % 4) * Math.PI) / 2 * (ccw ? 1 : -1);
    const a1 = (((k % 4) + 1) * Math.PI) / 2 * (ccw ? 1 : -1);
    return {
      kind: 'arc',
      a: { x: c.x + rho * Math.cos(a0), y: c.y + rho * Math.sin(a0) },
      b: { x: c.x + rho * Math.cos(a1), y: c.y + rho * Math.sin(a1) },
      c,
      r: rho,
      ccw,
    };
  };
  const pitch = Math.max(0.05, h.helixPitch);
  const turns = Math.max(1, Math.ceil((zTop - finalZ) / pitch));
  const dzQ = (zTop - finalZ) / (turns * 4);

  em.rapid({ z: s.safeZ });
  // önce merkeze, sonra çembere doğru in (yanal giriş izi kalmasın)
  em.rapid({ x: c.x, y: c.y });
  em.rapid({ z: s.approachZ });
  em.line({ z: zTop }, s.plungeFeed);
  em.line({ x: start.x, y: start.y }, s.feed);
  let z = zTop;
  for (let k = 0; k < turns * 4; k++) {
    z -= dzQ;
    em.seg(quarter(k), Math.max(z, finalZ), s.feed);
  }
  // dipte tam tur
  for (let k = 0; k < 4; k++) em.seg(quarter(k), finalZ, s.feed);
  em.line({ x: c.x, y: c.y }, s.feed);
  em.rapid({ z: s.safeZ });
  return [quarter(0), quarter(1), quarter(2), quarter(3)];
}

// ---------------------------------------------------------------------------

function nearestOrder<T extends { at: V }>(items: T[], from: V): T[] {
  const left = [...items];
  const out: T[] = [];
  let cur = from;
  while (left.length) {
    let bi = 0;
    for (let i = 1; i < left.length; i++) if (dist(left[i].at, cur) < dist(left[bi].at, cur)) bi = i;
    const [it] = left.splice(bi, 1);
    out.push(it);
    cur = it.at;
  }
  return out;
}

export function generate(loops: ClassifiedLoop[], job: CamJob): CamResult {
  const s = job.settings;
  const r = s.toolDiameter / 2;
  const finalZ = -(s.thickness + s.overcut);
  const issues: Issue[] = [];
  const ops: Operation[] = [];

  if (!(s.toolDiameter > 0)) issues.push({ level: 'error', text: 'Takım çapı sıfırdan büyük olmalı.' });
  if (!(s.thickness > 0)) issues.push({ level: 'error', text: 'Malzeme kalınlığı sıfırdan büyük olmalı.' });
  if (s.safeZ <= s.approachZ) issues.push({ level: 'error', text: 'Güvenli Z, yaklaşma Z\'sinden yüksek olmalı.' });
  if (issues.some((i) => i.level === 'error')) return { ops, issues, stats: { cutLength: 0, rapidLength: 0, minutes: 0 } };

  const em = new Emitter({ x: 0, y: 0, z: s.safeZ });
  let pos: V = { x: 0, y: 0 };

  // ---- delikler
  const holes = loops.filter((l) => l.role === 'hole' && l.circle);
  if (job.holes.enabled) {
    const ordered = nearestOrder(
      holes.map((h) => ({ at: h.circle!.c, r: h.circle!.r })),
      pos,
    );
    for (const h of ordered) {
      const d = h.r * 2;
      if (d < s.toolDiameter - 0.05) {
        issues.push({
          level: 'warn',
          at: h.at,
          text: `Ø${f2(d)} delik ${f2(s.toolDiameter)} mm uçtan küçük, kesilmedi (X${f2(h.at.x)} Y${f2(h.at.y)}).`,
        });
        continue;
      }
      const before = em.moves.length;
      const rho = h.r - r;
      if (rho < 0.05) {
        drillMoves(em, h.at, s, finalZ);
        ops.push({ kind: 'drill', label: `Delme Ø${f2(d)}`, moves: em.moves.slice(before), path: [] });
      } else {
        const path = helixMoves(em, h.at, rho, s, job.holes, finalZ);
        ops.push({ kind: 'helix', label: `Spiral delik Ø${f2(d)}`, moves: em.moves.slice(before), path });
      }
      pos = h.at;
    }
  } else if (holes.length) issues.push({ level: 'info', text: `${holes.length} delik işlem dışı bırakıldı.` });

  // ---- konturlar
  const roundedCornersFlag = { v: false };
  const profile = (l: ClassifiedLoop, kind: 'inner' | 'outer') => {
    const o = kind === 'inner' ? job.inner : job.outer;
    const sign = kind === 'outer' ? 1 : -1;
    const base = polygonize(l.segs, 0.001);
    const offs = offsetPolys([base], sign * r, 0.0005);
    const name = kind === 'outer' ? 'Dış kontur' : 'İç kontur';
    const c0 = l.poly[0];

    if (!offs.length) {
      issues.push({
        level: 'warn',
        at: c0,
        text: `${name} (X${f2(c0.x)} Y${f2(c0.y)}) ${f2(s.toolDiameter)} mm uç için çok dar, kesilmedi.`,
        regions: [l.poly],
      });
      return;
    }

    // uca uymayan köşe/boşluk kontrolü: aç-kapa işlemiyle kesilemeyen malzeme
    const reach = offsetPolys(offs, -sign * r, 0.0005);
    const leftover =
      kind === 'outer' ? differencePolys(reach, [base]) : differencePolys([base], reach);
    // 90° keskin köşede kalan artığın içine en fazla ~0.17·r yarıçaplı daire sığar.
    // Daha kalın artık = uca dar gelen boşluk ya da çok sivri köşe.
    const big = leftover.filter((p) => polyArea(p) > 0.01 && offsetPolys([p], -0.25 * r, 0.01).length > 0);
    if (leftover.some((p) => polyArea(p) > 0.01)) roundedCornersFlag.v = true;
    if (big.length)
      issues.push({
        level: 'warn',
        at: big[0][0],
        text: `${name}: ${f2(s.toolDiameter)} mm uca dar gelen bir boşluk var, o bölge tam kesilmeyecek.`,
        regions: big,
      });

    for (const poly of offs) {
      // yön: dış konturda karşı yönlü (climb) kesim saat yönü, iç konturda saat yönü tersi
      const wantCcw = kind === 'outer' ? !o.climb : o.climb;
      const isCcw = signedArea(poly) > 0;
      let path = fitClosed(poly, 0.004);
      if (isCcw !== wantCcw) path = reverseLoop(path);
      path = startOnLongestLine(path);
      const before = em.moves.length;
      const { tabs } = profileMoves(em, path, s, o, finalZ);
      ops.push({
        kind,
        label: `${name}${tabs ? ` · ${tabs} tab` : ''}`,
        moves: em.moves.slice(before),
        path,
      });
      pos = path[0].a;
    }
  };

  const inner = loops.filter((l) => l.role === 'inner');
  const outer = loops.filter((l) => l.role === 'outer');
  if (job.inner.enabled)
    for (const it of nearestOrder(inner.map((l) => ({ at: l.poly[0], l })), pos)) profile(it.l, 'inner');
  else if (inner.length) issues.push({ level: 'info', text: `${inner.length} iç kontur işlem dışı bırakıldı.` });

  if (job.outer.enabled)
    for (const it of nearestOrder(outer.map((l) => ({ at: l.poly[0], l })), pos)) profile(it.l, 'outer');
  else if (outer.length) issues.push({ level: 'info', text: 'Dış kontur işlem dışı bırakıldı; parça plakadan ayrılmayacak.' });

  if (!outer.length) issues.push({ level: 'warn', code: 'no-outer', text: 'Çizimde kapalı bir dış kontur bulunamadı.' });
  if (roundedCornersFlag.v)
    issues.push({ level: 'info', text: `Keskin iç köşeler uç yarıçapı kadar (R${f2(r)}) yuvarlak kalır.` });

  // ---- istatistik
  let cutLength = 0, rapidLength = 0, minutes = 0;
  let p: V3 = { x: 0, y: 0, z: s.safeZ };
  for (const m of em.moves) {
    const d3 = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
    let len: number;
    if (m.t === 'arc') {
      const seg = { kind: 'arc', a: p, b: m.to, c: m.c, r: dist(p, m.c), ccw: m.ccw } as PSeg;
      len = Math.hypot(psegLength(seg), m.to.z - p.z);
    } else len = d3(p, m.to);
    if (m.t === 'rapid') {
      rapidLength += len;
      minutes += len / RAPID_RATE;
    } else {
      cutLength += len;
      minutes += len / m.f;
    }
    p = m.to;
  }
  return { ops, issues, stats: { cutLength, rapidLength, minutes } };
}

/** Önizleme için hareketleri nokta dizisine çevirir. */
export function sampleMoves(moves: Move[], start: V3, maxStep = 1): { p: V3; rapid: boolean; t: number }[] {
  const out: { p: V3; rapid: boolean; t: number }[] = [{ p: start, rapid: true, t: 0 }];
  let cur = start;
  let time = 0;
  for (const m of moves) {
    const rate = m.t === 'rapid' ? RAPID_RATE : m.f;
    if (m.t === 'arc') {
      const r = dist(cur, m.c);
      const seg = { kind: 'arc', a: cur, b: m.to, c: m.c, r, ccw: m.ccw } as PSeg;
      const sw = arcSweepOf(seg);
      const n = Math.max(2, Math.ceil((sw * r) / maxStep), Math.ceil(sw / 0.15));
      const len = Math.hypot(sw * r, m.to.z - cur.z);
      for (let i = 1; i <= n; i++) {
        const q = pointAt(seg, i / n);
        out.push({ p: { x: q.x, y: q.y, z: cur.z + ((m.to.z - cur.z) * i) / n }, rapid: false, t: time + (len / rate) * (i / n) });
      }
      time += len / rate;
    } else {
      const len = Math.hypot(m.to.x - cur.x, m.to.y - cur.y, m.to.z - cur.z);
      time += len / rate;
      out.push({ p: m.to, rapid: m.t === 'rapid', t: time });
    }
    cur = m.to;
  }
  return out;
}
