import { useEffect, useState } from 'react';

type Choice = { path: string; name: string };

export default function ImageRelations({ path, parent, children, onOpen, onChange }: {
  path: string; parent: string | null; children: string[];
  onOpen: (path: string) => void; onChange: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [choices, setChoices] = useState<Choice[]>([]);

  // Look the source image up by name anywhere in the library.
  useEffect(() => {
    const name = query.trim();
    if (!name) { setChoices([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch('/api/search?pageSize=48&name=' + encodeURIComponent(name), { signal: controller.signal })
        .then(async (response) => response.ok ? await response.json() as { items: Choice[] } : { items: [] })
        .then(({ items }) => setChoices(items))
        .catch(() => { /* Keep the previous matches if the search fails. */ });
    }, 250);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  async function setParent(next: string | null) {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/relations', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, parent: next }),
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({})) as { error?: string };
      if (!response.ok) throw new Error(result.error || 'Unable to save relation (' + response.status + ')');
      setQuery('');
      onChange();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save relation');
    } finally {
      setSaving(false);
    }
  }

  const link = (target: string) =>
    <button type="button" className="relation-link" title={target} onClick={() => onOpen(target)}>{target.split('/').pop()}</button>;

  return <div className="inspector-row relation-editor">
    <span>Made from</span>
    {parent && <div className="relation-parent">{link(parent)}
      <button type="button" className="relation-clear" disabled={saving} onClick={() => void setParent(null)}>Clear</button>
    </div>}
    <input type="search" aria-label="Find source image" placeholder={parent ? 'Change source: search by name' : 'Set source: search by name'}
      maxLength={255} value={query} disabled={saving} onChange={(event) => setQuery(event.target.value)} />
    {query.trim() !== '' && <ul className="relation-choices">
      {choices.filter((choice) => choice.path !== path && choice.path !== parent).map((choice) => <li key={choice.path}>
        <button type="button" title={choice.path} disabled={saving} onClick={() => void setParent(choice.path)}>{choice.path}</button>
      </li>)}
      {choices.length === 0 && <li className="relation-empty">No matching images</li>}
    </ul>}
    {children.length > 0 && <>
      <span>Derived images</span>
      <ul className="relation-children">{children.map((child) => <li key={child}>{link(child)}</li>)}</ul>
    </>}
    {error && <p className="delete-error" role="alert">{error}</p>}
  </div>;
}
