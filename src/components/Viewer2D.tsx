import { useEffect, useMemo, useRef, useState } from 'react';
import { arcSweep, distToSeg, snapPoints, type Drawing, type P, type Shape } from '../lib/dxf';

export type Mode2D = 'select' | 'distance';

export interface Measure2D {
  id: number;
  a: P;
  b: P;
}

interface Props {
  drawing: Drawing;
  mode: Mode2D;
  measures: Measure2D[];
  onMeasure: (m: Omit<Measure2D, 'id'>) => void;
  selected: Shape | null;
  onSelect: (s: Shape | null) => void;
  fitNonce: number;
}

const YELLOW = '#ffc400';

export default function Viewer2D({ drawing, mode, measures, onMeasure, selected, onSelect, fitNonce }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  // görünüm: ekran = (dünya - org) * scale, y ters
  const viewRef = useRef({ scale: 1, ox: 0, oy: 0 });
  const [, force] = useState(0);
  const redraw = () => force((n) => n + 1);
  const [hover, setHover] = useState<{ p: P; snapped: boolean; shape: Shape | null } | null>(null);
  const [first, setFirst] = useState<P | null>(null);
  const snaps = useMemo(() => snapPoints(drawing.shapes), [drawing]);

  const size = () => {
    const c = canvasRef.current!;
    return { w: c.clientWidth, h: c.clientHeight };
  };

  const toScreen = (p: P) => {
    const v = viewRef.current;
    const { h } = size();
    return { x: (p.x - v.ox) * v.scale, y: h - (p.y - v.oy) * v.scale };
  };
  const toWorld = (sx: number, sy: number): P => {
    const v = viewRef.current;
    const { h } = size();
    return { x: sx / v.scale + v.ox, y: (h - sy) / v.scale + v.oy };
  };

  const fit = () => {
    const { w, h } = size();
    const b = drawing.bounds;
    const bw = Math.max(b.maxX - b.minX, 1e-3);
    const bh = Math.max(b.maxY - b.minY, 1e-3);
    const scale = Math.min((w - 120) / bw, (h - 140) / bh);
    viewRef.current = {
      scale,
      ox: b.minX - (w / scale - bw) / 2,
      oy: b.minY - (h / scale - bh) / 2 + 10 / scale,
    };
    redraw();
  };

  useEffect(() => {
    const ro = new ResizeObserver(() => {
      const c = canvasRef.current!;
      const dpr = Math.min(window.devicePixelRatio, 2);
      c.width = c.clientWidth * dpr;
      c.height = c.clientHeight * dpr;
      redraw();
    });
    ro.observe(hostRef.current!);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    // ilk boyut ölçülsün diye bir kare bekle
    const id = requestAnimationFrame(fit);
    setFirst(null);
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawing, fitNonce]);

  useEffect(() => setFirst(null), [mode]);

  // çizim
  useEffect(() => {
    const c = canvasRef.current!;
    const g = c.getContext('2d')!;
    const dpr = c.width / Math.max(c.clientWidth, 1);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, c.clientWidth, c.clientHeight);
    const v = viewRef.current;

    // ızgara
    const stepWorld = Math.pow(10, Math.ceil(Math.log10(24 / v.scale)));
    const tl = toWorld(0, 0), br = toWorld(c.clientWidth, c.clientHeight);
    g.lineWidth = 1;
    for (const [step, color] of [
      [stepWorld, 'rgba(255,255,255,0.04)'],
      [stepWorld * 10, 'rgba(255,255,255,0.08)'],
    ] as const) {
      g.strokeStyle = color;
      g.beginPath();
      for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
        const s = toScreen({ x, y: 0 }).x;
        g.moveTo(s, 0);
        g.lineTo(s, c.clientHeight);
      }
      for (let y = Math.floor(br.y / step) * step; y <= tl.y; y += step) {
        const s = toScreen({ x: 0, y }).y;
        g.moveTo(0, s);
        g.lineTo(c.clientWidth, s);
      }
      g.stroke();
    }

    // orijin
    const o = toScreen({ x: 0, y: 0 });
    g.strokeStyle = 'rgba(255,196,0,0.5)';
    g.beginPath();
    g.moveTo(o.x - 10, o.y);
    g.lineTo(o.x + 10, o.y);
    g.moveTo(o.x, o.y - 10);
    g.lineTo(o.x, o.y + 10);
    g.stroke();

    const pathShape = (s: Shape) => {
      g.beginPath();
      for (const seg of s.segs) {
        if (seg.kind === 'line') {
          const a = toScreen(seg.a), b = toScreen(seg.b);
          g.moveTo(a.x, a.y);
          g.lineTo(b.x, b.y);
        } else {
          const cc = toScreen(seg.c);
          const r = seg.r * v.scale;
          const a0 = seg.kind === 'arc' ? seg.a0 : 0;
          const sw = seg.kind === 'arc' ? arcSweep(seg.a0, seg.a1) : Math.PI * 2;
          g.moveTo(cc.x + r * Math.cos(-a0), cc.y + r * Math.sin(-a0));
          // ekranda y ters olduğu için açılar eksi ve yön saat yönünde
          g.arc(cc.x, cc.y, r, -a0, -a0 - sw, true);
        }
      }
    };

    g.lineWidth = 1.3;
    g.lineCap = 'round';
    for (const s of drawing.shapes) {
      g.strokeStyle = s.type === 'CIRCLE' ? '#e6e6e6' : '#cfcfcf';
      pathShape(s);
      g.stroke();
    }
    if (hover?.shape && mode === 'select') {
      g.strokeStyle = 'rgba(255,196,0,0.6)';
      g.lineWidth = 3;
      pathShape(hover.shape);
      g.stroke();
    }
    if (selected) {
      g.strokeStyle = YELLOW;
      g.lineWidth = 3;
      pathShape(selected);
      g.stroke();
    }

    // ölçümler
    const drawMeasure = (a: P, b: P, label: boolean) => {
      const sa = toScreen(a), sb = toScreen(b);
      g.strokeStyle = YELLOW;
      g.fillStyle = YELLOW;
      g.lineWidth = 1.5;
      g.setLineDash([6, 4]);
      g.beginPath();
      g.moveTo(sa.x, sa.y);
      g.lineTo(sb.x, sb.y);
      g.stroke();
      g.setLineDash([]);
      for (const p of [sa, sb]) {
        g.beginPath();
        g.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
        g.fill();
      }
      if (label) {
        const d = Math.hypot(b.x - a.x, b.y - a.y);
        const txt = d.toFixed(2);
        g.font = '700 15px "Barlow Condensed", sans-serif';
        const tw = g.measureText(txt).width;
        const mx = (sa.x + sb.x) / 2, my = (sa.y + sb.y) / 2;
        g.fillStyle = YELLOW;
        g.beginPath();
        g.roundRect(mx - tw / 2 - 7, my - 26, tw + 14, 21, 4);
        g.fill();
        g.fillStyle = '#000';
        g.textAlign = 'center';
        g.fillText(txt, mx, my - 10);
      }
    };
    for (const m of measures) drawMeasure(m.a, m.b, true);
    if (first && hover && mode === 'distance') drawMeasure(first, hover.p, true);

    // imleç / yakalama işareti
    if (hover && mode === 'distance') {
      const s = toScreen(hover.p);
      g.strokeStyle = hover.snapped ? YELLOW : '#fff';
      g.lineWidth = 1.5;
      if (hover.snapped) g.strokeRect(s.x - 6, s.y - 6, 12, 12);
      else {
        g.beginPath();
        g.arc(s.x, s.y, 3, 0, Math.PI * 2);
        g.stroke();
      }
    }
  });

  // fare
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);

  const findHover = (sx: number, sy: number) => {
    const w = toWorld(sx, sy);
    const tol = 9 / viewRef.current.scale;
    let snap: P | null = null;
    let bestD = 10;
    for (const s of snaps) {
      const sp = toScreen(s.p);
      const d = Math.hypot(sp.x - sx, sp.y - sy);
      if (d < bestD) {
        bestD = d;
        snap = s.p;
      }
    }
    let shape: Shape | null = null;
    let bestShape = tol;
    for (const s of drawing.shapes)
      for (const seg of s.segs) {
        const d = distToSeg(w, seg);
        if (d < bestShape) {
          bestShape = d;
          shape = s;
        }
      }
    return { p: snap ?? w, snapped: !!snap, shape };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const rect = canvasRef.current!.getBoundingClientRect();
    const d = dragRef.current;
    if (d) {
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (d.moved || Math.hypot(dx, dy) > 3) {
        d.moved = true;
        const v = viewRef.current;
        v.ox -= dx / v.scale;
        v.oy += dy / v.scale;
        d.x = e.clientX;
        d.y = e.clientY;
        redraw();
        return;
      }
    }
    setHover(findHover(e.clientX - rect.left, e.clientY - rect.top));
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (d?.moved) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const h = findHover(e.clientX - rect.left, e.clientY - rect.top);
    if (mode === 'select') onSelect(h.shape);
    else if (!first) setFirst(h.p);
    else {
      onMeasure({ a: first, b: h.p });
      setFirst(null);
    }
  };
  useEffect(() => {
    const c = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = c.getBoundingClientRect();
      const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
      const before = toWorld(sx, sy);
      const v = viewRef.current;
      v.scale *= Math.exp(-e.deltaY * 0.0015);
      const after = toWorld(sx, sy);
      v.ox += before.x - after.x;
      v.oy += before.y - after.y;
      redraw();
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hint =
    mode === 'select'
      ? 'Bir çizgiye, yaya ya da deliğe tıklayın. Sürükleyerek kaydırın, tekerlekle yakınlaştırın.'
      : first
        ? 'İkinci noktaya tıklayın.'
        : 'İlk noktaya tıklayın. Uç, orta ve merkez noktaları sarı kareyle yakalanır.';

  return (
    <div ref={hostRef} className={`viewer ${mode === 'distance' ? 'is-measuring' : ''}`}>
      <canvas
        ref={canvasRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => setHover(null)}
        style={{ cursor: mode === 'select' && hover?.shape ? 'pointer' : undefined }}
      />
      {hover && (
        <p className="viewer-coords">
          X {hover.p.x.toFixed(2)}  Y {hover.p.y.toFixed(2)}
        </p>
      )}
      <p className="viewer-hint">{hint}</p>
    </div>
  );
}
