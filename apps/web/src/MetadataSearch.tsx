import { Search } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

type SearchOptions = {
  samplers: string[];
  schedulers: string[];
  steps: number[];
  cfg: number[];
  nodes: string[];
  incomplete: boolean;
};

export default function MetadataSearch({
  active, metadata, onSearch, onClear,
}: {
  active: boolean;
  metadata: boolean;
  onSearch: (criteria: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<SearchOptions>();
  const [failed, setFailed] = useState(false);
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const [nodeFilter, setNodeFilter] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const visibleNodes = (options?.nodes ?? []).filter((node) => node.toLowerCase().includes(nodeFilter.trim().toLowerCase()));

  useEffect(() => {
    if (!open || !metadata) return;
    const controller = new AbortController();
    setFailed(false);
    fetch('/api/search?options=1', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Could not load search options');
        return await response.json() as SearchOptions;
      })
      .then((result) => {
        if (!controller.signal.aborted) setOptions(result);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [open, metadata]);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch('/api/tags', { signal: controller.signal })
      .then(async (response) => response.ok ? await response.json() as { tags: { name: string }[] } : { tags: [] })
      .then((result) => { if (!controller.signal.aborted) setTags(result.tags.map(({ name }) => name)); })
      .catch(() => { /* Tag suggestions are optional. */ });
    return () => controller.abort();
  }, [open]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const criteria = new URLSearchParams();
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (key === 'tags' && typeof value === 'string') {
        for (const tag of value.split(',')) if (tag.trim()) criteria.append('tag', tag.trim());
      } else if (typeof value === 'string' && value.trim()) criteria.set(key, value.trim());
    }
    for (const node of selectedNodes) criteria.append('node', node);
    if (criteria.size) onSearch(criteria.toString());
    else onClear();
  }

  return (
    <details className="metadata-search" onToggle={(event) => {
      if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
    }}>
      <summary><Search size={16} aria-hidden="true" /> {metadata ? 'Search filenames, tags and ComfyUI metadata' : 'Search filenames and tags'}</summary>
      <form onSubmit={submit} onReset={() => {
        setSelectedNodes([]);
        setNodeFilter('');
        onClear();
      }}>
        <p>{metadata ? 'Search the library by filename or tag, or search PNG metadata. Metadata filters only match PNGs. For Steps and CFG, type a value or choose a suggestion.' : 'Search the whole library by part of a filename or by tag.'}</p>
        {metadata && open && !options && !failed && <p role="status">Finding filter options…</p>}
        {metadata && failed && <p role="status">Could not refresh filter options. Reopen search to try again.</p>}
        {options?.incomplete && <p>Some files could not be read. Filter options may be incomplete.</p>}
        <div className="search-fields">
          <label className="search-prompt">Filename<input name="name" maxLength={255} placeholder="Part of a filename" /></label>
          <label className="search-prompt">Tags (comma-separated; images must have all)
            <input name="tags" list="search-tag-values" placeholder="e.g. landscape, favorite" />
          </label>
          <datalist id="search-tag-values">{tags.map((name) => <option key={name} value={name} />)}</datalist>
          {metadata && <>
          <label className="search-prompt">Prompt text<input name="prompt" maxLength={2048} placeholder="Positive or negative prompt" /></label>
          <label>Sampler
            <select name="sampler" disabled={!options?.samplers.length}>
              <option value="">Any sampler</option>
              {options?.samplers.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>Scheduler
            <select name="scheduler" disabled={!options?.schedulers.length}>
              <option value="">Any scheduler</option>
              {options?.schedulers.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </label>
          <label>Steps<input name="steps" type="number" min="0" step="1" list="search-step-values" /></label>
          <datalist id="search-step-values">
            {options?.steps?.map((value) => <option key={value} value={value} />)}
          </datalist>
          <label>CFG<input name="cfg" type="number" min="0" step="any" list="search-cfg-values" /></label>
          <datalist id="search-cfg-values">
            {options?.cfg?.map((value) => <option key={value} value={value} />)}
          </datalist>
          </>}
        </div>
        {metadata && (options?.nodes?.length || selectedNodes.length) > 0 && (
          <details className="search-nodes">
            <summary>Nodes{selectedNodes.length ? ' (' + selectedNodes.length + ' selected)' : ''}</summary>
            <label className="node-filter">Filter node names
              <input value={nodeFilter} onChange={(event) => setNodeFilter(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') event.preventDefault(); }} />
            </label>
            <p>Images must contain all selected node types.</p>
            <div className="node-options" role="group" aria-label="Node types">
              {visibleNodes.map((node) => (
                <label key={node}>
                  <input type="checkbox" checked={selectedNodes.includes(node)} onChange={(event) => {
                    const checked = event.target.checked;
                    setSelectedNodes((current) => checked ? [...current, node] : current.filter((type) => type !== node));
                  }} />
                  {node}
                </label>
              ))}
              {!visibleNodes.length && <p>No matching node types.</p>}
            </div>
            {selectedNodes.length > 0 && (
              <button type="button" onClick={() => setSelectedNodes([])}>Clear nodes</button>
            )}
          </details>
        )}
        <div className="search-actions">
          <button type="submit">Search library</button>
          {active && <button type="reset">Clear search</button>}
        </div>
      </form>
    </details>
  );
}
