'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

async function loadAudioEngine() {
  const source = fs.readFileSync(path.join(__dirname, '../../src/web/frontend/battle/audio-engine.js'), 'utf8');
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(source));
}

class Param {
  constructor() { this.value = 1; }
  setValueAtTime(value) { this.value = value; }
  linearRampToValueAtTime(value) { this.value = value; }
  setTargetAtTime(value) { this.value = value; }
}

function fakeContext(starts) {
  const context = {
    state: 'running', currentTime: 0,
    createAnalyser() {
      return { frequencyBinCount: 1024, fftSize: 2048, connect() {}, disconnect() {},
        getByteFrequencyData() {}, getByteTimeDomainData(target) { target.fill(128); } };
    },
    createGain() { return { gain: new Param(), connect() {}, disconnect() {} }; },
    createDynamicsCompressor() {
      return { threshold: new Param(), knee: new Param(), ratio: new Param(), attack: new Param(), release: new Param(), connect() {}, disconnect() {} };
    },
    createBufferSource() {
      return { buffer: null, connect() {}, disconnect() {}, start(_at, from, length) { starts.push({ from, length }); }, stop() {} };
    },
    createStereoPanner() { return { pan: { value: 0 }, connect() {}, disconnect() {} }; },
    resume() { return Promise.resolve(); },
    close() { return Promise.resolve(); },
    destination: {},
  };
  return context;
}

function buffer(seconds, rate = 1000) {
  const data = new Float32Array(seconds * rate).fill(0.2);
  return { sampleRate: rate, numberOfChannels: 1, length: data.length, duration: seconds,
    getChannelData() { return data; } };
}

async function run() {
  const { BattleAudioEngine } = await loadAudioEngine();
  const combinations = [
    ['full-primary/sliced-secondary', { primary: { sliced: false, signedStart: 10 }, secondary: { sliced: true, signedStart: 10 }, expected: [10, 0] }],
    ['sliced-primary/full-secondary', { primary: { sliced: true, signedStart: 10 }, secondary: { sliced: false, signedStart: 10 }, expected: [0, 10] }],
    ['both-full', { primary: { sliced: false, signedStart: 10 }, secondary: { sliced: false, signedStart: 10 }, expected: [10, 10] }],
    ['both-sliced', { primary: { sliced: true, signedStart: 10 }, secondary: { sliced: true, signedStart: 10 }, expected: [0, 0] }],
  ];
  for (const [name, spec] of combinations) {
    const starts = [];
    const engine = new BattleAudioEngine({ context: fakeContext(starts) });
    const primary = buffer(spec.primary.sliced ? 5 : 20);
    const secondary = buffer(spec.secondary.sliced ? 5 : 20);
    engine.playbackTrack = async url => ({ buffer: url === 'primary' ? primary : secondary,
      sliced: spec[url].sliced, signedStart: spec[url].signedStart });
    await engine.play({ tracks: ['primary', 'secondary'], seconds: 1, segment: 'window' });
    assert.deepEqual(starts.map(row => row.from), spec.expected, name);
    engine.stop();
  }

  {
    const starts = [];
    const engine = new BattleAudioEngine({ context: fakeContext(starts) });
    const vocal = buffer(5), backing = buffer(5);
    engine.playbackTrack = async url => ({ buffer: url === 'backing' ? backing : vocal, sliced: true, signedStart: 10 });
    await engine.play({ tracks: ['primary'], oke: 'backing', seconds: 1, segment: 'window' });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(starts.at(-1)?.from, 0, 'sliced backing stays aligned with sliced vocal');
    engine.stop();
  }

  const starts = [];
  const context = fakeContext(starts);
  context.decodeAudioData = async () => buffer(9, 8000);
  const engine = new BattleAudioEngine({ context, maxBytes: 1,
    fetcher: async () => new Response('data', { headers: { 'X-Battle-Start-Sec': '7' } }) });
  await engine.prepare({ tracks:['prepared'], seconds:1 });
  assert.equal(engine.cache.size, 0);
  const prepared = await engine.playbackTrack('prepared', engine.revision, true);
  assert.equal(prepared.signedStart, 7, 'prepared metadata survives cache eviction');
  engine.stop();
  await assert.rejects(engine.playbackTrack('prepared', engine.revision, true));
  console.log('media audio timeline, prepared metadata, and cancellation-safe paths passed');
}

run().catch(error => { console.error(error); process.exitCode = 1; });
