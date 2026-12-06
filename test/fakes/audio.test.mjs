// The fake audio objects and the fixture generator are test support, so they get their own checks
// (NFR5.12, NFR5.13): call order is enforced, the same fixture is the same bytes, failures are
// scripted by error name.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAudioRig, createFakeTrack, createFrames, createFakeDocument } from './audio.mjs';
import {
  SAMPLE_RATE,
  amplitude,
  blocks,
  checksum,
  clippedShot,
  createRng,
  echoTrain,
  handClap,
  singleShot,
  slowRiseThenShot,
  steadyNoise,
  twoShots,
} from '../helpers/audio-fixtures.mjs';

test('the fakes record the real call order: stream first, then the graph, then stop before close', async () => {
  const rig = createAudioRig();
  const ctx = new rig.AudioContext();
  const stream = await rig.media.getUserMedia({ audio: true });
  const source = ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(256, 1, 1);
  source.connect(node);
  node.connect(ctx.destination);
  stream.getTracks().forEach((track) => track.stop());
  await ctx.close();
  assert.deepEqual(rig.log, [
    'ctx.new',
    'getUserMedia',
    'createMediaStreamSource',
    'createScriptProcessor:256:1:1',
    'source.connect:node',
    'node.connect:dest',
    'track.stop',
    'ctx.close',
  ]);
  assert.deepEqual([...rig.AudioContext.violations], []);
});

test('the fakes record a violation for a graph without a stream and a close before stop', async () => {
  const rig = createAudioRig();
  const ctx = new rig.AudioContext();
  ctx.createScriptProcessor(256, 1, 1);
  await rig.media.getUserMedia({ audio: true });
  await ctx.close();
  assert.deepEqual([...rig.AudioContext.violations], ['graph before stream', 'close before stop']);
});

test('failures are scripted by error name; enumerateDevices can reject', async () => {
  const rig = createAudioRig({ media: { failWith: 'NotAllowedError', enumerateFails: true } });
  await assert.rejects(rig.media.getUserMedia({}), { name: 'NotAllowedError' });
  await assert.rejects(rig.media.enumerateDevices(), { name: 'NotAllowedError' });
  assert.throws(() => new (createAudioRig({ context: { throwOnCreate: true } }).AudioContext)(), {
    name: 'NotSupportedError',
  });
});

test('feed delivers a block to the processor, and device and track events reach their listeners', async () => {
  const rig = createAudioRig();
  const ctx = new rig.AudioContext();
  const stream = await rig.media.getUserMedia({});
  ctx.createMediaStreamSource(stream);
  const node = ctx.createScriptProcessor(256, 1, 1);
  const seen = [];
  node.onaudioprocess = (event) => seen.push(event.inputBuffer.getChannelData(0).length);
  ctx.feed(new Float32Array(256));
  assert.deepEqual(seen, [256]);

  let changes = 0;
  rig.media.addEventListener('devicechange', () => changes++);
  rig.media.fireDeviceChange();
  assert.equal(changes, 1);

  const track = createFakeTrack();
  let ended = 0;
  track.addEventListener('ended', () => ended++);
  track.fireEnded();
  assert.equal(ended, 1);
  assert.equal(track.listenerCount(), 1);
});

test('frames wait for run(), and the fake document counts its listeners', () => {
  const frames = createFrames();
  let ran = 0;
  frames.requestFrame(() => ran++);
  assert.equal(frames.pending(), 1);
  assert.equal(ran, 0);
  assert.equal(frames.run(), 1);
  assert.equal(ran, 1);

  const doc = createFakeDocument();
  const handler = () => {};
  doc.addEventListener('click', handler);
  assert.equal(doc.count('click'), 1);
  doc.removeEventListener('click', handler);
  assert.equal(doc.count('click'), 0);
});

test('the same fixture twice is the same bytes, and different seeds differ', () => {
  const makers = [
    singleShot,
    echoTrain,
    steadyNoise,
    twoShots,
    slowRiseThenShot,
    clippedShot,
    handClap,
  ];
  for (const make of makers) {
    assert.equal(checksum(make()), checksum(make()), make.name);
  }
  assert.notEqual(checksum(singleShot(1)), checksum(singleShot(2)));
  const a = createRng(5);
  const b = createRng(5);
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
});

test('fixtures are 48 kHz, start with a quiet 1 s lead-in, and peak where they say', () => {
  const peakOf = (samples) => samples.reduce((max, x) => Math.max(max, Math.abs(x)), 0);
  const shot = singleShot();
  assert.equal(shot.length, 3 * SAMPLE_RATE);
  assert.ok(peakOf(shot.subarray(0, SAMPLE_RATE)) <= amplitude(-60) + 1e-9, 'lead-in is -60 dBFS');
  assert.ok(Math.abs(peakOf(shot) - amplitude(-6)) < 1e-3, 'the report peaks at -6 dBFS');
  assert.equal(peakOf(clippedShot()), 1);
  assert.ok(Math.abs(peakOf(handClap().subarray(1.2 * SAMPLE_RATE)) - amplitude(-30)) < 1e-3);
  assert.equal([...blocks(shot, 256)].length, Math.ceil(shot.length / 256));
});
