import { useEffect, useId, useState } from 'react';

interface Props {
  label: string;
  unit?: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  hint?: string;
}

/** Artı/eksi düğmeli sayı alanı. Yazarken ara değerleri bozmaz, geçerli sayıyı yukarı iletir. */
export default function NumberField({ label, unit, value, onChange, min, max, step = 1, decimals = 0, hint }: Props) {
  const id = useId();
  const [text, setText] = useState(String(value));

  useEffect(() => {
    if (parseFloat(text.replace(',', '.')) !== value) setText(String(+value.toFixed(Math.max(decimals, 0))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const clamp = (v: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
  const bump = (dir: number) => {
    const next = clamp(+(value + dir * step).toFixed(6));
    onChange(next);
    setText(String(next));
  };

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="field-input">
        <button type="button" aria-label={`${label} azalt`} onClick={() => bump(-1)}>
          −
        </button>
        <input
          id={id}
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseFloat(e.target.value.replace(',', '.'));
            if (Number.isFinite(v)) onChange(decimals === 0 ? Math.round(v) : v);
          }}
          onBlur={() => setText(String(value))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              bump(1);
            } else if (e.key === 'ArrowDown') {
              e.preventDefault();
              bump(-1);
            }
          }}
        />
        {unit && <span className="unit">{unit}</span>}
        <button type="button" aria-label={`${label} artır`} onClick={() => bump(1)}>
          +
        </button>
      </div>
      {hint && <p className="field-hint">{hint}</p>}
    </div>
  );
}
