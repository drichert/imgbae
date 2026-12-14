import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { UpscaleRejected, downscaleArgs, listUpscaleModels, upscaleImage } from './upscale.js';

async function fakeInstall(models: string[]) {
  const dir = await mkdtemp(join(tmpdir(), 'imgbae-test-'));
  await mkdir(join(dir, 'models'));
  const binary = join(dir, 'realesrgan-ncnn-vulkan');
  await writeFile(binary, '');
  for (const name of models) {
    await writeFile(join(dir, 'models', name + '.param'), '');
    await writeFile(join(dir, 'models', name + '.bin'), '');
  }
  await writeFile(join(dir, 'models', 'orphan.param'), '');
  return binary;
}

test('lists complete models and offers the animevideo 4x model once', async () => {
  const binary = await fakeInstall([
    'realesrgan-x4plus', '4x-UltraSharp-fp16',
    'realesr-animevideov3-x2', 'realesr-animevideov3-x3', 'realesr-animevideov3-x4',
  ]);
  assert.deepEqual(await listUpscaleModels(binary), ['4x-UltraSharp-fp16', 'realesr-animevideov3', 'realesrgan-x4plus']);
});

test('rejects a model that is not installed', async () => {
  const binary = await fakeInstall(['realesrgan-x4plus']);
  await assert.rejects(
    upscaleImage(binary, '/nonexistent.png', '../evil', new AbortController().signal),
    UpscaleRejected,
  );
});

test('downscale uses Lanczos and only crops when asked', () => {
  const fit = downscaleArgs('in.png', 'out.png', { width: 800, height: 600, crop: false });
  assert.deepEqual(fit.slice(1, 5), ['-filter', 'Lanczos', '-resize', '800x600']);
  assert.ok(!fit.includes('-extent'));
  const fill = downscaleArgs('in.png', 'out.png', { width: 800, height: 600, crop: true });
  assert.ok(fill.includes('800x600^') && fill.includes('-extent') && fill.includes('center'));
});

test('rejects invalid downscale sizes', async () => {
  const binary = await fakeInstall(['realesrgan-x4plus']);
  await assert.rejects(
    upscaleImage(binary, '/nonexistent.png', 'realesrgan-x4plus', new AbortController().signal, { width: 0, height: 10, crop: false }),
    UpscaleRejected,
  );
});
