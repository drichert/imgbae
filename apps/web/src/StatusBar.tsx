import { useEffect, useState } from 'react';

type Meter = { used: number; total: number };
type Status = {
  comfy: { online: boolean; running: number; pending: number; node: string | null; progress: { value: number; max: number } | null };
  ollama: { online: boolean; loaded: number };
  host: {
    name: string; local: boolean; cpu: number | null; gpu: number | null; ram: Meter | null; vram: Meter | null;
  };
};

const gib = 1024 ** 3;

function Gauge({ label, percent, detail }: { label: string; percent: number | null; detail?: string }) {
  if (percent === null) return null;
  const level = percent >= 90 ? ' hot' : percent >= 70 ? ' warm' : '';
  return (
    <div className="gauge" title={detail ? `${label} ${detail}` : label}>
      <span className="gauge-label">{label}</span>
      <span className="gauge-track" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span className={'gauge-fill' + level} style={{ width: percent + '%' }} />
      </span>
      <span className="gauge-value">{percent}%</span>
    </div>
  );
}

const memoryPercent = (meter: Meter | null) => meter ? Math.round(100 * meter.used / meter.total) : null;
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

  const { comfy, ollama, host } = status ?? {};
  const busy = comfy ? comfy.running > 0 : false;
  const comfyText = !comfy ? 'Connecting…' : !comfy.online ? 'offline'
    : busy ? 'generating' + (comfy.pending > 0 ? ` · ${comfy.pending} queued` : '') : comfy.pending > 0 ? `${comfy.pending} queued` : 'idle';
  const ollamaText = !ollama ? 'Connecting…' : !ollama.online ? 'offline' : ollama.loaded > 0 ? `${ollama.loaded} loaded` : 'idle';

  return (
    <footer className="status-bar" aria-label="Service status and system load">
      <span className="status-service" role="status">
        <span className={'status-dot' + (comfy?.online ? (busy ? ' busy' : ' on') : '')} aria-hidden="true" />
        <span className="status-text">ComfyUI {comfyText}</span>
      </span>
      <span className="status-service" role="status">
        <span className={'status-dot' + (ollama?.online ? (ollama.loaded > 0 ? ' busy' : ' on') : '')} aria-hidden="true" />
        <span className="status-text">Ollama {ollamaText}</span>
      </span>
      <span className="status-spacer" />
      {host && (
        <>
          <span className="status-host" title={host.local ? 'Meters show this machine, where ComfyUI runs'
            : 'ComfyUI runs on another machine: only its VRAM and RAM are shown'}>{host.name}</span>
          <Gauge label="CPU" percent={host.cpu} />
          <Gauge label="GPU" percent={host.gpu} />
          <Gauge label="VRAM" percent={memoryPercent(host.vram)} detail={memoryDetail(host.vram)} />
          <Gauge label="RAM" percent={memoryPercent(host.ram)} detail={memoryDetail(host.ram)} />
        </>
      )}
    </footer>
  );
}
