import assert from 'node:assert/strict';
import test from 'node:test';
import { parseComputeApps, parseGpuUsage } from './gpuMemory.js';
import { applyComfyMessage, gpuProcessMemory, comfyMemory, comfyUrl, cpuPercent, idleJob, isLocalHost } from './status.js';

const message = (type: string, data: unknown) => JSON.stringify({ type, data });

test('follows a job from start through progress to completion', () => {
  let job = applyComfyMessage(idleJob, message('execution_start', {}));
  assert.equal(job.running, true);
  job = applyComfyMessage(job, message('executing', { node: '3' }));
  job = applyComfyMessage(job, message('progress', { value: 5, max: 20, node: '3' }));
  assert.deepEqual(job, { running: true, node: '3', progress: { value: 5, max: 20 } });
  assert.deepEqual(applyComfyMessage(job, message('executing', { node: null })), idleJob);
});

test('resets on errors and ignores malformed or unrelated messages', () => {
  const busy = { running: true, node: '3', progress: { value: 1, max: 2 } };
  assert.deepEqual(applyComfyMessage(busy, message('execution_error', {})), idleJob);
  assert.equal(applyComfyMessage(busy, 'not json'), busy);
  assert.equal(applyComfyMessage(busy, Buffer.from('binary preview')), busy);
  assert.equal(applyComfyMessage(busy, message('status', { status: {} })), busy);
  assert.equal(applyComfyMessage(busy, message('progress', { value: 1, max: 0 })), busy);
});

test('computes CPU load from two samples', () => {
  assert.equal(cpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 300 }), 50);
  assert.equal(cpuPercent({ idle: 1, total: 1 }, { idle: 1, total: 1 }), null);
});

test('parses nvidia-smi usage across GPUs', () => {
  assert.deepEqual(parseGpuUsage('10, 1024, 12288\n80, 2048, 8192\n'), { util: 80, usedBytes: 3072 * 1024 ** 2, totalBytes: 20480 * 1024 ** 2 });
  assert.equal(parseGpuUsage('[N/A], [N/A], [N/A]'), null);
});

test('reads memory from ComfyUI system_stats', () => {
  const stats = { system: { ram_total: 100, ram_free: 40 }, devices: [{ type: 'cuda', vram_total: 10, vram_free: 4 }] };
  assert.deepEqual(comfyMemory(stats), { ram: { used: 60, total: 100 }, vram: { used: 6, total: 10 } });
  assert.deepEqual(comfyMemory(null), { ram: null, vram: null });
});

test('defaults to local ComfyUI and rejects bad URLs', () => {
  delete process.env.IMGBAE_COMFYUI;
  assert.equal(comfyUrl({}).href, 'http://127.0.0.1:8188/');
  assert.equal(comfyUrl({ comfyui: 'http://gpu-box:8188' }).hostname, 'gpu-box');
  assert.throws(() => comfyUrl({ comfyui: 'ftp://x' }), /http\(s\) URL/);
  assert.throws(() => comfyUrl({ comfyui: 5 }), /http\(s\) URL/);
});

test('recognises loopback as local', async () => {
  assert.equal(await isLocalHost('127.0.0.1'), true);
  assert.equal(await isLocalHost('localhost'), true);
  assert.equal(await isLocalHost('[::1]'), true);
});

test('parses nvidia-smi compute apps', () => {
  assert.deepEqual(parseComputeApps('123, /usr/bin/python3, 2048\n456, ollama, 512\n'), [
    { pid: 123, name: 'python3', vramBytes: 2048 * 1024 ** 2 },
    { pid: 456, name: 'ollama', vramBytes: 512 * 1024 ** 2 },
  ]);
  assert.deepEqual(parseComputeApps(''), []);
});

test('sums resident memory of GPU processes by name', async () => {
  const mine = { pid: process.pid, name: 'node', vramBytes: 5 };
  const [row] = await gpuProcessMemory([mine, mine, { pid: 2 ** 22 + 1, name: 'gone', vramBytes: 1 }]);
  assert.equal(row.name, 'node');
  assert.equal(row.vramBytes, 10);
  assert.ok(row.ramBytes > 0);
});
