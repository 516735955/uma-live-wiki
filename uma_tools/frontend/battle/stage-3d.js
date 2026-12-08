import * as THREE from '/uma_tools/vendor/three/three.module.min.js';
import { GLTFLoader } from '/uma_tools/vendor/three/GLTFLoader.js';
import { OrbitControls } from '/uma_tools/vendor/three/OrbitControls.js';
import { mergeVertices } from '/uma_tools/vendor/three/BufferGeometryUtils.js';

export const EXPRESSIONS = [
  { id: 'normal', label: '自然', eye: [0, 0], mouth: [0, 0], brow: [0, 0] },
  { id: 'happy', label: '开心', eye: [0.25, 0], mouth: [0.25, 0], brow: [0, 0] },
  { id: 'starry', label: '闪耀', eye: [0.5, 0], mouth: [0.5, 0], brow: [0.25, 0] },
  { id: 'think', label: '思考', eye: [0, 0.25], mouth: [0, 0.25], brow: [0.25, 0.25] },
  { id: 'surprised', label: '惊讶', eye: [0.75, 0], mouth: [0.75, 0], brow: [0.5, 0] },
  { id: 'dizzy', label: '晕眩', eye: [0.5, 0.25], mouth: [0.25, 0.25], brow: [0.5, 0.25] },
  { id: 'proud', label: '得意', eye: [0.25, 0.25], mouth: [0.5, 0.25], brow: [0, 0.25] },
  { id: 'cheer', label: '欢呼', eye: [0.75, 0.25], mouth: [0.75, 0.25], brow: [0.25, 0] },
];

export const FORMATIONS = {
  podium: [[0, 0.14, 0.1], [-0.95, 0.04, -0.1], [0.95, 0, -0.12], [-1.75, -0.06, -0.35], [1.75, -0.06, -0.35]],
  line: [[0, 0, 0], [-0.85, 0, 0], [0.85, 0, 0], [-1.7, 0, 0], [1.7, 0, 0]],
  vee: [[0, 0, 0.35], [-0.82, 0, -0.05], [0.82, 0, -0.05], [-1.62, 0, -0.45], [1.62, 0, -0.45]],
  circle: [[0, 0, 0.55], [-0.95, 0, 0.12], [0.95, 0, 0.12], [-0.62, 0, -0.62], [0.62, 0, -0.62]],
};

const clipCache = new Map();

function parseUmac(buffer) {
  const view = new DataView(buffer);
  if (buffer.byteLength < 12 || view.getUint32(0, true) !== 0x43414d55) return null;
  const headerLen = view.getUint32(4, true);
  if (8 + headerLen > buffer.byteLength) return null;
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, headerLen)));
  const dataOffset = 8 + headerLen + ((4 - ((8 + headerLen) % 4)) % 4);
  const floats = new Float32Array(buffer, dataOffset);
  const fps = Number(header.fps) || 30;
  const tracks = [];
  for (const track of header.tracks ?? []) {
    if (!track.bone || !track.path || !track.count || !track.size) continue;
    const valLen = track.count * track.size;
    if (track.offset + valLen > floats.length) continue;
    const times = new Float32Array(track.count);
    for (let i = 0; i < track.count; i++) times[i] = i / fps;
    const values = new Float32Array(floats.subarray(track.offset, track.offset + valLen));
    const trackName = `${track.bone}.${track.path}`;
    const TrackClass = track.path === 'quaternion'
      ? THREE.QuaternionKeyframeTrack
      : track.path === 'position' || track.path === 'scale'
        ? THREE.VectorKeyframeTrack
        : THREE.NumberKeyframeTrack;
    tracks.push(new TrackClass(trackName, times, values));
  }
  return tracks.length ? new THREE.AnimationClip(header.name || 'umac', header.duration || -1, tracks) : null;
}

function addCelOutline(root, stencilId) {
  const meshes = [];
  root.traverse(obj => { if (obj.isMesh && obj.geometry) meshes.push(obj); });
  for (const mesh of meshes) {
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const matNames = materials.map(m => (m?.name || '').toLowerCase()).join(' ');
    const isFace = /face|eye|mouth|mayu|brow|cheek/.test((mesh.name || '').toLowerCase() + ' ' + matNames);
    for (const mat of materials) {
      if (!mat) continue;
      mat.stencilWrite = true;
      mat.stencilRef = stencilId;
      mat.stencilFunc = THREE.AlwaysStencilFunc;
      mat.stencilZPass = THREE.ReplaceStencilOp;
    }
    if (isFace || !mesh.isSkinnedMesh) continue;
    try {
      const geo = mesh.geometry.clone();
      const pos = geo.attributes.position;
      if (!pos || pos.count > 25000) { geo.dispose(); continue; }
      const merged = mergeVertices(geo, 1e-4);
      geo.dispose();
      merged.computeVertexNormals();
      const outlineMat = new THREE.MeshBasicMaterial({
        color: 0x242d4c,
        side: THREE.BackSide,
        stencilWrite: false,
        stencilRef: stencilId,
        stencilFunc: THREE.NotEqualStencilFunc,
      });
      outlineMat.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\ntransformed += normalize(objectNormal) * 0.0055;'
        );
      };
      const hull = new THREE.SkinnedMesh(merged, outlineMat);
      hull.bind(mesh.skeleton, mesh.bindMatrix);
      hull.name = mesh.name + '_outline';
      hull.frustumCulled = false;
      mesh.parent?.add(hull);
    } catch { /* Skip outline on non-standard mesh geometry. */ }
  }
}

function disposeObject(root) {
  if (!root) return;
  root.traverse(obj => {
    if (obj.geometry) obj.geometry.dispose();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      for (const key of ['map', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap']) {
        mat[key]?.dispose?.();
      }
      mat.dispose();
    }
  });
}

function createPedestal() {
  const group = new THREE.Group();
  const baseGeo = new THREE.CylinderGeometry(1.55, 1.72, 0.14, 48);
  const baseMat = new THREE.MeshStandardMaterial({ color: 0xf7f9fe, roughness: 0.35, metalness: 0.08 });
  const base = new THREE.Mesh(baseGeo, baseMat);
  base.position.y = -0.07;
  base.receiveShadow = true;
  group.add(base);

  const ringGeo = new THREE.TorusGeometry(1.56, 0.028, 12, 64);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0x3157ed, roughness: 0.25, metalness: 0.35 });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.004;
  group.add(ring);

  const accentGeo = new THREE.TorusGeometry(1.38, 0.014, 10, 64, Math.PI * 0.65);
  const accentMat = new THREE.MeshStandardMaterial({ color: 0xff7b16, roughness: 0.28, metalness: 0.25 });
  const accent = new THREE.Mesh(accentGeo, accentMat);
  accent.rotation.x = Math.PI / 2;
  accent.rotation.z = -Math.PI * 0.32;
  accent.position.y = 0.012;
  group.add(accent);

  return { group, ringMat, accentMat };
}

function createRecordSleeve() {
  const group = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.68, 0.68, 0.05),
    new THREE.MeshStandardMaterial({ color: 0x1e2b58, roughness: 0.35, metalness: 0.18 })
  );
  const coverMat = new THREE.MeshBasicMaterial({ color: 0x3157ed });
  const cover = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), coverMat);
  cover.position.z = 0.027;
  const backMat = new THREE.MeshBasicMaterial({ color: 0xff7b16 });
  const back = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), backMat);
  back.rotation.y = Math.PI;
  back.position.z = -0.027;
  group.add(body, cover, back);
  group.position.set(1.05, 0.52, -0.15);
  group.rotation.y = -0.32;
  return { group, coverMat, backMat };
}

export class BattleStage3D {
  constructor(container, { mode = 'arena', onTap } = {}) {
    this.container = container;
    this.mode = mode;
    this.onTap = onTap;
    this.actors = [];
    this.frozen = false;
    this.disposed = false;
    this.pointer = { x: 0, y: 0 };
    this.energy = 0;
    this.jukebox = null;
    this.recordSleeve = null;
    this.loader = new GLTFLoader();
    this.texLoader = new THREE.TextureLoader();
    this.texLoader.setCrossOrigin('anonymous');
    this.clock = new THREE.Clock();
    this.stencilCounter = 1;
    this.initScene();
  }

  initScene() {
    const w = Math.max(240, this.container.clientWidth || 420);
    const h = Math.max(200, this.container.clientHeight || 300);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, w / h, 0.1, 40);
    this.camera.position.set(0, 1.05, this.mode === 'trophy' ? 4.4 : 3.25);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.replaceChildren(this.renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xc7d2f0, 1.35);
    hemi.position.set(0, 6, 0);
    const key = new THREE.DirectionalLight(0xfff9f2, 1.15);
    key.position.set(2.5, 4.5, 3.2);
    const rim = new THREE.DirectionalLight(0x6d8cff, 0.55);
    rim.position.set(-2.5, 2.2, -2.5);
    this.scene.add(hemi, key, rim);

    this.pedestal = createPedestal();
    this.scene.add(this.pedestal.group);
    if (this.mode === 'arena') {
      this.recordSleeve = createRecordSleeve();
      this.recordSleeve.group.visible = false;
      this.scene.add(this.recordSleeve.group);
    }

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = this.mode === 'trophy';
    this.controls.minDistance = 1.8;
    this.controls.maxDistance = 7.5;
    this.controls.maxPolarAngle = Math.PI * 0.54;
    this.controls.target.set(0, 0.58, 0);
    this.controls.update();

    this.onPointerMove = event => {
      const rect = this.renderer.domElement.getBoundingClientRect();
      this.pointer.x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      this.pointer.y = -(((event.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1);
    };
    this.onClick = () => {
      if (!this.actors.length) return;
      for (const actor of this.actors) actor.hop = 1;
      this.onTap?.();
    };
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove, { passive: true });
    this.renderer.domElement.addEventListener('click', this.onClick);

    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => requestAnimationFrame(() => this.resize()));
      this.resizeObserver.observe(this.container);
    }
    this.animate();
  }

  resize() {
    if (this.disposed || !this.container) return;
    const w = Math.max(200, this.container.clientWidth || 320);
    const h = Math.max(180, this.container.clientHeight || 260);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  async loadJukebox(url) {
    if (!url || this.jukebox || this.disposed) return;
    try {
      const gltf = await this.loader.loadAsync(url);
      if (this.disposed) { disposeObject(gltf.scene); return; }
      const box = new THREE.Box3().setFromObject(gltf.scene);
      const size = box.getSize(new THREE.Vector3());
      const scale = size.y > 0 ? 0.92 / size.y : 1;
      gltf.scene.scale.setScalar(scale);
      gltf.scene.position.set(1.06, 0, -0.25);
      gltf.scene.rotation.y = -0.35;
      this.jukebox = gltf.scene;
      this.scene.add(this.jukebox);
    } catch { /* Jukebox prop is optional. */ }
  }

  setSongProp(visible, coverUrl = '', revealed = false) {
    if (this.jukebox) this.jukebox.visible = visible;
    if (!this.recordSleeve) return;
    this.recordSleeve.group.visible = visible;
    this.recordSleeve.targetSpin = revealed ? Math.PI * 2 : 0;
    if (coverUrl && revealed) {
      this.texLoader.load(coverUrl, texture => {
        if (this.disposed) { texture.dispose(); return; }
        texture.colorSpace = THREE.SRGBColorSpace;
        this.recordSleeve.coverMat.map?.dispose?.();
        this.recordSleeve.coverMat.map = texture;
        this.recordSleeve.coverMat.color.setHex(0xffffff);
        this.recordSleeve.coverMat.needsUpdate = true;
      }, undefined, () => {});
    } else if (!revealed) {
      this.recordSleeve.coverMat.map?.dispose?.();
      this.recordSleeve.coverMat.map = null;
      this.recordSleeve.coverMat.color.setHex(0x3157ed);
      this.recordSleeve.coverMat.needsUpdate = true;
    }
  }

  async setActors(specs, formation = 'podium') {
    this.clearActors();
    const slots = FORMATIONS[formation] || FORMATIONS.podium;
    const loaded = await Promise.all(specs.slice(0, 5).map(async (spec, index) => {
      if (!spec?.modelUrl) return null;
      try {
        const gltf = await this.loader.loadAsync(spec.modelUrl);
        if (this.disposed) { disposeObject(gltf.scene); return null; }
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const scale = size.y > 0 ? 1.15 / size.y : 1;
        root.scale.setScalar(scale);
        box.setFromObject(root);
        root.position.y -= box.min.y;
        const [sx, sy, sz] = specs.length === 1 ? [0, 0, 0] : (slots[index] || [0, 0, 0]);
        const wrapper = new THREE.Group();
        wrapper.position.set(sx, sy, sz);
        wrapper.add(root);
        const stencilId = (this.stencilCounter++ % 250) + 1;
        addCelOutline(root, stencilId);

        let head = null;
        const uvMats = { eye: [], mouth: [], brow: [] };
        const cheekMats = [];
        root.traverse(obj => {
          if (!head && obj.isBone && /^head$/i.test(obj.name)) head = obj;
          if (obj.isMesh && obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            for (const mat of mats) {
              if (!mat) continue;
              const n = ((obj.name || '') + ' ' + (mat.name || '')).toLowerCase();
              if (/cheek/.test(n)) {
                mat.transparent = true;
                mat.depthWrite = false;
                mat.opacity = 0;
                mat.needsUpdate = true;
                cheekMats.push(mat);
              } else if (/mouth_mouth|eye_eye|mayu|brow/.test(n)) {
                mat.transparent = true;
                mat.alphaTest = 0.45;
                mat.needsUpdate = true;
              } else if (/_mouth\b/.test(n) && !/mouth_mouth/.test(n)) {
                mat.polygonOffset = true;
                mat.polygonOffsetFactor = 2;
                mat.needsUpdate = true;
              }
              if (!mat.map) continue;
              if (/eye_eye|eye/.test(n) && !/face/.test(n)) uvMats.eye.push(mat.map);
              else if (/mouth_mouth/.test(n)) uvMats.mouth.push(mat.map);
              else if (/mayu|brow/.test(n)) uvMats.brow.push(mat.map);
            }
          }
        });
        const mixer = new THREE.AnimationMixer(root);
        const actor = {
          id: spec.id || String(index),
          wrapper,
          root,
          head,
          headBase: head ? head.rotation.clone() : null,
          uvMats,
          cheekMats,
          mixer,
          action: null,
          baseY: sy,
          hop: 0,
          mood: spec.expression || 'normal',
          phase: index * 1.1,
        };
        this.applyExpression(actor, actor.mood);
        if (spec.animUrl) await this.applyAnimation(actor, spec.animUrl);
        this.scene.add(wrapper);
        return actor;
      } catch {
        return null;
      }
    }));
    if (this.disposed) return;
    this.actors = loaded.filter(Boolean);
  }

  async applyAnimation(actor, animUrl) {
    if (!actor || !animUrl) return;
    try {
      let clip = clipCache.get(animUrl);
      if (!clip) {
        const res = await fetch(animUrl);
        if (!res.ok) return;
        clip = parseUmac(await res.arrayBuffer());
        if (clip) clipCache.set(animUrl, clip);
      }
      if (!clip || this.disposed) return;
      actor.action?.fadeOut(0.18);
      actor.action = actor.mixer.clipAction(clip);
      actor.action.reset().fadeIn(0.18).play();
    } catch { /* Fallback to procedural idle. */ }
  }

  applyExpression(actor, exprId) {
    const expr = EXPRESSIONS.find(item => item.id === exprId) || EXPRESSIONS[0];
    actor.mood = expr.id;
    const showCheek = ['happy', 'starry', 'cheer', 'proud'].includes(expr.id);
    for (const mat of (actor.cheekMats || [])) mat.opacity = showCheek ? 0.72 : 0;
    for (const map of actor.uvMats.eye) map.offset.set(expr.eye[0], expr.eye[1]);
    for (const map of actor.uvMats.mouth) map.offset.set(expr.mouth[0], expr.mouth[1]);
    for (const map of actor.uvMats.brow) map.offset.set(expr.brow[0], expr.brow[1]);
  }

  setActorExpression(actorId, exprId) {
    const actor = this.actors.find(a => a.id === actorId);
    if (actor) this.applyExpression(actor, exprId);
  }

  setActorAnimation(actorId, animUrl) {
    const actor = this.actors.find(a => a.id === actorId);
    if (actor) this.applyAnimation(actor, animUrl);
  }

  setMood(moodId, animUrl) {
    for (const actor of this.actors) {
      this.applyExpression(actor, moodId);
      if (moodId === 'happy' || moodId === 'starry' || moodId === 'cheer') actor.hop = 1;
      if (animUrl) this.applyAnimation(actor, animUrl);
    }
  }

  setFormation(formation) {
    const slots = FORMATIONS[formation] || FORMATIONS.podium;
    this.actors.forEach((actor, index) => {
      const [sx, sy, sz] = this.actors.length === 1 ? [0, 0, 0] : (slots[index] || [0, 0, 0]);
      actor.wrapper.position.set(sx, sy, sz);
      actor.baseY = sy;
    });
  }

  setEnergy(level) {
    this.energy = Math.min(1, Math.max(0, Number(level) || 0));
  }

  setFrozen(flag) {
    this.frozen = Boolean(flag);
  }

  resetCamera() {
    this.camera.position.set(0, 1.05, this.mode === 'trophy' ? 4.4 : 3.25);
    this.controls.target.set(0, 0.58, 0);
    this.controls.update();
  }

  captureDataUrl() {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement.toDataURL('image/png');
  }

  clearActors() {
    for (const actor of this.actors) {
      actor.mixer.stopAllAction();
      this.scene.remove(actor.wrapper);
      disposeObject(actor.wrapper);
    }
    this.actors = [];
  }

  animate() {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(() => this.animate());
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;
    this.controls.update();

    if (!this.frozen) {
      for (const actor of this.actors) {
        actor.mixer.update(dt);
        const beat = 1 + this.energy * 0.04;
        actor.wrapper.scale.set(1, beat, 1);
        if (actor.hop > 0) {
          actor.hop = Math.max(0, actor.hop - dt * 2.6);
          actor.wrapper.position.y = actor.baseY + Math.sin(actor.hop * Math.PI) * 0.16;
        } else {
          actor.wrapper.position.y = actor.baseY + Math.sin(t * 2.2 + actor.phase) * 0.012;
        }
        if (!actor.action) {
          actor.wrapper.rotation.y = Math.sin(t * 1.4 + actor.phase) * (0.06 + this.energy * 0.08);
        }
        if (actor.head && actor.headBase) {
          const targetYaw = THREE.MathUtils.clamp(this.pointer.x * 0.42, -0.55, 0.55);
          const targetPitch = THREE.MathUtils.clamp(-this.pointer.y * 0.22, -0.3, 0.3);
          actor.head.rotation.y += (actor.headBase.y + targetYaw - actor.head.rotation.y) * 0.12;
          actor.head.rotation.x += (actor.headBase.x + targetPitch - actor.head.rotation.x) * 0.12;
        }
      }
      if (this.recordSleeve?.group.visible) {
        this.recordSleeve.group.position.y = 0.52 + Math.sin(t * 2.6) * 0.03 + this.energy * 0.04;
        const targetY = -0.32 + (this.recordSleeve.targetSpin || 0);
        this.recordSleeve.group.rotation.y += (targetY - this.recordSleeve.group.rotation.y) * 0.1;
      }
      if (this.pedestal) {
        this.pedestal.accentMat.emissive?.setHex(this.energy > 0.15 ? 0x552200 : 0x000000);
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('click', this.onClick);
    this.clearActors();
    if (this.jukebox) { this.scene.remove(this.jukebox); disposeObject(this.jukebox); }
    if (this.recordSleeve) { this.scene.remove(this.recordSleeve.group); disposeObject(this.recordSleeve.group); }
    this.scene.remove(this.pedestal.group);
    disposeObject(this.pedestal.group);
    this.controls.dispose();
    this.renderer.dispose();
  }
}
