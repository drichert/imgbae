import { execFile, spawn } from 'node:child_process';
import { copyFile, constants, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import sharp from 'sharp';

export const upscaleScale = 4;
const maxDownscaleSide = 16384;

export interface Downscale { width: number; height: number; crop: boolean }

// Lanczos downscale with ImageMagick. Aspect ratio is always preserved: either the image fits inside the box,
// or (crop) it fills the box and the overflow is trimmed evenly from both sides.
export function downscaleArgs(input: string, output: string, { width, height, crop }: Downscale): string[] {
  const box = `${width}x${height}`;
  return crop
    ? [input, '-filter', 'Lanczos', '-resize', box + '^', '-gravity', 'center', '-extent', box, '+repage', output]
    : [input, '-filter', 'Lanczos', '-resize', box, '+repage', output];
}

function runMagick(args: string[], signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile('magick', args, { signal, timeout: 120_000 }, (error, _stdout, stderr) => {
      if (error) reject(new Error('magick failed: ' + (stderr || error.message).slice(-2000)));
      else resolve();
    });
  });
}
const animeVideoPrefix = 'realesr-animevideov3';

export class UpscaleRejected extends Error {
  constructor(message: string, readonly statusCode: number = 400) {
    super(message);
  }
}

// Models are the .param/.bin pairs beside the executable. The animevideo model ships per scale; offer its 4x file once.
export async function listUpscaleModels(binary: string): Promise<string[]> {
  const files = new Set(await readdir(join(dirname(await realpath(binary)), 'models')));
  const names: string[] = [];
  for (const file of files) {
    if (!file.endsWith('.param') || !files.has(file.slice(0, -6) + '.bin')) continue;
    const name = file.slice(0, -6);
    if (name.startsWith(animeVideoPrefix)) {
      if (name === `${animeVideoPrefix}-x${upscaleScale}`) names.push(animeVideoPrefix);
    } else {
      names.push(name);
    }
  }
  return names.sort((a, b) => a.localeCompare(b));
}

async function copyUnique(source: string, directory: string, stem: string): Promise<string> {
  for (let attempt = 1; attempt < 1000; attempt++) {
    const name = stem + (attempt === 1 ? '' : '-' + attempt) + '.png';
    try {
      await copyFile(source, join(directory, name), constants.COPYFILE_EXCL);
      return name;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new UpscaleRejected('Too many upscaled copies already exist for this image.', 409);
}

// Writes a new PNG beside the original and returns its file name. The original is never modified.
export async function upscaleImage(
  binary: string, file: string, model: string, signal: AbortSignal, downscale?: Downscale,
): Promise<{ name: string; model: string }> {
  if (!(await listUpscaleModels(binary)).includes(model)) throw new UpscaleRejected('Unknown upscale model.');
  if (downscale) {
    const { width, height } = downscale;
    for (const side of [width, height]) {
      if (!Number.isInteger(side) || side < 1 || side > maxDownscaleSide) {
        throw new UpscaleRejected(`Downscale width and height must be whole numbers from 1 to ${maxDownscaleSide}.`);
      }
    }
  }
  const work = await mkdtemp(join(tmpdir(), 'imgbae-upscale-'));
  try {
    // Convert first so formats the tool cannot read (AVIF, HEIC, GIF) and EXIF orientation are handled.
    const input = join(work, 'in.png');
    const output = join(work, 'out.png');
    await sharp(file, { animated: false }).rotate().png().toFile(input);

    const modelDir = join(dirname(await realpath(binary)), 'models');
    const args = ['-i', input, '-o', output, '-n', model, '-s', String(upscaleScale), '-m', modelDir, '-f', 'png'];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'], signal: AbortSignal.any([signal, AbortSignal.timeout(900_000)]) });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => { stderr = (stderr + chunk).slice(-2000); });
      child.on('error', reject);
      child.on('close', (code) => code === 0 ? resolve() : reject(new Error('realesrgan exited with ' + code + ': ' + stderr)));
    });

    let result = output;
    let stem = basename(file, extname(file)) + '-' + model + '-' + upscaleScale + 'x';
    if (downscale) {
      const meta = await sharp(output).metadata();
      if (downscale.width > meta.width || downscale.height > meta.height) {
        throw new UpscaleRejected(`Downscale size must not exceed the upscaled image (${meta.width}×${meta.height}).`);
      }
      result = join(work, 'down.png');
      await runMagick(downscaleArgs(output, result, downscale), signal);
      stem += `-${downscale.width}x${downscale.height}${downscale.crop ? '-crop' : ''}`;
    }
    return { name: await copyUnique(result, dirname(file), stem), model };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
