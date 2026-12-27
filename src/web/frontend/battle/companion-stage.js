/*
 * The single companion-stage interaction used by the listening and identify
 * games.  Game controllers provide model lookup and keep their own business
 * state.  This module owns hit feedback, animation selection, loading tickets,
 * reparenting and the stage lifecycle.
 */
export function createCompanionStage({
  loadStage,
  getSpec,
  getAnimation,
  getAnimations = () => [],
  beatClock,
  onStage,
  onProgress,
  onActive,
  getContext = () => 'pet',
  inLobby, canIdle, onContextLost,
} = {}) {
  let stage = null;
  let actorTicket = 0;
  const tapAt = new WeakMap();
  let idleTimer, idleMotion = Math.floor(Math.random() * 11);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let disposed = false;

  function greet(actor) {
    if (!actor || !stage?.actors.includes(actor) || disposed) return;
    const now = performance.now();
    if (now - (tapAt.get(actor) ?? -Infinity) < 320) return;
    tapAt.set(actor, now);
    const used = new Set(stage.actors.map(item => item.motionUrl).filter(Boolean));
    const available = getAnimations().filter(url => !used.has(url));
    if (reduced.matches) { stage.applyExpression(actor, 'happy'); return; }
    actor.hop = .9;
    if (inLobby()) stage.applyExpression(actor, 'happy');
    if (available.length) {
      void stage.applyAnimation(actor, available[Math.floor(Math.random() * available.length)]);
    }
  }

  async function ensure(target, ticket) {
    if (stage || !target?.isConnected || disposed) return stage;
    let timeout;
    const module = await Promise.race([
      Promise.resolve(window.umaStageBoot).then(value => value || loadStage()),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('舞台加载超时')), 35000); }),
    ]).finally(() => clearTimeout(timeout));
    if (ticket !== actorTicket || !target.isConnected || disposed) return null;
    const { BattleStage3D } = module;
    stage = new BattleStage3D(target, { onTap: greet, onContextLost, reducedMotion: reduced.matches });
    idleTimer = window.setInterval(() => {
      if (document.hidden || reduced.matches || !stage?.visible || !canIdle()) return;
      idleMotion += 1 + Math.floor(Math.random() * Math.max(1, getAnimations().length - 1));
      stage.setMood('normal', getAnimation(idleMotion));
    }, 8500);
    stage.beatClock = beatClock;
    onStage?.(stage);
    return stage;
  }

  async function mount(target, id, expression = 'normal', animation = 0) {
    if (disposed || !target?.isConnected) return null;
    const ticket = ++actorTicket;
    const spec = getSpec?.(id, expression, animation);
    if (!spec) {
      stage?.clearActors();
      onActive?.(null);
      return null;
    }
    const active = await ensure(target, ticket);
    if (!active || ticket !== actorTicket || !target.isConnected) return null;
    active.mode = getContext(target) || 'pet';
    active.reparent(target);
    const progress = ({ detail }) => {
      if (ticket === actorTicket && detail.url === spec.modelUrl) onProgress?.(detail);
    };
    window.addEventListener('uma-model-progress', progress);
    try {
      await active.setActors([spec]);
    } finally {
      window.removeEventListener('uma-model-progress', progress);
    }
    if (ticket !== actorTicket || disposed) return null;
    if (!active.actors.length) throw new Error('角色暂时无法载入');
    onActive?.(active.actors[0].characterId);
    return active;
  }

  async function reveal(ids, mood, animation = 0) {
    if (disposed || !stage) return;
    const specs = ids.map((id, i) => getSpec?.(id, mood, animation + i)).filter(Boolean).slice(0, 2);
    if (!specs.length) {
      stage.setMood(mood, getAnimation?.(animation));
      return stage;
    }
    const ticket = ++actorTicket;
    stage.mode = specs.length === 2 ? 'duo' : 'pet';
    await stage.setActors(specs);
    if (ticket === actorTicket) onActive?.(stage.actors[0]?.characterId);
    return stage;
  }

  async function setActors(target, specs, mode = 'pet') {
    if (disposed || !target?.isConnected || !Array.isArray(specs) || !specs.length) return null;
    const ticket = ++actorTicket;
    const active = await ensure(target, ticket);
    if (!active || ticket !== actorTicket || disposed) return null;
    active.setFinishTrack(false);
    active.mode = mode;
    active.reparent(target);
    await active.setActors(specs);
    return ticket === actorTicket ? active : null;
  }

  function reactPanel() {
    if (!reduced.matches) stage?.reactPanel(-1);
  }
  function cancel() { actorTicket++; }
  function setPaused(value) { stage?.setPaused?.(value); }
  function dispose() {
    disposed = true;
    clearInterval(idleTimer);
    actorTicket++;
    stage?.dispose?.();
    stage = null;
    onStage?.(null);
  }
  return { get stage() { return stage; }, greet, mount, reveal, setActors, reactPanel, cancel, setPaused, dispose };
}
