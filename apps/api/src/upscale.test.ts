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

test('ships the US Trade and US Letter print presets and Instagram sizes', () => {
  assert.deepEqual(loadPrintPresets().map(({ name, dim_px, print_specs }) => [name, dim_px, print_specs]), [
    ['US Trade 6x9 (full bleed)', [1875, 2775], { dim_in: [6.25, 9.25], dpi: 300 }],
    ['US Trade 6x9 (no bleed)', [1800, 2700], { dim_in: [6, 9], dpi: 300 }],
    ['US Letter Portrait 8.5x11', [2550, 3300], { dim_in: [8.5, 11], dpi: 300 }],
    ['US Letter Landscape 11x8.5', [3300, 2550], { dim_in: [11, 8.5], dpi: 300 }],
    ['Instagram Portrait (4:5)', [1080, 1350], undefined],
    ['Instagram Tall Portrait (3:4)', [1080, 1440], undefined],
  ]);
});

test('rejects malformed print presets', () => {
  assert.throws(() => parsePrintPresets('{}', 'x.json'), /array/);
  assert.throws(() => parsePrintPresets('[{"name":"a","dim_px":[1.5,2]}]', 'x.json'), /dim_px/);
  assert.throws(() => parsePrintPresets('[{"name":"a","dim_px":[1,2],"print_specs":{"dim_in":[1,1],"dpi":0}}]', 'x.json'), /dpi/);
  assert.throws(() => parsePrintPresets('[{"name":"a","dim_px":[1,2],"print_specs":{"dpi":300}}]', 'x.json'), /dim_in/);
});
