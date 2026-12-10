import * as THREE from '/uma_tools/vendor/three/three.module.min.js';
import { GLTFLoader } from '/uma_tools/vendor/three/GLTFLoader.js';
import { mergeVertices } from '/uma_tools/vendor/three/BufferGeometryUtils.js';
import { loadBattleAsset } from '/uma_tools/frontend/battle/asset-cache.js';

export const EXPRESSIONS = [
  { id: 'normal', label: '自然', eye: [0, 0], mouth: [0, 0], brow: [0, 0] },
  { id: 'happy', label: '开心', eye: [0.25, 0], mouth: [0.25, 0], brow: [0, 0] },
  { id: 'starry', label: '闪耀', eye: [0.5, 0], mouth: [0.5, 0], brow: [0.25, 0] },
  { id: 'think', label: '思考', eye: [0, 0.25], mouth: [0, 0.25], brow: [0.25, 0.25] },
  { id: 'surprised', label: '惊讶', eye: [0.75, 0], mouth: [0.75, 0], brow: [0.5, 0] },
  { id: 'dizzy', label: '晕眩', eye: [0.5, 0.25], mouth: [0.25, 0.25], brow: [0.5, 0.25] },
  { id: 'cheer', label: '欢呼', eye: [0.75, 0.25], mouth: [0.75, 0.25], brow: [0.25, 0] },
];

const TROPHY_SLOTS = [
  [0, 0, 0.12],
  [-0.92, -0.02, -0.14],
  [0.92, -0.02, -0.14],
];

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
    const TrackClass = track.path === 'quaternion'
      ? THREE.QuaternionKeyframeTrack
      : track.path === 'position' || track.path === 'scale'
        ? THREE.VectorKeyframeTrack
        : THREE.NumberKeyframeTrack;
    tracks.push(new TrackClass(`${track.bone}.${track.path}`, times, values));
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
        color: 0x263156,
        side: THREE.BackSide,
        stencilWrite: false,
        stencilRef: stencilId,
        stencilFunc: THREE.NotEqualStencilFunc,
      });
      outlineMat.onBeforeCompile = shader => {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\ntransformed += normalize(objectNormal) * 0.005;'
        );
      };
      const hull = new THREE.SkinnedMesh(merged, outlineMat);
      hull.bind(mesh.skeleton, mesh.bindMatrix);
      hull.frustumCulled = false;
      mesh.parent?.add(hull);
    } catch { /* Non-standard geometry skips outline cleanly. */ }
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

function createSoftShadowDisc(radius = 0.48) {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 54);
  g.addColorStop(0, 'rgba(20, 26, 36, 0.16)');
  g.addColorStop(0.58, 'rgba(20, 26, 36, 0.04)');
  g.addColorStop(1, 'rgba(20, 26, 36, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2, radius * 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.04, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  return mesh;
}

export class BattleStage3D {
  constructor(container, { mode = 'pet', onTap } = {}) {
    this.container = container;
    this.mode = mode; // 'pet' (borderless fixed companion) | 'trophy' (frameless orbitable showcase)
    this.onTap = onTap;
    this.actors = [];
    this.disposed = false;
    this.visible = Boolean(this.container?.isConnected);
    this.pointer = { x: 0, y: 0 };
    this.energy = 0;
    this.loader = new GLTFLoader();
    this.clock = new THREE.Clock();
    this.stencilCounter = 1;
    this.loadSeq = 0;
    this.initScene();
  }

  initScene() {
    const w = Math.max(140, this.container.clientWidth || 220);
    const h = Math.max(140, this.container.clientHeight || 260);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(this.mode === 'trophy' ? 28 : 26, w / h, 0.1, 30);
    this.camera.position.set(0, this.mode === 'trophy' ? 0.92 : 0.78, this.mode === 'trophy' ? 3.55 : 2.75);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: this.mode === 'trophy' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setSize(w, h, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.replaceChildren(this.renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xd8e2f8, 1.45);
    hemi.position.set(0, 6, 0);
    const key = new THREE.DirectionalLight(0xfffaf2, 1.08);
    key.position.set(2.2, 4.2, 3.0);
    const rim = new THREE.DirectionalLight(0x6d8cff, 0.45);
    rim.position.set(-2.2, 2.0, -2.2);
    this.scene.add(hemi, key, rim);

    // Subtle ground contact shadow only — zero opaque box/pedestal!
    this.shadowDisc = createSoftShadowDisc(this.mode === 'trophy' ? 1.35 : 0.48);
    this.scene.add(this.shadowDisc);

    this.focused = null;
    this.ray = new THREE.Raycaster();
    this.onPointerMove = event => {
      const rect = this.renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.pointer.x = THREE.MathUtils.clamp((event.clientX - rect.left) / rect.width * 2 - 1, -1, 1);
      this.pointer.y = THREE.MathUtils.clamp(1 - (event.clientY - rect.top) / rect.height * 2, -1, 1);
    };
    this.onClick = event => {
      this.onPointerMove(event);
      this.ray.setFromCamera(this.pointer, this.camera);
      const hit = this.ray.intersectObjects(this.actors.map(actor => actor.root), true)[0];
      let target = hit?.object;
      while (target && !target.userData.battleActor) target = target.parent;
      const actor = target?.userData.battleActor;
      if (this.mode === 'trophy') {
        this.focused = actor === this.focused ? null : actor || null;
        this.resize();
      }
      if (actor) { actor.hop = 1; this.onTap?.(actor.id); }
    };
    this.resize();
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove, { passive: true });
    this.renderer.domElement.addEventListener('click', this.onClick);

    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => requestAnimationFrame(() => this.resize()));
      this.resizeObserver.observe(this.container);
    }
    if (window.IntersectionObserver) {
      this.visibilityObserver = new IntersectionObserver(entries => {
        this.visible = Boolean(entries[0]?.isIntersecting && this.container?.isConnected);
        if (this.visible && !this.raf) this.animate();
      });
      this.visibilityObserver.observe(this.container);
    }
    this.animate();
  }

  reparent(newContainer) {
    if (!newContainer || this.disposed || this.container === newContainer) return;
    this.resizeObserver?.disconnect();
    this.container = newContainer;
    newContainer.innerHTML = '';
    newContainer.appendChild(this.renderer.domElement);
    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(newContainer);
    }
    this.visibilityObserver?.disconnect();
    if (window.IntersectionObserver) {
      this.visibilityObserver = new IntersectionObserver(entries => {
        this.visible = Boolean(entries[0]?.isIntersecting && this.container?.isConnected);
        if (this.visible && !this.raf) this.animate();
      });
      this.visibilityObserver.observe(newContainer);
    }
    this.resize();
  }

  resize() {
    if (this.disposed || !this.container) return;
    const w = Math.max(96, this.container.clientWidth || 200);
    const h = Math.max(96, this.container.clientHeight || 220);
    this.camera.aspect = w / h;
    const count = this.focused ? 1 : Math.max(1, this.actors.length);
    const halfWidth = count === 3 ? 1.48 : count === 2 ? 1.04 : 0.60;
    const distance = Math.max(0.77, halfWidth / this.camera.aspect) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + 0.16;
    const x = this.focused?.wrapper.position.x || 0;
    this.camera.position.set(x, 0.72, distance);
    this.camera.lookAt(x, 0.64, 0);
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  async parseGlbUrl(url) {
    const buffer = await loadBattleAsset(url);
    return new Promise((resolve, reject) => {
      this.loader.parse(buffer, '', resolve, reject);
    });
  }

  async setActors(specs) {
    const seq = ++this.loadSeq;
    const actorLimit = this.mode === 'trophy' ? 3 : this.mode === 'duo' ? 2 : 1;
    const list = (specs || []).filter(s => s?.modelUrl).slice(0, actorLimit);
    if (list.length && this.mode !== 'trophy' && list.length === this.actors.length &&
        list.every((spec, index) => spec.id === this.actors[index].id)) {
      this.setMood(list[0].expression, list[0].animUrl);
      return;
    }
    const loaded = await Promise.all(list.map(async (spec, index) => {
      try {
        const [gltf] = await Promise.all([this.parseGlbUrl(spec.modelUrl), spec.animUrl && this.loadClip(spec.animUrl)]);
        if (this.disposed || seq !== this.loadSeq) { disposeObject(gltf.scene); return null; }
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const scale = size.y > 0 ? 1.15 / size.y : 1;
        root.scale.setScalar(scale);
        box.setFromObject(root);
        root.position.y -= box.min.y;

        const [sx, sy, sz] = list.length === 1
          ? [0, 0, 0]
          : this.mode === 'trophy'
            ? (TROPHY_SLOTS[index] || [0, 0, 0])
            : [index === 0 ? -0.44 : 0.44, 0, 0];

        const wrapper = new THREE.Group();
        wrapper.position.set(sx, sy, sz);
        wrapper.add(root);
        if (this.mode !== 'pet' && this.mode !== 'duo') addCelOutline(root, (this.stencilCounter++ % 250) + 1);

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
        const limbs = ['Thigh_L', 'Thigh_R', 'Knee_L', 'Knee_R', 'Arm_L', 'Arm_R'].map(name => root.getObjectByName(name));
        const actor = {
          characterId: spec.characterId,
          limbs, previousPose: limbs.map(() => 0),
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
          // Keep the jump inside the compact mobile stage.  The procedural
          // hop is a countdown value, not a world-space height.
          hop: 0.7,
          mood: spec.expression || 'normal',
          phase: index * 1.15,
        };
        wrapper.userData.battleActor = actor;
        this.applyExpression(actor, actor.mood);
        if (spec.animUrl) await this.applyAnimation(actor, spec.animUrl);
        return actor;
      } catch {
        return null;
      }
    }));

    if (this.disposed || seq !== this.loadSeq) {
      for (const a of loaded) if (a) disposeObject(a.wrapper);
      return;
    }
    this.clearActors();
    this.focused = null;
    this.actors = loaded.filter(Boolean);
    this.resize();
    for (const actor of this.actors) this.scene.add(actor.wrapper);
    if (!this.disposed) this.renderer.render(this.scene, this.camera);
  }

  loadClip(url) {
    if (!clipCache.has(url)) {
      clipCache.set(url, loadBattleAsset(url).then(parseUmac).catch(() => {
        clipCache.delete(url);
        return null;
      }));
    }
    return clipCache.get(url);
  }

  async applyAnimation(actor, animUrl) {
    if (!actor || !animUrl) return;
    try {
      const clip = await this.loadClip(animUrl);
      if (!clip || this.disposed) return;
      actor.action?.fadeOut(0.2);
      actor.action = actor.mixer.clipAction(clip);
      actor.action.reset().fadeIn(0.2).play();
    } catch { /* Graceful procedural idle fallback. */ }
  }

  applyExpression(actor, exprId) {
    const expr = EXPRESSIONS.find(item => item.id === exprId) || EXPRESSIONS[0];
    actor.mood = expr.id;
    actor.motionStart = this.clock.elapsedTime;
    // Keep cheek overlay planes disabled so light-background cheek textures never show as pale rectangles
    for (const mat of actor.cheekMats) mat.opacity = 0;
    for (const map of actor.uvMats.eye) map.offset.set(expr.eye[0], expr.eye[1]);
    for (const map of actor.uvMats.mouth) map.offset.set(expr.mouth[0], expr.mouth[1]);
    for (const map of actor.uvMats.brow) map.offset.set(expr.brow[0], expr.brow[1]);
  }

  setMood(moodId, animUrl) {
    for (const actor of this.actors) {
      this.applyExpression(actor, moodId);
      if (['happy', 'starry', 'cheer'].includes(moodId)) actor.hop = 1;
      if (animUrl) void this.applyAnimation(actor, animUrl);
    }
  }

  setEnergy(level) {
    this.energy = Math.min(1, Math.max(0, Number(level) || 0));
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
    if (this.disposed || !this.visible || !this.container?.isConnected) { this.raf = 0; return; }
    this.raf = requestAnimationFrame(() => this.animate());
    if (document.hidden) return;
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;


    for (const actor of this.actors) {
      actor.limbs.forEach((bone, i) => { if (bone) bone.rotation.x -= actor.previousPose[i]; });
      actor.mixer.update(dt);
      const age = t - (actor.motionStart ?? t);
      actor.motionStart ??= t;
      const stumble = actor.mood === 'dizzy' ? Math.sin(Math.PI * Math.min(1, age / 1.1)) : 0;
      const stride = actor.mood === 'cheer' ? Math.sin(age * 15) : 0;
      const offsets = [stride * 0.48 - stumble * 0.55, -stride * 0.48 - stumble * 0.55,
        Math.max(0, -stride) * 0.45 + stumble * 0.7, Math.max(0, stride) * 0.45 + stumble * 0.7,
        -stride * 0.36 - stumble * 0.65, stride * 0.36 - stumble * 0.65];
      actor.limbs.forEach((bone, i) => { if (bone) bone.rotation.x += offsets[i]; });
      actor.previousPose = offsets;
      actor.wrapper.rotation.z = stumble * 0.30;
      actor.wrapper.rotation.x = stumble * 0.34;
      const beatScale = 1 + this.energy * 0.045;
      actor.wrapper.scale.set(1, beatScale, 1);
      if (actor.hop > 0) {
        actor.hop = Math.max(0, actor.hop - dt * 2.5);
        actor.wrapper.position.y = actor.baseY + Math.min(0.11, Math.sin(actor.hop * Math.PI) * 0.11);
      } else {
        actor.wrapper.position.y = actor.baseY + Math.sin(t * 2.2 + actor.phase) * 0.01;
      }
      if (!actor.action) {
        actor.wrapper.rotation.y = Math.sin(t * 1.4 + actor.phase) * (0.06 + this.energy * 0.09);
      }
      if (actor.head && actor.headBase) {
        const targetYaw = THREE.MathUtils.clamp(this.pointer.x * 0.36, -0.45, 0.45);
        const targetPitch = THREE.MathUtils.clamp(-this.pointer.y * 0.18, -0.25, 0.25);
        actor.head.rotation.y += (actor.headBase.y + targetYaw - actor.head.rotation.y) * 0.1;
        actor.head.rotation.x += (actor.headBase.x + targetPitch - actor.head.rotation.x) * 0.1;
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.visibilityObserver?.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('click', this.onClick);
    this.clearActors();
    this.scene.remove(this.shadowDisc);
    disposeObject(this.shadowDisc);

    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }
}
