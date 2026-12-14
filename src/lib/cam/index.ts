// CAM akışı: DXF çizimi → kapalı konturlar → makine yerleşimi → takım yolu → SMC4 G-code.
import type { Drawing } from '../dxf';
import {
  boundsOfPts,
  chainDrawing,
  classify,
  computePlacement,
  transformLoop,
  transformPoint,
  type Bounds,
  type ClassifiedLoop,
  type Placement,
  type RotationChoice,
  type V,
  type ZeroCorner,
} from './geometry';
import { toGcode, type PostOptions } from './gcode';
import { generate, type CamJob, type CamResult, type CamSettings, type Issue } from './toolpath';

/** Hazır kesme hızları. Polikarbon değerleri ekibin daha önce kullandığı programdan (5 mm uç). */
export const SPEED_PRESETS = {
  pc: { label: 'Polikarbon', spindle: 14000, feed: 5500, plungeFeed: 2000 },
} as const;
export type SpeedMode = keyof typeof SPEED_PRESETS | 'manual';

export interface CamConfig extends CamJob {
  /** 'manual' dışında devir ve ilerlemeler ön ayardan gelir */
  speeds: SpeedMode;
  rotation: RotationChoice;
  corner: ZeroCorner;
  post: Omit<PostOptions, 'spindle' | 'safeZ'>;
}

export const DEFAULT_CONFIG: CamConfig = {
  speeds: 'pc',
  rotation: 'auto',
  corner: 'bl',
  settings: {
    thickness: 3,
    overcut: 0.2,
    toolDiameter: 5,
    spindle: 14000,
    feed: 5500,
    plungeFeed: 2000,
    safeZ: 25,
    approachZ: 3,
  },
  // Ekip tercihi: tüm yollar saat yönünde. Dış konturda bu eş yönlü (climb),
  // delik ve iç konturda zıt yönlü kesim demek.
  holes: { enabled: true, helixPitch: 1, climb: false },
  inner: { enabled: true, passes: 2, climb: false, rampAngle: 3, leadRadius: 1, tabs: 0, tabWidth: 6, tabHeight: 1 },
  outer: { enabled: true, passes: 2, climb: true, rampAngle: 3, leadRadius: 1, tabs: 4, tabWidth: 6, tabHeight: 1 },
  post: { dwellMs: 2000, coolant: false, arcFormat: 'ij', linearizeHelix: true, m30: false, lineEnding: 'crlf' },
};

/** Kesimde kullanılan gerçek ayarlar (ön ayar seçiliyse hızlar ondan gelir). */
export function effectiveSettings(cfg: CamConfig): CamSettings {
  if (cfg.speeds === 'manual') return cfg.settings;
  const p = SPEED_PRESETS[cfg.speeds] ?? SPEED_PRESETS.pc;
  return { ...cfg.settings, spindle: p.spindle, feed: p.feed, plungeFeed: p.plungeFeed };
}

export interface CamLoop extends ClassifiedLoop {
  /** Çizimdeki sırası; döndürme ve ayar değişse de aynı kalır */
  id: number;
  /** Kullanıcı bu objeyi kesimden çıkardı */
  excluded: boolean;
}

const f2 = (n: number) => n.toFixed(2);
export function loopLabel(l: ClassifiedLoop): string {
  if (l.role === 'hole' && l.circle) return `Ø${f2(l.circle.r * 2)} delik`;
  const b = boundsOfPts([l.poly]);
  const size = `${(b.maxX - b.minX).toFixed(1)} × ${(b.maxY - b.minY).toFixed(1)} mm`;
  return `${l.role === 'outer' ? 'Dış kontur' : 'İç kontur'} ${size}`;
}

export interface CamOutput {
  loops: CamLoop[];
  placement: Placement;
  /** Parçanın makinedeki sınırları (takım yolu hariç) */
  bounds: Bounds;
  result: CamResult;
  gcode: string;
  issues: Issue[];
}

export function runCam(drawing: Drawing, cfg: CamConfig, excluded: ReadonlySet<number> = new Set()): CamOutput {
  const { loops, openEnds } = chainDrawing(drawing);
  const placement = computePlacement(loops, cfg.rotation, cfg.corner);
  // iç/dış ayrımı tüm konturlarla yapılır; kaldırılan bir obje diğerlerinin rolünü değiştirmez
  const placed: CamLoop[] = classify(loops.map((l) => transformLoop(l, placement))).map((l, id) => ({
    ...l,
    id,
    excluded: excluded.has(id),
  }));
  const bounds = boundsOfPts(placed.map((l) => l.poly));
  const settings = effectiveSettings(cfg);
  const result = generate(
    placed.filter((l) => !l.excluded),
    { ...cfg, settings },
  );
  let issues: Issue[] = [...result.issues];
  const removed = placed.filter((l) => l.excluded);
  if (removed.length) {
    if (removed.some((l) => l.role === 'outer')) {
      issues = issues.filter((i) => i.code !== 'no-outer');
      if (!placed.some((l) => l.role === 'outer' && !l.excluded))
        issues.push({ level: 'info', text: 'Dış kontur kaldırıldı; parça plakadan ayrılmayacak.' });
    }
    issues.push({ level: 'info', text: `${removed.length} obje kaldırıldı, kesilmeyecek.` });
  }
  if (openEnds.length) {
    const ends: V[] = openEnds.map((p) => transformPoint(p, placement));
    issues.unshift({
      level: 'warn',
      at: ends[0],
      text: `${openEnds.length / 2} çizgi zinciri kapanmıyor ve yok sayıldı. Çizimde uçları birleşmeyen çizgiler var.`,
    });
  }
  const hasError = issues.some((i) => i.level === 'error');
  const gcode = hasError
    ? ''
    : toGcode(
        result.ops.flatMap((o) => o.moves),
        { ...cfg.post, spindle: settings.spindle, safeZ: settings.safeZ },
      );
  return { loops: placed, placement, bounds, result, gcode, issues };
}

export type { CamJob, CamResult, Issue } from './toolpath';
