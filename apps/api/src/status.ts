import { lookup } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import { cpus, freemem, hostname, networkInterfaces, totalmem } from 'node:os';
import { gpuComputeApps, gpuUsage, type ComputeApp } from './gpuMemory.js';

export type JobProgress = { value: number; max: number };
export type JobState = { running: boolean; node: string | null; progress: JobProgress | null };
export type Meter = { used: number; total: number };
export type GpuProcess = { name: string; ramBytes: number; vramBytes: number };
export type Status = {
  comfy: { online: boolean; running: number; pending: number; node: string | null; progress: JobProgress | null };
  host: { name: string; local: boolean; cpu: number | null; gpu: number | null; ram: Meter | null; vram: Meter | null; gpuProcesses: GpuProcess[] | null } | null;
};

export const idleJob: JobState = { running: false, node: null, progress: null };

export function comfyUrl(config: Record<string, unknown>): URL {
  const envUrl = process.env.IMGBAE_COMFYUI?.trim();
  const value = envUrl || config.comfyui || 'http://127.0.0.1:8188';
  const source = envUrl ? 'IMGBAE_COMFYUI' : 'Config comfyui';
  let url: URL | null = null;
  try { url = typeof value === 'string' ? new URL(value) : null; } catch { /* reported below */ }
  if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) throw new Error(source + ' must be an http(s) URL.');
  return url;
}

// ComfyUI reports progress over its websocket; fold each message into the current job state.
export function applyComfyMessage(job: JobState, raw: unknown): JobState {
  let message: unknown;
  try { message = typeof raw === 'string' ? JSON.parse(raw) : null; } catch { return job; }
  if (typeof message !== 'object' || message === null) return job;
  const { type, data } = message as { type?: unknown; data?: Record<string, unknown> | null };
  const fields = data ?? {};
  switch (type) {
    case 'execution_start': return { running: true, node: null, progress: null };
    case 'executing':
      // A null node means the prompt has finished.
      return fields.node == null ? idleJob : { running: true, node: String(fields.node), progress: null };
    case 'progress':
      return typeof fields.value === 'number' && typeof fields.max === 'number' && fields.max > 0
        ? { running: true, node: job.node, progress: { value: fields.value, max: fields.max } } : job;
    case 'execution_success': case 'execution_error': case 'execution_interrupted': return idleJob;
    default: return job;
  }
}

type CpuTimes = { idle: number; total: number };
export const cpuTimes = (): CpuTimes => cpus().reduce((sum, { times }) => ({
  idle: sum.idle + times.idle,
  total: sum.total + times.user + times.nice + times.sys + times.idle + times.irq,
}), { idle: 0, total: 0 });

export function cpuPercent(before: CpuTimes, after: CpuTimes): number | null {
  const total = after.total - before.total;
  return total > 0 ? Math.round(100 * (1 - (after.idle - before.idle) / total)) : null;
}

// True when the host serves from this machine, so os and nvidia-smi readings describe ComfyUI's host.
export async function isLocalHost(hostname: string): Promise<boolean> {
  const host = hostname.replace(/^\[|\]$/g, '');
  const local = new Set(Object.values(networkInterfaces()).flatMap((list) => (list ?? []).map(({ address }) => address)));
  try {
    const addresses = await lookup(host, { all: true });
    return addresses.some(({ address }) => local.has(address) || address.startsWith('127.') || address === '::1');
  } catch { return false; }
}

// os.freemem() counts reclaimable cache as used on Linux; MemAvailable is what the system could actually hand out.
export async function ramUsage(): Promise<Meter> {
  const total = totalmem();
  try {
    const available = Number(/^MemAvailable:\s+(\d+) kB/m.exec(await readFile('/proc/meminfo', 'utf8'))?.[1]) * 1024;
    if (available >= 0 && available <= total) return { used: total - available, total };
  } catch { /* not Linux */ }
  return { used: total - freemem(), total };
}

// Resident system memory of the processes using the GPU, merged by name (ComfyUI and Ollama often run several workers).
export async function gpuProcessMemory(apps: ComputeApp[]): Promise<GpuProcess[]> {
  const rows = await Promise.all(apps.map(async (app) => {
    try {
      const kb = Number(/^VmRSS:\s+(\d+) kB/m.exec(await readFile(`/proc/${app.pid}/status`, 'utf8'))?.[1]);
      return Number.isFinite(kb) ? { name: app.name, ramBytes: kb * 1024, vramBytes: app.vramBytes } : null;
    } catch { return null; }
  }));
  const merged = new Map<string, GpuProcess>();
  for (const row of rows) {
    if (!row) continue;
    const entry = merged.get(row.name) ?? { name: row.name, ramBytes: 0, vramBytes: 0 };
    entry.ramBytes += row.ramBytes;
    entry.vramBytes += row.vramBytes;
    merged.set(row.name, entry);
  }
  return [...merged.values()].sort((a, b) => b.ramBytes - a.ramBytes);
}

const asMeter = (total: unknown, free: unknown): Meter | null =>
  typeof total === 'number' && typeof free === 'number' && total > 0 ? { used: total - free, total } : null;

// Memory as reported by ComfyUI's own /system_stats, used when nvidia-smi and os readings do not describe its host.
export function comfyMemory(stats: unknown): { ram: Meter | null; vram: Meter | null } {
  const { system, devices } = (stats ?? {}) as { system?: Record<string, unknown>; devices?: Record<string, unknown>[] };
  const device = Array.isArray(devices) ? devices.find((entry) => entry.type !== 'cpu') : undefined;
  return { ram: asMeter(system?.ram_total, system?.ram_free), vram: asMeter(device?.vram_total, device?.vram_free) };
}

export type Subscription = { intervalMs: number; meters: boolean };
export const minIntervalMs = 500;
export const maxIntervalMs = 60_000;
export const defaultIntervalMs = 1_000;

/**
 * Polls ComfyUI (and the host, when a subscriber wants meters) while at least one listener is subscribed,
 * at the fastest subscriber's interval, and follows ComfyUI's websocket for step-level progress.
 */
export class StatusMonitor {
  private listeners = new Map<(status: Status) => void, Subscription & { sentAt: number }>();
  private timer: NodeJS.Timeout | null = null;
  private socket: WebSocket | null = null;
  private job = idleJob;
  private cpu = cpuTimes();
  private local: boolean | null = null;
  private last: Status | null = null;

  constructor(private readonly url: URL) {}

  subscribe(listener: (status: Status) => void, options: Subscription): () => void {
    const first = !this.listeners.size;
    this.listeners.set(listener, { ...options, sentAt: 0 });
    if (first) {
      this.cpu = cpuTimes();
      this.schedule(0);
    } else if (this.last) {
      listener(options.meters ? this.last : { ...this.last, host: null });
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) this.stop();
    };
  }

  private schedule(delay: number) {
    this.timer = setTimeout(() => { void this.tick(); }, delay);
  }

  private stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.socket?.close();
    this.socket = null;
    this.job = idleJob;
    this.last = null;
  }

  private connect() {
    if (this.socket) return;
    const url = new URL('/ws', this.url);
    url.protocol = this.url.protocol === 'https:' ? 'wss:' : 'ws:';
    try {
      const socket = new WebSocket(url);
      this.socket = socket;
      socket.onmessage = (event) => { this.job = applyComfyMessage(this.job, event.data); };
      const drop = () => { if (this.socket === socket) { this.socket = null; this.job = idleJob; } };
      socket.onclose = drop;
      socket.onerror = drop;
    } catch { this.socket = null; }
  }

  private async getJson(path: string): Promise<unknown> {
    const response = await fetch(new URL(path, this.url), { signal: AbortSignal.timeout(2_000) });
    if (!response.ok) throw new Error(path + ' returned ' + response.status);
    return response.json();
  }

  private async tick() {
    const started = Date.now();
    this.local ??= await isLocalHost(this.url.hostname);
    const local = this.local;
    const wantMeters = [...this.listeners.values()].some(({ meters }) => meters);
    const [queue, stats, gpu, ram, processes] = await Promise.all([
      this.getJson('/queue').catch(() => null) as Promise<{ queue_running?: unknown[]; queue_pending?: unknown[] } | null>,
      wantMeters && !local ? this.getJson('/system_stats').catch(() => null) : Promise.resolve(null),
      wantMeters && local ? gpuUsage() : Promise.resolve(null),
      wantMeters && local ? ramUsage() : Promise.resolve(null),
      wantMeters && local ? gpuComputeApps().then(gpuProcessMemory) : Promise.resolve(null),
    ]);
    if (!this.timer) return;
    if (queue) this.connect();
    const running = queue?.queue_running?.length ?? 0;
    const fromComfy = comfyMemory(stats);
    const cpuNow = cpuTimes();
    const cpu = local && wantMeters ? cpuPercent(this.cpu, cpuNow) : null;
    this.cpu = cpuNow;
    const job = running > 0 ? this.job : idleJob;
    this.last = {
      comfy: { online: queue !== null, running, pending: queue?.queue_pending?.length ?? 0, node: job.node, progress: job.progress },
      host: wantMeters ? {
        name: local ? hostname() : this.url.hostname, local, cpu, gpu: gpu?.util ?? null,
        ram: ram ?? fromComfy.ram,
        vram: gpu ? { used: gpu.usedBytes, total: gpu.totalBytes } : fromComfy.vram,
        gpuProcesses: processes,
      } : null,
    };
    const now = Date.now();
    for (const [listener, subscription] of this.listeners) {
      // The loop runs at the fastest subscriber's pace; slower subscribers skip ticks.
      if (now - subscription.sentAt < subscription.intervalMs - 100) continue;
      subscription.sentAt = now;
      listener(subscription.meters ? this.last : { ...this.last, host: null });
    }
    const interval = Math.min(...[...this.listeners.values()].map(({ intervalMs }) => intervalMs), maxIntervalMs);
    this.schedule(Math.max(0, interval - (Date.now() - started)));
  }
}
