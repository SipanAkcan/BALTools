import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseDxf } from '../src/lib/dxf';
import { DEFAULT_CONFIG, runCam, type CamConfig } from '../src/lib/cam';
import { pointInPoly, type V } from '../src/lib/cam/geometry';

const fixture = (n: string) => parseDxf(readFileSync(join(__dirname, 'fixtures', n), 'utf8'));
const cfg = (over: Partial<CamConfig> = {}): CamConfig => ({ ...structuredClone(DEFAULT_CONFIG), ...over });

// ---------------------------------------------------------------------------
// Bağımsız G-code simülatörü: üretilen METNİ okur, takım merkezinin geçtiği noktaları örnekler.

interface Sample {
  x: number;
  y: number;
  z: number;
  rapid: boolean;
}

function simulate(gcode: string): { samples: Sample[]; words: Set<string>; arcErr: number } {
  const samples: Sample[] = [];
  const words = new Set<string>();
  let x = 0, y = 0, z = 0; // operatör takımı iş sıfırında bırakır
  let arcErr = 0;
  for (const raw of gcode.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const toks = line.match(/[A-Z]-?[\d.]+/g) ?? [];
    expect(toks.join(' ')).toBe(line); // satırda başka bir şey olmamalı
    const w: Record<string, number> = {};
    for (const t of toks) {
      words.add(t[0] === 'G' || t[0] === 'M' ? t : t[0]);
      w[t[0]] = parseFloat(t.slice(1));
    }
    const g = toks.find((t) => t[0] === 'G')?.slice(1);
    const nx = w.X ?? x, ny = w.Y ?? y, nz = w.Z ?? z;
    if (g === '00' || g === '01') {
      const n = Math.max(1, Math.ceil(Math.hypot(nx - x, ny - y) / 0.5) || 1);
      for (let i = 1; i <= n; i++)
        samples.push({ x: x + ((nx - x) * i) / n, y: y + ((ny - y) * i) / n, z: z + ((nz - z) * i) / n, rapid: g === '00' });
    } else if (g === '02' || g === '03') {
      const cx = x + w.I, cy = y + w.J;
      const r0 = Math.hypot(x - cx, y - cy), r1 = Math.hypot(nx - cx, ny - cy);
      arcErr = Math.max(arcErr, Math.abs(r0 - r1));
      let a0 = Math.atan2(y - cy, x - cx), a1 = Math.atan2(ny - cy, nx - cx);
      if (g === '03') while (a1 <= a0) a1 += 2 * Math.PI;
      else while (a1 >= a0) a1 -= 2 * Math.PI;
      const n = Math.max(2, Math.ceil((Math.abs(a1 - a0) * r0) / 0.3));
      for (let i = 1; i <= n; i++) {
        const a = a0 + ((a1 - a0) * i) / n;
        samples.push({ x: cx + r0 * Math.cos(a), y: cy + r0 * Math.sin(a), z: z + ((nz - z) * i) / n, rapid: false });
      }
    }
    if (g === '00' || g === '01' || g === '02' || g === '03') {
      x = nx;
      y = ny;
      z = nz;
    }
  }
  return { samples, words, arcErr };
}

function distToPoly(p: V, poly: V[]) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[j], b = poly[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** Takım malzemenin içindeyken parçaya değiyor mu? En kötü örneğin parçaya olan mesafesini döner. */
function worstClearance(out: ReturnType<typeof runCam>, samples: Sample[]) {
  const outers = out.loops.filter((l) => l.role === 'outer').map((l) => l.poly);
  const voids = out.loops.filter((l) => l.role !== 'outer').map((l) => l.poly);
  const inMaterial = (p: V) => outers.some((o) => pointInPoly(p, o)) && !voids.some((v) => pointInPoly(p, v));
  let worst = Infinity;
  for (const s of samples) {
    if (s.z >= 0) continue;
    if (inMaterial(s)) return -1;
    const d = Math.min(...[...outers, ...voids].map((poly) => distToPoly(s, poly)));
    worst = Math.min(worst, d);
  }
  return worst;
}

const ALLOWED = new Set(['G00', 'G01', 'G02', 'G03', 'G04', 'G17', 'G90', 'M03', 'M05', 'M08', 'M09', 'X', 'Y', 'Z', 'I', 'J', 'F', 'S', 'P']);

describe('örnek parça (5 mm uç, 9 delik, kulak)', () => {
  const out = runCam(fixture('ornek-parca.dxf'), cfg());
  const sim = simulate(out.gcode);

  it('konturları doğru sınıflar', () => {
    expect(out.loops.filter((l) => l.role === 'outer')).toHaveLength(1);
    expect(out.loops.filter((l) => l.role === 'hole')).toHaveLength(9);
  });

  it('uzun kenarı Y eksenine koyar ve sol alt köşeyi sıfır alır', () => {
    expect(out.bounds.minX).toBeCloseTo(0, 6);
    expect(out.bounds.minY).toBeCloseTo(0, 6);
    expect(out.bounds.maxY).toBeGreaterThan(out.bounds.maxX);
  });

  it('yalnızca SMC4 kılavuzundaki kodları kullanır', () => {
    for (const w of sim.words) expect(ALLOWED.has(w), w).toBe(true);
    expect(out.gcode).not.toMatch(/G54|M30|\(|O\d|N\d/);
    expect(out.gcode.endsWith('\r\n\r\n')).toBe(true);
  });

  it('tam olarak malzeme + taşma derinliğine iner, daha aşağı inmez', () => {
    const minZ = Math.min(...sim.samples.map((s) => s.z));
    expect(minZ).toBeCloseTo(-3.2, 3);
  });

  it('malzemenin içinde hızlı hareket yok', () => {
    expect(sim.samples.filter((s) => s.rapid && s.z < 0)).toHaveLength(0);
  });

  it('takım parçaya girmez (oyuk yok)', () => {
    expect(worstClearance(out, sim.samples)).toBeGreaterThan(2.5 - 0.01);
  });

  it('yay yarıçapları tutarlı', () => {
    expect(sim.arcErr).toBeLessThan(0.002);
  });

  it('5 mm delikleri dalarak deler', () => {
    expect(out.result.ops.filter((o) => o.kind === 'drill')).toHaveLength(9);
  });

  it('sağ alt köşe seçilince X değerleri eksi olur', () => {
    const br = runCam(fixture('ornek-parca.dxf'), cfg({ corner: 'br' }));
    expect(br.bounds.maxX).toBeCloseTo(0, 6);
    expect(br.bounds.minX).toBeLessThan(-40);
  });
});

describe('plaka (cep, spiral delik, küçük delik, dar yarık)', () => {
  const out = runCam(fixture('plaka.dxf'), cfg());
  const sim = simulate(out.gcode);

  it('ayrı LINE parçalarını kapalı dış kontura bağlar', () => {
    expect(out.loops.filter((l) => l.role === 'outer')).toHaveLength(1);
    expect(out.loops.filter((l) => l.role === 'inner')).toHaveLength(1);
    expect(out.loops.filter((l) => l.role === 'hole')).toHaveLength(3);
  });

  it('küçük deliği ve dar yarığı uyarır', () => {
    const texts = out.issues.map((i) => i.text).join('\n');
    expect(texts).toMatch(/Ø3\.00 delik/);
    expect(texts).toMatch(/dar gelen bir boşluk/);
  });

  it('büyük deliği spiral, 5 mm deliği dalarak işler', () => {
    expect(out.result.ops.map((o) => o.kind).sort()).toEqual(['drill', 'helix', 'inner', 'outer']);
  });

  it('takım parçaya girmez (oyuk yok)', () => {
    expect(worstClearance(out, sim.samples)).toBeGreaterThan(2.5 - 0.01);
  });

  it('dış kontur en son kesilir', () => {
    expect(out.result.ops[out.result.ops.length - 1].kind).toBe('outer');
  });

  it('tablarda takım tab yüksekliğine kalkar', () => {
    const outer = out.result.ops.find((o) => o.kind === 'outer')!;
    const zs = new Set(outer.moves.map((m) => +m.to.z.toFixed(3)));
    expect(zs.has(-2.2)).toBe(true); // -3.2 + 1 mm tab
  });

  it('R biçiminde de tutarlı yay yazar', () => {
    const r = runCam(fixture('plaka.dxf'), cfg({ post: { ...DEFAULT_CONFIG.post, arcFormat: 'r' } }));
    expect(r.gcode).toMatch(/G0[23] X[-\d.]+ Y[-\d.]+ R[\d.]+/);
    expect(r.gcode).not.toMatch(/ I/);
  });
});

describe('kesme yönü', () => {
  const area = (pts: V[]) => pts.reduce((a, p, i) => { const q = pts[(i + 1) % pts.length]; return a + p.x * q.y - q.x * p.y; }, 0) / 2;
  const pathPts = (o: { path: { a: V }[] }) => o.path.map((s) => s.a);

  it('varsayılan: delik, iç ve dış kontur hepsi saat yönünde', () => {
    const out = runCam(fixture('plaka.dxf'), cfg());
    const helix = out.result.ops.find((o) => o.kind === 'helix')!;
    expect(helix.moves.filter((m) => m.t === 'arc').every((m) => m.t === 'arc' && !m.ccw)).toBe(true);
    expect(area(pathPts(out.result.ops.find((o) => o.kind === 'inner')!))).toBeLessThan(0);
    expect(area(pathPts(out.result.ops.find((o) => o.kind === 'outer')!))).toBeLessThan(0);
  });

  it('eş yönlü (climb) seçilince delik ve iç kontur saat yönü tersi, dış kontur saat yönü', () => {
    const out = runCam(
      fixture('plaka.dxf'),
      cfg({ holes: { ...DEFAULT_CONFIG.holes, climb: true }, inner: { ...DEFAULT_CONFIG.inner, climb: true } }),
    );
    const helix = out.result.ops.find((o) => o.kind === 'helix')!;
    expect(helix.moves.filter((m) => m.t === 'arc').every((m) => m.t === 'arc' && m.ccw)).toBe(true);
    expect(area(pathPts(out.result.ops.find((o) => o.kind === 'inner')!))).toBeGreaterThan(0);
    expect(area(pathPts(out.result.ops.find((o) => o.kind === 'outer')!))).toBeLessThan(0);
  });

});

describe('kesme hızı ön ayarı', () => {
  it('polikarbon: S14000, ilerleme F5500, dalma F2000', () => {
    const out = runCam(fixture('ornek-parca.dxf'), cfg());
    expect(out.gcode).toMatch(/^S14000 M03\r$/m);
    expect(out.gcode).toMatch(/ F5500\r$/m);
    expect(out.gcode).toMatch(/^G01 Z-3\.2 F2000\r$/m);
  });

  it('manuel: girilen değerler kullanılır, ön ayar yok sayılır', () => {
    const out = runCam(
      fixture('ornek-parca.dxf'),
      cfg({ speeds: 'manual', settings: { ...DEFAULT_CONFIG.settings, spindle: 12000, feed: 1234, plungeFeed: 321 } }),
    );
    expect(out.gcode).toMatch(/^S12000 M03\r$/m);
    expect(out.gcode).toMatch(/ F1234\r$/m);
    expect(out.gcode).toMatch(/ F321\r$/m);
    expect(out.gcode).not.toMatch(/F5500|F2000/);
  });
});

describe('obje kaldırma', () => {
  const base = runCam(fixture('ornek-parca.dxf'), cfg());
  const hole = base.loops.find((l) => l.role === 'hole')!;
  const outer = base.loops.find((l) => l.role === 'outer')!;

  it('kaldırılan delik delinmez, diğerleri aynı kalır', () => {
    const out = runCam(fixture('ornek-parca.dxf'), cfg(), new Set([hole.id]));
    expect(out.result.ops.filter((o) => o.kind === 'drill')).toHaveLength(8);
    expect(out.loops.find((l) => l.id === hole.id)!.excluded).toBe(true);
    const c = hole.circle!.c;
    const at = out.result.ops.some((o) => o.moves.some((m) => Math.hypot(m.to.x - c.x, m.to.y - c.y) < 0.01));
    expect(at).toBe(false);
    expect(out.issues.map((i) => i.text).join()).toMatch(/1 obje kaldırıldı/);
  });

  it('dış kontur kaldırılınca delikler yine delik sayılır ve uyarı değişir', () => {
    const out = runCam(fixture('ornek-parca.dxf'), cfg(), new Set([outer.id]));
    expect(out.result.ops.some((o) => o.kind === 'outer')).toBe(false);
    expect(out.loops.filter((l) => l.role === 'hole')).toHaveLength(9);
    expect(out.issues.some((i) => i.code === 'no-outer')).toBe(false);
    expect(out.issues.map((i) => i.text).join()).toMatch(/Dış kontur kaldırıldı/);
  });

  it('kimlikler döndürme ve köşe değişince aynı kalır', () => {
    const br = runCam(fixture('ornek-parca.dxf'), cfg({ corner: 'br', rotation: 0 }));
    expect(br.loops.map((l) => l.role)).toEqual(base.loops.map((l) => l.role));
  });
});

// Kullanıcının kendi smc4-converter doğrulayıcısı varsa çıktıyı ondan da geçir.
const converterPath = join(homedir(), 'Desktop/smc4-converter/src/engine/pipeline.ts');
describe.skipIf(!existsSync(converterPath))('smc4-converter doğrulayıcısı', () => {
  it.each(['ornek-parca.dxf', 'plaka.dxf'])('%s çıktısını hatasız kabul eder', async (name) => {
    const { convertProgram } = await import(/* @vite-ignore */ converterPath);
    const out = runCam(fixture(name), cfg());
    // dönüştürücü kaynak programda birim bildirimi ister (çıktıdan G21'i kendisi kaldırır)
    const res = convertProgram('G21\n' + out.gcode, { dwellUnit: 'ms' });
    const errors = res.events.filter((e: { severity: string }) => e.severity === 'error');
    expect(errors.map((e: { message: string }) => e.message)).toEqual([]);
    expect(res.downloadAllowed).toBe(true);
  });
});
