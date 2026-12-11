import { HelpCircle, Loader2, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const params = [
  { key: 'temperature', label: 'Temperature', initial: '0.7', step: '0.05', range: '0–2 (typically 0.1–1.0)',
    help: 'Randomness of word choice. Lower values are focused and repeatable; higher values are more varied and creative.' },
  { key: 'top_k', label: 'Top-K', initial: '40', step: '1', range: '1–100 (0 disables)',
    help: 'Only the K most likely next tokens are considered at each step. Lower values are safer; higher values allow more variety.' },
  { key: 'top_p', label: 'Top-P', initial: '0.9', step: '0.05', range: '0.5–1.0',
    help: 'Nucleus sampling: choose from the smallest set of tokens whose combined probability reaches P. Lower is more conservative; 1.0 disables it.' },
  { key: 'repeat_penalty', label: 'Repeat penalty', initial: '1.1', step: '0.05', range: '1.0–1.5 (1.0 = off)',
    help: 'Discourages reusing tokens that already appeared. Raise it if the text loops or repeats itself; too high makes the wording odd.' },
  { key: 'num_predict', label: 'Max tokens', initial: '', step: '1', range: '64–2048',
    help: 'Upper limit on generated length (a token is roughly ¾ of a word). Leave blank to use the length chosen in Settings.' },
] as const;
type ParamKey = typeof params[number]['key'];

export default function ImageDescription({ url, options, model }: { url: string; options: string; model: string }) {
  const pending = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ description: string; model: string; truncated?: boolean } | null>(null);
  const [error, setError] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [paramHelp, setParamHelp] = useState<ParamKey | null>(null);
  const [prompt, setPrompt] = useState('');
  const [values, setValues] = useState<Record<ParamKey, string>>(
    () => Object.fromEntries(params.map(({ key, initial }) => [key, initial])) as Record<ParamKey, string>,
  );
  useEffect(() => () => pending.current?.abort(), []);

  async function generate() {
    if (pending.current) return;
    const sampling: Record<string, number> = {};
    for (const { key, label } of params) {
      if (values[key].trim() === '') continue;
      const value = Number(values[key]);
      if (!Number.isFinite(value)) { setError(label + ' must be a number.'); return; }
      sampling[key] = value;
    }
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError('');
    try {
      const response = await fetch(url + options, {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, options: sampling }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Text generation unavailable.');
      setResult(data);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Text generation unavailable.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  return <section className="image-description" aria-label="Generate text">
    <div className="description-heading">
      <strong>Generate text</strong>
      <button type="button" className="help-button" aria-label="About Generate text" aria-expanded={helpOpen}
        onClick={() => setHelpOpen((open) => !open)}><HelpCircle size={16} aria-hidden="true" /></button>
    </div>
    {helpOpen && <p className="description-help">
      Uses the {model || 'configured'} vision-language (VL) model, running locally in Ollama, to generate text based on this image.
      Write a prompt to ask for something specific; leave it blank to get a description using the length and style from Settings.
    </p>}
    <label className="description-prompt">
      Prompt
      <textarea rows={3} maxLength={2000} value={prompt} onChange={(event) => setPrompt(event.target.value)}
        placeholder="Leave blank to describe the image using the Settings length and style" />
    </label>
    <button type="button" className="description-toggle" aria-expanded={advancedOpen}
      onClick={() => setAdvancedOpen((open) => !open)}>{advancedOpen ? 'Hide advanced' : 'Show advanced'}</button>
    {advancedOpen && <div className="description-advanced">
      {params.map(({ key, label, step, range, help }) => <div key={key} className="description-param">
        <div className="description-param-row">
          <label htmlFor={'gen-' + key}>{label}</label>
          <input id={'gen-' + key} type="number" inputMode="decimal" step={step} value={values[key]}
            placeholder={key === 'num_predict' ? 'auto' : undefined}
            onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))} />
          <button type="button" className="help-button" aria-label={'About ' + label} aria-expanded={paramHelp === key}
            onClick={() => setParamHelp((open) => open === key ? null : key)}><HelpCircle size={14} aria-hidden="true" /></button>
        </div>
        {paramHelp === key && <p className="description-help">{help} Usual range: {range}.</p>}
      </div>)}
      <button type="button" className="description-toggle"
        onClick={() => setValues(Object.fromEntries(params.map(({ key, initial }) => [key, initial])) as Record<ParamKey, string>)}>
        Reset to defaults
      </button>
    </div>}
    <button type="button" disabled={loading} onClick={generate}>
      {loading ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
      {loading ? 'Generating text…' : result ? 'Regenerate text' : 'Generate text'}
    </button>
    <div aria-live="polite">
      {error && <p>{error}</p>}
      {result && <><p>{result.description}</p>{result.truncated && <p>This text hit the length limit. Raise Max tokens or choose a longer length in Settings and regenerate.</p>}<small>{result.model}</small></>}
    </div>
  </section>;
}
