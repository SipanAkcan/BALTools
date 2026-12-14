import { useCallback, useRef, useState } from 'react';
import type * as THREE from 'three';
import Viewer3D, { type Measure3D, type Mode3D } from '../components/Viewer3D';
import Viewer2D, { type Measure2D, type Mode2D } from '../components/Viewer2D';
import { arcSweep, holeSummary, parseDxf, segLength, type Drawing, type Shape } from '../lib/dxf';
import { loadCad, loadStl } from '../lib/loaders';

type Kind = '3d' | '2d';

interface LoadedFile {
  id: number;
  name: string;
  ext: string;
  status: 'loading' | 'ready' | 'error';
  error?: string;
  kind?: Kind;
  geometries?: THREE.BufferGeometry[];
  drawing?: Drawing;
}

const ACCEPT = '.stl,.step,.stp,.iges,.igs,.dxf,.dwg';
const f2 = (n: number) => n.toFixed(2);

let nextId = 1;

async function readFile(file: File): Promise<Partial<LoadedFile>> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  switch (ext) {
    case 'stl':
      return { kind: '3d', geometries: loadStl(await file.arrayBuffer()) };
    case 'step':
    case 'stp':
      return { kind: '3d', geometries: await loadCad(await file.arrayBuffer(), 'step') };
    case 'iges':
    case 'igs':
      return { kind: '3d', geometries: await loadCad(await file.arrayBuffer(), 'iges') };
    case 'dxf':
      return { kind: '2d', drawing: parseDxf(await file.text()) };
    case 'dwg':
      throw new Error(
        'DWG, Autodesk\'un kapalı formatı ve tarayıcıda güvenilir şekilde açılamıyor. Çizimi CAD programınızdan DXF olarak dışa aktarıp onu yükleyin.',
      );
    default:
      throw new Error(`.${ext} dosyaları desteklenmiyor. STL, STEP, IGES ya da DXF yükleyin.`);
  }
}

function shapeInfo(s: Shape): { title: string; rows: [string, string][] } {
  const g = s.segs[0];
  if (s.type === 'CIRCLE' && g.kind === 'circle')
    return {
      title: `Daire Ø${f2(g.r * 2)}`,
      rows: [
        ['Çap', `${f2(g.r * 2)} mm`],
        ['Yarıçap', `${f2(g.r)} mm`],
        ['Merkez', `${f2(g.c.x)}, ${f2(g.c.y)}`],
      ],
    };
  if (s.type === 'ARC' && g.kind === 'arc')
    return {
      title: `Yay R${f2(g.r)}`,
      rows: [
        ['Yarıçap', `${f2(g.r)} mm`],
        ['Açı', `${f2((arcSweep(g.a0, g.a1) * 180) / Math.PI)}°`],
        ['Yay boyu', `${f2(segLength(g))} mm`],
        ['Merkez', `${f2(g.c.x)}, ${f2(g.c.y)}`],
      ],
    };
  if (s.type === 'LINE' && g.kind === 'line')
    return {
      title: `Çizgi ${f2(segLength(g))}`,
      rows: [
        ['Uzunluk', `${f2(segLength(g))} mm`],
        ['Açı', `${f2((Math.atan2(g.b.y - g.a.y, g.b.x - g.a.x) * 180) / Math.PI)}°`],
        ['Başlangıç', `${f2(g.a.x)}, ${f2(g.a.y)}`],
        ['Bitiş', `${f2(g.b.x)}, ${f2(g.b.y)}`],
      ],
    };
  const total = s.segs.reduce((t, x) => t + segLength(x), 0);
  const names: Record<string, string> = { POLYLINE: 'Çoklu çizgi', SPLINE: 'Eğri (spline)', ELLIPSE: 'Elips' };
  return {
    title: names[s.type] ?? s.type,
    rows: [
      ['Toplam uzunluk', `${f2(total)} mm`],
      ['Kapalı', s.closed ? 'Evet' : 'Hayır'],
      ['Parça sayısı', String(s.segs.length)],
    ],
  };
}

export default function Studio() {
  const [files, setFiles] = useState<LoadedFile[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [mode3, setMode3] = useState<Mode3D>('orbit');
  const [mode2, setMode2] = useState<Mode2D>('select');
  const [measures3, setMeasures3] = useState<Record<number, Measure3D[]>>({});
  const [measures2, setMeasures2] = useState<Record<number, Measure2D[]>>({});
  const [size3, setSize3] = useState<THREE.Vector3 | null>(null);
  const [selected, setSelected] = useState<Shape | null>(null);
  const [view, setView] = useState<{ name: 'iso' | 'top' | 'front' | 'right'; nonce: number }>({ name: 'iso', nonce: 0 });
  const [fit2, setFit2] = useState(0);
  const [stlUnits, setStlUnits] = useState<Record<number, number>>({});

  const active = files.find((f) => f.id === activeId) ?? null;

  const addFiles = useCallback(async (list: FileList | File[]) => {
    for (const file of Array.from(list)) {
      const id = nextId++;
      const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
      setFiles((fs) => [...fs, { id, name: file.name, ext, status: 'loading' }]);
      setActiveId(id);
      setSelected(null);
      try {
        const data = await readFile(file);
        setFiles((fs) => fs.map((f) => (f.id === id ? { ...f, ...data, status: 'ready' } : f)));
      } catch (err) {
        setFiles((fs) =>
          fs.map((f) => (f.id === id ? { ...f, status: 'error', error: (err as Error).message } : f)),
        );
      }
    }
  }, []);

  const removeMeasure = (kind: Kind, mid: number) => {
    if (!active) return;
    if (kind === '3d') setMeasures3((m) => ({ ...m, [active.id]: (m[active.id] ?? []).filter((x) => x.id !== mid) }));
    else setMeasures2((m) => ({ ...m, [active.id]: (m[active.id] ?? []).filter((x) => x.id !== mid) }));
  };

  const m3 = active ? measures3[active.id] ?? [] : [];
  const unitScale = active ? stlUnits[active.id] ?? 1 : 1;
  const setUnit = (k: number) => {
    if (!active) return;
    setStlUnits((u) => ({ ...u, [active.id]: k }));
    setMeasures3((m) => ({ ...m, [active.id]: [] }));
  };
  const m2 = active ? measures2[active.id] ?? [] : [];
  const drawing = active?.drawing;
  const holes = drawing ? holeSummary(drawing.shapes) : [];
  const info = selected ? shapeInfo(selected) : null;

  return (
    <div className="page studio">
      <aside className="studio-side">
        <div>
          <h1>Stüdyo</h1>
          <p className="side-note">STL, STEP, IGES ve DXF. Dosyalar bilgisayarınızda açılır, hiçbir yere yüklenmez.</p>
        </div>

        <button className="primary-btn" onClick={() => inputRef.current?.click()}>
          Dosya aç
        </button>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files) addFiles(e.target.files);
            e.target.value = '';
          }}
        />

        {files.length > 0 && (
          <section className="side-section">
            <h2>Dosyalar</h2>
            <ul className="file-list">
              {files.map((f) => (
                <li key={f.id}>
                  <button
                    aria-current={f.id === activeId}
                    onClick={() => {
                      setActiveId(f.id);
                      setSelected(null);
                    }}
                  >
                    <span className="name">{f.name}</span>
                    <span className="ext">
                      {f.status === 'loading' ? 'açılıyor' : f.status === 'error' ? 'hata' : f.ext.toUpperCase()}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {active?.status === 'ready' && active.kind === '3d' && (
          <>
            <section className="side-section">
              <h2>Ölçüm</h2>
              <div className="tool-buttons">
                {(
                  [
                    ['orbit', 'Döndür'],
                    ['distance', 'Mesafe'],
                    ['diameter', 'Delik çapı'],
                  ] as const
                ).map(([k, label]) => (
                  <button key={k} className="ghost-btn" aria-pressed={mode3 === k} onClick={() => setMode3(k)}>
                    {label}
                  </button>
                ))}
              </div>
              {mode3 === 'diameter' && (
                <p className="side-note" style={{ marginTop: 8 }}>
                  Deliğin kenarındaki üç noktaya tıklayın; o üç noktadan geçen çemberin çapı hesaplanır.
                </p>
              )}
            </section>

            {size3 && (
              <section className="side-section">
                <h2>Boyutlar</h2>
                <dl className="readout">
                  <div>
                    <dt>X</dt>
                    <dd>{f2(size3.x)} mm</dd>
                  </div>
                  <div>
                    <dt>Y</dt>
                    <dd>{f2(size3.y)} mm</dd>
                  </div>
                  <div>
                    <dt>Z</dt>
                    <dd>{f2(size3.z)} mm</dd>
                  </div>
                </dl>
                {active.ext === 'stl' && (
                  <>
                    <p className="side-note" style={{ margin: '12px 0 8px' }}>
                      STL dosyasında birim bilgisi yoktur. Ölçüler yanlış görünüyorsa dosyanın birimini seçin.
                    </p>
                    <div className="tool-buttons">
                      {(
                        [
                          [1, 'mm'],
                          [10, 'cm'],
                          [25.4, 'inç'],
                          [1000, 'm'],
                        ] as const
                      ).map(([k, label]) => (
                        <button key={label} className="ghost-btn" aria-pressed={unitScale === k} onClick={() => setUnit(k)}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </section>
            )}

            {m3.length > 0 && (
              <section className="side-section">
                <h2>Ölçümler</h2>
                <ul className="measure-list">
                  {m3.map((m) => (
                    <li key={m.id}>
                      <span>
                        <strong>
                          {m.kind === 'diameter' ? 'Ø ' : ''}
                          {f2(m.value)} mm
                        </strong>
                        <small>
                          {m.kind === 'distance'
                            ? `ΔX ${f2(m.extra.x)}  ΔY ${f2(m.extra.y)}  ΔZ ${f2(m.extra.z)}`
                            : `R ${f2(m.value / 2)}`}
                        </small>
                      </span>
                      <button aria-label="Ölçümü sil" onClick={() => removeMeasure('3d', m.id)}>
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        {active?.status === 'ready' && active.kind === '2d' && drawing && (
          <>
            <section className="side-section">
              <h2>Ölçüm</h2>
              <div className="tool-buttons">
                <button className="ghost-btn" aria-pressed={mode2 === 'select'} onClick={() => setMode2('select')}>
                  Seç
                </button>
                <button className="ghost-btn" aria-pressed={mode2 === 'distance'} onClick={() => setMode2('distance')}>
                  Mesafe
                </button>
              </div>
            </section>

            {info && (
              <section className="side-section">
                <h2>{info.title}</h2>
                <dl className="readout">
                  {info.rows.map(([k, v]) => (
                    <div key={k}>
                      <dt>{k}</dt>
                      <dd>{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            )}

            <section className="side-section">
              <h2>Parça</h2>
              <dl className="readout">
                <div>
                  <dt>Genişlik</dt>
                  <dd>{f2(drawing.bounds.maxX - drawing.bounds.minX)} mm</dd>
                </div>
                <div>
                  <dt>Yükseklik</dt>
                  <dd>{f2(drawing.bounds.maxY - drawing.bounds.minY)} mm</dd>
                </div>
                {holes.map((h) => (
                  <div key={h.d}>
                    <dt>Delik Ø{f2(h.d)}</dt>
                    <dd>{h.n} adet</dd>
                  </div>
                ))}
              </dl>
              <p className="side-note" style={{ marginTop: 8 }}>
                {drawing.unitNote}
              </p>
            </section>

            {m2.length > 0 && (
              <section className="side-section">
                <h2>Ölçümler</h2>
                <ul className="measure-list">
                  {m2.map((m) => (
                    <li key={m.id}>
                      <span>
                        <strong>{f2(Math.hypot(m.b.x - m.a.x, m.b.y - m.a.y))} mm</strong>
                        <small>
                          ΔX {f2(Math.abs(m.b.x - m.a.x))}  ΔY {f2(Math.abs(m.b.y - m.a.y))}
                        </small>
                      </span>
                      <button aria-label="Ölçümü sil" onClick={() => removeMeasure('2d', m.id)}>
                        ×
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        <p className="side-note studio-credit">
          Powered by <strong>BALTA10213</strong>
        </p>
      </aside>

      <section
        className={`studio-stage ${over ? 'is-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false);
        }}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
        }}
      >
        {!active && (
          <div className="dropzone">
            <div>
              <h2>Dosyayı buraya sürükleyin</h2>
              <p>STL, STEP, IGES ya da DXF. DWG için çizimi önce DXF olarak dışa aktarın.</p>
              <button className="primary-btn" onClick={() => inputRef.current?.click()}>
                Dosya seç
              </button>
            </div>
          </div>
        )}

        {active?.status === 'loading' && (
          <div className="status-box">
            <div>
              <div className="spinner" />
              <p>
                {active.name} açılıyor…
                {(active.ext === 'step' || active.ext === 'stp') && (
                  <>
                    <br />
                    İlk STEP dosyasında okuyucu indirildiği için biraz sürebilir.
                  </>
                )}
              </p>
            </div>
          </div>
        )}

        {active?.status === 'error' && (
          <div className="status-box is-error">
            <p>{active.error}</p>
          </div>
        )}

        {active?.status === 'ready' && active.kind === '3d' && active.geometries && (
          <>
            <Viewer3D
              key={active.id}
              geometries={active.geometries}
              mode={mode3}
              measures={m3}
              onMeasure={(m) =>
                setMeasures3((all) => ({ ...all, [active.id]: [...(all[active.id] ?? []), { ...m, id: Date.now() }] }))
              }
              onSize={setSize3}
              view={view}
              scale={unitScale}
            />
            <div className="viewer-toolbar">
              {(
                [
                  ['iso', 'İzometrik'],
                  ['top', 'Üst'],
                  ['front', 'Ön'],
                  ['right', 'Sağ'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} className="ghost-btn" onClick={() => setView({ name: k, nonce: Date.now() })}>
                  {label}
                </button>
              ))}
            </div>
          </>
        )}

        {active?.status === 'ready' && active.kind === '2d' && drawing && (
          <>
            <Viewer2D
              key={active.id}
              drawing={drawing}
              mode={mode2}
              measures={m2}
              onMeasure={(m) =>
                setMeasures2((all) => ({ ...all, [active.id]: [...(all[active.id] ?? []), { ...m, id: Date.now() }] }))
              }
              selected={selected}
              onSelect={setSelected}
              fitNonce={fit2}
            />
            <div className="viewer-toolbar">
              <button className="ghost-btn" onClick={() => setFit2(Date.now())}>
                Sığdır
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
