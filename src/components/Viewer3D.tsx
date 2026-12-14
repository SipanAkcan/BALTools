import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type Mode3D = 'orbit' | 'distance' | 'diameter';

export interface Measure3D {
  id: number;
  kind: 'distance' | 'diameter';
  pts: THREE.Vector3[];
  value: number;
  /** distance için eksen farkları, diameter için merkez */
  extra: THREE.Vector3;
}

interface Props {
  geometries: THREE.BufferGeometry[];
  mode: Mode3D;
  measures: Measure3D[];
  onMeasure: (m: Omit<Measure3D, 'id'>) => void;
  onSize: (size: THREE.Vector3) => void;
  view: { name: 'iso' | 'top' | 'front' | 'right'; nonce: number };
  /** Dosya birimini mm'ye çeviren çarpan (STL için). */
  scale: number;
}

const YELLOW = 0xffc400;

/** Üç noktadan geçen çemberin merkezi. */
export function circumcenter(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) {
  const ab = b.clone().sub(a);
  const ac = c.clone().sub(a);
  const n = ab.clone().cross(ac);
  const n2 = n.lengthSq();
  if (n2 < 1e-12) return null;
  const t1 = n.clone().cross(ab).multiplyScalar(ac.lengthSq());
  const t2 = ac.clone().cross(n).multiplyScalar(ab.lengthSq());
  return a.clone().add(t1.add(t2).divideScalar(2 * n2));
}

export default function Viewer3D({ geometries, mode, measures, onMeasure, onSize, view, scale }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const ctx = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    model: THREE.Group;
    overlay: THREE.Group;
    hover: THREE.Points;
    box: THREE.Box3;
  } | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const modeRef = useRef(mode);
  const pending = useRef<THREE.Vector3[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const onMeasureRef = useRef(onMeasure);
  onMeasureRef.current = onMeasure;
  modeRef.current = mode;

  // sahne kurulumu
  useEffect(() => {
    const host = hostRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000);
    host.prepend(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100000);
    camera.up.set(0, 0, 1);
    scene.add(camera);
    scene.add(new THREE.HemisphereLight(0xffffff, 0x1a1a1a, 0.7));
    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(1, 1.5, 2);
    camera.add(key);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.12;

    const model = new THREE.Group();
    const overlay = new THREE.Group();
    scene.add(model, overlay);

    const hover = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3)),
      new THREE.PointsMaterial({ color: YELLOW, size: 11, sizeAttenuation: false, depthTest: false }),
    );
    hover.visible = false;
    hover.renderOrder = 10;
    scene.add(hover);

    ctx.current = { renderer, scene, camera, controls, model, overlay, hover, box: new THREE.Box3() };

    const resize = () => {
      const w = host.clientWidth, h = host.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(host);
    resize();

    let raf = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      // ölçü etiketlerini ekrana yerleştir
      const labels = labelsRef.current;
      if (labels) {
        const w = host.clientWidth, h = host.clientHeight;
        for (const el of Array.from(labels.children) as HTMLElement[]) {
          const p = new THREE.Vector3(+el.dataset.x!, +el.dataset.y!, +el.dataset.z!).project(camera);
          el.style.display = p.z > 1 ? 'none' : '';
          el.style.left = `${((p.x + 1) / 2) * w}px`;
          el.style.top = `${((1 - p.y) / 2) * h}px`;
        }
      }
      raf = requestAnimationFrame(loop);
    };
    loop();

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      ctx.current = null;
    };
  }, []);

  // model
  useEffect(() => {
    const c = ctx.current!;
    c.model.clear();
    const mat = new THREE.MeshStandardMaterial({
      color: 0xb4b4b4,
      metalness: 0.2,
      roughness: 0.55,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    const edgeMat = new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.75 });
    for (const g of geometries) {
      c.model.add(new THREE.Mesh(g, mat));
      c.model.add(new THREE.LineSegments(new THREE.EdgesGeometry(g, 25), edgeMat));
    }
    c.model.scale.setScalar(scale);
    c.model.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(c.model);
    c.box = box;
    const size = box.getSize(new THREE.Vector3());
    onSize(size);

    // zemin ızgarası
    const span = Math.max(size.x, size.y, 10) * 1.6;
    const step = Math.pow(10, Math.floor(Math.log10(span / 10)));
    const divisions = Math.min(Math.round(span / step), 200);
    const grid = new THREE.GridHelper(divisions * step, divisions, 0x5a4800, 0x1c1c1c);
    grid.rotation.x = Math.PI / 2;
    const center = box.getCenter(new THREE.Vector3());
    grid.position.set(center.x, center.y, box.min.z - 0.01);
    if (gridRef.current) c.scene.remove(gridRef.current);
    gridRef.current = grid;
    c.scene.add(grid);

    pending.current = [];
    setPendingCount(0);
    fit('iso');
    return () => {
      mat.dispose();
      edgeMat.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [geometries, scale]);

  const fit = (name: Props['view']['name']) => {
    const c = ctx.current;
    if (!c || c.box.isEmpty()) return;
    const center = c.box.getCenter(new THREE.Vector3());
    const radius = c.box.getBoundingSphere(new THREE.Sphere()).radius || 10;
    const dist = radius / Math.sin(THREE.MathUtils.degToRad(c.camera.fov / 2)) * 1.05;
    const dir = {
      iso: new THREE.Vector3(1, -1.2, 0.9),
      top: new THREE.Vector3(0, -0.0001, 1),
      front: new THREE.Vector3(0, -1, 0),
      right: new THREE.Vector3(1, 0, 0),
    }[name].normalize();
    c.camera.position.copy(center).addScaledVector(dir, dist);
    c.camera.near = dist / 1000;
    c.camera.far = dist * 20;
    c.camera.updateProjectionMatrix();
    c.controls.target.copy(center);
    c.controls.update();
  };

  useEffect(() => {
    if (view.nonce) fit(view.name);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // mod değişince yarım kalan ölçümü sil
  useEffect(() => {
    pending.current = [];
    setPendingCount(0);
    if (ctx.current) ctx.current.hover.visible = false;
  }, [mode]);

  // ölçü çizimleri
  useEffect(() => {
    const c = ctx.current!;
    c.overlay.clear();
    const lineMat = new THREE.LineBasicMaterial({ color: YELLOW, depthTest: false });
    const ptMat = new THREE.PointsMaterial({ color: YELLOW, size: 8, sizeAttenuation: false, depthTest: false });
    const addPts = (pts: THREE.Vector3[]) => {
      const p = new THREE.Points(new THREE.BufferGeometry().setFromPoints(pts), ptMat);
      p.renderOrder = 9;
      c.overlay.add(p);
    };
    for (const m of measures) {
      if (m.kind === 'distance') {
        const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(m.pts), lineMat);
        l.renderOrder = 9;
        c.overlay.add(l);
      } else {
        const center = m.extra;
        const a = m.pts[0].clone().sub(center);
        const n = m.pts[1].clone().sub(center).cross(a).normalize();
        const ring: THREE.Vector3[] = [];
        for (let i = 0; i <= 96; i++) ring.push(a.clone().applyAxisAngle(n, (i / 96) * Math.PI * 2).add(center));
        const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ring), lineMat);
        l.renderOrder = 9;
        c.overlay.add(l);
        addPts([center]);
      }
      addPts(m.pts);
    }
    if (pending.current.length) addPts(pending.current);
  }, [measures, pendingCount]);

  // fareyle nokta seçme (sürükleme döndürür, tıklama ölçer)
  useEffect(() => {
    const c = ctx.current!;
    const el = c.renderer.domElement;
    const ray = new THREE.Raycaster();
    let down: { x: number; y: number } | null = null;

    const pick = (ev: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      const ndc = new THREE.Vector2(((ev.clientX - rect.left) / rect.width) * 2 - 1, -((ev.clientY - rect.top) / rect.height) * 2 + 1);
      ray.setFromCamera(ndc, c.camera);
      const meshes = c.model.children.filter((o) => (o as THREE.Mesh).isMesh);
      const hit = ray.intersectObjects(meshes, false)[0];
      if (!hit || !hit.face) return null;
      // en yakın köşeye yakala (ekranda 14 piksel içindeyse)
      const geo = (hit.object as THREE.Mesh).geometry;
      const pos = geo.getAttribute('position');
      const px = (v: THREE.Vector3) => {
        const s = v.clone().project(c.camera);
        return new THREE.Vector2(((s.x + 1) / 2) * rect.width, ((1 - s.y) / 2) * rect.height);
      };
      const mouse = new THREE.Vector2(ev.clientX - rect.left, ev.clientY - rect.top);
      const verts = [hit.face.a, hit.face.b, hit.face.c].map((i) =>
        new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(hit.object.matrixWorld),
      );
      // 1) köşe noktası (14 px)
      let best = hit.point.clone();
      let bestD = 14;
      let snapped = false;
      for (const v of verts) {
        const d = px(v).distanceTo(mouse);
        if (d < bestD) {
          bestD = d;
          best = v;
          snapped = true;
        }
      }
      // 2) köşe yoksa kenar çizgisi (8 px): delik ve dış kenarları tam yakalamak için
      if (!snapped) {
        bestD = 8;
        for (let k = 0; k < 3; k++) {
          const a = verts[k], b = verts[(k + 1) % 3];
          const pa = px(a), pb = px(b);
          const ab = pb.clone().sub(pa);
          const t = Math.max(0, Math.min(1, mouse.clone().sub(pa).dot(ab) / Math.max(ab.lengthSq(), 1e-9)));
          const d = pa.clone().addScaledVector(ab, t).distanceTo(mouse);
          if (d < bestD) {
            bestD = d;
            best = a.clone().lerp(b, t);
            snapped = true;
          }
        }
      }
      return { point: best, snapped };
    };

    const onMove = (ev: PointerEvent) => {
      if (modeRef.current === 'orbit' || down) {
        c.hover.visible = false;
        return;
      }
      const p = pick(ev);
      c.hover.visible = !!p;
      if (p) {
        c.hover.position.copy(p.point);
        (c.hover.material as THREE.PointsMaterial).color.set(p.snapped ? YELLOW : 0xffffff);
      }
    };
    const onDown = (ev: PointerEvent) => {
      down = { x: ev.clientX, y: ev.clientY };
    };
    const onUp = (ev: PointerEvent) => {
      const wasClick = down && Math.hypot(ev.clientX - down.x, ev.clientY - down.y) < 4;
      down = null;
      if (!wasClick || modeRef.current === 'orbit' || ev.button !== 0) return;
      const p = pick(ev);
      if (!p) return;
      pending.current = [...pending.current, p.point];
      const need = modeRef.current === 'distance' ? 2 : 3;
      if (pending.current.length >= need) {
        const pts = pending.current;
        pending.current = [];
        if (modeRef.current === 'distance') {
          const d = pts[1].clone().sub(pts[0]);
          onMeasureRef.current({ kind: 'distance', pts, value: d.length(), extra: new THREE.Vector3(Math.abs(d.x), Math.abs(d.y), Math.abs(d.z)) });
        } else {
          const center = circumcenter(pts[0], pts[1], pts[2]);
          if (center) onMeasureRef.current({ kind: 'diameter', pts, value: center.distanceTo(pts[0]) * 2, extra: center });
        }
      }
      setPendingCount(pending.current.length);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointerup', onUp);
    return () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointerup', onUp);
    };
  }, []);

  const hint =
    mode === 'orbit'
      ? 'Sol tık: döndür · Sağ tık: kaydır · Tekerlek: yakınlaştır'
      : mode === 'distance'
        ? pendingCount === 0
          ? 'İlk noktaya tıklayın. Köşe ya da kenara yaklaşınca nokta sarıya döner ve yakalanır.'
          : 'İkinci noktaya tıklayın.'
        : `Deliğin kenarında ${3 - pendingCount} nokta daha seçin.`;

  return (
    <div ref={hostRef} className={`viewer ${mode !== 'orbit' ? 'is-measuring' : ''}`}>
      <div ref={labelsRef}>
        {measures.map((m) => {
          const at =
            m.kind === 'distance' ? m.pts[0].clone().add(m.pts[1]).multiplyScalar(0.5) : m.extra;
          return (
            <span key={m.id} className="measure-label" data-x={at.x} data-y={at.y} data-z={at.z}>
              {m.kind === 'diameter' ? 'Ø ' : ''}
              {m.value.toFixed(2)}
            </span>
          );
        })}
      </div>
      <p className="viewer-hint">{hint}</p>
    </div>
  );
}
