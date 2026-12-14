import { HelpCircle, Loader2, Maximize2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export interface PrintPreset { name: string; dim_px: [number, number]; print_specs?: { dim_in: [number, number]; dpi: number } }

const presetLabel = ({ name, dim_px, print_specs }: PrintPreset) =>
  print_specs
    ? `${name} | ${print_specs.dim_in[0]}x${print_specs.dim_in[1]} in. @ ${print_specs.dpi} DPI | ${dim_px[0]}x${dim_px[1]} px`
    : `${name} | ${dim_px[0]}x${dim_px[1]} px`;

export default function ImageUpscale({ url, models, scale, printPresets, onDone }: {
  url: string; models: string[]; scale: number; printPresets: PrintPreset[]; onDone: () => void;
}) {
  const pending = useRef<AbortController | null>(null);
  const [model, setModel] = useState(models[0]);
  const [downscale, setDownscale] = useState(false);
  const [preset, setPreset] = useState(printPresets[0]?.name ?? '');
  const [crop, setCrop] = useState(true);
  const [helpOpen, setHelpOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => () => pending.current?.abort(), []);

  async function upscale() {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    setResult(null);
    try {
      const response = await fetch(url + '&model=' + encodeURIComponent(model)
        + (downscale ? `&print=${encodeURIComponent(preset)}&crop=${crop}` : ''), { method: 'POST', signal: controller.signal });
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
    {printPresets.length > 0 && <>
      <div className="upscale-check-row">
        <label className="upscale-check">
          <input type="checkbox" checked={downscale} disabled={loading} onChange={(event) => setDownscale(event.target.checked)} />
          <span>Downscale for print/platform</span>
        </label>
        <button type="button" className="help-button" aria-label="About Downscale for print" aria-expanded={helpOpen}
          onClick={() => setHelpOpen((open) => !open)}><HelpCircle size={14} aria-hidden="true" /></button>
      </div>
      {helpOpen && <p className="description-help">
        After upscaling, the result is resized with ImageMagick (Lanczos) to the chosen print size. With center crop, the image is
        first trimmed evenly to the print aspect ratio, then resized to exactly that pixel size. Without it, the image is fitted inside
        the size and keeps its aspect ratio. Sizes come from downscale_print.json.
      </p>}
      {downscale && <div className="upscale-downscale">
        <label>
          <span>Print size</span>
          <select value={preset} disabled={loading} onChange={(event) => setPreset(event.target.value)}>
            {printPresets.map((item) => <option key={item.name} value={item.name}>{presetLabel(item)}</option>)}
          </select>
        </label>
        <label className="upscale-check">
          <input type="checkbox" checked={crop} disabled={loading} onChange={(event) => setCrop(event.target.checked)} />
          <span>Center crop to exact size</span>
        </label>
      </div>}
    </>}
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
