import * as THREE from '/uma_tools/vendor/three/three.module.min.js';
import { GLTFLoader } from '/uma_tools/vendor/three/GLTFLoader.js';
import { prioritizeBattleAsset, invalidateBattleAsset, loadBattleAsset, prefetchBattleAsset } from '/uma_tools/frontend/battle/asset-cache.js';

export { prefetchBattleAsset };

export const EXPRESSIONS = [
  { id: 'normal', label: '自然', eye: [0, 0], mouth: [0, 0], brow: [0, 0] },
  { id: 'happy', label: '开心', eye: [0.25, 0], mouth: [0.25, 0], brow: [0, 0] },
  { id: 'starry', label: '闪耀', eye: [0.5, 0], mouth: [0.5, 0], brow: [0.25, 0] },
  { id: 'think', label: '思考', eye: [0, 0.25], mouth: [0, 0.25], brow: [0.25, 0.25] },
  { id: 'surprised', label: '惊讶', eye: [0.75, 0], mouth: [0.75, 0], brow: [0.5, 0] },
  { id: 'dizzy', label: '晕眩', eye: [0.5, 0.25], mouth: [0.25, 0.25], brow: [0.5, 0.25] },
  { id: 'cheer', label: '欢呼', eye: [0.75, 0.25], mouth: [0.75, 0.25], brow: [0.25, 0] },
];

const clipCache = new Map();
function createGoalBoardTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  // Refined JRA / Uma Musume Goal Board
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#c68e24';
  ctx.lineWidth = 8;
  ctx.strokeRect(6, 6, 244, 116);
  // Checkered top & bottom trim
  const sq = 16;
  for (let i = 0; i < 16; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#141b2d' : '#ffffff';
    ctx.fillRect(i * sq, 0, sq, 12);
    ctx.fillRect(i * sq, 116, sq, 12);
  }
  ctx.fillStyle = '#141b2d';
  ctx.font = '700 48px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('GOAL', 128, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCheckeredLineTexture() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 32;
  const ctx = c.getContext('2d');
  const sq = 16;
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 16; x++) {
      ctx.fillStyle = (x + y) % 2 === 0 ? '#ffffff' : '#141b2d';
      ctx.fillRect(x * sq, y * sq, sq, sq);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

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

function createSoftShadowDisc(radius = 0.48, isTrophy = false) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 4, 128, 128, 110);
  g.addColorStop(0, 'rgba(12, 19, 36, 0.22)');
  g.addColorStop(0.55, 'rgba(12, 19, 36, 0.06)');
  g.addColorStop(1, 'rgba(12, 19, 36, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  if (isTrophy) {
    // Editorial hairline stage ring beneath single showcase actor
    ctx.strokeStyle = 'rgba(121, 198, 219, 0.38)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(128, 128, 96, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(245, 197, 86, 0.28)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(128, 128, 112, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(radius * 2, radius * 2),
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, alphaTest: 0.02, depthWrite: false })
  );
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = 0.004;
  return mesh;
}

export class BattleStage3D {
  constructor(container, { mode = 'pet', onTap } = {}) {
    this.container = container;
    this.mode = mode; // 'pet' | 'duo' | 'trophy'
    this.onTap = onTap;
    this.reusable = new Map();
    this.sceneBudget = (navigator.deviceMemory <= 4 || matchMedia('(max-width: 760px)').matches) ? 24 : 64;
    this.actors = [];
    this.disposed = false;
    this.visible = Boolean(this.container?.isConnected);
    this.pointer = { x: 0, y: 0 };
    this.panelLook = { yaw: 0, until: 0 };
    this.readyPoseUntil = 0;
    this.energy = 0;
    this.loader = new GLTFLoader();
    this.preloaded = new Map();
    this.clock = new THREE.Clock();
    this.loadSeq = 0;
    this.finishTrack = null;
    this.finishState = { active: false, elapsed: 0, tapeSnapped: false };
    this.initScene();
  }

  initScene() {
    const w = Math.max(140, this.container.clientWidth || 220);
    const h = Math.max(140, this.container.clientHeight || 260);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(this.mode === 'trophy' ? 25 : 26, w / h, 0.1, 45);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setSize(w, h, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.container.replaceChildren(this.renderer.domElement);

    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd8f2, 1.48);
    hemi.position.set(0, 6, 0);
    const key = new THREE.DirectionalLight(0xfffaf2, 1.06);
    key.position.set(2.2, 4.4, 3.2);
    const rim = new THREE.DirectionalLight(0x79c6db, 0.55);
    rim.position.set(-2.4, 2.2, -2.0);
    this.scene.add(hemi, key, rim);

    this.shadowDisc = createSoftShadowDisc(this.mode === 'trophy' ? 0.68 : 0.50, this.mode === 'trophy');
    this.scene.add(this.shadowDisc);

    this.hitPoint = new THREE.Vector3();
    this.onPointerMove = event => {
      const rect = this.renderer.domElement.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.pointer.x = THREE.MathUtils.clamp((event.clientX - rect.left) / rect.width * 2 - 1, -1, 1);
      this.pointer.y = THREE.MathUtils.clamp(1 - (event.clientY - rect.top) / rect.height * 2, -1, 1);
    };
    this.onClick = event => {
      this.onPointerMove(event);
      let actor;
      let nearest = Infinity;
      for (const candidate of this.actors) {
        candidate.wrapper.getWorldPosition(this.hitPoint).project(this.camera);
        const gap = Math.abs(this.hitPoint.x - this.pointer.x);
        if (gap < nearest) { nearest = gap; actor = candidate; }
      }
      // Never randomly zoom/scale the camera on click — trigger graceful interaction instead
      if (actor) {
        actor.hop = 0.85;
        this.applyExpression(actor, 'happy');
        this.onTap?.(actor.characterId || actor.id);
      }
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

  buildFinishTrack() {
    if (this.finishTrack) return this.finishTrack;
    const group = new THREE.Group();
    group.visible = false;

    const turfMat = new THREE.MeshLambertMaterial({ color: 0xd3eceb });
    const turf = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 20), turfMat);
    turf.rotation.x = -Math.PI / 2;
    turf.position.set(0, -0.01, -3);
    group.add(turf);

    // Track markings
    const stripeMat = new THREE.MeshBasicMaterial({ color: 0x398e99, transparent: true, opacity: 0.14, depthWrite: false });
    const stripes = new THREE.Group();
    for (let i = -8; i <= 6; i += 2) {
      const strip = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.9), stripeMat);
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(0, 0.002, i);
      stripes.add(strip);
    }
    group.add(stripes);

    // JRA white inner & outer rails
    const railMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.05 });
    const railGeo = new THREE.CylinderGeometry(0.032, 0.032, 20, 8);
    railGeo.rotateX(Math.PI / 2);
    for (const x of [-1.45, 1.45]) {
      const topRail = new THREE.Mesh(railGeo, railMat);
      topRail.position.set(x, 0.44, -3);
      group.add(topRail);
    }
    const postGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.48, 6);
    const posts = new THREE.Group();
    for (let z = -11; z <= 5; z += 1.6) {
      for (const x of [-1.45, 1.45]) {
        const post = new THREE.Mesh(postGeo, railMat);
        post.position.set(x, 0.24, z);
        posts.add(post);
      }
    }
    group.add(posts);

    // Moving finish gate assembly (Goal Board + checkered line + finish tape)
    const gate = new THREE.Group();
    const lineMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(2.9, 0.28),
      new THREE.MeshBasicMaterial({ map: createCheckeredLineTexture(), transparent: true })
    );
    lineMesh.rotation.x = -Math.PI / 2;
    lineMesh.position.y = 0.012;
    gate.add(lineMesh);

    const poleGeo = new THREE.CylinderGeometry(0.045, 0.05, 1.65, 10);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3 });
    const redMat = new THREE.MeshStandardMaterial({ color: 0xcf3d5c, roughness: 0.35 });
    for (const x of [-1.48, 1.48]) {
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(x, 0.82, 0);
      gate.add(pole);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.22, 10), redMat);
      band.position.set(x, 1.38, 0);
      gate.add(band);
    }

    const boardMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.46, 0.06),
      new THREE.MeshBasicMaterial({ map: createGoalBoardTexture() })
    );
    boardMesh.position.set(1.48, 1.56, 0);
    gate.add(boardMesh);

    const tape = new THREE.Mesh(
      new THREE.PlaneGeometry(2.9, 0.075),
      new THREE.MeshBasicMaterial({ color: 0xf5c556, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
    );
    tape.position.set(0, 0.56, 0);
    gate.add(tape);

    gate.position.z = -5.2;
    group.add(gate);

    // Confetti petals
    const confetti = [];

    const petalGeo = new THREE.PlaneGeometry(0.075, 0.045);
    const palette = [0xf5c556, 0x79c6db, 0xffffff, 0x5be0b5];
    const confettiGroup = new THREE.InstancedMesh(petalGeo, new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide, transparent: true, opacity: 0
    }), 36);
    confettiGroup.frustumCulled = false;
    for (let i = 0; i < 36; i++) {
      const mesh = new THREE.Object3D();
      confettiGroup.setColorAt(i, new THREE.Color(palette[i % palette.length]));
      confetti.push({
        mesh, index: i,
        vx: (Math.random() - 0.5) * 2.4,
        vy: 1.2 + Math.random() * 1.8,
        vz: (Math.random() - 0.5) * 1.6,
        rx: Math.random() * 6,
        ry: Math.random() * 6,
      });
    }
    group.add(confettiGroup);

    this.scene.add(group);
    this.finishTrack = { group, turfMat, stripes, posts, gate, tape, confetti, confettiGroup };
    return this.finishTrack;
  }

  setFinishTrack(active, { dark = false } = {}) {
    if (!active && !this.finishTrack) return;
    const track = this.buildFinishTrack();
    this.finishState.active = Boolean(active);
    this.finishState.elapsed = 0;
    this.finishState.tapeSnapped = false;
    track.group.visible = Boolean(active);
    this.shadowDisc.visible = !active;
    if (active) {
      track.turfMat.color.setHex(dark ? 0x324964 : 0xd3eceb);
      track.gate.position.z = -5.2;
      track.tape.visible = true;
      track.tape.material.opacity = 0.92;
      for (const p of track.confetti) {
        p.mesh.position.set(0, 0.85, 0);
        p.vy = 1.2 + Math.random() * 1.8;
        track.confettiGroup.material.opacity = 0;
      }
      for (const actor of this.actors) {
        actor.wrapper.position.y = 0;
        actor.wrapper.rotation.set(0, 0, 0);
        this.applyExpression(actor, 'cheer');
      }
    } else {
      for (const actor of this.actors) {
        actor.wrapper.rotation.set(0, 0, 0);
      }
      this.resize();
    }
  }

  reactPanel(direction = -1) {
    this.panelLook = { yaw: direction * 0.42, until: this.clock.elapsedTime + 1.35 };
    for (const actor of this.actors) {
      this.applyExpression(actor, 'happy');
    }
  }

  triggerReadyPose() {
    this.readyPoseUntil = this.clock.elapsedTime + 1.1;
    for (const actor of this.actors) {
      this.applyExpression(actor, 'starry');
      actor.hop = 0.7;
    }
  }

  reparent(newContainer) {
    if (!newContainer || this.disposed || this.container === newContainer) return;
    this.resizeObserver?.disconnect();
    this.container = newContainer;
    newContainer.innerHTML = '';
    newContainer.appendChild(this.renderer.domElement);
    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(() => requestAnimationFrame(() => this.resize()));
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
    this.visible = newContainer.isConnected;
    this.resize();
    if (!this.raf) this.animate();
    else this.renderer.render(this.scene, this.camera);
  }

  resize() {
    if (this.disposed || !this.container) return;
    const w = Math.max(96, this.container.clientWidth || 200);
    const h = Math.max(96, this.container.clientHeight || 220);
    this.camera.aspect = w / h;
    if (this.finishState.active) {
      this.camera.position.set(1.05, 0.92, 3.05);
      this.camera.lookAt(0, 0.56, -0.35);
    } else {
      const count = this.mode === 'trophy' ? 1 : Math.max(1, this.actors.length);
      const halfWidth = count >= 2 ? 1.02 : this.mode === 'trophy' ? 0.56 : 0.58;
      const distance = Math.max(0.76, halfWidth / this.camera.aspect) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + 0.18;
      this.camera.position.set(0, 0.70, distance);
      this.camera.lookAt(0, 0.62, 0);
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  async parseGlbUrl(url, priority = 'high') {
    const buffer = await loadBattleAsset(url, { priority, signal: AbortSignal.timeout(35000) });
    return new Promise((resolve, reject) => {
      this.loader.parse(buffer, '', resolve, reject);
    }).catch(error => {
      void invalidateBattleAsset(url);
      throw error;
    });
  }

  trimScenes() {
    const cost = url => Math.max(4, (Number(new URL(url, document.baseURI).searchParams.get('v')?.split('-').at(-1)) || 1048576) * 8 / 1048576);
    const keys = [...this.preloaded.keys(), ...this.reusable.keys()];
    let size = keys.reduce((sum, key) => sum + cost(key), 0);
    while ((size > this.sceneBudget || keys.length > 8) && keys.length > 1) {
      const key = keys.shift();
      size -= cost(key);
      if (this.reusable.has(key)) {
        disposeObject(this.reusable.get(key).wrapper);
        this.reusable.delete(key);
      } else {
        this.preloaded.get(key)?.then(model => disposeObject(model?.scene));
        this.preloaded.delete(key);
      }
    }
  }

  // A prepared scene has one owner. Mounting consumes it without cloning a skeleton.
  preload(url) {
    if (!url || this.disposed || this.preloaded.has(url) || this.reusable.has(url) ||
        this.actors.some(actor => actor.url === url)) return;
    const task = this.parseGlbUrl(url, 'auto').catch(() => {
      if (this.preloaded.get(url) === task) this.preloaded.delete(url);
      return null;
    });
    this.preloaded.set(url, task);
    this.trimScenes();
    return task;
  }

  async takeModel(url) {
    const pending = this.preloaded.get(url);
    if (pending) prioritizeBattleAsset(url);
    this.preloaded.delete(url);
    return (await pending) || this.parseGlbUrl(url);
  }

  async setActors(specs) {
    const seq = ++this.loadSeq;
    // Trophy mode is strictly single-protagonist showcase (no awkward 3-character crowd)
    const actorLimit = this.mode === 'duo' ? 2 : 1;
    const list = (specs || []).filter(s => s?.modelUrl).slice(0, actorLimit);
    if (list.length && list.length === this.actors.length &&
        list.every((spec, index) => spec.id === this.actors[index].id)) {
      this.setMood(list[0].expression, list[0].animUrl);
      return;
    }
    if (this.mode !== 'trophy') this.clearActors();
    const display = (actor, index) => {
      if (this.mode === 'trophy') this.clearActors();
      actor.slot = index;
      actor.wrapper.position.set(list.length === 1 ? 0 : index === 0 ? -0.44 : 0.44, 0, 0);
      this.actors.push(actor);
      this.actors.sort((a, b) => a.slot - b.slot);
      this.scene.add(actor.wrapper);
      this.resize();
      this.renderer.render(this.scene, this.camera);
    };
    await Promise.all(list.map(async (spec, index) => {
      try {
        if (spec.animUrl) void this.loadClip(spec.animUrl);
        const cached = this.reusable.get(spec.modelUrl);
        if (cached) {
          this.reusable.delete(spec.modelUrl);
          this.applyExpression(cached, spec.expression || 'normal');
          if (spec.animUrl) void this.applyAnimation(cached, spec.animUrl);
          display(cached, index);
          return;
        }
        const gltf = await this.takeModel(spec.modelUrl);
        if (this.disposed || seq !== this.loadSeq) { disposeObject(gltf.scene); return null; }
        const root = gltf.scene;
        const box = new THREE.Box3().setFromObject(root);
        const size = box.getSize(new THREE.Vector3());
        const scale = size.y > 0 ? 1.15 / size.y : 1;
        root.scale.setScalar(scale);
        box.setFromObject(root);
        root.position.y -= box.min.y;

        const [sx, sy, sz] = list.length === 1 ? [0, 0, 0] : [index === 0 ? -0.44 : 0.44, 0, 0];
        const wrapper = new THREE.Group();
        wrapper.position.set(sx, sy, sz);
        wrapper.add(root);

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
          url: spec.modelUrl,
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
          hop: 0.6,
          mood: spec.expression || 'normal',
          phase: index * 1.15,
        };
        wrapper.userData.battleActor = actor;
        this.applyExpression(actor, actor.mood);
        if (spec.animUrl) void this.applyAnimation(actor, spec.animUrl);
        display(actor, index);
      } catch {
        return null;
      }
    }));

    if (!this.disposed && seq === this.loadSeq && this.actors.length === 1) {
      this.actors[0].wrapper.position.x = 0;
    }
  }

  loadClip(url) {
    if (!clipCache.has(url)) {
      if (clipCache.size >= 24) clipCache.delete(clipCache.keys().next().value);
      clipCache.set(url, loadBattleAsset(url, { signal: AbortSignal.timeout(6000) }).then(parseUmac).catch(() => {
        clipCache.delete(url);
        return null;
      }));
    }
    return clipCache.get(url);
  }

  async applyAnimation(actor, animUrl) {
    if (!actor || !animUrl) return;
    try {
      const ticket = actor.motionTicket = (actor.motionTicket || 0) + 1;
      const clip = await this.loadClip(animUrl);
      if (!clip || this.disposed || actor.motionTicket !== ticket) return;
      actor.action?.fadeOut(0.2);
      const compatible = clip.tracks.filter(track => actor.root.getObjectByName(track.name.split('.')[0]));
      if (!compatible.length) return;
      actor.clips ??= new Map();
      if (!actor.clips.has(animUrl)) actor.clips.set(animUrl, new THREE.AnimationClip(clip.name, clip.duration, compatible));
      actor.action = actor.mixer.clipAction(actor.clips.get(animUrl));
      actor.action.reset().fadeIn(0.2).play();
    } catch { /* Graceful procedural idle fallback. */ }
  }

  applyExpression(actor, exprId) {
    const expr = EXPRESSIONS.find(item => item.id === exprId) || EXPRESSIONS[0];
    actor.mood = expr.id;
    actor.motionStart = this.clock.elapsedTime;
    for (const mat of actor.cheekMats) mat.opacity = 0;
    for (const map of actor.uvMats.eye) map.offset.set(expr.eye[0], expr.eye[1]);
    for (const map of actor.uvMats.mouth) map.offset.set(expr.mouth[0], expr.mouth[1]);
    for (const map of actor.uvMats.brow) map.offset.set(expr.brow[0], expr.brow[1]);
  }

  setMood(moodId, animUrl) {
    for (const actor of this.actors) {
      this.applyExpression(actor, moodId);
      if (['happy', 'starry', 'cheer'].includes(moodId)) actor.hop = 0.9;
      if (animUrl) void this.applyAnimation(actor, animUrl);
    }
  }

  setEnergy(level) {
    this.energy = Math.min(1, Math.max(0, Number(level) || 0));
  }

  clearActors() {
    for (const actor of this.actors) {
      actor.mixer.stopAllAction();
      this.scene.remove(actor.wrapper);
      if (this.disposed || this.reusable.has(actor.url)) disposeObject(actor.wrapper);
      else this.reusable.set(actor.url, actor);
    }
    this.actors = [];
    this.trimScenes();
  }

  animate() {
    if (this.disposed || !this.visible || !this.container?.isConnected) { this.raf = 0; return; }
    this.raf = requestAnimationFrame(() => this.animate());
    if (document.hidden) return;
    const rawDt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    // 3D Turf Finish-Line Cinematic
    let dt = rawDt;
    if (this.finishState.active && this.finishTrack) {
      this.finishState.elapsed += rawDt;
      const e = this.finishState.elapsed;
      // Photo-finish slow-mo window right as the character breaks the tape (1.00s - 1.38s)
      const slowMo = (e > 0.96 && e < 1.38) ? 0.24 : e >= 1.38 ? 0.45 : 1.0;
      dt = rawDt * slowMo;
      const speed = e < 1.35 ? 6.2 * slowMo : Math.max(0.4, (2.2 - e) * 2.4);
      this.finishTrack.posts.position.z = ((this.finishTrack.posts.position.z + speed * rawDt) % 1.6);
      this.finishTrack.stripes.position.z = ((this.finishTrack.stripes.position.z + speed * rawDt) % 2.0);
      this.finishTrack.gate.position.z = Math.min(2.6, this.finishTrack.gate.position.z + speed * rawDt * 0.88);

      if (!this.finishState.tapeSnapped && this.finishTrack.gate.position.z >= -0.08) {
        this.finishState.tapeSnapped = true;
        this.finishTrack.tape.material.opacity = 0;
        for (const p of this.finishTrack.confetti) {
          p.mesh.position.set((Math.random() - 0.5) * 0.5, 0.72, 0);
          this.finishTrack.confettiGroup.material.opacity = 0.95;
        }
      }
      if (this.finishState.tapeSnapped) {
        for (const p of this.finishTrack.confetti) {
          p.mesh.position.x += p.vx * rawDt;
          p.mesh.position.y += p.vy * rawDt;
          p.mesh.position.z += p.vz * rawDt;
          p.vy -= 3.2 * rawDt;
          p.mesh.rotation.x += p.rx * rawDt;
          p.mesh.rotation.y += p.ry * rawDt;
          p.mesh.updateMatrix();
          this.finishTrack.confettiGroup.setMatrixAt(p.index, p.mesh.matrix);
        }
        const petals = this.finishTrack.confettiGroup;
        petals.instanceMatrix.needsUpdate = true;
        petals.material.opacity = Math.max(0, petals.material.opacity - rawDt * 0.55);
      }
      // Subtle heroic camera swing toward finish line
      const camYaw = Math.min(1, e / 1.4);
      this.camera.position.set(1.15 - camYaw * 0.65, 0.94 - camYaw * 0.14, 3.05 - camYaw * 0.42);
      this.camera.lookAt(0, 0.56, -0.25);
    }

    for (const actor of this.actors) {
      actor.limbs.forEach((bone, i) => { if (bone) bone.rotation.x -= actor.previousPose[i]; });
      actor.mixer.update(dt);
      const age = t - (actor.motionStart ?? t);
      actor.motionStart ??= t;
      const isSprinting = this.finishState.active && this.finishState.elapsed < 1.48;
      const isReady = t < this.readyPoseUntil;
      const stumble = actor.mood === 'dizzy' ? Math.sin(Math.PI * Math.min(1, age / 1.1)) : 0;
      const stride = isSprinting ? Math.sin(t * 20) * 1.15 : (actor.mood === 'cheer' ? Math.sin(age * 14) * 0.7 : 0);
      const offsets = actor.previousPose;
      offsets[0] = stride * 0.52 - stumble * 0.55 - (isReady ? 0.25 : 0);
      offsets[1] = -stride * 0.52 - stumble * 0.55 - (isReady ? 0.12 : 0);
      offsets[2] = Math.max(0, -stride) * 0.50 + stumble * 0.7 + (isReady ? 0.28 : 0);
      offsets[3] = Math.max(0, stride) * 0.50 + stumble * 0.7 + (isReady ? 0.20 : 0);
      offsets[4] = -stride * 0.42 - stumble * 0.65;
      offsets[5] = stride * 0.42 - stumble * 0.65;
      actor.limbs.forEach((bone, i) => { if (bone) bone.rotation.x += offsets[i]; });
      actor.wrapper.rotation.z = stumble * 0.28;
      actor.wrapper.rotation.x = isSprinting ? 0.14 : (isReady ? 0.12 : stumble * 0.32);

      const beatScale = 1 + this.energy * 0.04;
      actor.wrapper.scale.set(1, beatScale, 1);
      if (isSprinting) {
        actor.wrapper.position.y = actor.baseY + Math.abs(Math.sin(t * 20)) * 0.075;
      } else if (actor.hop > 0) {
        actor.hop = Math.max(0, actor.hop - rawDt * 2.5);
        actor.wrapper.position.y = actor.baseY + Math.min(0.10, Math.sin(actor.hop * Math.PI) * 0.10);
      } else {
        actor.wrapper.position.y = actor.baseY + Math.sin(t * 2.1 + actor.phase) * 0.009;
      }

      if (!actor.action && !isSprinting) {
        const lookTurn = t < this.panelLook.until ? this.panelLook.yaw * 0.35 : 0;
        actor.wrapper.rotation.y += ((Math.sin(t * 1.3 + actor.phase) * (0.05 + this.energy * 0.07) + lookTurn) - actor.wrapper.rotation.y) * 0.12;
      }
      if (actor.head && actor.headBase) {
        const targetYaw = t < this.panelLook.until
          ? this.panelLook.yaw
          : THREE.MathUtils.clamp(this.pointer.x * 0.34, -0.42, 0.42);
        const targetPitch = THREE.MathUtils.clamp(-this.pointer.y * 0.16, -0.22, 0.22);
        actor.head.rotation.y += (actor.headBase.y + targetYaw - actor.head.rotation.y) * 0.12;
        actor.head.rotation.x += (actor.headBase.x + targetPitch - actor.head.rotation.x) * 0.12;
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    for (const model of this.preloaded.values()) model.then(value => disposeObject(value?.scene));
    this.preloaded.clear();
    for (const actor of this.reusable.values()) disposeObject(actor.wrapper);
    this.reusable.clear();
    cancelAnimationFrame(this.raf);
    this.resizeObserver?.disconnect();
    this.visibilityObserver?.disconnect();
    this.renderer.domElement.removeEventListener('pointermove', this.onPointerMove);
    this.renderer.domElement.removeEventListener('click', this.onClick);
    this.clearActors();
    if (this.finishTrack) {
      this.scene.remove(this.finishTrack.group);
      disposeObject(this.finishTrack.group);
    }
    this.scene.remove(this.shadowDisc);
    disposeObject(this.shadowDisc);
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }
}
