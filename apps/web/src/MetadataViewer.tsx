import { useEffect, useMemo, useState } from 'react';
import { readComfySamplers } from '../../api/src/comfyPrompt';

type Metadata = {
  entries: { key: string; value: string; chunk: string }[];
  incomplete: boolean;
};

type Mode = 'pretty' | 'raw' | 'tree';

function parseJson(value: string): unknown {
  if (!/^\s*[\[{]/.test(value)) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // clipboard API needs a secure context; fall back for plain-http access
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand('copy');
    } finally {
      area.remove();
    }
  }
}

function JsonNode({ name, value, depth }: { name?: string; value: unknown; depth: number }) {
  const label = name !== undefined && <span className="json-key">{name}: </span>;
  if (value === null || typeof value !== 'object') {
    const kind = value === null ? 'null' : typeof value;
    return <div className="json-leaf">{label}<span className={'json-' + kind}>{JSON.stringify(value)}</span></div>;
  }
  const entries = Object.entries(value);
  const array = Array.isArray(value);
  return <details className="json-node" open={depth < 2}>
    <summary>{label}<span className="json-count">{array ? '[' + entries.length + ']' : '{' + entries.length + '}'}</span></summary>
    {entries.map(([key, child]) => <JsonNode key={key} name={key} value={child} depth={depth + 1} />)}
  </details>;
}

export default function MetadataViewer({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const [metadata, setMetadata] = useState<Metadata | null>(null);
  const [failed, setFailed] = useState(false);
  const [field, setField] = useState(0);
  const [mode, setMode] = useState<Mode>('tree');
  const [copied, setCopied] = useState<'' | 'done' | 'failed'>('');

  useEffect(() => {
    if (!open || metadata) return;
    const controller = new AbortController();
    setFailed(false);
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Metadata unavailable');
        return await response.json() as Metadata;
      })
      .then((result) => {
        if (!controller.signal.aborted) setMetadata(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [open, metadata, url]);

  const samplers = useMemo(() => {
    for (const { key, value } of metadata?.entries ?? []) {
      if (key !== 'prompt') continue;
      const result = readComfySamplers(value);
      if (result.length) return result;
    }
    return [];
  }, [metadata]);
  const entry = metadata?.entries[field];
  const parsed = useMemo(() => entry ? parseJson(entry.value) : undefined, [entry]);
  const prettified = useMemo(
    () => parsed === undefined ? entry?.value : JSON.stringify(parsed, null, 2),
    [entry, parsed],
  );
  const treeMode = mode === 'tree' && parsed !== undefined;

  async function copy() {
    if (!entry) return;
    setCopied(await copyText(entry.value) ? 'done' : 'failed');
  }

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(''), 1800);
    return () => clearTimeout(timer);
  }, [copied]);

  return (
    <details className="metadata-viewer" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Embedded PNG metadata</summary>
      {open && <>
        {failed && <p role="status">Could not load embedded metadata.</p>}
        {!metadata && !failed && <p role="status">Loading metadata…</p>}
        {metadata?.incomplete && <p>Some metadata could not be read or exceeded the scan limits.</p>}
        {metadata && !metadata.entries.length && <p>No readable PNG text fields found.</p>}
        {samplers.length > 0 && (
          <section className="generation-settings" aria-label="Generation settings">
            <h3>Generation settings</h3>
            {samplers.map(({ id, type, positive, negative, settings }) => (
              <details key={id} open={samplers.length === 1}>
                <summary>{type} #{id}</summary>
                <dl>
                  {positive.length > 0 && <>
                    <dt>Positive prompt</dt>
                    {positive.map((text) => <dd key={text}>{text}</dd>)}
                  </>}
                  {negative.length > 0 && <>
                    <dt>Negative prompt</dt>
                    {negative.map((text) => <dd key={text}>{text}</dd>)}
                  </>}
                  {settings.map(({ label, value }) => (
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                  ))}
                </dl>
              </details>
            ))}
          </section>
        )}
        {entry && <>
          <label>
            Field
            <select value={field} onChange={(event) => { setField(Number(event.target.value)); setCopied(''); }}>
              {metadata.entries.map(({ key, chunk }, index) =>
                <option key={index} value={index}>{key} ({chunk})</option>
              )}
            </select>
          </label>
          <div className="metadata-modes" role="group" aria-label="Metadata display">
            <button type="button" aria-pressed={treeMode} disabled={parsed === undefined}
              title={parsed === undefined ? 'This field is not JSON' : undefined} onClick={() => setMode('tree')}>Tree</button>
            <button type="button" aria-pressed={!treeMode && mode !== 'raw'} onClick={() => setMode('pretty')}>Pretty</button>
            <button type="button" aria-pressed={mode === 'raw'} onClick={() => setMode('raw')}>Raw</button>
            <button type="button" className="metadata-copy" onClick={() => void copy()} disabled={entry.value === ''}
              title="Copy the raw value to the clipboard">{copied === 'done' ? 'Copied' : copied === 'failed' ? 'Copy failed' : 'Copy'}</button>
          </div>
          {treeMode
            ? <div className="json-tree" tabIndex={0} aria-label={entry.key + ' metadata tree'}>
              <JsonNode value={parsed} depth={0} />
            </div>
            : <pre tabIndex={0} aria-label={entry.key + ' metadata value'}>{entry.value === '' ? '(empty value)' : mode === 'raw' ? entry.value : prettified}</pre>}
        </>}
      </>}
    </details>
  );
}
