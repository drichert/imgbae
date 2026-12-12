import { HelpCircle, Loader2, Save, Sparkles } from 'lucide-react';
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
  { key: 'num_predict', label: 'Max tokens', initial: '2048', step: '1', range: '256–4096',
    help: 'Upper limit on generated length (a token is roughly ¾ of a word). Thinking models spend tokens reasoning before they answer, so a low limit can produce an empty response.' },
] as const;
type ParamKey = typeof params[number]['key'];
type Values = Record<ParamKey, string>;
type Settings = { prompt: string; values: Values };
type Preset = Settings & { name: string };
type SavedText = { savedAt: string; text: string; model: string; prompt: string; options: Record<string, number>; truncated: boolean };

const settingsKey = 'imgbae.textGenSettings';
const presetsKey = 'imgbae.textGenPresets';
const modelKey = 'imgbae.textGenModel';
const advancedKey = 'imgbae.textGenAdvancedOpen';
const defaultValues = (): Values => Object.fromEntries(params.map(({ key, initial }) => [key, initial])) as Values;

function readSettings(raw: unknown): Settings | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { prompt, values } = raw as { prompt?: unknown; values?: unknown };
  if (typeof prompt !== 'string' || typeof values !== 'object' || values === null) return null;
  const merged = defaultValues();
  for (const { key } of params) {
    const value = (values as Record<string, unknown>)[key];
    if (typeof value === 'string') merged[key] = value;
  }
  return { prompt, values: merged };
}

function load<T>(key: string, parse: (raw: unknown) => T, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? parse(JSON.parse(saved)) : fallback;
  } catch { return fallback; }
}

function store(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable; settings just won't persist */ }
}

function readPresets(raw: unknown): Preset[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    const settings = readSettings(entry);
    const name = (entry as { name?: unknown }).name;
    return settings && typeof name === 'string' && name ? [{ name, ...settings }] : [];
  });
}

export default function ImageDescription({ url, model: defaultModel, models }: { url: string; model: string; models: string[] }) {
  const pending = useRef<AbortController | null>(null);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<{ description: string; model: string; prompt: string; options: Record<string, number>; truncated?: boolean } | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>('idle');
  const [error, setError] = useState('');
  const [helpOpen, setHelpOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(() => load(advancedKey, (raw) => raw === true, false));
  const [paramHelp, setParamHelp] = useState<ParamKey | null>(null);
  // Settings are sticky: this component remounts for each image, so they live in localStorage.
  const [settings, setSettings] = useState<Settings>(() => load(settingsKey, readSettings, null) ?? { prompt: '', values: defaultValues() });
  const { prompt, values } = settings;
  const [chosenModel, setChosenModel] = useState(() => load(modelKey, (raw) => typeof raw === 'string' ? raw : '', ''));
  // A remembered model may have been uninstalled since; fall back to the server default.
  const model = models.includes(chosenModel) ? chosenModel : defaultModel;
  const [presets, setPresets] = useState<Preset[]>(() => load(presetsKey, readPresets, []));
  const [presetName, setPresetName] = useState('');
  const [saved, setSaved] = useState<SavedText[]>([]);
  const [savedOpen, setSavedOpen] = useState(false);
  const imagePath = new URL(url, window.location.href).searchParams.get('path') ?? '';
  async function loadSaved() {
    try {
      const response = await fetch('/api/texts?path=' + encodeURIComponent(imagePath));
      const data = await response.json();
      if (response.ok && Array.isArray(data.texts)) setSaved(data.texts);
    } catch { /* the saved list is optional; leave it as it was */ }
  }
  useEffect(() => { void loadSaved(); }, [imagePath]);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => store(settingsKey, settings), [settings]);
  useEffect(() => store(modelKey, chosenModel), [chosenModel]);
  useEffect(() => store(advancedKey, advancedOpen), [advancedOpen]);

  function changePrompt(next: string) { setSettings((current) => ({ ...current, prompt: next })); }
  function changeValue(key: ParamKey, next: string) {
    setSettings((current) => ({ ...current, values: { ...current.values, [key]: next } }));
  }
  function savePresets(next: Preset[]) {
    setPresets(next);
    store(presetsKey, next);
  }
  function savePreset() {
    const name = presetName.trim();
    if (!name) return;
    savePresets([...presets.filter((preset) => preset.name !== name), { name, prompt, values }]
      .sort((a, b) => a.name.localeCompare(b.name)));
    setPresetName(name);
  }
  function choosePreset(name: string) {
    const preset = presets.find((entry) => entry.name === name);
    setPresetName(name);
    if (preset) setSettings({ prompt: preset.prompt, values: { ...preset.values } });
  }
  const presetSaved = presets.some((preset) => preset.name === presetName.trim());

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
    setSaveState('idle');
    try {
      const response = await fetch(url, {
        method: 'POST', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, model, options: sampling }),
      });
      // A proxy timeout or crash answers with an HTML error page, not JSON.
      const data = await response.json().catch(() => null);
      if (!data) throw new Error('The server sent an unexpected response (HTTP ' + response.status + '). The request may have timed out; try a lower Max tokens.');
      if (!response.ok) throw new Error(data.error || 'Text generation unavailable.');
      setResult(data);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Text generation unavailable.');
    } finally {
      pending.current = null;
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  // Restores a saved result into the output and its prompt, model and sampling settings into the form.
  function loadText(entry: SavedText) {
    const nextValues = defaultValues();
    for (const { key } of params) {
      if (entry.options[key] !== undefined) nextValues[key] = String(entry.options[key]);
    }
    setSettings({ prompt: entry.prompt, values: nextValues });
    if (models.includes(entry.model)) setChosenModel(entry.model);
    setResult({ description: entry.text, model: entry.model, prompt: entry.prompt, options: entry.options, truncated: entry.truncated });
    setSaveState('saved');
    setError('');
  }

  // Saves the shown text with the prompt and settings that produced it, not whatever the fields hold now.
  async function saveResult() {
    if (!result || saveState === 'saving') return;
    setSaveState('saving');
    setError('');
    try {
      const path = imagePath;
      const response = await fetch('/api/texts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, text: result.description, model: result.model, prompt: result.prompt, options: result.options, truncated: result.truncated === true }),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) throw new Error(data?.error || 'Could not save the text.');
      setSaveState('saved');
      void loadSaved();
    } catch (cause) {
      setSaveState('idle');
      setError(cause instanceof Error ? cause.message : 'Could not save the text.');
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
      Write a prompt to ask for something specific; leave it blank for a general description.
    </p>}
    {models.length > 1 && <label className="description-model">
      Model
      <select value={model} onChange={(event) => setChosenModel(event.target.value)}>
        {!models.includes(model) && <option value={model}>{model}</option>}
        {models.map((name) => <option key={name} value={name}>{name}</option>)}
      </select>
    </label>}
    <label className="description-prompt">
      Prompt
      <textarea rows={3} maxLength={2000} value={prompt} onChange={(event) => changePrompt(event.target.value)}
        placeholder="Leave blank for a general description of the image" />
    </label>
    <div className="description-presets">
      <label>
        Preset
        <select value={presetSaved ? presetName.trim() : ''} onChange={(event) => choosePreset(event.target.value)}>
          <option value="">{presets.length ? 'Choose a preset…' : 'No saved presets'}</option>
          {presets.map((preset) => <option key={preset.name} value={preset.name}>{preset.name}</option>)}
        </select>
      </label>
      <div className="description-preset-save">
        <input type="text" value={presetName} maxLength={60} aria-label="Preset name" placeholder="Preset name"
          onChange={(event) => setPresetName(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); savePreset(); } }} />
        <button type="button" className="description-toggle" disabled={!presetName.trim()} onClick={savePreset}>
          {presetSaved ? 'Update' : 'Save'}
        </button>
        {presetSaved && <button type="button" className="description-toggle"
          onClick={() => { savePresets(presets.filter((preset) => preset.name !== presetName.trim())); setPresetName(''); }}>Delete</button>}
      </div>
    </div>
    <button type="button" className="description-toggle" aria-expanded={advancedOpen}
      onClick={() => setAdvancedOpen((open) => !open)}>{advancedOpen ? 'Hide advanced' : 'Show advanced'}</button>
    {advancedOpen && <div className="description-advanced">
      {params.map(({ key, label, step, range, help }) => <div key={key} className="description-param">
        <div className="description-param-row">
          <label htmlFor={'gen-' + key}>{label}</label>
          <input id={'gen-' + key} type="number" inputMode="decimal" step={step} value={values[key]}
            onChange={(event) => changeValue(key, event.target.value)} />
          <button type="button" className="help-button" aria-label={'About ' + label} aria-expanded={paramHelp === key}
            onClick={() => setParamHelp((open) => open === key ? null : key)}><HelpCircle size={14} aria-hidden="true" /></button>
        </div>
        {paramHelp === key && <p className="description-help">{help} Usual range: {range}.</p>}
      </div>)}
      <button type="button" className="description-toggle"
        onClick={() => setSettings((current) => ({ ...current, values: defaultValues() }))}>
        Reset to defaults
      </button>
    </div>}
    <button type="button" disabled={loading} onClick={generate}>
      {loading ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Sparkles size={15} aria-hidden="true" />}
      {loading ? 'Generating text…' : result ? 'Regenerate text' : 'Generate text'}
    </button>
    <div aria-live="polite">
      {error && <p className="description-error" role="alert">{error}</p>}
      {result && <><p>{result.description}</p>{result.truncated && <p>This text hit the length limit. Raise Max tokens in Advanced and regenerate.</p>}<small>{result.model}</small>
        <div><button type="button" className="help-button" disabled={saveState !== 'idle'} onClick={saveResult}
          title={saveState === 'saved' ? 'Saved' : 'Save result'} aria-label={saveState === 'saved' ? 'Saved' : 'Save result'}>
          {saveState === 'saving' ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
        </button></div></>}
    </div>
    {saved.length > 0 && <div className="description-saved">
      <button type="button" className="description-toggle" aria-expanded={savedOpen}
        onClick={() => setSavedOpen((open) => !open)}>{savedOpen ? 'Hide' : 'Show'} saved results ({saved.length})</button>
      {savedOpen && <ul>
        {saved.map((entry) => <li key={entry.savedAt}>
          <small>{new Date(entry.savedAt).toLocaleString()} · {entry.model}</small>
          <p>{entry.text.length > 200 ? entry.text.slice(0, 200) + '…' : entry.text}</p>
          <button type="button" className="description-toggle" onClick={() => loadText(entry)}>Load text and settings</button>
        </li>)}
      </ul>}
    </div>}
  </section>;
}
