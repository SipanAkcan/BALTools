// occt-import-js (STEP/IGES okuyucu) dosyalarını public/occt altına kopyalar.
import { mkdirSync, copyFileSync } from 'node:fs';
const src = 'node_modules/occt-import-js/dist';
const dst = 'public/occt';
mkdirSync(dst, { recursive: true });
for (const f of ['occt-import-js.js', 'occt-import-js.wasm']) copyFileSync(`${src}/${f}`, `${dst}/${f}`);
