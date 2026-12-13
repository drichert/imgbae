import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const gib = 1024 ** 3;

export type LoadedModel = { size: number; sizeVram: number };
export type GpuFit = { ok: true; unload: boolean } | { ok: false; message: string };

// Free VRAM in bytes on the emptiest GPU, or null when nvidia-smi is unavailable (the check is then skipped).
export async function freeGpuBytes(): Promise<number | null> {
  try {
    const { stdout } = await run('nvidia-smi', ['--query-gpu=memory.free', '--format=csv,noheader,nounits'], { timeout: 3_000 });
    const free = stdout.split('\n').map((line) => Number(line.trim())).filter((mib) => Number.isFinite(mib) && mib >= 0);
    return free.length ? Math.max(...free) * 1024 ** 2 : null;
  } catch { return null; }
}

// Ollama's loaded size includes the KV cache; the on-disk size does not, so pad it for models that are not loaded yet.
export const estimateLoadedBytes = (diskBytes: number) => Math.round(diskBytes * 1.1 + 512 * 1024 ** 2);

/**
 * Decides whether a model will run fully on the GPU. `otherVramBytes` is VRAM held by other Ollama models,
 * which Ollama evicts to make room. A model that is loaded but partly on the CPU must be unloaded so it reloads onto the GPU.
 */
export function judgeGpuFit(model: { name: string; neededBytes: number; loaded: LoadedModel | null }, freeBytes: number, otherVramBytes: number): GpuFit {
  const { loaded } = model;
  if (loaded && loaded.sizeVram >= loaded.size * 0.98) return { ok: true, unload: false };
  const needed = loaded ? loaded.size : model.neededBytes;
  const available = freeBytes + otherVramBytes + (loaded?.sizeVram ?? 0);
  if (available >= needed) return { ok: true, unload: loaded !== null };
  return {
    ok: false,
    message: `Not enough free GPU memory to run ${model.name} (needs about ${(needed / gib).toFixed(1)} GB, ` +
      `${(available / gib).toFixed(1)} GB available). Free some VRAM, such as by pausing ComfyUI, and try again.`,
  };
}

export type GpuUsage = { util: number; usedBytes: number; totalBytes: number };

// Parses `nvidia-smi --query-gpu=utilization.gpu,memory.used,memory.total` rows, reporting the busiest GPU's load and summed memory.
export function parseGpuUsage(stdout: string): GpuUsage | null {
  const rows = stdout.split('\n').map((line) => line.split(',').map((field) => Number(field.trim())))
    .filter((row) => row.length === 3 && row.every((value) => Number.isFinite(value) && value >= 0));
  if (!rows.length) return null;
  return {
    util: Math.max(...rows.map(([util]) => util)),
    usedBytes: rows.reduce((sum, [, used]) => sum + used, 0) * 1024 ** 2,
    totalBytes: rows.reduce((sum, [, , total]) => sum + total, 0) * 1024 ** 2,
  };
}

export async function gpuUsage(): Promise<GpuUsage | null> {
  try {
    const { stdout } = await run('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { timeout: 3_000 });
    return parseGpuUsage(stdout);
  } catch { return null; }
}

export type ComputeApp = { pid: number; name: string; vramBytes: number };

// Parses `nvidia-smi --query-compute-apps=pid,process_name,used_memory` rows.
export function parseComputeApps(stdout: string): ComputeApp[] {
  return stdout.split('\n').flatMap((line) => {
    const [pid, name, used] = line.split(',').map((field) => field.trim());
    const vram = Number(used);
    return Number(pid) > 0 && name && Number.isFinite(vram) && vram >= 0
      ? [{ pid: Number(pid), name: name.split('/').pop() || name, vramBytes: vram * 1024 ** 2 }] : [];
  });
}

export async function gpuComputeApps(): Promise<ComputeApp[]> {
  try {
    const { stdout } = await run('nvidia-smi', ['--query-compute-apps=pid,process_name,used_memory', '--format=csv,noheader,nounits'], { timeout: 3_000 });
    return parseComputeApps(stdout);
  } catch { return []; }
}
