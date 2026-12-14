// HTD5 (5 mm hatve) kayış geometrisi.
// Tüm uzunluklar milimetre. Hesaplar kasnağın hatve çapı (pitch diameter) üzerinden yapılır.

export const PITCH = 5;
/** Hatve çizgisi ile kasnak dış çapı arasındaki fark (HTD5 için 1.14 mm çapta). */
export const PITCH_LINE_DIFF = 1.14;
/** Kasnakta tam oturması için önerilen en az temas eden diş sayısı. */
export const MIN_TEETH_IN_MESH = 6;

export const pitchDiameter = (teeth: number) => (teeth * PITCH) / Math.PI;
export const outerDiameter = (teeth: number) => pitchDiameter(teeth) - PITCH_LINE_DIFF;

/** Merkez mesafesinin geçerli olması için en küçük değer: kasnakların dış çapları değmemeli. */
export function minCenterDistance(z1: number, z2: number) {
  return (outerDiameter(z1) + outerDiameter(z2)) / 2 + 0.5;
}

/** Verilen merkez mesafesi için kayışın hatve uzunluğu. */
export function beltLength(z1: number, z2: number, center: number) {
  const r1 = pitchDiameter(z1) / 2;
  const r2 = pitchDiameter(z2) / 2;
  const R = Math.max(r1, r2);
  const r = Math.min(r1, r2);
  const phi = Math.asin((R - r) / center);
  return 2 * center * Math.cos(phi) + Math.PI * (R + r) + 2 * phi * (R - r);
}

/** Verilen kayış diş sayısı için merkez mesafesi. Kayış çok kısaysa null. */
export function centerForBelt(z1: number, z2: number, beltTeeth: number): number | null {
  const L = beltTeeth * PITCH;
  const r1 = pitchDiameter(z1) / 2;
  const r2 = pitchDiameter(z2) / 2;
  let lo = Math.abs(r1 - r2) + 1e-9;
  let hi = L;
  if (beltLength(z1, z2, lo) >= L) return null;
  // L(C) merkez mesafesiyle birlikte artar; ikiye bölme yöntemi kesin sonuç verir.
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (beltLength(z1, z2, mid) < L) lo = mid;
    else hi = mid;
  }
  const c = (lo + hi) / 2;
  return c >= minCenterDistance(z1, z2) ? c : null;
}

/** Küçük kasnaktaki sarım açısı (radyan) ve o kasnakta kayışa temas eden diş sayısı. */
export function wrapInfo(z1: number, z2: number, center: number) {
  const r1 = pitchDiameter(z1) / 2;
  const r2 = pitchDiameter(z2) / 2;
  const phi = Math.asin(Math.abs(r1 - r2) / center);
  const smallWrap = Math.PI - 2 * phi;
  const zSmall = Math.min(z1, z2);
  return {
    smallWrapDeg: (smallWrap * 180) / Math.PI,
    largeWrapDeg: ((Math.PI + 2 * phi) * 180) / Math.PI,
    teethInMesh: (zSmall * smallWrap) / (2 * Math.PI),
  };
}

export interface BeltOption {
  teeth: number;
  length: number;
  center: number;
  /** İstenen merkez mesafesinden fark (mm). */
  delta: number;
}

/** Hedef merkez mesafesine en yakın gerçek kayışlar (bir kısa, bir uzun). */
export function nearestBelts(z1: number, z2: number, center: number): BeltOption[] {
  const exact = beltLength(z1, z2, center) / PITCH;
  const candidates = new Set<number>([Math.floor(exact), Math.ceil(exact)]);
  const out: BeltOption[] = [];
  for (const t of candidates) {
    const c = centerForBelt(z1, z2, t);
    if (c == null) continue;
    out.push({ teeth: t, length: t * PITCH, center: c, delta: c - center });
  }
  return out.sort((a, b) => a.teeth - b.teeth);
}

// ---------------------------------------------------------------------------
// Animasyon için kayış yolu: sol kasnak (z1) merkezde (0,0), sağ kasnak (z2) (C,0).
// Kayış saat yönünde döner: üstte soldan sağa, sağ kasnağın etrafından, altta sağdan sola.

export interface BeltPath {
  r1: number;
  r2: number;
  center: number;
  alpha: number;
  straight: number;
  total: number;
  /** Segment başlangıçları: [üst düz, sağ yay, alt düz, sol yay] */
  starts: [number, number, number, number];
}

export function beltPath(z1: number, z2: number, center: number): BeltPath {
  const r1 = pitchDiameter(z1) / 2;
  const r2 = pitchDiameter(z2) / 2;
  const alpha = Math.acos((r1 - r2) / center);
  const straight = Math.sqrt(center * center - (r1 - r2) * (r1 - r2));
  const s0 = 0;
  const s1 = straight;
  const s2 = s1 + 2 * alpha * r2;
  const s3 = s2 + straight;
  const total = s3 + (2 * Math.PI - 2 * alpha) * r1;
  return { r1, r2, center, alpha, straight, total, starts: [s0, s1, s2, s3] };
}

/** Yol üzerindeki nokta ve teğet (matematik koordinatı, y yukarı). */
export function pointOnBelt(p: BeltPath, sRaw: number) {
  const s = ((sRaw % p.total) + p.total) % p.total;
  const { r1, r2, center: C, alpha: a, straight, starts } = p;
  const ca = Math.cos(a);
  const sa = Math.sin(a);
  if (s < starts[1]) {
    const t = s / straight;
    const x0 = r1 * ca, y0 = r1 * sa, x1 = C + r2 * ca, y1 = r2 * sa;
    const dx = (x1 - x0) / straight, dy = (y1 - y0) / straight;
    return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, tx: dx, ty: dy };
  }
  if (s < starts[2]) {
    const th = a - (s - starts[1]) / r2;
    return { x: C + r2 * Math.cos(th), y: r2 * Math.sin(th), tx: Math.sin(th), ty: -Math.cos(th) };
  }
  if (s < starts[3]) {
    const t = (s - starts[2]) / straight;
    const x0 = C + r2 * ca, y0 = -r2 * sa, x1 = r1 * ca, y1 = -r1 * sa;
    const dx = (x1 - x0) / straight, dy = (y1 - y0) / straight;
    return { x: x0 + (x1 - x0) * t, y: y0 + (y1 - y0) * t, tx: dx, ty: dy };
  }
  const th = -a - (s - starts[3]) / r1;
  return { x: r1 * Math.cos(th), y: r1 * Math.sin(th), tx: Math.sin(th), ty: -Math.cos(th) };
}
