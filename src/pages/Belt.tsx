import { useMemo, useState } from 'react';
import BeltAnimation from '../components/BeltAnimation';
import NumberField from '../components/NumberField';
import {
  beltLength,
  centerForBelt,
  minCenterDistance,
  MIN_TEETH_IN_MESH,
  nearestBelts,
  outerDiameter,
  pitchDiameter,
  PITCH,
  wrapInfo,
} from '../lib/htd5';

type Mode = 'center' | 'belt';

const fmt = (n: number, d = 2) => n.toFixed(d);
const inch = (mm: number) => (mm / 25.4).toFixed(3);

export default function Belt() {
  const [mode, setMode] = useState<Mode>('center');
  const [z1, setZ1] = useState(18);
  const [z2, setZ2] = useState(36);
  const [center, setCenter] = useState(120);
  const [beltMm, setBeltMm] = useState(400);
  const beltTeeth = beltMm / PITCH;
  const beltIsWhole = Math.abs(beltTeeth - Math.round(beltTeeth)) < 1e-6;
  const [clearance, setClearance] = useState(0);

  const minC = minCenterDistance(z1, z2);
  const validTeeth = z1 >= 10 && z2 >= 10 && z1 <= 150 && z2 <= 150;

  const calc = useMemo(() => {
    if (!validTeeth) return null;
    if (mode === 'center') {
      if (!(center >= minC)) return null;
      const L = beltLength(z1, z2, center);
      return { C: center, L, teeth: L / PITCH, options: nearestBelts(z1, z2, center) };
    }
    if (!beltIsWhole) return null;
    const C = centerForBelt(z1, z2, beltTeeth);
    if (C == null) return null;
    return { C, L: beltTeeth * PITCH, teeth: beltTeeth, options: [] };
  }, [mode, z1, z2, center, beltTeeth, beltIsWhole, minC, validTeeth]);

  const wrap = calc ? wrapInfo(z1, z2, calc.C) : null;
  const ratio = z2 / z1;
  const exactFit = calc ? Math.abs(calc.teeth - Math.round(calc.teeth)) < 1e-6 : false;

  const useBelt = (teeth: number) => {
    setBeltMm(teeth * PITCH);
    setMode('belt');
  };

  let error = '';
  if (!validTeeth) error = 'Kasnak diş sayısı 10 ile 150 arasında olmalı.';
  else if (mode === 'center' && !(center >= minC))
    error = `Bu kasnaklar için merkez mesafesi en az ${fmt(minC)} mm olmalı, yoksa kasnaklar birbirine değer.`;
  else if (mode === 'belt' && !beltIsWhole)
    error = `HTD5 kayış uzunluğu 5 mm'nin katı olmalı. ${beltMm} mm yerine ${Math.floor(beltTeeth) * PITCH} ya da ${Math.ceil(beltTeeth) * PITCH} mm girin.`;
  else if (mode === 'belt' && !calc)
    error = `${beltMm} mm kayış bu kasnaklar için çok kısa. Daha uzun bir kayış girin.`;

  return (
    <div className="page belt-page">
      <header className="page-head">
        <h1>Kayış hesabı</h1>
        <p className="lede">
          HTD5 kasnaklar için merkez mesafesinden kayış boyunu ya da kayıştan merkez mesafesini bulun.
        </p>
      </header>

      <div className="belt-layout">
        <section className="panel belt-inputs" aria-label="Girdiler">
          <div className="segmented" role="tablist" aria-label="Hesap yönü">
            <button role="tab" aria-selected={mode === 'center'} onClick={() => setMode('center')}>
              Merkezden kayışa
            </button>
            <button role="tab" aria-selected={mode === 'belt'} onClick={() => setMode('belt')}>
              Kayıştan merkeze
            </button>
          </div>

          <div className="field-row">
            <NumberField label="Kasnak 1" unit="diş" value={z1} onChange={setZ1} min={10} max={150} step={1} />
            <NumberField label="Kasnak 2" unit="diş" value={z2} onChange={setZ2} min={10} max={150} step={1} />
          </div>

          {mode === 'center' ? (
            <NumberField
              label="Merkez mesafesi"
              unit="mm"
              value={center}
              onChange={setCenter}
              min={0}
              step={0.5}
              decimals={3}
              hint={`≈ ${inch(center || 0)} in`}
            />
          ) : (
            <NumberField
              label="Kayış uzunluğu"
              unit="mm"
              value={beltMm}
              onChange={setBeltMm}
              min={100}
              max={3000}
              step={5}
              hint={beltIsWhole ? `${beltTeeth} diş` : '5 mm\'nin katı olmalı'}
            />
          )}

          <NumberField
            label="Gerginlik payı"
            unit="mm"
            value={clearance}
            onChange={setClearance}
            min={-2}
            max={2}
            step={0.05}
            decimals={3}
            hint="Tasarımda merkez mesafesine eklenir. Bilmiyorsanız 0 bırakın."
          />

          <dl className="specs">
            <div>
              <dt>Hatve çapları</dt>
              <dd>
                {fmt(pitchDiameter(z1))} / {fmt(pitchDiameter(z2))} mm
              </dd>
            </div>
            <div>
              <dt>Dış çaplar</dt>
              <dd>
                {fmt(outerDiameter(z1))} / {fmt(outerDiameter(z2))} mm
              </dd>
            </div>
            <div>
              <dt>Oran</dt>
              <dd>
                {ratio >= 1 ? `1 : ${fmt(ratio, 3)}` : `${fmt(1 / ratio, 3)} : 1`}
              </dd>
            </div>
          </dl>
        </section>

        <section className="belt-stage" aria-live="polite">
          {calc && !error ? (
            <>
              <BeltAnimation z1={z1} z2={z2} center={calc.C} exactFit={exactFit} />
              <div className="result-strip">
                {mode === 'center' ? (
                  <div className="result-main">
                    <span className="result-label">Gereken kayış</span>
                    <span className="result-value">
                      {fmt(calc.L)} <small>mm</small>
                    </span>
                    <span className="result-sub">{fmt(calc.teeth, 2)} diş</span>
                  </div>
                ) : (
                  <div className="result-main">
                    <span className="result-label">Merkez mesafesi</span>
                    <span className="result-value">
                      {fmt(calc.C + clearance, 3)} <small>mm</small>
                    </span>
                    <span className="result-sub">
                      ≈ {inch(calc.C + clearance)} in
                      {clearance !== 0 && ` · paysız ${fmt(calc.C, 3)} mm`}
                    </span>
                  </div>
                )}

                {wrap && (
                  <div className={`result-side ${wrap.teethInMesh < MIN_TEETH_IN_MESH ? 'is-warn' : ''}`}>
                    <span className="result-label">Küçük kasnakta temas</span>
                    <span className="result-value">
                      {fmt(wrap.teethInMesh, 1)} <small>diş</small>
                    </span>
                    <span className="result-sub">
                      {wrap.teethInMesh < MIN_TEETH_IN_MESH
                        ? `${MIN_TEETH_IN_MESH} dişin altında, kayış atlayabilir.`
                        : `Sarım açısı ${fmt(wrap.smallWrapDeg, 1)}°`}
                    </span>
                  </div>
                )}
              </div>

              {mode === 'center' && (
                <div className="belt-options">
                  <h2>Kullanabileceğiniz kayışlar</h2>
                  <p className="muted">
                    Kayışlar tam diş sayısıyla satılır. Seçtiğiniz kayış için merkez mesafesini bu değere ayarlayın.
                  </p>
                  <table>
                    <thead>
                      <tr>
                        <th>Kayış</th>
                        <th>Diş</th>
                        <th>Merkez mesafesi</th>
                        <th>Fark</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {calc.options.map((o) => (
                        <tr key={o.teeth}>
                          <td className="strong">{o.length} mm</td>
                          <td>{o.teeth} diş</td>
                          <td className="strong">{fmt(o.center + clearance, 3)} mm</td>
                          <td className={o.delta < 0 ? 'neg' : 'pos'}>
                            {o.delta >= 0 ? '+' : ''}
                            {fmt(o.delta, 2)} mm
                          </td>
                          <td>
                            <button className="ghost-btn" onClick={() => useBelt(o.teeth)}>
                              Kullan
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            <div className="empty-state">
              <p>{error}</p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
