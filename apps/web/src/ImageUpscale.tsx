import { Loader2, Maximize2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export default function ImageUpscale({ url, models, scale, onDone }: {
  url: string; models: string[]; scale: number; onDone: () => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [model, setModel] = useState(models[0]);
  const [downscale, setDownscale] = useState(false);
  const [width, setWidth] = useState('');
  const [height, setHeight] = useState('');
  const [crop, setCrop] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  async function upscale() {
    if (pending.current) return;
    if (downscale && !(Number(width) >= 1 && Number(height) >= 1)) {
      setError('Enter a downscale width and height.');
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await fetch(url + '&model=' + encodeURIComponent(model)
        + (downscale ? `&width=${width}&height=${height}&crop=${crop}` : ''), { method: 'POST', signal: controller.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Upscaling failed.');
      setResult(data.name);
      onDone();
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Upscaling failed.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="image-upscale" aria-label="Upscale image">
    <div className="upscale-heading"><strong>Upscale {scale}×</strong></div>
    <label>
      <span>Model</span>
      <select value={model} disabled={loading} onChange={(event) => setModel(event.target.value)}>
        {models.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>
    <label className="upscale-check">
      <input type="checkbox" checked={downscale} disabled={loading} onChange={(event) => setDownscale(event.target.checked)} />
      <span>Then downscale (Lanczos, keeps aspect ratio)</span>
    </label>
    {downscale && <div className="upscale-downscale">
      <div className="upscale-size">
        <input type="number" min={1} step={1} inputMode="numeric" aria-label="Width" placeholder="Width" value={width}
          disabled={loading} onChange={(event) => setWidth(event.target.value)} />
        <span aria-hidden="true">×</span>
        <input type="number" min={1} step={1} inputMode="numeric" aria-label="Height" placeholder="Height" value={height}
          disabled={loading} onChange={(event) => setHeight(event.target.value)} />
        <span>px</span>
      </div>
      <label className="upscale-check">
        <input type="checkbox" checked={crop} disabled={loading} onChange={(event) => setCrop(event.target.checked)} />
        <span>Center crop to exact size</span>
      </label>
      <p className="description-help">{crop ? 'Fills the size, trimming the overflow evenly from the edges.' : 'Fits inside the size; one side may be smaller.'}</p>
    </div>}
    <button type="button" disabled={loading} onClick={() => void upscale()}>
      {loading ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
      {loading ? 'Upscaling…' : 'Create upscaled copy'}
    </button>
    <div aria-live="polite">
      {error && <p className="delete-error">{error}</p>}
      {result && <p>Saved <strong>{result}</strong> next to the original.</p>}
    </div>
  </section>;
}
