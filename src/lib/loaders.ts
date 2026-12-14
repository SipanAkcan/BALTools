import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

/** STL'yi tek bir geometriye çevirir (birim yok sayılır, mm kabul edilir). */
export function loadStl(buffer: ArrayBuffer): THREE.BufferGeometry[] {
  const geo = new STLLoader().parse(buffer);
  geo.computeVertexNormals();
  return [geo];
}

declare global {
  interface Window {
    occtimportjs?: (opts: { locateFile: (f: string) => string }) => Promise<any>;
  }
}

let occtPromise: Promise<any> | null = null;

/** OpenCascade'i (yaklaşık 10 MB) ilk STEP dosyasında bir kez yükler. */
function getOcct(): Promise<any> {
  if (occtPromise) return occtPromise;
  occtPromise = new Promise<void>((resolve, reject) => {
    if (window.occtimportjs) return resolve();
    const s = document.createElement('script');
    s.src = '/occt/occt-import-js.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('STEP okuyucu yüklenemedi. İnternet bağlantınızı kontrol edin.'));
    document.head.appendChild(s);
  }).then(() => window.occtimportjs!({ locateFile: (f) => `/occt/${f}` }));
  occtPromise.catch(() => (occtPromise = null));
  return occtPromise;
}

/** STEP / IGES dosyasını üçgen ağlara çevirir. Birim mm'ye dönüştürülür. */
export async function loadCad(buffer: ArrayBuffer, ext: 'step' | 'iges'): Promise<THREE.BufferGeometry[]> {
  const occt = await getOcct();
  const bytes = new Uint8Array(buffer);
  const params = {
    linearUnit: 'millimeter',
    linearDeflectionType: 'bounding_box_ratio',
    linearDeflection: 0.0008,
    angularDeflection: 0.35,
  };
  const res = ext === 'step' ? occt.ReadStepFile(bytes, params) : occt.ReadIgesFile(bytes, params);
  if (!res?.success || !res.meshes?.length) throw new Error('Dosya okunamadı. Geçerli bir STEP/IGES dosyası olduğundan emin olun.');
  return res.meshes.map((m: any) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(m.attributes.position.array, 3));
    if (m.attributes.normal) g.setAttribute('normal', new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
    else g.computeVertexNormals();
    g.setIndex(m.index.array);
    return g;
  });
}
