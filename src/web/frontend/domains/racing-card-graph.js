/* Centered-on-Subject Pedigree Graph Layout Builder for Racing Entrant Sheets.
 * Replicates pedigree-lab's visual grammar (subject centered, ancestors above,
 * siblings left, breeding left/below, descendants right with intermediate generations
 * and rounded orthogonal SVG connectors) inside a fixed-width, zero-horizontal-scroll stage.
 */

const W_ROOT = 152;
const H_ROOT = 56;
const W_UMA = 136;
const H_UMA = 50;
const W_HORSE = 122;
const H_HORSE = 42;
const STAGE_W = 860;
const ROOT_X = 430;

function pedigreeTag(generation, index) {
  let label = '';
  for (let bit = generation - 1; bit >= 0; bit--) label += ((index >> bit) & 1) ? '母' : '父';
  return label;
}

function roundedOrthogonalPath(points, radius = 11) {
  if (!points || points.length < 2) return '';
  const clean = points.filter((pt, idx) => idx === 0 || pt.x !== points[idx - 1].x || pt.y !== points[idx - 1].y);
  if (clean.length < 2) return '';
  let d = `M${Math.round(clean[0].x)},${Math.round(clean[0].y)}`;
  for (let i = 1; i < clean.length - 1; i++) {
    const prev = clean[i - 1], cur = clean[i], next = clean[i + 1];
    const inLen = Math.abs(cur.x - prev.x) + Math.abs(cur.y - prev.y);
    const outLen = Math.abs(next.x - cur.x) + Math.abs(next.y - cur.y);
    const r = Math.min(radius, inLen / 2, outLen / 2);
    if (r < 1) {
      d += ` L${Math.round(cur.x)},${Math.round(cur.y)}`;
      continue;
    }
    const bx = cur.x + (prev.x === cur.x ? 0 : (prev.x < cur.x ? -r : r));
    const by = cur.y + (prev.y === cur.y ? 0 : (prev.y < cur.y ? -r : r));
    const ax = cur.x + (next.x === cur.x ? 0 : (next.x < cur.x ? -r : r));
    const ay = cur.y + (next.y === cur.y ? 0 : (next.y < cur.y ? -r : r));
    d += ` L${Math.round(bx)},${Math.round(by)} Q${Math.round(cur.x)},${Math.round(cur.y)} ${Math.round(ax)},${Math.round(ay)}`;
  }
  const last = clean[clean.length - 1];
  return `${d} L${Math.round(last.x)},${Math.round(last.y)}`;
}

function verticalPairPoints(topNode, bottomNode) {
  const sy = topNode.y + topNode.h / 2;
  const ey = bottomNode.y - bottomNode.h / 2;
  const midY = Math.round((sy + ey) / 2);
  return [{ x: topNode.x, y: sy }, { x: topNode.x, y: midY }, { x: bottomNode.x, y: midY }, { x: bottomNode.x, y: ey }];
}

function parseFoalLabel(text) {
  const s = String(text || '').replace(/。+$/, '').trim();
  const m = s.match(/繁育记录[：:]\s*(.+)$/);
  if (!m) return '';
  let body = m[1].trim();
  const ym = body.match(/(.+?)[，,]\s*产驹年份\s*(\d{4})/);
  if (ym) return `${ym[1].trim()} (${ym[2]})`;
  return body.length > 18 ? body.slice(0, 17) + '…' : body;
}

function sexShort(sex) {
  const s = String(sex || '');
  if (/牝|母/.test(s)) return { code: 'female', text: '牝' };
  if (/阉/.test(s)) return { code: 'gelding', text: '阉' };
  if (/牡|公/.test(s)) return { code: 'male', text: '牡' };
  return null;
}

export function buildCardPedigreeGraph(card, opts = {}) {
  if (!card) return null;
  const filter = opts.filter || 'all';
  const expanded = opts.expanded || {};
  const hasChar = cid => Boolean(cid && typeof opts.characterImage === 'function' && opts.characterImage(cid));
  const charName = (cid, fallback) => (cid && typeof opts.characterName === 'function') ? opts.characterName(cid, fallback) : fallback;
  const charColor = cid => (cid && typeof opts.characterColor === 'function') ? opts.characterColor(cid) : '';
  const charImg = cid => (cid && typeof opts.characterImage === 'function') ? opts.characterImage(cid) : '';

  const rels = card.relations || [];
  const breedingRaw = card.breeding || [];
  const parentsRaw = card.parents || [];

  // 1. Ancestors (binary tree slots: gen 1..3)
  const ancMap = new Map();
  const upsertAnc = (gen, idx, data) => {
    const k = `${gen}:${idx}`;
    const prev = ancMap.get(k);
    if (!prev || (!prev.cid && data.cid)) {
      ancMap.set(k, {
        key: `anc:${gen}:${idx}`,
        gen, idx,
        tag: pedigreeTag(gen, idx),
        zh: data.zh || prev?.zh || '',
        id: data.id || prev?.id || '',
        prototype_id: data.prototype_id || prev?.prototype_id || '',
        cid: data.cid || prev?.cid || '',
        group: 'ancestor',
      });
    }
  };
  for (const p of parentsRaw) {
    if (!p?.zh) continue;
    const idx = p.label === '母亲' ? 1 : 0;
    const cid = hasChar(p.prototype_id) ? p.prototype_id : '';
    upsertAnc(1, idx, { zh: p.zh, id: p.id || '', prototype_id: p.prototype_id || '', cid });
  }
  for (const r of rels) {
    const edges = r.path_edges || [];
    const nodes = r.path_nodes || [];
    if (!edges.length || !edges.every(e => e.direction === 'parent')) continue;
    let idx = 0;
    for (let i = 0; i < edges.length; i++) {
      idx = idx * 2 + (edges[i].parent_role === 'dam' ? 1 : 0);
      const step = nodes[i + 1];
      if (!step) continue;
      const isTarget = i === edges.length - 1;
      const cid = (isTarget ? r.cid : '') || (hasChar(step.prototype_id) ? step.prototype_id : '');
      upsertAnc(i + 1, idx, {
        zh: isTarget ? (r.zh || step.zh) : step.zh,
        id: step.id || (isTarget ? r.id : ''),
        prototype_id: step.prototype_id || (isTarget ? r.id : ''),
        cid,
      });
    }
  }
  const allAncestors = [...ancMap.values()].sort((a, b) => a.gen - b.gen || a.idx - b.idx);

  // 2. Siblings
  const sibRank = rel => /同父同母/.test(rel) ? 0 : /同母/.test(rel) ? 1 : 2;
  const allSiblings = [];
  const sibSeen = new Set();
  for (const r of rels) {
    const edges = r.path_edges || [];
    const isSib = (edges.length >= 2 && edges[0].direction === 'parent' && edges[1].direction === 'child') || /^同/.test(r.relation || '');
    if (!isSib) continue;
    const sk = r.cid || r.id || r.zh;
    if (sibSeen.has(sk)) continue;
    sibSeen.add(sk);
    allSiblings.push({
      key: `sib:${sk}`,
      tag: r.relation || '同辈',
      zh: r.zh,
      id: r.id,
      prototype_id: r.id,
      cid: r.cid || '',
      order: r.order ?? 9999,
      rank: sibRank(r.relation || ''),
      group: 'sibling',
    });
  }
  allSiblings.sort((a, b) => a.rank - b.rank || a.order - b.order);

  // 3. Descendants (true 2-level family tree: child -> grandchildren)
  const familyMap = new Map();
  for (const r of rels) {
    const edges = r.path_edges || [];
    const nodes = r.path_nodes || [];
    const isDesc = edges[0]?.direction === 'child' || /子代|孙代|曾孙/.test(r.relation || '');
    if (!isDesc) continue;
    const n1 = nodes[1] || { id: r.id, zh: r.zh, prototype_id: r.id };
    const fKey = n1.id || n1.zh;
    const isDirect = nodes.length <= 2 || r.relation === '子代';
    const childCid = (isDirect ? r.cid : '') || (hasChar(n1.prototype_id) ? n1.prototype_id : '');
    if (!familyMap.has(fKey)) {
      familyMap.set(fKey, {
        key: `fam:${fKey}`,
        child: {
          key: `desc1:${fKey}`,
          tag: '子代',
          zh: isDirect ? (r.zh || n1.zh) : n1.zh,
          id: n1.id || (isDirect ? r.id : ''),
          prototype_id: n1.prototype_id || (isDirect ? r.id : ''),
          cid: childCid,
          order: isDirect ? (r.order ?? 9999) : 9999,
          group: 'descendant',
        },
        grandchildren: [],
      });
    } else if (isDirect && childCid) {
      const fam = familyMap.get(fKey);
      fam.child.cid = childCid;
      fam.child.zh = r.zh || fam.child.zh;
      fam.child.prototype_id = r.id || fam.child.prototype_id;
      fam.child.order = Math.min(fam.child.order, r.order ?? 9999);
    }
    if (!isDirect) {
      const fam = familyMap.get(fKey);
      const gk = r.cid || r.id || r.zh;
      if (!fam.grandchildren.some(g => (g.cid || g.id) === gk)) {
        fam.grandchildren.push({
          key: `desc2:${fKey}:${gk}`,
          tag: r.relation || '孙代',
          zh: r.zh,
          id: r.id,
          prototype_id: r.id,
          cid: r.cid || '',
          order: r.order ?? 9999,
          group: 'descendant',
        });
      }
    }
  }
  const allFamilies = [...familyMap.values()].map(f => {
    f.grandchildren.sort((a, b) => a.order - b.order);
    const minOrder = Math.min(f.child.order, f.grandchildren[0]?.order ?? 9999);
    return { ...f, minOrder };
  }).sort((a, b) => {
    const aRich = a.grandchildren.length > 0 ? 0 : 1;
    const bRich = b.grandchildren.length > 0 ? 0 : 1;
    if (a.child.cid && !b.child.cid) return -1;
    if (!a.child.cid && b.child.cid) return 1;
    if (aRich !== bRich) return aRich - bRich;
    return a.minOrder - b.minOrder;
  });
  const totalDescCount = allFamilies.reduce((sum, f) => sum + (f.child.cid ? 1 : 0) + f.grandchildren.length, 0);

  // 4. Breeding partners grouped by unique partner -> array of foals
  const breedingMap = new Map();
  for (const [idx, b] of breedingRaw.entries()) {
    const zh = b.partner?.zh || '';
    if (!zh) continue;
    const pKey = b.partner?.cid || b.partner?.id || zh;
    if (!breedingMap.has(pKey)) {
      breedingMap.set(pKey, {
        key: `breed:${pKey}`,
        tag: '繁育',
        zh,
        id: b.partner?.id || '',
        prototype_id: b.partner?.id || '',
        cid: b.partner?.cid || '',
        foals: [],
        group: 'breeding',
      });
    }
    const foal = parseFoalLabel(b.text);
    const entry = breedingMap.get(pKey);
    if (foal && !entry.foals.includes(foal)) entry.foals.push(foal);
  }
  const allBreeding = [...breedingMap.values()];

  const counts = {
    ancestor: allAncestors.length,
    sibling: allSiblings.length,
    descendant: totalDescCount,
    breeding: allBreeding.length,
  };
  const activeGroups = [
    { key: 'ancestor', label: '先代', count: counts.ancestor },
    { key: 'sibling', label: '同辈', count: counts.sibling },
    { key: 'descendant', label: '后代', count: counts.descendant },
    { key: 'breeding', label: '繁育', count: counts.breeding },
  ].filter(g => g.count > 0);
  const totalCount = activeGroups.reduce((s, g) => s + g.count, 0);
  if (!totalCount) return null;

  // Apply filter & progressive disclosure caps
  const showAnc = filter === 'all' || filter === 'ancestor';
  const showSib = filter === 'all' || filter === 'sibling';
  const showDesc = filter === 'all' || filter === 'descendant';
  const showBreed = filter === 'all' || filter === 'breeding';

  const visAncestors = showAnc ? allAncestors : [];
  const sibCap = expanded.sibling ? allSiblings.length : (filter === 'sibling' ? 16 : 8);
  const visSiblings = showSib ? allSiblings.slice(0, sibCap) : [];
  const sibHidden = showSib ? Math.max(0, allSiblings.length - visSiblings.length) : 0;

  const famCap = expanded.descendant ? allFamilies.length : (filter === 'descendant' ? 14 : 6);
  const gcCap = expanded.descendant ? 999 : 3;
  const visFamilies = showDesc ? allFamilies.slice(0, famCap).map(f => ({
    ...f,
    visibleGc: f.grandchildren.slice(0, gcCap),
    hiddenGc: Math.max(0, f.grandchildren.length - gcCap),
  })) : [];
  const descShownCount = visFamilies.reduce((s, f) => s + (f.child.cid ? 1 : 0) + f.visibleGc.length, 0);
  const descHidden = showDesc ? Math.max(0, totalDescCount - descShownCount) : 0;

  const breedCap = expanded.breeding ? allBreeding.length : (filter === 'breeding' ? 12 : 6);
  const visBreeding = showBreed ? allBreeding.slice(0, breedCap) : [];
  const breedHidden = showBreed ? Math.max(0, allBreeding.length - visBreeding.length) : 0;

  // 5. Compute 2D centered-on-subject coordinates (880-900px symmetrical stage)
  const nodes = [];
  const edges = [];
  const nodeMap = new Map();

  const pushNode = (spec, x, y, extra = {}) => {
    const isRoot = Boolean(extra.isRoot);
    const isUma = !isRoot && Boolean(spec.cid);
    const w = isRoot ? W_ROOT : (extra.w || (isUma ? W_UMA : W_HORSE));
    const h = isRoot ? H_ROOT : (extra.h || (isUma ? H_UMA : H_HORSE));
    const node = {
      key: spec.key,
      group: spec.group || 'root',
      tag: isRoot ? '' : (spec.tag || ''),
      zh: isUma ? charName(spec.cid, spec.zh) : spec.zh,
      id: spec.id || '',
      prototype_id: spec.prototype_id || '',
      cid: spec.cid || '',
      avatar: isUma ? charImg(spec.cid) : '',
      color: isUma ? charColor(spec.cid) : '',
      sex: extra.sex || null,
      isRoot,
      isUma,
      isFoal: Boolean(extra.isFoal),
      x: Math.round(x),
      y: Math.round(y),
      w, h,
      left: Math.round(x - w / 2),
      top: Math.round(y - h / 2),
      pathNodes: extra.pathNodes || ['root', spec.key],
    };
    nodes.push(node);
    nodeMap.set(node.key, node);
    return node;
  };

  const pushEdge = (points, group, pathTriggers) => {
    const d = roundedOrthogonalPath(points, 11);
    if (!d) return;
    edges.push({ id: `e${edges.length}`, d, group, triggers: pathTriggers });
  };

  // --- TOP: Ancestors ---
  const ancGens = [...new Set(visAncestors.map(a => a.gen))].sort((a, b) => b - a);
  const ANC_ROW_H = 74;
  let ancBottomY = 16;
  const ancYs = {};
  ancGens.forEach((g, rowIdx) => {
    ancYs[g] = 48 + rowIdx * ANC_ROW_H;
    ancBottomY = ancYs[g] + H_UMA / 2;
  });

  const ancXOffsets = {
    1: [-150, 150],
    2: [-270, -96, 96, 270],
    3: [-364, -260, -156, -52, 52, 156, 260, 364],
  };

  for (const a of visAncestors) {
    const x = ROOT_X + (ancXOffsets[a.gen]?.[a.idx] ?? 0);
    const y = ancYs[a.gen];
    const pathNodes = ['root', a.key];
    for (let g = 1; g < a.gen; g++) {
      const pIdx = Math.floor(a.idx / Math.pow(2, a.gen - g));
      pathNodes.push(`anc:${g}:${pIdx}`);
    }
    pushNode(a, x, y, { pathNodes });
  }

  // --- CENTER: Subject (Root) ---
  const rootY = ancGens.length ? ancBottomY + 66 : 78;
  const rootNode = pushNode(
    { key: 'root', zh: card.zh, id: card.id, group: 'root' },
    ROOT_X,
    rootY,
    { isRoot: true, sex: sexShort(opts.sex), pathNodes: ['root'] }
  );

  // Connect ancestors downward to child or root
  for (const a of visAncestors) {
    const fromNode = nodeMap.get(a.key);
    const parentKey = a.gen === 1 ? 'root' : `anc:${a.gen - 1}:${Math.floor(a.idx / 2)}`;
    const toNode = nodeMap.get(parentKey) || rootNode;
    const triggers = visAncestors
      .filter(other => other.gen >= a.gen && Math.floor(other.idx / Math.pow(2, other.gen - a.gen)) === a.idx)
      .map(other => other.key);
    pushEdge(verticalPairPoints(fromNode, toNode), 'ancestor', triggers);
  }

  let maxY = rootY + H_ROOT / 2 + 24;

  // Decide left / right placement (mirrors pedigree-lab.js: breeding goes left when no siblings!)
  const breedingOnLeft = visBreeding.length > 0 && visSiblings.length === 0;

  // --- LEFT ZONE: Siblings OR Breeding ---
  const LEFT_TRUNK_X = ROOT_X - W_ROOT / 2 - 26; // 328
  const LEFT_COL_INNER = 234; // closer to root
  const LEFT_COL_OUTER = 78;  // outer left

  if (visSiblings.length) {
    const ROW_H = 76;
    const cols = visSiblings.length >= 2 ? 2 : 1;
    const rootLeftX = ROOT_X - W_ROOT / 2;
    visSiblings.forEach((sib, i) => {
      const col = i % cols;
      const row = Math.floor(i / cols);
      const x = col === 0 ? LEFT_COL_INNER : LEFT_COL_OUTER;
      const y = rootY + row * ROW_H;
      const n = pushNode(sib, x, y, { pathNodes: ['root', sib.key] });
      const nodeRight = n.x + n.w / 2;
      if (col === 0) {
        pushEdge([
          { x: rootLeftX, y: rootY },
          { x: LEFT_TRUNK_X, y: rootY },
          { x: LEFT_TRUNK_X, y },
          { x: nodeRight, y },
        ], 'sibling', [sib.key]);
      } else {
        const busY = y - 38;
        pushEdge([
          { x: rootLeftX, y: rootY },
          { x: LEFT_TRUNK_X, y: rootY },
          { x: LEFT_TRUNK_X, y: busY },
          { x: x, y: busY },
          { x: x, y: n.y - n.h / 2 },
        ], 'sibling', [sib.key]);
      }
      maxY = Math.max(maxY, y + n.h / 2 + 24);
    });
  } else if (breedingOnLeft) {
    const FOAL_STEP = 60;
    const rootLeftX = ROOT_X - W_ROOT / 2;
    let leftCursorY = rootY;
    visBreeding.forEach(b => {
      const foals = b.foals || [];
      const count = Math.max(1, foals.length);
      const blockH = Math.max(70, count * FOAL_STEP);
      const py = leftCursorY + ((count - 1) * FOAL_STEP) / 2;
      const foalKeys = foals.map((_, idx) => `${b.key}:foal:${idx}`);
      const pNode = pushNode(b, LEFT_COL_INNER, py, { pathNodes: ['root', b.key, ...foalKeys] });
      pushEdge([
        { x: rootLeftX, y: rootY },
        { x: LEFT_TRUNK_X, y: rootY },
        { x: LEFT_TRUNK_X, y: py },
        { x: pNode.x + pNode.w / 2, y: py },
      ], 'breeding', [b.key, ...foalKeys]);
      if (foals.length) {
        const branchX = Math.round((pNode.x - pNode.w / 2 + (LEFT_COL_OUTER + 66)) / 2);
        foals.forEach((foal, idx) => {
          const fy = leftCursorY + idx * FOAL_STEP;
          const fKey = `${b.key}:foal:${idx}`;
          const fNode = pushNode(
            { key: fKey, tag: '产驹', zh: foal, group: 'breeding' },
            LEFT_COL_OUTER,
            fy,
            { isFoal: true, w: 132, h: 42, pathNodes: ['root', b.key, fKey] }
          );
          pushEdge([
            { x: pNode.x - pNode.w / 2, y: py },
            { x: branchX, y: py },
            { x: branchX, y: fy },
            { x: fNode.x + fNode.w / 2, y: fy },
          ], 'breeding', [b.key, fKey]);
          maxY = Math.max(maxY, fy + fNode.h / 2 + 24);
        });
      }
      maxY = Math.max(maxY, py + pNode.h / 2 + 24);
      leftCursorY += blockH + 12;
    });
  }

  // --- RIGHT ZONE: Descendants Tree (Child -> Grandchildren) + Breeding (if not on left) ---
  const RIGHT_TRUNK_X = ROOT_X + W_ROOT / 2 + 26; // 532
  const RIGHT_COL_INNER = 626; // Col 1 on right
  const RIGHT_COL_OUTER = 782; // Col 2 on right
  const rootRightX = ROOT_X + W_ROOT / 2;
  let rightCursorY = rootY;

  if (visFamilies.length) {
    const singleFamilies = visFamilies.filter(f => !f.visibleGc.length);
    const treeFamilies = visFamilies.filter(f => f.visibleGc.length > 0);

    // First lay out direct-only children neatly in 2 aligned columns
    if (singleFamilies.length) {
      const ROW_H = 76;
      const cols = singleFamilies.length >= 2 ? 2 : 1;
      singleFamilies.forEach((fam, i) => {
        const col = i % cols;
        const row = Math.floor(i / cols);
        const x = col === 0 ? RIGHT_COL_INNER : RIGHT_COL_OUTER;
        const y = rightCursorY + row * ROW_H;
        const cNode = pushNode(fam.child, x, y, { pathNodes: ['root', fam.child.key] });
        if (col === 0) {
          pushEdge([
            { x: rootRightX, y: rootY },
            { x: RIGHT_TRUNK_X, y: rootY },
            { x: RIGHT_TRUNK_X, y },
            { x: cNode.x - cNode.w / 2, y },
          ], 'descendant', [fam.child.key]);
        } else {
          const busY = y - 38;
          pushEdge([
            { x: rootRightX, y: rootY },
            { x: RIGHT_TRUNK_X, y: rootY },
            { x: RIGHT_TRUNK_X, y: busY },
            { x: x, y: busY },
            { x: x, y: cNode.y - cNode.h / 2 },
          ], 'descendant', [fam.child.key]);
        }
        maxY = Math.max(maxY, y + cNode.h / 2 + 24);
      });
      rightCursorY += Math.ceil(singleFamilies.length / cols) * ROW_H + (treeFamilies.length ? 12 : 0);
    }

    // Then lay out 2-generation subtrees (Child in Col 1 -> Grandchildren stacked in Col 2)
    for (const fam of treeFamilies) {
      const gcCount = fam.visibleGc.length;
      const GC_STEP = 64;
      const blockH = Math.max(68, gcCount * GC_STEP);
      const childY = rightCursorY + ((gcCount - 1) * GC_STEP) / 2;
      const gcKeys = fam.visibleGc.map(g => g.key);
      const cNode = pushNode(fam.child, RIGHT_COL_INNER, childY, { pathNodes: ['root', fam.child.key, ...gcKeys] });
      pushEdge([
        { x: rootRightX, y: rootY },
        { x: RIGHT_TRUNK_X, y: rootY },
        { x: RIGHT_TRUNK_X, y: childY },
        { x: cNode.x - cNode.w / 2, y: childY },
      ], 'descendant', [fam.child.key, ...gcKeys]);

      const branchX = Math.round((cNode.x + cNode.w / 2 + (RIGHT_COL_OUTER - W_UMA / 2)) / 2);
      fam.visibleGc.forEach((gc, idx) => {
        const gy = rightCursorY + idx * GC_STEP;
        const gNode = pushNode(gc, RIGHT_COL_OUTER, gy, { pathNodes: ['root', fam.child.key, gc.key] });
        pushEdge([
          { x: cNode.x + cNode.w / 2, y: childY },
          { x: branchX, y: childY },
          { x: branchX, y: gy },
          { x: gNode.x - gNode.w / 2, y: gy },
        ], 'descendant', [fam.child.key, gc.key]);
        maxY = Math.max(maxY, gy + gNode.h / 2 + 24);
      });
      rightCursorY += blockH + 14;
    }
  }

  // Breeding on right (below descendants) if siblings occupied the left side
  if (visBreeding.length && !breedingOnLeft) {
    if (visFamilies.length) rightCursorY += 12;
    const FOAL_STEP = 60;
    visBreeding.forEach(b => {
      const foals = b.foals || [];
      const count = Math.max(1, foals.length);
      const blockH = Math.max(70, count * FOAL_STEP);
      const py = rightCursorY + ((count - 1) * FOAL_STEP) / 2;
      const foalKeys = foals.map((_, idx) => `${b.key}:foal:${idx}`);
      const pNode = pushNode(b, RIGHT_COL_INNER, py, { pathNodes: ['root', b.key, ...foalKeys] });
      pushEdge([
        { x: rootRightX, y: rootY },
        { x: RIGHT_TRUNK_X, y: rootY },
        { x: RIGHT_TRUNK_X, y: py },
        { x: pNode.x - pNode.w / 2, y: py },
      ], 'breeding', [b.key, ...foalKeys]);
      if (foals.length) {
        const branchX = Math.round((pNode.x + pNode.w / 2 + (RIGHT_COL_OUTER - 66)) / 2);
        foals.forEach((foal, idx) => {
          const fy = rightCursorY + idx * FOAL_STEP;
          const fKey = `${b.key}:foal:${idx}`;
          const fNode = pushNode(
            { key: fKey, tag: '产驹', zh: foal, group: 'breeding' },
            RIGHT_COL_OUTER,
            fy,
            { isFoal: true, w: 132, h: 42, pathNodes: ['root', b.key, fKey] }
          );
          pushEdge([
            { x: pNode.x + pNode.w / 2, y: py },
            { x: branchX, y: py },
            { x: branchX, y: fy },
            { x: fNode.x - fNode.w / 2, y: fy },
          ], 'breeding', [b.key, fKey]);
          maxY = Math.max(maxY, fy + fNode.h / 2 + 24);
        });
      }
      maxY = Math.max(maxY, py + pNode.h / 2 + 24);
      rightCursorY += blockH + 12;
    });
  }

  return {
    width: STAGE_W,
    height: Math.max(176, Math.round(maxY)),
    nodes,
    edges,
    groups: activeGroups,
    total: totalCount,
    hidden: { sibling: sibHidden, descendant: descHidden, breeding: breedHidden },
    expanded,
  };
}
