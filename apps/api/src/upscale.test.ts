import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { UpscaleRejected, downscaleArgs, listUpscaleModels, loadPrintPresets, parsePrintPresets, planDownscale, upscaleImage } from './upscale.js';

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

test('plans downscale like ComfyUI Upscale Image', () => {
  // center crop: trim to the target aspect, then resize exactly
  assert.deepEqual(planDownscale(2000, 1000, { width: 400, height: 400, crop: true }),
    { width: 400, height: 400, region: { x: 500, y: 0, width: 1000, height: 1000 } });
  assert.deepEqual(planDownscale(1000, 2000, { width: 400, height: 400, crop: true }),
    { width: 400, height: 400, region: { x: 0, y: 500, width: 1000, height: 1000 } });
  // a zero side is derived from the aspect ratio
  assert.deepEqual(planDownscale(2000, 1000, { width: 400, height: 0, crop: false }), { width: 400, height: 200 });
  assert.deepEqual(planDownscale(2000, 1000, { width: 0, height: 300, crop: true }), { width: 600, height: 300 });
  // both sides without crop fit inside the target
  assert.deepEqual(planDownscale(2000, 1000, { width: 400, height: 400, crop: false }), { width: 400, height: 200 });
  assert.throws(() => planDownscale(10, 10, { width: 0, height: 0, crop: false }), UpscaleRejected);
});

test('downscale args use Lanczos and crop only when planned', () => {
  const args = downscaleArgs('in.png', 'out.png', { width: 400, height: 200 });
  assert.deepEqual(args.slice(1, 5), ['-filter', 'Lanczos', '-resize', '400x200!']);
  assert.ok(!args.includes('-crop'));
  const cropped = downscaleArgs('in.png', 'out.png', { width: 400, height: 400, region: { x: 500, y: 0, width: 1000, height: 1000 } });
  assert.ok(cropped.includes('1000x1000+500+0'));
});

test('rejects invalid downscale sizes', async () => {
  const binary = await fakeInstall(['realesrgan-x4plus']);
  await assert.rejects(
    upscaleImage(binary, '/nonexistent.png', 'realesrgan-x4plus', new AbortController().signal, { width: -1, height: 10, crop: false }),
    UpscaleRejected,
  );
});

test('ships the US Trade print presets', () => {
  assert.deepEqual(loadPrintPresets().map(({ name, dim_in, dpi, dim_px }) => [name, dim_in, dpi, dim_px]), [
    ['US Trade 6x9 (full bleed)', [6.25, 9.25], 300, [1875, 2775]],
    ['US Trade 6x9 (no bleed)', [6, 9], 300, [1800, 2700]],
  ]);
});

test('rejects malformed print presets', () => {
  assert.throws(() => parsePrintPresets('{}', 'x.json'), /array/);
  assert.throws(() => parsePrintPresets('[{"name":"a","dim_in":[1,1],"dpi":300,"dim_px":[1.5,2]}]', 'x.json'), /dim_px/);
});
