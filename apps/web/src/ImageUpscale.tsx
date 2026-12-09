import { Loader2, Maximize2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export default function ImageUpscale({ url, models, scale, upscaled, onDone }: {
  url: string; models: string[]; scale: number; upscaled: boolean; onDone: () => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [model, setModel] = useState(models[0]);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  async function upscale() {
    if (pending.current) return;
    if (upscaled && !window.confirm('This image has already been upscaled. Proceed?')) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await fetch(url + '&model=' + encodeURIComponent(model), { method: 'POST', signal: controller.signal });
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
    <label>
      <span>Upscale {scale}× with model</span>
      <select value={model} disabled={loading} onChange={(event) => setModel(event.target.value)}>
        {models.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>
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
