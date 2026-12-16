#!/usr/bin/env node

// Generate a lossless stage-side GLB for unlit models by removing NORMAL
// attributes that are not consumed by the stage renderer.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const GLB_MAGIC = 0x46546c67;
const JSON_CHUNK = 0x4e4f534a;
const BIN_CHUNK = 0x004e4942;

function readGlb(filename) {
  const source = fs.readFileSync(filename);
  if (source.readUInt32LE(0) !== GLB_MAGIC || source.readUInt32LE(4) !== 2) throw new Error(`${filename} is not a glTF 2.0 GLB`);
  let offset = 12; let json; let bin; let chunkCount = 0;
  while (offset + 8 <= source.length) {
    const length = source.readUInt32LE(offset); const type = source.readUInt32LE(offset + 4);
    const chunk = source.subarray(offset + 8, offset + 8 + length);
    if (type !== JSON_CHUNK && type !== BIN_CHUNK)
      throw new Error(`${filename} has an unsupported GLB chunk`);
    if (type === JSON_CHUNK) json = JSON.parse(chunk.toString('utf8').trim());
    if (type === BIN_CHUNK) bin = chunk;
    chunkCount++;
    offset += 8 + length;
  }
  if (!json || !bin || chunkCount !== 2 || json.buffers?.length !== 1 || json.buffers[0].uri)
    throw new Error(`${filename} has unsupported GLB chunks/buffers`);
  if ((json.images || []).some(image => image.uri)) throw new Error(`${filename} has external image URIs`);
  const supportedExtensions = new Set(['EXT_texture_webp', 'KHR_materials_unlit', 'KHR_texture_transform']);
  if ([...(json.extensionsUsed || []), ...(json.extensionsRequired || [])].some(extension => !supportedExtensions.has(extension)))
    throw new Error(`${filename} has an unsupported extension`);
  const ranges = (json.bufferViews || []).map(view => [view.byteOffset || 0, (view.byteOffset || 0) + view.byteLength]).sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < ranges.length; index++) if (ranges[index][0] < ranges[index - 1][1]) throw new Error(`${filename} has overlapping bufferViews`);
  return { json, bin };
}

function isUnlit(json, primitive) { return Boolean(json.materials?.[primitive.material]?.extensions?.KHR_materials_unlit); }

function collectReferences(json) {
  const accessorRefs = new Map(); const viewRefs = new Map();
  const add = (map, index, kind) => { if (index == null) return; const refs = map.get(index) || []; refs.push(kind); map.set(index, refs); };
  for (const mesh of json.meshes || []) for (const primitive of mesh.primitives || []) {
    for (const [semantic, index] of Object.entries(primitive.attributes || {})) add(accessorRefs, index, `attribute:${semantic}`);
    add(accessorRefs, primitive.indices, 'indices');
    for (const target of primitive.targets || []) for (const [semantic, index] of Object.entries(target)) add(accessorRefs, index, `target:${semantic}`);
  }
  for (const skin of json.skins || []) add(accessorRefs, skin.inverseBindMatrices, 'inverseBindMatrices');
  for (const animation of json.animations || []) for (const sampler of animation.samplers || []) { add(accessorRefs, sampler.input, 'animation:input'); add(accessorRefs, sampler.output, 'animation:output'); }
  for (const [index, image] of (json.images || []).entries()) add(viewRefs, image.bufferView, `image:${index}`);
  for (const [index, accessor] of (json.accessors || []).entries()) {
    add(viewRefs, accessor.bufferView, `accessor:${index}`);
    add(viewRefs, accessor.sparse?.indices?.bufferView, `sparse-indices:${index}`);
    add(viewRefs, accessor.sparse?.values?.bufferView, `sparse-values:${index}`);
  }
  return { accessorRefs, viewRefs };
}

function removableNormals(json) {
  const { accessorRefs, viewRefs } = collectReferences(json); const remove = new Set();
  const normalUses = new Map();
  for (const mesh of json.meshes || []) for (const primitive of mesh.primitives || []) {
    const index = primitive.attributes?.NORMAL;
    if (index == null) continue;
    normalUses.set(index, (normalUses.get(index) ?? true) && isUnlit(json, primitive) && !primitive.targets?.some(target => target.NORMAL != null));
  }
  for (const mesh of json.meshes || []) for (const primitive of mesh.primitives || []) {
    const index = primitive.attributes?.NORMAL; const accessor = json.accessors?.[index];
    if (index == null || !accessor || !isUnlit(json, primitive) || primitive.targets?.some(target => target.NORMAL != null)) continue;
    if (!normalUses.get(index)) continue;
    if (accessor.sparse || accessor.componentType !== 5126 || accessor.type !== 'VEC3') continue;
    if ((accessorRefs.get(index) || []).some(ref => ref !== 'attribute:NORMAL')) continue;
    const viewRefsForAccessor = viewRefs.get(accessor.bufferView) || [];
    if (accessor.bufferView == null || viewRefsForAccessor.some(ref => ref !== `accessor:${index}`)) continue;
    remove.add(index);
  }
  return remove;
}

function buildStageGlb(input, output) {
  const { json, bin } = readGlb(input); const removedAccessors = removableNormals(json);
  if (!removedAccessors.size) return { skipped: true, output, reason: 'no-safe-unlit-normal' };
  const removedViews = new Set([...removedAccessors].map(index => json.accessors[index].bufferView));
  const viewMap = new Map(); let nextView = 0; for (let index = 0; index < json.bufferViews.length; index++) if (!removedViews.has(index)) viewMap.set(index, nextView++);
  const accessorMap = new Map(); let nextAccessor = 0; for (let index = 0; index < json.accessors.length; index++) if (!removedAccessors.has(index)) accessorMap.set(index, nextAccessor++);
  const compact = Buffer.alloc(bin.length); let cursor = 0; const newViews = [];
  for (let index = 0; index < json.bufferViews.length; index++) {
    if (removedViews.has(index)) continue;
    const view = { ...json.bufferViews[index] }; while (cursor % 4) cursor++;
    const start = view.byteOffset || 0; compact.set(bin.subarray(start, start + view.byteLength), cursor); view.byteOffset = cursor; cursor += view.byteLength; newViews.push(view);
  }
  for (const accessor of json.accessors) if (accessor.bufferView != null && !removedViews.has(accessor.bufferView)) accessor.bufferView = viewMap.get(accessor.bufferView);
  for (const image of json.images || []) if (image.bufferView != null) image.bufferView = viewMap.get(image.bufferView);
  for (const accessor of json.accessors) { if (accessor.sparse?.indices?.bufferView != null) accessor.sparse.indices.bufferView = viewMap.get(accessor.sparse.indices.bufferView); if (accessor.sparse?.values?.bufferView != null) accessor.sparse.values.bufferView = viewMap.get(accessor.sparse.values.bufferView); }
  for (const mesh of json.meshes || []) for (const primitive of mesh.primitives || []) {
    for (const [semantic, old] of Object.entries(primitive.attributes || {})) { if (removedAccessors.has(old)) delete primitive.attributes[semantic]; else primitive.attributes[semantic] = accessorMap.get(old); }
    if (primitive.indices != null) primitive.indices = accessorMap.get(primitive.indices);
    for (const target of primitive.targets || []) for (const [semantic, old] of Object.entries(target)) target[semantic] = accessorMap.get(old);
  }
  for (const skin of json.skins || []) if (skin.inverseBindMatrices != null) skin.inverseBindMatrices = accessorMap.get(skin.inverseBindMatrices);
  for (const animation of json.animations || []) for (const sampler of animation.samplers || []) { sampler.input = accessorMap.get(sampler.input); sampler.output = accessorMap.get(sampler.output); }
  json.accessors = json.accessors.filter((_, index) => !removedAccessors.has(index));
  json.bufferViews = newViews;
  const compactBin = Buffer.alloc((cursor + 3) & ~3); compact.copy(compactBin, 0, 0, cursor);
  json.buffers[0].byteLength = compactBin.length;
  let jsonChunk = Buffer.from(JSON.stringify(json));
  while (jsonChunk.length % 4) jsonChunk = Buffer.concat([jsonChunk, Buffer.from(' ')]);
  const header = Buffer.alloc(12); header.writeUInt32LE(GLB_MAGIC, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jsonChunk.length + 8 + compactBin.length, 8);
  const jsonHeader = Buffer.alloc(8); jsonHeader.writeUInt32LE(jsonChunk.length, 0); jsonHeader.writeUInt32LE(JSON_CHUNK, 4); const binHeader = Buffer.alloc(8); binHeader.writeUInt32LE(compactBin.length, 0); binHeader.writeUInt32LE(BIN_CHUNK, 4);
  const temp = `${output}.tmp-${process.pid}`; fs.writeFileSync(temp, Buffer.concat([header, jsonHeader, jsonChunk, binHeader, compactBin])); fs.renameSync(temp, output);
  return { skipped: false, output, removedAccessors: removedAccessors.size, removedBytes: bin.length - compactBin.length };
}

function processFile(input) {
  const output = input.endsWith('.glb') ? input.slice(0, -4) + '.stage.glb' : input + '.stage.glb';
  if (fs.existsSync(output) && fs.statSync(output).mtimeMs >= fs.statSync(input).mtimeMs)
    return { skipped: true, output, reason: 'up-to-date' };
  try {
    return buildStageGlb(input, output);
  } catch (error) {
    return { skipped: true, output, reason: error.message };
  }
}
function ensureBrotli(output) {
  const sidecar = output + '.br';
  if (fs.existsSync(sidecar) && fs.statSync(sidecar).mtimeMs >= fs.statSync(output).mtimeMs) return { skipped: true, sidecar, reason: 'up-to-date' };
  const compressed = zlib.brotliCompressSync(fs.readFileSync(output), { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6 } });
  const temp = `${sidecar}.tmp-${process.pid}`;
  fs.writeFileSync(temp, compressed);
  fs.renameSync(temp, sidecar);
  return { skipped: false, sidecar, bytes: compressed.length };
}
function main() {
  const input = process.argv[2];
  const withBrotli = process.argv.includes('--brotli');
  if (!input) throw new Error('usage: node pipelines/maintenance/strip-unlit-normals.js <model.glb|directory> [--brotli]');
  const stat = fs.statSync(input);
  const files = stat.isDirectory()
    ? fs.readdirSync(input).filter(name => name.endsWith('.glb') && !name.endsWith('.stage.glb')).map(name => path.join(input, name))
    : [input];
  for (const file of files) {
    const result = processFile(file);
    if (withBrotli && fs.existsSync(result.output)) result.brotli = ensureBrotli(result.output);
    console.log(JSON.stringify(result));
  }
}
main();
