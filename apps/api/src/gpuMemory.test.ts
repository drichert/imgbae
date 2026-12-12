import assert from 'node:assert/strict';
import test from 'node:test';
import { estimateLoadedBytes, judgeGpuFit } from './gpuMemory.js';

const gb = (n: number) => n * 1024 ** 3;
const model = { name: 'm', neededBytes: gb(4), loaded: null };

test('allows a model that fits in free memory', () => {
  assert.deepEqual(judgeGpuFit(model, gb(5), 0), { ok: true, unload: false });
});

test('refuses a model that does not fit and names the shortfall', () => {
  const verdict = judgeGpuFit(model, gb(0.6), 0);
  assert.equal(verdict.ok, false);
  if (!verdict.ok) assert.match(verdict.message, /needs about 4\.0 GB, 0\.6 GB available/);
});

test('counts VRAM held by other Ollama models as reclaimable', () => {
  assert.deepEqual(judgeGpuFit(model, gb(1), gb(4)), { ok: true, unload: false });
});

test('leaves a model that is already fully on the GPU alone', () => {
  assert.deepEqual(judgeGpuFit({ ...model, loaded: { size: gb(4), sizeVram: gb(4) } }, 0, 0), { ok: true, unload: false });
});

test('unloads a model stuck on the CPU once the GPU has room', () => {
  const stuck = { ...model, loaded: { size: gb(4), sizeVram: gb(0.1) } };
  assert.deepEqual(judgeGpuFit(stuck, gb(5), 0), { ok: true, unload: true });
  assert.equal(judgeGpuFit(stuck, gb(1), 0).ok, false);
});

test('pads on-disk size for the KV cache', () => {
  assert.ok(estimateLoadedBytes(gb(3.3)) > gb(3.3) + 512 * 1024 ** 2);
});
