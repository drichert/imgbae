import { useEffect, useState } from 'react';

type Meter = { used: number; total: number };
type Status = {
  comfy: { online: boolean; running: number; pending: number; node: string | null; progress: { value: number; max: number } | null };
  host: {
    name: string; local: boolean; cpu: number | null; gpu: number | null; ram: Meter | null; vram: Meter | null;
    gpuProcesses: { name: string; ramBytes: number; vramBytes: number }[] | null;
  };
};

const gib = 1024 ** 3;

function Gauge({ label, percent, detail, part = null }: { label: string; percent: number | null; detail?: string; part?: number | null }) {
  if (percent === null) return null;
  const level = percent >= 90 ? ' hot' : percent >= 70 ? ' warm' : '';
  return (
    <div className="gauge" title={detail ? `${label} ${detail}` : label}>
      <span className="gauge-label">{label}</span>
      <span className="gauge-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span className={'gauge-fill' + level} style={{ width: percent + '%' }} />
        {part !== null && <span className="gauge-part" style={{ width: Math.min(part, percent) + '%' }} />}
      </span>
      <span className="gauge-value">{percent}%</span>
    </div>
  );
}

const memoryPercent = (meter: Meter | null) => meter ? Math.round(100 * meter.used / meter.total) : null;
function ramDetail(host: Status['host']): string | undefined {
  const base = memoryDetail(host.ram);
  const processes = host.gpuProcesses ?? [];
  if (!base || !processes.length) return base;
  const total = processes.reduce((sum, { ramBytes }) => sum + ramBytes, 0);
  return `${base}\nGPU processes: ${(total / gib).toFixed(1)} GB\n` +
    processes.map(({ name, ramBytes, vramBytes }) => `  ${name}: ${(ramBytes / gib).toFixed(1)} GB RAM, ${(vramBytes / gib).toFixed(1)} GB VRAM`).join('\n');
}
const memoryDetail = (meter: Meter | null) => meter ? `${(meter.used / gib).toFixed(1)} / ${(meter.total / gib).toFixed(1)} GB` : undefined;

export default function StatusBar({ intervalSeconds, meters }: { intervalSeconds: number; meters: boolean }) {
  const [status, setStatus] = useState<Status | null>(null);

  useEffect(() => {
    // EventSource reconnects by itself; hold the stream open only while the tab is visible.
    let source: EventSource | null = null;
    const open = () => {
      source = new EventSource(`/api/status/stream?interval=${intervalSeconds * 1000}&meters=${meters ? 1 : 0}`);
      source.onmessage = (event) => setStatus(JSON.parse(event.data as string) as Status);
      source.onerror = () => setStatus(null);
    };
    const onVisibility = () => {
      source?.close();
      source = null;
      if (document.visibilityState === 'visible') open(); else setStatus(null);
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => { document.removeEventListener('visibilitychange', onVisibility); source?.close(); };
  }, [intervalSeconds, meters]);

  const { comfy, host } = status ?? {};
  const progress = comfy?.progress;
  const busy = comfy ? comfy.running > 0 : false;
  const queued = comfy ? comfy.pending : 0;
  const summary = !comfy ? 'Connecting…' : !comfy.online ? 'ComfyUI offline'
    : busy ? (progress ? `Generating ${progress.value}/${progress.max}` : 'Generating…') : 'ComfyUI idle';

  return (
    <footer className="status-bar" aria-label="ComfyUI status">
      <span className={'status-dot' + (comfy?.online ? (busy ? ' busy' : ' on') : '')} aria-hidden="true" />
      <span className="status-text" role="status">{summary}{queued > 0 && ` · ${queued} queued`}</span>
      {busy && (
        <span className="status-progress" role="progressbar" aria-label="Job progress" aria-valuemin={0}
          aria-valuemax={progress?.max ?? 100} aria-valuenow={progress?.value}>
          <span className={'status-progress-fill' + (progress ? '' : ' indeterminate')}
            style={progress ? { width: (100 * progress.value / progress.max) + '%' } : undefined} />
        </span>
      )}
      <span className="status-spacer" />
      {host && (
        <>
          <span className="status-host" title={host.local ? 'Meters show this machine, where ComfyUI runs'
            : 'ComfyUI runs on another machine: only its VRAM and RAM are shown'}>{host.name}</span>
          <Gauge label="CPU" percent={host.cpu} />
          <Gauge label="GPU" percent={host.gpu} />
          <Gauge label="VRAM" percent={memoryPercent(host.vram)} detail={memoryDetail(host.vram)} />
          <Gauge label="RAM" percent={memoryPercent(host.ram)} detail={ramDetail(host)}
            part={host.ram && host.gpuProcesses ? Math.round(100 * host.gpuProcesses.reduce((sum, { ramBytes }) => sum + ramBytes, 0) / host.ram.total) : null} />
          {host.gpuProcesses && host.gpuProcesses.length > 0 && (
            <span className="gauge-legend" title="System RAM held by processes using the GPU">
              <span className="gauge-swatch" aria-hidden="true" />
              GPU apps {(host.gpuProcesses.reduce((sum, { ramBytes }) => sum + ramBytes, 0) / gib).toFixed(1)} GB
            </span>
          )}
        </>
      )}
    </footer>
  );
}
