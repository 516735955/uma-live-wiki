import { timeoutSignal } from '../request-signal.js';
import * as THREE from '/src/web/vendor/three/three.module.min.js';
import { GLTFLoader } from '/src/web/vendor/three/GLTFLoader.js';
import { prioritizeBattleAsset, invalidateBattleAsset, loadBattleAsset, prefetchBattleAsset } from '/src/web/frontend/battle/asset-cache.js';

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
const raceFaces = {
  downcast: { eye: [0, .25], mouth: [0, .25], brow: [.5, .25] },
  sprint: { eye: [0, 0], mouth: [.25, 0], brow: [0, 0] },
  win: { eye: [.25, .25], mouth: [.5, 0], brow: [.25, 0] },
};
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

function createTrackBarrier() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#234d64';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#c8ebe3';
  ctx.fillRect(0, 3, 512, 5);
  ctx.fillStyle = '#61bdb8';
  ctx.fillRect(0, 88, 512, 21);
  for (let i = 0; i < 3; i++) {
    const x = 117 + i * 86;
    ctx.fillStyle = i === 2 ? '#f6d592' : '#d5f6ee';
    ctx.beginPath();
    ctx.moveTo(x, 20);
    ctx.lineTo(x + 63, 20);
    ctx.lineTo(x + 17, 76);
    ctx.lineTo(x - 46, 76);
    ctx.fill();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.repeat.x = 9;
  return new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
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

// Positive Z points toward the camera. Each runner crosses the stripe at local t=0.
const finishCrossing = 1.35;
const clamp01 = x => Math.max(0, Math.min(1, x));
const ease = x => THREE.MathUtils.smoothstep(x, 0, 1);
function finishLag(lengths) {
  // Preserve the photo finish at small margins. Compress long gaps to fit the replay.
  if (!(lengths > 0)) return 0;
  return Math.min(1.12, .62 * (1 - Math.exp(-lengths / 3.5)) + .48 * Math.log1p(lengths) / Math.log1p(900));
}

const brakingTime = lag => .64 - .26 * lag;
function runnerZ(time, lag) {
  const stop = brakingTime(lag);
  const t = Math.min(time, stop);
  return 2.05 * (t <= 0 ? t : t * (1 - .5 * t / stop));
}

function prepareRunner(actor) {
  actor.motionTicket = (actor.motionTicket || 0) + 1;
  actor.limbs.forEach((bone, i) => {
    if (bone && actor.previousPose[i]) bone.rotation.x -= actor.previousPose[i];
  });
  actor.previousPose.fill(0);
  actor.mixer.stopAllAction();
  actor.action = null;
  actor.hop = 0;
  if (actor.head) actor.head.rotation.copy(actor.headBase);
  const rig = {};
  for (const name of ['Hip', 'Waist', 'Chest', 'Neck', 'Head', 'Shoulder_L', 'Shoulder_R',
    'Arm_L', 'Arm_R', 'Elbow_L', 'Elbow_R', 'Wrist_L', 'Wrist_R',
    'Thigh_L', 'Thigh_R', 'Knee_L', 'Knee_R', 'Ankle_L', 'Ankle_R']) {
    const bone = actor.root.getObjectByName(name);
    if (bone) rig[name] = { bone, bind: bone.quaternion.clone(), origin: bone.position.clone() };
  }
  actor.rig = rig;
}

function resetRunner(actor) {
  for (const { bone, bind, origin } of Object.values(actor.rig)) {
    bone.quaternion.copy(bind);
    bone.position.copy(origin);
  }
}

const swing = new THREE.Euler();
function poseRunner(actor, time, lag) {
  const { rig, wrapper } = actor;
  resetRunner(actor);
  const z = runnerZ(time, lag);
  const stride = 1 - ease(time / brakingTime(lag));
  const rest = 1 - stride;
  const phase = 7.6 * z + actor.phase;
  const step = Math.sin(phase);
  const breath = Math.sin(time * 6 + actor.phase) * rest;
  const winner = lag === 0;
  const flight = winner ? clamp01((time - .64) / .46) : 0;
  const jump = 4 * flight * (1 - flight);
  const crouch = winner ? ease((time - .39) / .16) - ease((time - .55) / .09)
    + .72 * (ease((time - 1.08) / .12) - ease((time - 1.2) / .21)) : 0;
  // Carry the outside arm through take-off, landing and the final salute.
  const salute = winner ? ease((time - .51) / .26) - .35 * ease((time - 1) / .21)
    + .28 * ease((time - 1.21) / .24) - .93 * ease((time - 1.77) / .42) : 0;
  const bend = (name, x, z = 0, y = 0) => {
    const joint = rig[name];
    if (joint) joint.bone.quaternion.setFromEuler(swing.set(x, y, z, 'XYZ')).multiply(joint.bind);
  };
  for (const side of [1, -1]) {
    const limb = side === 1 ? '_L' : '_R';
    const lead = side * step;
    const recovery = Math.max(0, side * Math.cos(phase));
    const knee = .16 + 1.22 * recovery * recovery + .34 * Math.max(0, lead);
    const raise = side === -1 ? salute : 0;
    const tuck = side === 1 ? .93 * jump : .31 * jump;
    bend('Thigh' + limb, (-.85 * lead - .27) * stride - .42 * crouch - .48 * tuck);
    bend('Knee' + limb, knee * stride + .79 * crouch + tuck);
    bend('Ankle' + limb, (.35 * lead - .44 * recovery) * stride - .37 * crouch + .29 * tuck);
    bend('Arm' + limb, (1.02 * lead + .07) * stride - .13 * rest + .34 * crouch,
      side * (-1.03 + 1.69 * raise + (side === 1 ? .78 * jump + .18 * salute : 0) + .033 * breath),
      -side * (.17 * stride + .41 * raise));
    bend('Elbow' + limb, -side * (1.22 * stride + .39 * rest + .17 * lead * stride - .12 * raise));
    bend('Wrist' + limb, .16 * raise, .11 * side * salute);
  }
  bend('Waist', .27 * stride + .17 * crouch + (winner ? -.04 * jump : .064 * rest + .028 * breath),
    -.06 * salute, .17 * stride * step);
  bend('Chest', .025 * breath, 0, -.09 * salute);
  bend('Head', -.21 * stride - .04 * rest - .046 * salute, .051 * step * stride - .096 * salute, -.105 * step * stride);
  wrapper.rotation.set(0, .08 * rest, .041 * step * stride);
  wrapper.position.y = actor.baseY - .020 * stride * Math.cos(phase * 2) + .205 * jump - .036 * crouch;
  wrapper.position.z = z;
}

export class BattleStage3D {
  constructor(container, { mode = 'pet', onTap, onContextLost, reducedMotion = false } = {}) {
    this.container = container;
    this.mode = mode;
    this.onTap = onTap;
    this.onContextLost = onContextLost;
    this.reducedMotion = Boolean(reducedMotion);
    this.paused = false;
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
    this.modelDownloads = new Map();
    this.clock = new THREE.Clock();
    this.loadSeq = 0;
    this.finishTrack = null;
    this.finishState = { active: false };
    this.onVisibilityChange = () => {
      if (!document.hidden && this.visible && !this.paused && !this.reducedMotion && !this.raf) this.animate();
    };
    this.initScene();
  }

  initScene() {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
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
      if (this.finishState.active) return;
      this.onPointerMove(event);
      let actor;
      let nearest = Infinity;
      for (const candidate of this.actors) {
        if (!candidate.wrapper.visible) continue;
        candidate.wrapper.getWorldPosition(this.hitPoint).project(this.camera);
        const { x, y } = this.hitPoint;
        if (candidate.head) candidate.head.getWorldPosition(this.hitPoint).project(this.camera);
        else candidate.wrapper.getWorldPosition(this.hitPoint).setY(1.15).project(this.camera);
        const dx = this.hitPoint.x - x, dy = this.hitPoint.y - y;
        const t = THREE.MathUtils.clamp(((this.pointer.x - x) * dx + (this.pointer.y - y) * dy) /
          Math.max(0.0001, dx * dx + dy * dy), 0, 1);
        const gap = Math.hypot(x + t * dx - this.pointer.x, y + t * dy - this.pointer.y);
        if (gap < nearest) { nearest = gap; actor = candidate; }
      }
      if (actor && nearest < 0.28) this.onTap?.(actor);
    };
    this.onContextLostEvent = event => {
      event.preventDefault();
      cancelAnimationFrame(this.raf);
      this.raf = 0;
      this.onContextLost?.();
    };
    this.resize();
    this.renderer.domElement.addEventListener('pointermove', this.onPointerMove, { passive: true });
    this.renderer.domElement.addEventListener('click', this.onClick);
    if (this.onContextLost) this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostEvent);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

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
    const turf = new THREE.Mesh(new THREE.PlaneGeometry(25, 28), turfMat);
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

    const barrier = createTrackBarrier();
    const sidePanel = new THREE.PlaneGeometry(23, .58);
    for (const side of [-1, 1]) {
      const wall = new THREE.Mesh(sidePanel, barrier);
      wall.rotation.y = -side * Math.PI / 2;
      wall.position.set(side * 2.12, .29, -5);
      group.add(wall);
    }

    // JRA white inner & outer rails
    const railMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.35, metalness: 0.05 });
    const railGeo = new THREE.CylinderGeometry(0.032, 0.032, 20, 8);
    railGeo.rotateX(Math.PI / 2);
    const railEdges = [-2.08, 2.08];
    for (const x of railEdges) {
      const topRail = new THREE.Mesh(railGeo, railMat);
      topRail.position.set(x, 0.44, -3);
      group.add(topRail);
    }
    const postGeo = new THREE.CylinderGeometry(0.025, 0.025, 0.48, 6);
    const posts = new THREE.Group();
    for (let z = -11; z <= 5; z += 1.6) {
      for (const x of railEdges) {
        const post = new THREE.Mesh(postGeo, railMat);
        post.position.set(x, 0.24, z);
        posts.add(post);
      }
    }
    group.add(posts);

    for (const x of [-1.28, 0, 1.28]) {
      const lane = new THREE.Mesh(new THREE.PlaneGeometry(.018, 20), railMat);
      lane.rotation.x = -Math.PI / 2;
      lane.position.set(x, .005, -3);
      group.add(lane);
    }
    const shadows = Array.from({ length: 4 }, () => createSoftShadowDisc(.42));
    for (const shadow of shadows) group.add(shadow);

    // The gate and finish stripe share a fixed world-space origin.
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
      new THREE.BoxGeometry(.48, .24, .035),
      new THREE.MeshBasicMaterial({ map: createGoalBoardTexture() })
    );
    boardMesh.position.set(1.48, 1.28, .09);
    gate.add(boardMesh);

    const tape = new THREE.Mesh(
      new THREE.PlaneGeometry(2.9, .048),
      new THREE.MeshBasicMaterial({ color: 0xf5c556, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
    );
    tape.position.set(0, .39, 0);
    gate.add(tape);

    const ends = [-1, 1].map(side => {
      const end = new THREE.Mesh(new THREE.PlaneGeometry(1.45, .048).translate(-side * .725, 0, 0),
        tape.material.clone());
      end.position.set(side * 1.45, .39, 0);
      gate.add(end);
      return end;
    });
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
    if (confettiGroup.instanceColor) confettiGroup.instanceColor.needsUpdate = true;
    group.add(confettiGroup);

    this.scene.add(group);
    this.finishTrack = { group, gate, turfMat, tape, ends, confetti, confettiGroup, shadows, boardMesh };
    return this.finishTrack;
  }

  setFinishTrack(active, { dark = false, gaps = [], elapsed = 0 } = {}) {
    if (!active && !this.finishState.active) return;
    const track = this.buildFinishTrack();
    const state = { active, lags: gaps.map(finishLag), started: performance.now() - elapsed, tapeSnapped: false };
    this.finishState = state;
    track.group.visible = active;
    this.shadowDisc.visible = !active && this.mode !== 'room';
    if (active) {
      track.turfMat.color.setHex(dark ? 0x223956 : 0xb7e1df);
      track.gate.scale.x = this.seats > 2 ? 1.37 : 1.12;
      track.tape.visible = true;
      track.confettiGroup.material.opacity = 0;
      track.shadows.forEach((shadow, index) => { shadow.visible = index < this.actors.length; });
      for (const actor of this.actors) {
        if (actor.rig) resetRunner(actor);
        prepareRunner(actor);
      }
      const overlay = this.container.closest('.bg-finish-stage-wrap');
      overlay?.style.setProperty('--jump', -elapsed + 'ms');
      overlay?.querySelectorAll('.bg-finish-lanes b').forEach((label, slot) => {
        label.style.setProperty('--cross', (finishCrossing + (state.lags[slot] ?? 0)) + 's');
      });
      overlay?.classList.add('is-running');
    } else {
      this.container.closest('.bg-finish-stage-wrap')?.classList.remove('is-running');
      for (const actor of this.actors) {
        if (actor.rig) resetRunner(actor);
        actor.rig = null;
        actor.wrapper.rotation.set(0, 0, 0);
        const slot = actor.slot ?? 0;
        actor.wrapper.position.set((slot - (this.seats - 1) / 2) * (this.mode === 'room' ? 1.14 : .88), actor.baseY, 0);
        this.applyExpression(actor, 'normal');
        if (actor.motionUrl) void this.applyAnimation(actor, actor.motionUrl);
      }
    }
    this.resize();
    if (active) this.drawFinish(elapsed / 1000);
  }

  drawFinish(elapsed) {
    const track = this.finishTrack;
    const state = this.finishState;
    const time = elapsed - finishCrossing;
    const leader = runnerZ(time, 0);
    const count = this.seats || this.actors.length;
    const lastLag = Math.max(0, ...state.lags);
    const last = runnerZ(time - lastLag, lastLag);
    const center = (leader + last) / 2;
    const portrait = this.camera.aspect < 1;
    const approach = 1 - ease(elapsed / finishCrossing);
    const angle = (portrait || count > 2 ? -.17 : -.25) * approach + (portrait || count > 2 ? .035 : .12) * ease(elapsed / 1.25) * (1 - ease(time / 1.2));
    const distance = Math.max(4.25, (count > 2 ? count * 2.18 : count === 2 ? 5 : 3.24) / this.camera.aspect) + .52 * (leader - last);
    this.camera.position.set(Math.sin(angle) * distance, 1.46 + .38 * (1 - ease(time / 1.1)) - .72 * approach + .19 * (leader - last),
      center + Math.cos(angle) * distance);
    this.camera.lookAt(0, .43 - .075 * (leader - last), center);
    this.camera.updateMatrixWorld();
    const edge = this.hitPoint.set(1.76 * track.gate.scale.x, 1.43, .12).project(this.camera);
    track.boardMesh.visible = !portrait && edge.x < .98 && edge.y < .98;
    this.actors.forEach((actor, i) => {
      const lag = state.lags[actor.slot] ?? 0;
      const local = time - lag;
      const face = local < .08 ? 'sprint' : lag === 0 ? 'win' : local < .65 ? 'normal' : 'sprint';
      if (actor.mood !== face) this.applyExpression(actor, face);
      actor.wrapper.position.x = (actor.slot - (count - 1) / 2) * (count > 2 ? .88 : 1.1);
      poseRunner(actor, local, lag);
      track.shadows[i].position.set(actor.wrapper.position.x, .015, actor.wrapper.position.z);
      track.shadows[i].material.opacity = 1 - 2.7 * Math.max(0, actor.wrapper.position.y - actor.baseY);
    });
    if (time >= 0 && !state.tapeSnapped) {
      track.tape.visible = false;
      state.tapeSnapped = true;
      for (const p of track.confetti) {
        p.x = (Math.random() - .5) * 1.85;
        p.vy = 1.5 + Math.random() * 1.85;
      }
    }
    for (const end of track.ends) {
      end.visible = state.tapeSnapped && time < .75;
      if (!end.visible) continue;
      const side = Math.sign(end.position.x);
      end.rotation.set(time * 8, side * Math.min(1.72, time * 3.5), side * time * .56);
      end.material.opacity = .93 * clamp01(1 - time / .75);
    }
    if (!state.tapeSnapped) return;
    for (const p of track.confetti) {
      p.mesh.position.set(p.x + p.vx * time, .67 + time * (p.vy - 2 * time), p.vz * time);
      p.mesh.rotation.set(p.rx * time, p.ry * time, time * 3);
      p.mesh.updateMatrix();
      track.confettiGroup.setMatrixAt(p.index, p.mesh.matrix);
    }
    track.confettiGroup.instanceMatrix.needsUpdate = true;
    track.confettiGroup.material.opacity = .95 * clamp01(2.1 - time);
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
    const { clientWidth: w, clientHeight: h } = this.container;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    const count = this.mode === 'trophy' ? 1 : Math.max(1, this.actors.length);
    const viewport = this.container.ownerDocument.documentElement;
    const stageHeight = Math.min(h, w / (this.mode === 'room' ? Math.max(1, this.seats) * .75 : count > 1 ? 1.36 : .78),
      viewport.clientWidth <= 820 ? 202 : 306, viewport.clientHeight * 0.42);
    const installedLobby = viewport.dataset?.client && this.container.closest('.bg-oshi-stage');
    const installedTrophy = viewport.dataset?.client && this.container.closest('.bg-trophy-canvas');
    this.camera.zoom = this.mode === 'feature' ? Math.min(1.04, w / (h * .94))
      : installedLobby ? Math.min(1.04, w / (h * .78))
      : installedTrophy ? Math.min(.95, w / (h * .88)) : stageHeight / h;
    if (this.finishState.active) {
      this.camera.zoom = 1;
    } else {
      const distance = 0.76 / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) + 0.18;
      this.camera.position.set(0, 0.70, distance);
      this.camera.lookAt(0, 0.62, 0);
    }
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  retainDownloads(keep = []) {
    for (const [controller, { url }] of this.modelDownloads) {
      if (!keep.includes(url)) controller.abort();
    }
  }

  async parseGlbUrl(url, priority = 'high') {
    const controller = new AbortController();
    this.modelDownloads.set(controller, { url, priority });
    const timeout = setTimeout(() => controller.abort(),35000);
    let buffer;
    try {
      buffer = await loadBattleAsset(url, { priority, signal: controller.signal });
    } finally {
      clearTimeout(timeout);
      this.modelDownloads.delete(controller);
    }
    return new Promise((resolve, reject) => {
      this.loader.parse(buffer, '', resolve, reject);
    }).catch(error => {
      void invalidateBattleAsset(url);
      throw error;
    });
  }

  trimScenes() {
    const cost = url => Math.max(4, (Number(new URL(url, document.baseURI).searchParams.get('v')?.split('-').pop()) || 1048576) * 8 / 1048576);
    // Retire past actors before scenes being prepared for the current question.
    const keys = [...this.reusable.keys(), ...this.preloaded.keys()];
    let size = keys.reduce((sum, key) => sum + cost(key), 0);
    while ((size > this.sceneBudget || keys.length > 8) && keys.length > 1) {
      const key = keys.shift();
      size -= cost(key);
      if (this.reusable.has(key)) {
        disposeObject(this.reusable.get(key).wrapper);
        this.reusable.delete(key);
      } else {
        for (const [controller, download] of this.modelDownloads)
          if (download.url === key && download.priority === 'low') controller.abort();
        this.preloaded.get(key)?.then(model => disposeObject(model?.scene));
        this.preloaded.delete(key);
      }
    }
  }

  // A prepared scene has one owner. Mounting consumes it without cloning a skeleton.
  preload(url) {
    if (!url || this.disposed || this.reusable.has(url) || this.actors.some(actor => actor.url === url)) return;
    if (this.preloaded.has(url)) return this.preloaded.get(url);
    const task = this.parseGlbUrl(url, 'low').catch(() => {
      if (this.preloaded.get(url) === task) this.preloaded.delete(url);
      return null;
    });
    this.preloaded.set(url, task);
    this.trimScenes();
    return task;
  }

  async takeModel(url, seq) {
    const pending = this.preloaded.get(url);
    if (pending) prioritizeBattleAsset(url);
    this.preloaded.delete(url);
    const result = await pending;
    if (result) return result;
    if (this.disposed || seq !== this.loadSeq) return null;
    return this.parseGlbUrl(url);
  }

  async setActors(specs) {
    const seq = ++this.loadSeq;
    const actorLimit = this.mode === 'room' ? 4 : this.mode === 'duo' ? 2 : 1;
    const list = (specs || []).filter(s => s?.modelUrl).slice(0, actorLimit);
    this.container.classList.remove('pending-cast');
    this.shadowDisc.visible = this.mode !== 'room';
    this.seats = this.mode === 'room' ? (list[0]?.seats || list.length) : list.length;
    const place = (actor, index) => {
      const slot = list[index].slot ?? index;
      actor.slot = slot;
      actor.phase = slot * 1.15;
      actor.wrapper.position.set((slot - (this.seats - 1) / 2) * (this.mode === 'room' ? 1.14 : .88), 0, 0);
    };
    if (list.length && list.length === this.actors.length &&
        list.every((spec, index) => spec.id === this.actors[index].id && spec.modelUrl === this.actors[index].url)) {
      this.actors.forEach((actor, i) => {
        place(actor, i);
        this.applyExpression(actor, list[i].expression || 'normal');
        if (list[i].animUrl) void this.applyAnimation(actor, list[i].animUrl);
      });
      this.resize();
      return;
    }
    const retained = new Map();
    if (this.mode === 'room') {
      this.actors = this.actors.filter(actor => {
        const i = list.findIndex((s, j) => s.modelUrl === actor.url && !retained.has(j));
        if (i < 0) return true;
        retained.set(i, actor);
        return false;
      });
    }
    if (this.mode !== 'trophy') this.clearActors();
    if (list.length && this.mode !== 'room' && this.mode !== 'trophy') this.container.classList.add('pending-cast');
    const display = (actor, index) => {
      if (this.mode === 'trophy') this.clearActors();
      place(actor, index);
      this.actors.push(actor);
      this.actors.sort((a, b) => a.slot - b.slot);
      this.scene.add(actor.wrapper);
      this.resize();
      this.renderer.render(this.scene, this.camera);
    };
    await Promise.all(list.map(async (spec, index) => {
      try {
        if (spec.animUrl) void this.loadClip(spec.animUrl);
        const cached = retained.get(index) || this.reusable.get(spec.modelUrl);
        if (cached) {
          if (!retained.has(index)) this.reusable.delete(spec.modelUrl);
          cached.id = spec.id;
          cached.characterId = spec.characterId;
          this.applyExpression(cached, spec.expression || 'normal');
          if (spec.animUrl) void this.applyAnimation(cached, spec.animUrl);
          display(cached, index);
          return;
        }
        const gltf = await this.takeModel(spec.modelUrl, seq);
        if (!gltf) return null;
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

    if (seq === this.loadSeq && !this.disposed) this.container.classList.remove('pending-cast');
    if (this.mode !== 'room' && !this.disposed && seq === this.loadSeq && this.actors.length === 1) {
      this.actors[0].wrapper.position.x = 0;
    }
  }

  loadClip(url) {
    if (!clipCache.has(url)) {
      if (clipCache.size >= 24) clipCache.delete(clipCache.keys().next().value);
      let task;
      task = loadBattleAsset(url, { signal: timeoutSignal(6000) }).then(bytes => {
        try { return parseUmac(bytes); }
        catch (error) { void invalidateBattleAsset(url); throw error; }
      }).catch(() => {
        if (clipCache.get(url) === task) clipCache.delete(url);
        return null;
      });
      clipCache.set(url, task);
    }
    return clipCache.get(url);
  }

  async applyAnimation(actor, animUrl) {
    if (!actor || !animUrl || actor.rig) return;
    try {
      actor.motionUrl = animUrl;
      const ticket = actor.motionTicket = (actor.motionTicket || 0) + 1;
      const clip = await this.loadClip(animUrl);
      if (!clip || this.disposed || actor.motionTicket !== ticket) return;
      const compatible = clip.tracks.filter(track => actor.root.getObjectByName(track.name.split('.')[0]));
      if (!compatible.length) return;
      actor.clips ??= new Map();
      if (!actor.clips.has(animUrl)) actor.clips.set(animUrl, new THREE.AnimationClip(clip.name, clip.duration, compatible));
      const next = actor.mixer.clipAction(actor.clips.get(animUrl));
      if (next === actor.action && next.isRunning()) return;
      const previous = actor.action;
      next.reset().setEffectiveWeight(1).play();
      if (previous?.isRunning()) next.crossFadeFrom(previous, 0.36, false);
      actor.action = next;
    } catch { /* Graceful procedural idle fallback. */ }
  }

  applyExpression(actor, exprId) {
    const expr = raceFaces[exprId] || EXPRESSIONS.find(item => item.id === exprId) || EXPRESSIONS[0];
    actor.mood = expr.id || exprId;
    actor.motionStart = this.clock.elapsedTime;
    for (const mat of actor.cheekMats) mat.opacity = 0;
    for (const map of actor.uvMats.eye) map.offset.set(expr.eye[0], expr.eye[1]);
    for (const map of actor.uvMats.mouth) map.offset.set(expr.mouth[0], expr.mouth[1]);
    for (const map of actor.uvMats.brow) map.offset.set(expr.brow[0], expr.brow[1]);
  }

  setMood(moodId, animUrl) {
    for (const actor of this.actors) {
      this.applyExpression(actor, moodId);
      if (animUrl) void this.applyAnimation(actor, animUrl);
    }
  }

  setEnergy(level) {
    this.energy = Math.min(1, Math.max(0, Number(level) || 0));
  }

  clearActors() {
    for (const actor of this.actors) {
      actor.motionTicket = (actor.motionTicket || 0) + 1;
      actor.mixer.stopAllAction();
      this.scene.remove(actor.wrapper);
      if (this.disposed || this.reusable.has(actor.url)) disposeObject(actor.wrapper);
      else this.reusable.set(actor.url, actor);
    }
    this.actors = [];
    this.trimScenes();
  }

  setPaused(paused) {
    this.paused = Boolean(paused);
    if (this.paused) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    } else if (!this.disposed && this.visible && !document.hidden && !this.reducedMotion && !this.raf) {
      this.clock.getDelta();
      this.animate();
    }
  }

  renderStill() {
    if (this.disposed) return;
    for (const actor of this.actors) actor.mixer?.update(0);
    this.renderer.render(this.scene, this.camera);
  }

  animate() {
    if (this.disposed || this.paused || !this.visible || !this.container?.isConnected) { this.raf = 0; return; }
    if (document.hidden) { this.raf = 0; return; }
    if (this.reducedMotion) {
      this.raf = 0;
      this.renderStill();
      return;
    }
    this.raf = requestAnimationFrame(() => this.animate());
    const rawDt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.finishState.active) {
      this.drawFinish((performance.now() - this.finishState.started) / 1000);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    const beat = this.beatClock?.();
    for (const actor of this.actors) {
      actor.limbs.forEach((bone, i) => { if (bone) bone.rotation.x -= actor.previousPose[i]; });
      // Lock the loop to the playback clock with gentle phase correction.
      // Never change the audio playback rate.
      let sway = Math.sin(t * 2.1 + actor.phase);
      const action = actor.action;
      if (beat?.bpm > 0 && action) {
        const duration = action.getClip().duration;
        const cycles = Math.max(1, Math.round(duration * 1.65));
        const natural = cycles / duration;
        const hz = [beat.bpm / 120, beat.bpm / 60, beat.bpm / 30]
          .reduce((a, b) => Math.abs(a - natural) <= Math.abs(b - natural) ? a : b);
        const tick = (beat.seconds - beat.beatMs / 1000) * hz;
        const diff = tick - action.time * natural;
        actor.mixer.timeScale = THREE.MathUtils.clamp((hz + (diff - Math.round(diff)) * 2) / natural, .65, 1.45);
        sway = -Math.cos(2 * Math.PI * tick);
      } else actor.mixer.timeScale = 1;
      actor.mixer.update(rawDt);
      const age = t - (actor.motionStart ?? t);
      actor.motionStart ??= t;
      const isReady = t < this.readyPoseUntil;
      const stumble = actor.mood === 'dizzy' ? Math.sin(Math.PI * Math.min(1, age / 1.1)) : 0;
      const stride = (actor.mood === 'cheer' ? Math.sin(age * 14) * 0.7 : 0);
      const offsets = actor.previousPose;
      offsets[0] = stride * 0.52 - stumble * 0.55 - (isReady ? 0.25 : 0);
      offsets[1] = -stride * 0.52 - stumble * 0.55 - (isReady ? 0.12 : 0);
      offsets[2] = Math.max(0, -stride) * 0.50 + stumble * 0.7 + (isReady ? 0.28 : 0);
      offsets[3] = Math.max(0, stride) * 0.50 + stumble * 0.7 + (isReady ? 0.20 : 0);
      offsets[4] = -stride * 0.42 - stumble * 0.65;
      offsets[5] = stride * 0.42 - stumble * 0.65;
      actor.limbs.forEach((bone, i) => { if (bone) bone.rotation.x += offsets[i]; });
      actor.wrapper.rotation.z = stumble * 0.28;
      actor.wrapper.rotation.x = actor.mood === 'downcast' ? .14 : isReady ? .12 : stumble * .32;

      if (actor.hop > 0) {
        actor.hop = Math.max(0, actor.hop - rawDt * 2.5);
        actor.wrapper.position.y = actor.baseY + Math.min(0.10, Math.sin(actor.hop * Math.PI) * 0.10);
      } else {
        actor.wrapper.position.y = actor.baseY + sway * (beat ? .026 : .009);
      }

      if (!actor.action) {
        const lookTurn = t < this.panelLook.until ? this.panelLook.yaw * 0.35 : 0;
        actor.wrapper.rotation.y += ((Math.sin(t * 1.3 + actor.phase) * (0.05 + this.energy * 0.07) + lookTurn) - actor.wrapper.rotation.y) * 0.12;
      }
      if (actor.head && actor.headBase && !actor.action) {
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
    this.retainDownloads();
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
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostEvent);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.clearActors();
    if (this.finishTrack) {
      this.scene.remove(this.finishTrack.group);
      disposeObject(this.finishTrack.group);
    }
    this.scene.remove(this.shadowDisc);
    disposeObject(this.shadowDisc);
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
    this.renderer.domElement?.remove();
  }
}
