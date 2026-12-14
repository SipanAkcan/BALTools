import { useEffect, useMemo, useRef, useState } from 'react';
import { beltPath, pointOnBelt, PITCH, PITCH_LINE_DIFF } from '../lib/htd5';

interface Props {
  z1: number;
  z2: number;
  center: number;
  /** Kayış diş sayısı tam sayı değilse uyarı rengi kullanılır. */
  exactFit: boolean;
}

const BELT_SPEED = 55; // mm/s

/** HTD5 kasnak profili: dış çap üzerinde yuvarlak diş boşlukları. */
function pulleyPath(teeth: number, r: number, phase: number) {
  const ro = r - PITCH_LINE_DIFF / 2;
  const depth = 2.06;
  const halfWidth = 1.55 / ro; // yuva yarı genişliği (radyan)
  const step = (2 * Math.PI) / teeth;
  const samples = teeth * 28;
  let d = '';
  for (let i = 0; i <= samples; i++) {
    const th = (i / samples) * 2 * Math.PI;
    let delta = (((th - phase) % step) + step) % step;
    if (delta > step / 2) delta = step - delta;
    const g = delta < halfWidth ? Math.sqrt(1 - (delta / halfWidth) ** 2) : 0;
    const rr = ro - depth * g;
    const x = rr * Math.cos(th);
    const y = -rr * Math.sin(th);
    d += `${i === 0 ? 'M' : 'L'}${x.toFixed(3)} ${y.toFixed(3)}`;
  }
  return d + 'Z';
}

/** FRC'de yaygın altıgen mil yuvası: büyük kasnakta 1/2", küçükte 3/8". */
function borePath(r: number) {
  const ro = r - PITCH_LINE_DIFF / 2;
  const flats = ro > 15 ? 12.7 : ro > 9.5 ? 9.525 : 0;
  if (!flats) return `M2.5 0A2.5 2.5 0 1 0 -2.5 0A2.5 2.5 0 1 0 2.5 0Z`;
  const rc = flats / Math.sqrt(3);
  let d = '';
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    d += `${i ? 'L' : 'M'}${(rc * Math.cos(a)).toFixed(3)} ${(rc * Math.sin(a)).toFixed(3)}`;
  }
  return d + 'Z';
}

export default function BeltAnimation({ z1, z2, center, exactFit }: Props) {
  const reduceMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [playing, setPlaying] = useState(!reduceMotion);

  const path = useMemo(() => beltPath(z1, z2, center), [z1, z2, center]);
  const { r1, r2, alpha, straight, starts } = path;
  const teethCount = Math.floor(path.total / PITCH + 1e-6);

  const phase1 = -alpha + starts[3] / r1;
  const phase2 = alpha + straight / r2;
  const pulley1 = useMemo(() => pulleyPath(z1, r1, phase1), [z1, r1, phase1]);
  const pulley2 = useMemo(() => pulleyPath(z2, r2, phase2), [z2, r2, phase2]);

  const maxR = Math.max(r1, r2);
  const pad = maxR * 0.22 + 8;
  const dimY = maxR + pad * 0.9;
  const x0 = -r1 - pad;
  const x1 = center + r2 + pad;
  const y0 = -maxR - pad;
  const y1 = dimY + pad * 1.3;
  const W = x1 - x0;
  const fs = Math.max(W * 0.026, 4);

  const beltD = useMemo(() => {
    const ca = Math.cos(alpha), sa = Math.sin(alpha);
    const A1 = [r1 * ca, -r1 * sa];
    const A2 = [center + r2 * ca, -r2 * sa];
    const B2 = [center + r2 * ca, r2 * sa];
    const B1 = [r1 * ca, r1 * sa];
    const big2 = 2 * alpha > Math.PI ? 1 : 0;
    const big1 = 2 * Math.PI - 2 * alpha > Math.PI ? 1 : 0;
    const f = (n: number) => n.toFixed(3);
    return (
      `M${f(A1[0])} ${f(A1[1])}L${f(A2[0])} ${f(A2[1])}` +
      `A${f(r2)} ${f(r2)} 0 ${big2} 1 ${f(B2[0])} ${f(B2[1])}` +
      `L${f(B1[0])} ${f(B1[1])}` +
      `A${f(r1)} ${f(r1)} 0 ${big1} 1 ${f(A1[0])} ${f(A1[1])}Z`
    );
  }, [alpha, r1, r2, center]);

  const p1Ref = useRef<SVGGElement>(null);
  const p2Ref = useRef<SVGGElement>(null);
  const teethRefs = useRef<(SVGRectElement | null)[]>([]);
  const offset = useRef(0);

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    const draw = () => {
      const u = offset.current;
      const deg = (s: number, r: number) => ((s / r) * 180) / Math.PI;
      p1Ref.current?.setAttribute('transform', `rotate(${deg(u, r1).toFixed(3)})`);
      p2Ref.current?.setAttribute('transform', `translate(${center} 0) rotate(${deg(u, r2).toFixed(3)})`);
      for (let k = 0; k < teethCount; k++) {
        const el = teethRefs.current[k];
        if (!el) continue;
        const p = pointOnBelt(path, k * PITCH + u);
        const ang = (Math.atan2(-p.ty, p.tx) * 180) / Math.PI;
        el.setAttribute('transform', `translate(${p.x.toFixed(3)} ${(-p.y).toFixed(3)}) rotate(${ang.toFixed(2)})`);
      }
    };
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (playing) offset.current = (offset.current + BELT_SPEED * dt) % (PITCH * 1000);
      draw();
      raf = requestAnimationFrame(tick);
    };
    draw();
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [path, teethCount, playing, r1, r2, center]);

  const beltColor = 'var(--yellow)';

  return (
    <figure className="belt-figure">
      <svg
        viewBox={`${x0} ${y0} ${W} ${y1 - y0}`}
        role="img"
        aria-label={`${z1} dişli ve ${z2} dişli kasnak, merkez mesafesi ${center.toFixed(2)} mm`}
      >
        {/* merkez çizgisi */}
        <line x1={x0 + pad * 0.4} y1={0} x2={x1 - pad * 0.4} y2={0} className="belt-axis" />

        <g ref={p1Ref}>
          <path d={pulley1} className="pulley" />
          <path d={borePath(r1)} className="pulley-bore" />
        </g>
        <g ref={p2Ref} transform={`translate(${center} 0)`}>
          <path d={pulley2} className="pulley" />
          <path d={borePath(r2)} className="pulley-bore" />
        </g>

        <path d={beltD} fill="none" stroke={beltColor} strokeWidth={1.3} strokeLinejoin="round" />
        {Array.from({ length: teethCount }, (_, k) => (
          <rect
            key={k}
            ref={(el) => {
              teethRefs.current[k] = el;
            }}
            x={-1.25}
            y={0.35}
            width={2.5}
            height={1.95}
            rx={0.7}
            fill={beltColor}
          />
        ))}

        <text x={0} y={-r1 - pad * 0.35} className="belt-label" fontSize={fs} textAnchor="middle">
          {z1}T
        </text>
        <text x={center} y={-r2 - pad * 0.35} className="belt-label" fontSize={fs} textAnchor="middle">
          {z2}T
        </text>

        {/* merkez mesafesi ölçü çizgisi */}
        <g className="dim" strokeWidth={Math.max(W * 0.0018, 0.25)}>
          <line x1={0} y1={r1 * 0.2} x2={0} y2={dimY + fs * 0.4} />
          <line x1={center} y1={r2 * 0.2} x2={center} y2={dimY + fs * 0.4} />
          <line x1={0} y1={dimY} x2={center} y2={dimY} />
          <path d={`M0 ${dimY}l${fs * 0.6} ${-fs * 0.25}v${fs * 0.5}Z`} className="dim-arrow" />
          <path d={`M${center} ${dimY}l${-fs * 0.6} ${-fs * 0.25}v${fs * 0.5}Z`} className="dim-arrow" />
        </g>
        <text x={center / 2} y={dimY + fs * 1.35} className="dim-text" fontSize={fs} textAnchor="middle">
          C = {center.toFixed(2)} mm
        </text>
      </svg>
      <button type="button" className="ghost-btn belt-play" onClick={() => setPlaying((p) => !p)}>
        {playing ? 'Durdur' : 'Oynat'}
      </button>
    </figure>
  );
}
