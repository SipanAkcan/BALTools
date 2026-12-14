import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import CamPreview from '../components/CamPreview';
import { parseDxf, type Drawing } from '../lib/dxf';
import { DEFAULT_CONFIG, SPEED_PRESETS, runCam, type CamConfig } from '../lib/cam';
import { fileName83 } from '../lib/cam/gcode';
import type { ProfileOptions } from '../lib/cam/toolpath';

const STORE_KEY = 'baltools.cam.v2';
const OLD_KEY = 'baltools.cam.v1';

function loadConfig(): CamConfig {
  try {
    let raw = localStorage.getItem(STORE_KEY);
    let migrate = false;
    if (!raw) {
      raw = localStorage.getItem(OLD_KEY);
      migrate = !!raw;
    }
    if (!raw) return structuredClone(DEFAULT_CONFIG);
    const saved = JSON.parse(raw);
    if (migrate) {
      // v2: delik ve iç kontur varsayılanı saat yönü (zıt yönlü) oldu
      localStorage.removeItem(OLD_KEY);
      if (saved.holes) delete saved.holes.climb;
      if (saved.inner) delete saved.inner.climb;
    }
    const d = structuredClone(DEFAULT_CONFIG);
    return {
      ...d,
      ...saved,
      settings: { ...d.settings, ...saved.settings },
      holes: { ...d.holes, ...saved.holes },
      inner: { ...d.inner, ...saved.inner },
      outer: { ...d.outer, ...saved.outer },
      post: { ...d.post, ...saved.post },
    };
  } catch {
    return structuredClone(DEFAULT_CONFIG);
  }
}

// ---- küçük form parçaları

function Num(props: {
  label: string;
  unit?: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  disabled?: boolean;
}) {
  const [text, setText] = useState(String(props.value));
  useEffect(() => {
    if (parseFloat(text.replace(',', '.')) !== props.value) setText(String(props.value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.value]);
  return (
    <label className={`cnum ${props.disabled ? 'is-locked' : ''}`}>
      <span>{props.label}</span>
      <span className="cnum-box">
        <input
          disabled={props.disabled}
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseFloat(e.target.value.replace(',', '.'));
            if (Number.isFinite(v)) props.onChange(Math.min(props.max ?? Infinity, Math.max(props.min ?? -Infinity, v)));
          }}
          onBlur={() => setText(String(props.value))}
        />
        {props.unit && <em>{props.unit}</em>}
      </span>
    </label>
  );
}

function Choice<T extends string | number>(props: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="cchoice">
      <span>{props.label}</span>
      <div className="tool-buttons">
        {props.options.map(([v, l]) => (
          <button key={String(v)} className="ghost-btn" aria-pressed={props.value === v} onClick={() => props.onChange(v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="ctoggle">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange(e.target.checked)} />
      <span>
        {props.label}
        {props.hint && <small>{props.hint}</small>}
      </span>
    </label>
  );
}

function OpBlock(props: { title: string; count: string; enabled: boolean; onToggle: (v: boolean) => void; children: ReactNode }) {
  return (
    <div className={`op-block ${props.enabled ? '' : 'is-off'}`}>
      <label className="op-head">
        <input type="checkbox" checked={props.enabled} onChange={(e) => props.onToggle(e.target.checked)} />
        <strong>{props.title}</strong>
        <span>{props.count}</span>
      </label>
      {props.enabled && <div className="op-body">{props.children}</div>}
    </div>
  );
}

// ----

export default function Cam() {
  const [cfg, setCfg] = useState<CamConfig>(loadConfig);
  const [file, setFile] = useState<{ name: string; drawing: Drawing } | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'preview' | 'code'>('preview');
  const [over, setOver] = useState(false);
  /** Kesimden çıkarılan objeler (çizimdeki sıra numarası) */
  const [excluded, setExcluded] = useState<number[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => localStorage.setItem(STORE_KEY, JSON.stringify(cfg)), [cfg]);

  const deferred = useDeferredValue(cfg);
  const excludedSet = useMemo(() => new Set(excluded), [excluded]);
  const out = useMemo(() => {
    if (!file) return null;
    try {
      return runCam(file.drawing, deferred, excludedSet);
    } catch (e) {
      return { failed: (e as Error).message } as const;
    }
  }, [file, deferred, excludedSet]);

  const setExclusion = (ids: number[], exclude: boolean) =>
    setExcluded((cur) => (exclude ? [...new Set([...cur, ...ids])] : cur.filter((i) => !ids.includes(i))));

  const set = <K extends keyof CamConfig>(k: K, v: Partial<CamConfig[K]>) =>
    setCfg((c) => ({ ...c, [k]: typeof v === 'object' ? { ...(c[k] as object), ...v } : v }));
  const S = cfg.settings;
  const locked = cfg.speeds !== 'manual';
  const speeds = cfg.speeds === 'manual' ? S : SPEED_PRESETS[cfg.speeds];

  const open = async (f: File) => {
    setError('');
    const ext = f.name.split('.').pop()?.toLowerCase();
    if (ext !== 'dxf') {
      setError(
        ext === 'dwg'
          ? 'DWG açılamıyor. Çizimi CAD programınızdan DXF olarak dışa aktarın.'
          : 'CAM için DXF dosyası gerekiyor. Onshape, SolidWorks ya da Fusion\'da parçanın yüzünü DXF olarak dışa aktarın.',
      );
      return;
    }
    try {
      setFile({ name: f.name, drawing: parseDxf(await f.text()) });
      setExcluded([]);
      setSelected([]);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const ok = out && !('failed' in out) ? out : null;
  const counts = useMemo(() => {
    const l = ok?.loops ?? [];
    const c = (role: string) => {
      const all = l.filter((x) => x.role === role);
      const on = all.filter((x) => !x.excluded).length;
      return on === all.length ? `${all.length} adet` : `${on} / ${all.length} adet`;
    };
    return { holes: c('hole'), inner: c('inner'), outer: c('outer') };
  }, [ok]);

  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('');
  const copyTimer = useRef(0);
  // satır numaraları olmadan, indirilen dosyayla birebir aynı metni kopyalar
  const copyGcode = async (text: string) => {
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      // eski tarayıcılar ya da izin yoksa: gizli metin alanıyla kopyala
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
    }
    setCopied(ok ? 'ok' : 'fail');
    clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(''), ok ? 2000 : 6000);
  };

  const download = () => {
    if (!ok?.gcode || !file) return;
    const blob = new Blob([ok.gcode], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName83(file.name);
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const profileFields = (key: 'inner' | 'outer', o: ProfileOptions) => (
    <>
      <div className="cgrid">
        <Num label="Kaç turda" value={o.passes} min={1} max={20} step={1} onChange={(v) => set(key, { passes: Math.round(v) })} />
        <Num label="Rampa açısı" unit="°" value={o.rampAngle} min={0.5} max={45} onChange={(v) => set(key, { rampAngle: v })} />
        <Num label="Giriş yayı" unit="mm" value={o.leadRadius} min={0} max={10} onChange={(v) => set(key, { leadRadius: v })} />
      </div>
      <p className="cnote">
        Tur başına {(((S.thickness + S.overcut) / Math.max(1, o.passes)) || 0).toFixed(2)} mm iner.
      </p>
      <Choice
        label="Kesme yönü"
        value={o.climb ? 'climb' : 'conv'}
        options={
          key === 'outer'
            ? [
                ['climb', 'Saat yönü (climb)'],
                ['conv', 'Saat yönü tersi (zıt yönlü)'],
              ]
            : [
                ['conv', 'Saat yönü (zıt yönlü)'],
                ['climb', 'Saat yönü tersi (climb)'],
              ]
        }
        onChange={(v) => set(key, { climb: v === 'climb' })}
      />
      <div className="cgrid">
        <Num label="Tab sayısı" value={o.tabs} min={0} max={20} onChange={(v) => set(key, { tabs: Math.round(v) })} />
        <Num label="Tab genişliği" unit="mm" value={o.tabWidth} min={1} max={30} onChange={(v) => set(key, { tabWidth: v })} />
        <Num label="Tab yüksekliği" unit="mm" value={o.tabHeight} min={0.2} max={S.thickness} onChange={(v) => set(key, { tabHeight: v })} />
      </div>
    </>
  );

  return (
    <div className="page studio cam">
      <aside className="studio-side cam-side">
        <div>
          <h1>CAM</h1>
          <p className="side-note">DXF çiziminden SMC4 için G-code. Varsayılanlar ekibin makinesine göre ayarlı ve tarayıcıda saklanır.</p>
        </div>

        <section className="side-section">
          <h2>Dosya</h2>
          <button className="primary-btn" onClick={() => inputRef.current?.click()}>
            {file ? 'Başka DXF aç' : 'DXF aç'}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept=".dxf,.dwg"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) open(f);
              e.target.value = '';
            }}
          />
          {file && <p className="cnote">{file.name}</p>}
        </section>

        <section className="side-section">
          <h2>Malzeme ve takım</h2>
          <div className="cgrid">
            <Num label="Kalınlık" unit="mm" value={S.thickness} min={0.1} max={50} onChange={(v) => set('settings', { thickness: v })} />
            <Num label="Alttan taşma" unit="mm" value={S.overcut} min={0} max={3} onChange={(v) => set('settings', { overcut: v })} />
            <Num label="Uç çapı" unit="mm" value={S.toolDiameter} min={0.5} max={20} onChange={(v) => set('settings', { toolDiameter: v })} />
          </div>
          <Choice
            label="Kesme hızları"
            value={cfg.speeds}
            options={[
              ['pc', SPEED_PRESETS.pc.label],
              ['manual', 'Manuel'],
            ]}
            onChange={(v) =>
              setCfg((c) => {
                if (v === 'manual' && c.speeds !== 'manual') {
                  // manuele geçerken ön ayar değerlerinden başla
                  const p = SPEED_PRESETS[c.speeds];
                  return { ...c, speeds: v, settings: { ...c.settings, spindle: p.spindle, feed: p.feed, plungeFeed: p.plungeFeed } };
                }
                return { ...c, speeds: v };
              })
            }
          />
          <div className="cgrid">
            <Num label="Devir" unit="d/dk" value={speeds.spindle} disabled={locked} min={1000} max={30000} onChange={(v) => set('settings', { spindle: v })} />
            <Num label="İlerleme" unit="mm/dk" value={speeds.feed} disabled={locked} min={50} max={20000} onChange={(v) => set('settings', { feed: v })} />
            <Num label="Dalma hızı" unit="mm/dk" value={speeds.plungeFeed} disabled={locked} min={20} max={5000} onChange={(v) => set('settings', { plungeFeed: v })} />
          </div>
          {locked && <p className="cnote">5 mm uçla polikarbon için ekibin önceki programındaki hızlar. Değiştirmek için Manuel'i seçin.</p>}
          <p className="cnote">Z sıfırı malzemenin üstü. Son kesim derinliği Z{-(S.thickness + S.overcut)}.</p>
        </section>

        <section className="side-section">
          <h2>Yerleşim</h2>
          <Choice
            label="Döndürme"
            value={String(cfg.rotation)}
            options={[
              ['auto', 'Uzun kenar Y'],
              ['0', '0°'],
              ['90', '90°'],
              ['180', '180°'],
              ['270', '270°'],
            ]}
            onChange={(v) => setCfg((c) => ({ ...c, rotation: v === 'auto' ? 'auto' : (Number(v) as 0) }))}
          />
          <Choice
            label="Sıfır köşesi"
            value={cfg.corner}
            options={[
              ['bl', 'Sol alt'],
              ['br', 'Sağ alt'],
            ]}
            onChange={(v) => setCfg((c) => ({ ...c, corner: v }))}
          />
          {ok && (
            <p className="cnote">
              Parça {(ok.bounds.maxX - ok.bounds.minX).toFixed(1)} × {(ok.bounds.maxY - ok.bounds.minY).toFixed(1)} mm (X × Y)
            </p>
          )}
        </section>

        <section className="side-section">
          <h2>İşlemler</h2>
          <p className="cnote" style={{ marginTop: 0 }}>
            Sırası: delikler, iç konturlar, en son dış kontur. Kesilmeyecek objeleri önizlemede tıklayarak (art arda tıklama seçime ekler) ya da "Kutu ile seç" ile seçip toplu kaldırın.
          </p>
          {excluded.length > 0 && (
            <div className="excluded-row">
              <span>{excluded.length} obje kaldırıldı</span>
              <button className="ghost-btn" onClick={() => setExcluded([])}>
                Hepsini geri ekle
              </button>
            </div>
          )}
          <OpBlock
            title="Delikler"
            count={counts.holes}
            enabled={cfg.holes.enabled}
            onToggle={(v) => set('holes', { enabled: v })}
          >
            <p className="cnote">Uç çapındaki delikler dalarak delinir, daha büyükleri spiral hareketle oyulur.</p>
            <div className="cgrid">
              <Num label="Spiral adımı" unit="mm/tur" value={cfg.holes.helixPitch} min={0.1} max={5} onChange={(v) => set('holes', { helixPitch: v })} />
            </div>
            <Choice
              label="Spiral dönüş yönü"
              value={cfg.holes.climb ? 'ccw' : 'cw'}
              options={[
                ['cw', 'Saat yönü (zıt yönlü)'],
                ['ccw', 'Saat yönü tersi (climb)'],
              ]}
              onChange={(v) => set('holes', { climb: v === 'ccw' })}
            />
          </OpBlock>
          <OpBlock
            title="İç konturlar"
            count={counts.inner}
            enabled={cfg.inner.enabled}
            onToggle={(v) => set('inner', { enabled: v })}
          >
            {profileFields('inner', cfg.inner)}
          </OpBlock>
          <OpBlock
            title="Dış kontur"
            count={counts.outer}
            enabled={cfg.outer.enabled}
            onToggle={(v) => set('outer', { enabled: v })}
          >
            {profileFields('outer', cfg.outer)}
          </OpBlock>
        </section>

        <section className="side-section">
          <h2>Makine</h2>
          <div className="cgrid">
            <Num label="Güvenli Z" unit="mm" value={S.safeZ} min={1} max={100} onChange={(v) => set('settings', { safeZ: v })} />
            <Num label="Yaklaşma Z" unit="mm" value={S.approachZ} min={0.5} max={50} onChange={(v) => set('settings', { approachZ: v })} />
            <Num label="Motor bekleme" unit="ms" value={cfg.post.dwellMs} min={0} max={20000} onChange={(v) => set('post', { dwellMs: Math.round(v) })} />
          </div>
          <Choice
            label="Yay biçimi"
            value={cfg.post.arcFormat}
            options={[
              ['ij', 'I / J'],
              ['r', 'R'],
            ]}
            onChange={(v) => set('post', { arcFormat: v })}
          />
          <Toggle label="Soğutma (M08 / M09)" checked={cfg.post.coolant} onChange={(v) => set('post', { coolant: v })} />
          <Toggle
            label="Spiral inişleri düz parçalara böl"
            hint="SMC4 kılavuzu helisel yayı tanımlamıyor; açık bırakın."
            checked={cfg.post.linearizeHelix}
            onChange={(v) => set('post', { linearizeHelix: v })}
          />
          <Toggle
            label="Sona M30 yaz"
            hint="Kılavuzda yok. Yalnızca makinenizde denediyseniz açın."
            checked={cfg.post.m30}
            onChange={(v) => set('post', { m30: v })}
          />
          <button className="ghost-btn" style={{ marginTop: 10 }} onClick={() => setCfg(structuredClone(DEFAULT_CONFIG))}>
            Varsayılanlara dön
          </button>
        </section>

        <p className="side-note studio-credit">
          Powered by <strong>BALTA10213</strong>
        </p>
      </aside>

      <section
        className={`studio-stage cam-stage ${over ? 'is-over' : ''}`}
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
          const f = e.dataTransfer.files[0];
          if (f) open(f);
        }}
      >
        {!file && (
          <div className="dropzone">
            <div>
              <h2>DXF dosyasını buraya sürükleyin</h2>
              <p>Parçanın üstten görünüşü, 1:1 ölçekte. Kapalı dış kontur ve delikler otomatik bulunur.</p>
              {error && <p className="cam-error">{error}</p>}
              <button className="primary-btn" onClick={() => inputRef.current?.click()}>
                DXF seç
              </button>
            </div>
          </div>
        )}

        {file && out && 'failed' in out && (
          <div className="status-box is-error">
            <p>{out.failed}</p>
          </div>
        )}

        {ok && (
          <div className="cam-work">
            <div className="cam-tabs" role="tablist">
              <button role="tab" aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>
                Takım yolu
              </button>
              <button role="tab" aria-selected={tab === 'code'} onClick={() => setTab('code')}>
                G-code
              </button>
            </div>

            <div className="cam-view">
              {tab === 'preview' ? (
                <CamPreview
                  out={ok}
                  toolDiameter={S.toolDiameter}
                  safeZ={S.safeZ}
                  selected={selected}
                  onSelect={setSelected}
                  onExclude={setExclusion}
                />
              ) : (
                <>
                  <pre className="gcode-view">
                    {ok.gcode
                      .split(/\r?\n/)
                      .map((l, i) => `${String(i + 1).padStart(5, ' ')}  ${l}`)
                      .join('\n')}
                  </pre>
                  <div className="gcode-actions">
                    <button className="primary-btn" disabled={!ok.gcode} onClick={() => copyGcode(ok.gcode)}>
                      {copied === 'ok' ? 'Kopyalandı' : 'Tüm kodu kopyala'}
                    </button>
                    {copied === 'fail' && <span role="alert">Kopyalanamadı. Kodu seçip ⌘C / Ctrl+C ile kopyalayın.</span>}
                  </div>
                </>
              )}
            </div>

            <aside className="cam-report">
              {ok.issues.length > 0 && (
                <ul className="issues">
                  {ok.issues.map((i, k) => (
                    <li key={k} className={`issue-${i.level}`}>
                      {i.text}
                    </li>
                  ))}
                </ul>
              )}
              <div className="cam-summary">
                <dl className="readout">
                  <div>
                    <dt>Tahmini süre</dt>
                    <dd>{Math.max(1, Math.round(ok.result.stats.minutes))} dk</dd>
                  </div>
                  <div>
                    <dt>Kesim yolu</dt>
                    <dd>{(ok.result.stats.cutLength / 1000).toFixed(2)} m</dd>
                  </div>
                  <div>
                    <dt>Satır</dt>
                    <dd>{ok.gcode ? ok.gcode.split(/\r?\n/).length - 1 : 0}</dd>
                  </div>
                </dl>
                <button className="primary-btn" disabled={!ok.gcode} onClick={download}>
                  {ok.gcode ? `${fileName83(file!.name)} indir` : 'G-code üretilemedi'}
                </button>
              </div>
              <div className="hazard-note cam-checklist">
                <p>Kesmeden önce</p>
                <ul>
                  <li>X/Y sıfırını parçanın {cfg.corner === 'bl' ? 'sol alt' : 'sağ alt'} köşesine, Z sıfırını malzemenin üstüne alın.</li>
                  <li>İlk denemede Z sıfırını malzemenin 30 mm üstüne alıp programı havada çalıştırın.</li>
                  <li>Simülasyonda takımın parçaya girmediğini kontrol edin.</li>
                </ul>
              </div>
            </aside>
          </div>
        )}
      </section>
    </div>
  );
}
