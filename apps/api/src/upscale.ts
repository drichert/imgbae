import { execFile, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { copyFile, constants, mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import sharp from 'sharp';

export const upscaleScale = 4;

export interface PrintSpecs { dim_in: [number, number]; dpi: number }
export interface PrintPreset { name: string; dim_px: [number, number]; print_specs?: PrintSpecs }

const isPair = (value: unknown, integer: boolean): value is [number, number] => Array.isArray(value) && value.length === 2
  && value.every((side) => typeof side === 'number' && side > 0 && side <= 16384 && (!integer || Number.isInteger(side)));

export function parsePrintPresets(text: string, source: string): PrintPreset[] {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new Error(source + ' must contain valid JSON.'); }
  if (!Array.isArray(data)) throw new Error(source + ' must contain an array of presets.');
  const names = new Set<string>();
  return data.map((entry: unknown, index) => {
    const preset = entry as Partial<PrintPreset> | null;
    const where = `${source} preset ${index + 1}`;
    if (typeof preset?.name !== 'string' || !preset.name.trim() || names.has(preset.name)) {
      throw new Error(where + ' needs a unique "name".');
    }
    if (!isPair(preset.dim_px, true)) throw new Error(where + ' needs "dim_px": [width, height] in whole pixels.');
    names.add(preset.name);
    const specs = preset.print_specs;
    if (specs === undefined) return { name: preset.name, dim_px: preset.dim_px };
    if (!isPair(specs?.dim_in, false)) throw new Error(where + ' "print_specs" needs "dim_in": [width, height] in inches.');
    if (typeof specs.dpi !== 'number' || !(specs.dpi > 0)) throw new Error(where + ' "print_specs" needs a positive "dpi".');
    return { name: preset.name, dim_px: preset.dim_px, print_specs: { dim_in: specs.dim_in, dpi: specs.dpi } };
  });
}

export function loadPrintPresets(): PrintPreset[] {
  const url = new URL('../downscale_print.json', import.meta.url);
  return parsePrintPresets(readFileSync(url, 'utf8'), 'downscale_print.json');
}
const maxDownscaleSide = 16384;

// width/height of 0 mean "derive from the aspect ratio", as in ComfyUI's Upscale Image node.
export interface Downscale { width: number; height: number; crop: boolean }
export interface DownscalePlan { width: number; height: number; region?: { x: number; y: number; width: number; height: number } }

// Mirrors ComfyUI's Upscale Image node: with crop "center" the source is first trimmed evenly to the target aspect
// ratio, then resized to exactly the target. Without crop and with both sides given, the image is fitted inside the
// target so the aspect ratio is still preserved (ComfyUI would stretch).
export function planDownscale(sourceWidth: number, sourceHeight: number, { width, height, crop }: Downscale): DownscalePlan {
  if (width === 0 && height === 0) throw new UpscaleRejected('Enter a downscale width or height.');
  if (width === 0) return { width: Math.max(1, Math.round(height * sourceWidth / sourceHeight)), height };
  if (height === 0) return { width, height: Math.max(1, Math.round(width * sourceHeight / sourceWidth)) };
  if (!crop) {
    const scale = Math.min(width / sourceWidth, height / sourceHeight);
    return { width: Math.max(1, Math.round(sourceWidth * scale)), height: Math.max(1, Math.round(sourceHeight * scale)) };
  }
  const sourceAspect = sourceWidth / sourceHeight;
  const targetAspect = width / height;
  let x = 0;
  let y = 0;
  if (sourceAspect > targetAspect) x = Math.round((sourceWidth - sourceWidth * (targetAspect / sourceAspect)) / 2);
  else if (sourceAspect < targetAspect) y = Math.round((sourceHeight - sourceHeight * (sourceAspect / targetAspect)) / 2);
  return { width, height, region: { x, y, width: sourceWidth - x * 2, height: sourceHeight - y * 2 } };
}

export function downscaleArgs(input: string, output: string, plan: DownscalePlan): string[] {
  const { region } = plan;
  return [
    input, '-filter', 'Lanczos',
    ...(region ? ['-crop', `${region.width}x${region.height}+${region.x}+${region.y}`, '+repage'] : []),
    '-resize', `${plan.width}x${plan.height}!`, '+repage', output,
  ];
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
      if (!Number.isInteger(side) || side < 0 || side > maxDownscaleSide) {
        throw new UpscaleRejected(`Downscale width and height must be whole numbers from 0 to ${maxDownscaleSide}.`);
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
      const plan = planDownscale(meta.width, meta.height, downscale);
      result = join(work, 'down.png');
      await runMagick(downscaleArgs(output, result, plan), signal);
      stem += `-${plan.width}x${plan.height}`;
    }
    return { name: await copyUnique(result, dirname(file), stem), model };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
