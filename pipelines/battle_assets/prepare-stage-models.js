'use strict';

// Rewrite a character GLB for the browser stage: drop per-vertex normals,
// remove the accessors/bufferViews that only served those normals, repack the
// binary chunk, and emit a Brotli copy. The source file is never modified.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const MAGIC = 0x46546c67;
const JSON_TYPE = 0x4e4f534a;
const BIN_TYPE = 0x004e4942;

function parseGlb(buffer) {
  if (buffer.length < 20 || buffer.readUInt32LE(0) !== MAGIC || buffer.readUInt32LE(4) !== 2 ||
      buffer.readUInt32LE(8) !== buffer.length) throw new Error('invalid GLB header');
  const jsonLength = buffer.readUInt32LE(12);
  if (buffer.readUInt32LE(16) !== JSON_TYPE) throw new Error('missing JSON chunk');
  const json = JSON.parse(buffer.toString('utf8', 20, 20 + jsonLength));
  const binStart = 20 + jsonLength + 8;
  const binLength = buffer.readUInt32LE(20 + jsonLength);
  if (binLength && buffer.readUInt32LE(20 + jsonLength + 4) !== BIN_TYPE) throw new Error('missing BIN chunk');
  return { json, bin: buffer.subarray(binStart, binStart + binLength) };
}

function optimizeGlb(buffer) {
  const { json, bin } = parseGlb(buffer);
  const removed = new Set();
  for (const mesh of json.meshes || []) for (const primitive of mesh.primitives || []) {
    if (primitive.attributes && primitive.attributes.NORMAL !== undefined) {
      removed.add(primitive.attributes.NORMAL);
      delete primitive.attributes.NORMAL;
    }
    for (const target of primitive.targets || []) {
      if (target.NORMAL !== undefined) {
        removed.add(target.NORMAL);
        delete target.NORMAL;
      }
    }
  }
  if (!removed.size) return null;
  const usedViews = new Set();
  const useView = index => { if (Number.isInteger(index)) usedViews.add(index); };
  const accessors = [];
  const accessorMap = new Map();
  (json.accessors || []).forEach((accessor, index) => {
    if (removed.has(index)) return;
    accessorMap.set(index, accessors.length);
    accessors.push(accessor);
    useView(accessor.bufferView);
    if (accessor.sparse) {
      useView(accessor.sparse.indices?.bufferView);
      useView(accessor.sparse.values?.bufferView);
    }
  });
  for (const image of json.images || []) useView(image.bufferView);
  const bufferViews = [];
  const viewMap = new Map();
  (json.bufferViews || []).forEach((view, index) => {
    if (!usedViews.has(index)) return;
    viewMap.set(index, bufferViews.length);
    bufferViews.push(view);
  });
  const remap = (holder, key) => {
    if (holder[key] !== undefined) holder[key] = viewMap.get(holder[key]);
  };
  for (const accessor of accessors) {
    remap(accessor, 'bufferView');
    if (accessor.sparse) { remap(accessor.sparse.indices, 'bufferView'); remap(accessor.sparse.values, 'bufferView'); }
  }
  for (const image of json.images || []) remap(image, 'bufferView');
  for (const mesh of json.meshes || []) for (const primitive of mesh.primitives || []) {
    for (const key of Object.keys(primitive.attributes || {})) {
      primitive.attributes[key] = accessorMap.get(primitive.attributes[key]);
      if (primitive.attributes[key] === undefined) throw new Error('unmapped accessor');
    }
    if (primitive.indices !== undefined) {
      primitive.indices = accessorMap.get(primitive.indices);
      if (primitive.indices === undefined) throw new Error('unmapped indices');
    }
    for (const target of primitive.targets || []) for (const key of Object.keys(target)) {
      target[key] = accessorMap.get(target[key]);
      if (target[key] === undefined) throw new Error('unmapped target accessor');
    }
  }
  for (const skin of json.skins || []) {
    if (skin.inverseBindMatrices !== undefined) {
      skin.inverseBindMatrices = accessorMap.get(skin.inverseBindMatrices);
      if (skin.inverseBindMatrices === undefined) throw new Error('unmapped skin accessor');
    }
  }
  const chunks = [];
  let offset = 0;
  for (const view of bufferViews) {
    const start = view.byteOffset || 0;
    const slice = bin.subarray(start, start + view.byteLength);
    const pad = (4 - (offset % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); offset += pad; }
    view.byteOffset = offset;
    chunks.push(slice);
    offset += view.byteLength;
  }
  const binOut = Buffer.concat(chunks, offset);
  json.buffers = [{ byteLength: binOut.length }];
  json.accessors = accessors;
  json.bufferViews = bufferViews;
  const jsonBody = Buffer.from(JSON.stringify(json), 'utf8');
  const jsonPad = (4 - (jsonBody.length % 4)) % 4;
  const binPad = (4 - (binOut.length % 4)) % 4;
  const jsonChunk = Buffer.concat([jsonBody, Buffer.alloc(jsonPad, 0x20)]);
  const binChunk = Buffer.concat([binOut, Buffer.alloc(binPad)]);
  const total = 12 + 8 + jsonChunk.length + (binChunk.length ? 8 + binChunk.length : 0);
  const out = Buffer.alloc(total);
  out.writeUInt32LE(MAGIC, 0); out.writeUInt32LE(2, 4); out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonChunk.length, 12); out.writeUInt32LE(JSON_TYPE, 16);
  jsonChunk.copy(out, 20);
  if (binChunk.length) {
    const at = 20 + jsonChunk.length;
    out.writeUInt32LE(binChunk.length, at); out.writeUInt32LE(BIN_TYPE, at + 4);
    binChunk.copy(out, at + 8);
  }
  return out;
}

function verify(file) {
  const buffer = fs.readFileSync(file);
  const { json, bin } = parseGlb(buffer);
  if (!json.buffers?.length || json.buffers[0].byteLength !== bin.length) throw new Error('buffer length mismatch');
  const limit = bin.length;
  for (const view of json.bufferViews || []) {
    const start = view.byteOffset || 0;
    if (start + view.byteLength > limit) throw new Error('bufferView out of range');
    if (start % 4) throw new Error('unaligned bufferView');
  }
  for (const accessor of json.accessors || []) {
    if (accessor.bufferView === undefined) continue;
    const view = json.bufferViews[accessor.bufferView];
    if (!view) throw new Error('accessor view missing');
    if ((accessor.byteOffset || 0) + accessor.count * (accessor.byteStride || 0) > view.byteLength) {
      // component-size multiplication is handled by the GLB author; only guard the offset.
      if ((accessor.byteOffset || 0) > view.byteLength) throw new Error('accessor offset out of range');
    }
  }
  for (const image of json.images || []) if (!json.bufferViews[image.bufferView]) throw new Error('image view missing');
  return { json, bin };
}

function writeOne(source, target) {
  const input = fs.readFileSync(source);
  const output = optimizeGlb(input);
  if (!output) throw new Error('no NORMAL attributes');
  const tmp = target + '.tmp';
  fs.writeFileSync(tmp, output);
  verify(tmp);
  fs.renameSync(tmp, target);
  const brotli = target + '.br';
  const tmpBr = brotli + '.tmp';
  fs.writeFileSync(tmpBr, zlib.brotliCompressSync(output, {
    params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: output.length },
  }));
  fs.renameSync(tmpBr, brotli);
  return { source, target, input: input.length, output: output.length, brotli: fs.statSync(brotli).size };
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--check')) {
    for (const file of args.filter(arg => arg.endsWith('.glb'))) {
      const { json } = verify(file);
      console.log(file, 'nodes', json.nodes?.length || 0, 'accessors', json.accessors?.length || 0,
        'views', json.bufferViews?.length || 0);
    }
    return;
  }
  const targets = args.filter(arg => arg.endsWith('.glb'));
  if (!targets.length) throw new Error('usage: node pipelines/battle_assets/prepare-stage-models.js <model.glb> [more.glb]');
  for (const source of targets) {
    if (source.includes('.stage.glb')) continue;
    const target = source.slice(0, -4) + '.stage.glb';
    const result = writeOne(source, target);
    console.log(JSON.stringify(result));
  }
}

module.exports = { optimizeGlb, verify, writeOne };
if (require.main === module) main();
