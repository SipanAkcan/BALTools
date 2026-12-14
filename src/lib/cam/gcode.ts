// SMC4-4-16A16B son işlemcisi.
// Kurallar, PureLogic SMC4-4-16A16B kılavuzundan (03.08.2016) türetilen smc4-converter profiline dayanır:
// - G54 yazılmaz: bu kontrolcüde iş koordinatı seçmez, koordinatları SIFIRLAR.
// - O, N, yorum, M30, G21, G40, G80, T, M6 kılavuzda yok; yazılmaz.
// - S/M kodları hareket satırından ayrı yazılır, F yalnızca G01/G02/G03 satırında ve değişince.
// - Dosya sonunda boş satır, yalnızca ASCII, büyük harf.
import { dist, pointAt, arcSweepOf, type PSeg } from './geometry';
import type { Move, V3 } from './toolpath';

export interface PostOptions {
  spindle: number;
  /** İş mili açıldıktan sonra bekleme (ms). 0 = yok */
  dwellMs: number;
  coolant: boolean;
  arcFormat: 'ij' | 'r';
  /** Z değişen (helisel) yayları kısa G01 parçalarına böl */
  linearizeHelix: boolean;
  safeZ: number;
  m30: boolean;
  lineEnding: 'crlf' | 'lf';
}

export const fmt = (n: number) => {
  let s = (Math.round(n * 1000) / 1000).toFixed(3);
  s = s.replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
};

const ffmt = (n: number) => String(Math.round(n));

export function toGcode(moves: Move[], o: PostOptions): string {
  const out: string[] = [];
  let pos: V3 = { x: NaN, y: NaN, z: NaN };
  let lastF = NaN;

  const axes = (to: V3, force = false) => {
    let w = '';
    if (force || fmt(to.x) !== fmt(pos.x)) w += ` X${fmt(to.x)}`;
    if (force || fmt(to.y) !== fmt(pos.y)) w += ` Y${fmt(to.y)}`;
    if (fmt(to.z) !== fmt(pos.z)) w += ` Z${fmt(to.z)}`;
    return w;
  };
  const feed = (f: number) => {
    if (ffmt(f) === ffmt(lastF)) return '';
    lastF = f;
    return ` F${ffmt(f)}`;
  };
  const line = (to: V3, f: number) => {
    const a = axes(to);
    if (!a) return;
    out.push(`G01${a}${feed(f)}`);
    pos = to;
  };

  out.push('G90');
  out.push('G17');
  out.push(`G00 Z${fmt(o.safeZ)}`);
  pos = { ...pos, z: o.safeZ };
  out.push(`S${ffmt(o.spindle)} M03`);
  if (o.dwellMs > 0) out.push(`G04 P${ffmt(o.dwellMs)}`);
  if (o.coolant) out.push('M08');

  for (const m of moves) {
    if (m.t === 'rapid') {
      const a = axes(m.to);
      if (a) out.push(`G00${a}`);
      pos = m.to;
    } else if (m.t === 'line') line(m.to, m.f);
    else {
      const start = pos;
      const helical = fmt(m.to.z) !== fmt(start.z);
      const r = dist(start, m.c);
      if (helical && o.linearizeHelix) {
        const seg = { kind: 'arc', a: start, b: m.to, c: m.c, r, ccw: m.ccw } as PSeg;
        const sw = arcSweepOf(seg);
        // kiriş sapması ≤ 0.005 mm
        const step = 2 * Math.acos(Math.max(-1, 1 - 0.005 / Math.max(r, 1e-6)));
        const n = Math.max(1, Math.ceil(sw / step));
        for (let i = 1; i <= n; i++) {
          const q = i === n ? m.to : pointAt(seg, i / n);
          line({ x: q.x, y: q.y, z: start.z + ((m.to.z - start.z) * i) / n }, m.f);
        }
        continue;
      }
      const code = m.ccw ? 'G03' : 'G02';
      // uç noktalar aynı yazılıyorsa (çok küçük yay) düz çizgi yeterli
      if (fmt(m.to.x) === fmt(start.x) && fmt(m.to.y) === fmt(start.y)) {
        line(m.to, m.f);
        continue;
      }
      const a = axes(m.to, true);
      let geo: string;
      if (o.arcFormat === 'ij') geo = ` I${fmt(m.c.x - start.x)} J${fmt(m.c.y - start.y)}`;
      else {
        const seg = { kind: 'arc', a: start, b: m.to, c: m.c, r, ccw: m.ccw } as PSeg;
        geo = ` R${fmt(arcSweepOf(seg) > Math.PI ? -r : r)}`;
      }
      out.push(`${code}${a}${geo}${feed(m.f)}`);
      pos = m.to;
    }
  }

  if (fmt(pos.z) !== fmt(o.safeZ)) out.push(`G00 Z${fmt(o.safeZ)}`);
  if (o.coolant) out.push('M09');
  out.push('M05');
  if (o.m30) out.push('M30');
  out.push(''); // kılavuz: son komut çalışsın diye sona boş satır

  const eol = o.lineEnding === 'crlf' ? '\r\n' : '\n';
  return out.join(eol) + eol;
}

/** SMC4 TF kartı için 8.3 dosya adı (ASCII, büyük harf). */
export function fileName83(source: string, ext = 'NC') {
  const map: Record<string, string> = { ç: 'C', ğ: 'G', ı: 'I', İ: 'I', ö: 'O', ş: 'S', ü: 'U', Ç: 'C', Ğ: 'G', Ö: 'O', Ş: 'S', Ü: 'U' };
  const base = source
    .replace(/\.[^.]+$/, '')
    .replace(/[çğıİöşüÇĞÖŞÜ]/g, (c) => map[c] ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 8);
  return `${base || 'PARCA'}.${ext}`;
}
