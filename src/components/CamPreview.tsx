import { useEffect, useMemo, useRef, useState } from 'react';
import { loopLabel, type CamLoop, type CamOutput } from '../lib/cam';
import { pointInPoly, type V } from '../lib/cam/geometry';
import { sampleMoves, type V3 } from '../lib/cam/toolpath';

interface Props {
  out: CamOutput;
  toolDiameter: number;
  safeZ: number;
  /** Seçili objeler (CamLoop.id) */
  selected: number[];
  onSelect: (ids: number[]) => void;
  onExclude: (ids: number[], exclude: boolean) => void;
}

function distToPoly(p: V, pts: V[]) {
  let best = Infinity;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const dx = b.x - a.x, dy = b.y - a.y;
    const L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** Aynı türden objeler: aynı çapta delik ya da aynı boyda kontur. */
function similar(a: CamLoop, b: CamLoop) {
  if (a.role !== b.role) return false;
  if (a.circle && b.circle) return Math.abs(a.circle.r - b.circle.r) < 0.01;
  if (a.circle || b.circle) return false;
  return Math.abs(a.area - b.area) <= Math.max(a.area, b.area) * 0.01;
}

const ROLE_NAMES = { hole: 'delik', inner: 'iç kontur', outer: 'dış kontur' } as const;

function summary(sel: CamLoop[]) {
  const parts = (['hole', 'inner', 'outer'] as const)
    .map((r) => [r, sel.filter((l) => l.role === r).length] as const)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${n} ${ROLE_NAMES[r]}`);
  return parts.join(', ');
}

/** Tıklanan obje: kenarına yakın olan, yoksa içinde kalınan en küçük kontur. */
function pickLoop(loops: CamLoop[], p: V, tol: number): CamLoop | null {
  let near: CamLoop | null = null, nd = tol;
  for (const l of loops) {
    const d = distToPoly(p, l.poly);
    if (d < nd) (nd = d), (near = l);
  }
  if (near) return near;
  let inside: CamLoop | null = null;
  for (const l of loops) if (pointInPoly(p, l.poly) && (!inside || l.area < inside.area)) inside = l;
  return inside;
}

const YELLOW = '#ffc400';
const SPEEDS = [1, 5, 20, 60];

const fmtTime = (min: number) => {
  const s = Math.round(min * 60);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function CamPreview({ out, toolDiameter, safeZ, selected, onSelect, onExclude }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef({ scale: 1, ox: 0, oy: 0 });
  const [, force] = useState(0);
  const redraw = () => force((n) => n + 1);

  const samples = useMemo(
    () => sampleMoves(out.result.ops.flatMap((o) => o.moves), { x: 0, y: 0, z: safeZ }, 0.8),
    [out, safeZ],
  );
  const total = samples.length ? samples[samples.length - 1].t : 0;

  const [time, setTime] = useState(total);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(20);
  const timeRef = useRef(time);
  timeRef.current = time;

  // yeni takım yolu gelince sona atla
  useEffect(() => {
    setTime(total);
    setPlaying(false);
  }, [total]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = (now - last) / 60000; // dakika
      last = now;
      const next = Math.min(total, timeRef.current + dt * speed);
      setTime(next);
      if (next >= total) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, total]);

  // şu anki indeks (ikili arama)
  const idx = useMemo(() => {
    let lo = 0, hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (samples[mid].t <= time) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }, [samples, time]);

  const current: V3 = useMemo(() => {
    const a = samples[idx], b = samples[idx + 1];
    if (!a) return { x: 0, y: 0, z: safeZ };
    if (!b || b.t === a.t) return a.p;
    const k = Math.min(1, (time - a.t) / (b.t - a.t));
    return { x: a.p.x + (b.p.x - a.p.x) * k, y: a.p.y + (b.p.y - a.p.y) * k, z: a.p.z + (b.p.z - a.p.z) * k };
  }, [samples, idx, time, safeZ]);

  const size = () => ({ w: canvasRef.current!.clientWidth, h: canvasRef.current!.clientHeight });
  const toScreen = (p: V) => {
    const v = viewRef.current;
    return { x: (p.x - v.ox) * v.scale, y: size().h - (p.y - v.oy) * v.scale };
  };
  const toWorld = (sx: number, sy: number): V => {
    const v = viewRef.current;
    return { x: sx / v.scale + v.ox, y: (size().h - sy) / v.scale + v.oy };
  };

  const fit = () => {
    const { w, h } = size();
    const b = out.bounds;
    const pad = toolDiameter * 2 + 4;
    const minX = Math.min(b.minX, 0) - pad, maxX = Math.max(b.maxX, 0) + pad;
    const minY = Math.min(b.minY, 0) - pad, maxY = Math.max(b.maxY, 0) + pad;
    // üstte araç ve seçim çubukları (~110 px), altta oynatma çubuğu (~84 px) için yer bırak
    const top = 110, bottom = 84;
    const W = maxX - minX, H = maxY - minY;
    const scale = Math.min((w - 40) / W, (h - top - bottom) / H);
    const extraY = (h - top - bottom - H * scale) / 2;
    viewRef.current = {
      scale,
      ox: minX - (w - W * scale) / 2 / scale,
      oy: minY - (bottom + extraY) / scale,
    };
    redraw();
  };

  useEffect(() => {
    const ro = new ResizeObserver(() => {
      const c = canvasRef.current!;
      const dpr = Math.min(window.devicePixelRatio, 2);
      c.width = c.clientWidth * dpr;
      c.height = c.clientHeight * dpr;
      fit();
    });
    ro.observe(hostRef.current!);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const boundsKey = `${out.bounds.minX},${out.bounds.minY},${out.bounds.maxX},${out.bounds.maxY}`;
  useEffect(() => {
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boundsKey]);

  // çizim
  useEffect(() => {
    const c = canvasRef.current!;
    const g = c.getContext('2d')!;
    const dpr = c.width / Math.max(c.clientWidth, 1);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const { w, h } = size();
    g.clearRect(0, 0, w, h);
    const sc = viewRef.current.scale;

    // ızgara (10 mm)
    const step = sc > 3 ? 10 : sc > 0.6 ? 50 : 100;
    const tl = toWorld(0, 0), br = toWorld(w, h);
    g.strokeStyle = 'rgba(255,255,255,0.045)';
    g.lineWidth = 1;
    g.beginPath();
    for (let x = Math.floor(tl.x / step) * step; x <= br.x; x += step) {
      const s = toScreen({ x, y: 0 }).x;
      g.moveTo(s, 0);
      g.lineTo(s, h);
    }
    for (let y = Math.floor(br.y / step) * step; y <= tl.y; y += step) {
      const s = toScreen({ x: 0, y }).y;
      g.moveTo(0, s);
      g.lineTo(w, s);
    }
    g.stroke();

    const poly = (pts: V[]) => {
      g.beginPath();
      pts.forEach((p, i) => {
        const s = toScreen(p);
        if (i) g.lineTo(s.x, s.y);
        else g.moveTo(s.x, s.y);
      });
      g.closePath();
    };

    // parça: malzeme dolgusu (dış konturlar, delikler boş)
    g.fillStyle = 'rgba(255,255,255,0.07)';
    g.beginPath();
    for (const l of out.loops) {
      l.poly.forEach((p, i) => {
        const s = toScreen(p);
        if (i) g.lineTo(s.x, s.y);
        else g.moveTo(s.x, s.y);
      });
      g.closePath();
    }
    g.fill('evenodd');
    for (const l of out.loops) {
      const sel = selected.includes(l.id);
      poly(l.poly);
      if (sel) {
        g.fillStyle = 'rgba(255,196,0,0.14)';
        g.fill();
      }
      g.setLineDash(l.excluded ? [5, 5] : []);
      g.strokeStyle = sel ? YELLOW : l.excluded ? 'rgba(255,255,255,0.35)' : hover === l.id ? '#ffffff' : '#d8d8d8';
      g.lineWidth = sel ? 2.6 : hover === l.id ? 2.2 : 1.2;
      g.stroke();
      if (l.excluded) {
        // kaldırılan objenin ortasına çarpı
        let cx = 0, cy = 0;
        for (const q of l.poly) (cx += q.x), (cy += q.y);
        const s = toScreen({ x: cx / l.poly.length, y: cy / l.poly.length });
        g.setLineDash([]);
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(s.x - 4, s.y - 4);
        g.lineTo(s.x + 4, s.y + 4);
        g.moveTo(s.x + 4, s.y - 4);
        g.lineTo(s.x - 4, s.y + 4);
        g.stroke();
      }
    }
    g.setLineDash([]);

    // kesilen malzeme (simülasyon): takım çapında iz
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(255,196,0,0.22)';
    g.lineWidth = Math.max(1, toolDiameter * sc);
    g.beginPath();
    let pen = false;
    for (let i = 1; i <= idx; i++) {
      const a = samples[i - 1].p, b = samples[i].p;
      if (b.z < 0 && a.z < 0.01) {
        const sa = toScreen(a), sb = toScreen(b);
        if (!pen) g.moveTo(sa.x, sa.y);
        g.lineTo(sb.x, sb.y);
        pen = true;
      } else pen = false;
    }
    g.stroke();

    // takım merkezi yolu
    g.lineWidth = 1.4;
    for (let i = 1; i < samples.length; i++) {
      const a = samples[i - 1], b = samples[i];
      const sa = toScreen(a.p), sb = toScreen(b.p);
      if (b.rapid) {
        g.strokeStyle = 'rgba(160,160,160,0.45)';
        g.setLineDash([4, 4]);
      } else {
        g.strokeStyle = i <= idx ? YELLOW : 'rgba(255,196,0,0.55)';
        g.setLineDash([]);
      }
      if (sa.x === sb.x && sa.y === sb.y) continue;
      g.beginPath();
      g.moveTo(sa.x, sa.y);
      g.lineTo(sb.x, sb.y);
      g.stroke();
    }
    g.setLineDash([]);

    // seçili objeler takım yolunun üstünde görünsün
    for (const l of out.loops) {
      if (!selected.includes(l.id)) continue;
      poly(l.poly);
      g.setLineDash(l.excluded ? [5, 5] : []);
      g.strokeStyle = '#000';
      g.lineWidth = 6;
      g.stroke();
      g.strokeStyle = YELLOW;
      g.lineWidth = 2.6;
      g.stroke();
    }
    g.setLineDash([]);

    // uyarı bölgeleri
    for (const is of out.issues) {
      if (is.regions) {
        g.fillStyle = 'rgba(255,90,60,0.35)';
        for (const r of is.regions) {
          poly(r);
          g.fill();
        }
      }
      if (is.at && is.level === 'warn' && !is.regions) {
        const s = toScreen(is.at);
        g.strokeStyle = '#ff6a3d';
        g.lineWidth = 2;
        g.beginPath();
        g.arc(s.x, s.y, 9, 0, Math.PI * 2);
        g.stroke();
      }
    }

    // iş sıfırı ve eksenler
    const o = toScreen({ x: 0, y: 0 });
    g.strokeStyle = YELLOW;
    g.fillStyle = YELLOW;
    g.lineWidth = 2;
    const arrow = (dx: number, dy: number, label: string) => {
      const L = 46;
      g.beginPath();
      g.moveTo(o.x, o.y);
      g.lineTo(o.x + dx * L, o.y + dy * L);
      g.stroke();
      g.beginPath();
      g.moveTo(o.x + dx * (L + 8), o.y + dy * (L + 8));
      g.lineTo(o.x + dx * L - dy * 5, o.y + dy * L + dx * 5);
      g.lineTo(o.x + dx * L + dy * 5, o.y + dy * L - dx * 5);
      g.fill();
      g.font = '700 14px "Barlow Condensed", sans-serif';
      g.fillText(label, o.x + dx * (L + 14) - 4, o.y + dy * (L + 14) + 5);
    };
    arrow(1, 0, 'X+');
    arrow(0, -1, 'Y+');
    g.beginPath();
    g.arc(o.x, o.y, 6, 0, Math.PI * 2);
    g.fillStyle = '#000';
    g.fill();
    g.stroke();
    g.beginPath();
    g.arc(o.x, o.y, 2.5, 0, Math.PI * 2);
    g.fillStyle = YELLOW;
    g.fill();

    // kutu ile seçim dikdörtgeni
    if (box.current) {
      const r = c.getBoundingClientRect();
      const b = box.current;
      const x = Math.min(b.x0, b.x1) - r.left, y = Math.min(b.y0, b.y1) - r.top;
      g.fillStyle = 'rgba(255,196,0,0.08)';
      g.fillRect(x, y, Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
      g.strokeStyle = YELLOW;
      g.lineWidth = 1;
      g.setLineDash([4, 3]);
      g.strokeRect(x + 0.5, y + 0.5, Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
      g.setLineDash([]);
    }

    // takım
    const t = toScreen(current);
    g.strokeStyle = current.z < 0 ? YELLOW : '#ffffff';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(t.x, t.y, Math.max(4, (toolDiameter / 2) * sc), 0, Math.PI * 2);
    g.stroke();
    g.beginPath();
    g.arc(t.x, t.y, 1.5, 0, Math.PI * 2);
    g.fillStyle = g.strokeStyle;
    g.fill();
  });

  // pan / zoom / seçim
  const drag = useRef<{ x: number; y: number } | null>(null);
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const pickAt = (cx: number, cy: number) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return pickLoop(out.loops, toWorld(cx - r.left, cy - r.top), 7 / viewRef.current.scale);
  };
  const selection = out.loops.filter((l) => selected.includes(l.id));
  /** Kutu ile seçim: ekran koordinatlarında başlangıç ve şu an */
  const box = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [boxMode, setBoxMode] = useState(false);

  const addToSelection = (ids: number[]) => onSelect([...new Set([...selected, ...ids])]);
  const selectAll = () => onSelect(out.loops.map((l) => l.id));
  const invert = () => onSelect(out.loops.filter((l) => !selected.includes(l.id)).map((l) => l.id));
  const selectSimilar = () =>
    addToSelection(out.loops.filter((l) => selection.some((s) => similar(s, l))).map((l) => l.id));
  const selectRole = (role: CamLoop['role']) => onSelect(out.loops.filter((l) => l.role === role).map((l) => l.id));

  const finishBox = () => {
    const b = box.current;
    box.current = null;
    if (!b) return;
    const r = canvasRef.current!.getBoundingClientRect();
    const p0 = toWorld(Math.min(b.x0, b.x1) - r.left, Math.max(b.y0, b.y1) - r.top);
    const p1 = toWorld(Math.max(b.x0, b.x1) - r.left, Math.min(b.y0, b.y1) - r.top);
    // kutunun içinde tamamen kalan objeler
    const ids = out.loops
      .filter((l) => l.poly.every((q) => q.x >= p0.x && q.x <= p1.x && q.y >= p0.y && q.y <= p1.y))
      .map((l) => l.id);
    if (ids.length) addToSelection(ids);
    else redraw();
  };

  // Delete: seçileni kaldır / geri ekle, Esc: seçimi bırak
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select')) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAll();
        return;
      }
      if (!selection.length) return;
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        onExclude(selection.map((l) => l.id), selection.some((l) => !l.excluded));
      } else if (e.key === 'Escape') onSelect([]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    const c = canvasRef.current!;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const sx = e.clientX - r.left, sy = e.clientY - r.top;
      const before = toWorld(sx, sy);
      viewRef.current.scale *= Math.exp(-e.deltaY * 0.0015);
      const after = toWorld(sx, sy);
      viewRef.current.ox += before.x - after.x;
      viewRef.current.oy += before.y - after.y;
      redraw();
    };
    c.addEventListener('wheel', onWheel, { passive: false });
    return () => c.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={hostRef} className="viewer cam-preview">
      <canvas
        ref={canvasRef}
        style={{ cursor: hover !== null ? 'pointer' : boxMode ? 'crosshair' : 'grab' }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          downAt.current = { x: e.clientX, y: e.clientY };
          if (boxMode || e.shiftKey) box.current = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
          else drag.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          if (box.current) {
            box.current.x1 = e.clientX;
            box.current.y1 = e.clientY;
            redraw();
            return;
          }
          if (!drag.current) {
            const l = pickAt(e.clientX, e.clientY);
            const id = l ? l.id : null;
            if (id !== hover) setHover(id);
            return;
          }
          const v = viewRef.current;
          v.ox -= (e.clientX - drag.current.x) / v.scale;
          v.oy += (e.clientY - drag.current.y) / v.scale;
          drag.current = { x: e.clientX, y: e.clientY };
          redraw();
        }}
        onPointerLeave={() => setHover(null)}
        onPointerUp={(e) => {
          drag.current = null;
          const d = downAt.current;
          downAt.current = null;
          const moved = !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 4;
          if (box.current && moved) return finishBox();
          box.current = null;
          if (moved) return; // kaydırma, tık değil
          // tık: objeyi seçime ekle ya da seçimden çıkar (üst üste seçim)
          const l = pickAt(e.clientX, e.clientY);
          if (l) onSelect(selected.includes(l.id) ? selected.filter((i) => i !== l.id) : [...selected, l.id]);
          else redraw();
        }}
      />

      {selection.length > 0 && (
        <div className="cam-select-bar" role="region" aria-label="Seçili objeler">
          <div className="csb-info">
            <strong>
              {selection.length === 1 ? loopLabel(selection[0]) : `${selection.length} obje seçili`}
            </strong>
            <span>
              {selection.length > 1 && summary(selection)}
              {selection.some((l) => l.excluded) &&
                `${selection.length > 1 ? ' · ' : ''}${
                  selection.every((l) => l.excluded) ? 'kaldırıldı' : `${selection.filter((l) => l.excluded).length} kaldırıldı`
                }`}
            </span>
          </div>
          <div className="csb-actions">
            {selection.some((l) => !l.excluded) && (
              <button className="primary-btn" onClick={() => onExclude(selection.map((l) => l.id), true)}>
                Kaldır
              </button>
            )}
            {selection.some((l) => l.excluded) && (
              <button className="ghost-btn" onClick={() => onExclude(selection.map((l) => l.id), false)}>
                Geri ekle
              </button>
            )}
            <button className="ghost-btn" title="Aynı çaptaki delikleri ya da aynı boydaki konturları da seçer" onClick={selectSimilar}>
              Benzerlerini seç
            </button>
            <button className="ghost-btn" onClick={invert}>
              Ters çevir
            </button>
            <button className="ghost-btn" aria-label="Seçimi bırak" title="Seçimi bırak (Esc)" onClick={() => onSelect([])}>
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="viewer-toolbar">
        <div className="tool-buttons cam-pick-tools" role="group" aria-label="Seçim">
          <button className="ghost-btn" onClick={selectAll} title="Tümünü seç (⌘A / Ctrl+A)">
            Tümü
          </button>
          <button className="ghost-btn" onClick={() => selectRole('hole')}>
            Delikler
          </button>
          <button className="ghost-btn" onClick={() => selectRole('inner')}>
            İç konturlar
          </button>
          <button
            className="ghost-btn"
            aria-pressed={boxMode}
            title="Sürükleyerek kutu içindeki objeleri seçer. Shift basılıyken de çalışır."
            onClick={() => setBoxMode((b) => !b)}
          >
            Kutu ile seç
          </button>
        </div>
        <button className="ghost-btn" onClick={fit}>
          Sığdır
        </button>
      </div>

      <div className="sim-bar">
        <button
          className="primary-btn sim-play"
          onClick={() => {
            if (time >= total) setTime(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? 'Durdur' : time >= total ? 'Baştan oynat' : 'Oynat'}
        </button>
        <input
          type="range"
          aria-label="Simülasyon zamanı"
          min={0}
          max={total || 1}
          step={total / 2000 || 0.001}
          value={time}
          onChange={(e) => {
            setPlaying(false);
            setTime(+e.target.value);
          }}
        />
        <span className="sim-time">
          {fmtTime(time)} / {fmtTime(total)}
        </span>
        <span className="sim-z">Z {current.z.toFixed(2)}</span>
        <div className="sim-speed" role="group" aria-label="Simülasyon hızı">
          {SPEEDS.map((s) => (
            <button key={s} className="ghost-btn" aria-pressed={speed === s} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
