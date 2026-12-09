import { useState } from 'react';

type Choice = { path: string; name: string };

export default function ImageRelations({ path, parent, children, choices, onOpen, onChange }: {
  path: string; parent: string | null; children: string[]; choices: Choice[];
  onOpen: (path: string) => void; onChange: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const openable = new Set(choices.map((choice) => choice.path));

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
      onChange();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save relation');
    } finally {
      setSaving(false);
    }
  }

  const link = (target: string) => openable.has(target)
    ? <button type="button" className="relation-link" title={target} onClick={() => onOpen(target)}>{target.split('/').pop()}</button>
    : <span title={target}>{target.split('/').pop()}</span>;

  return <div className="inspector-row relation-editor">
    <span>Made from</span>
    {parent && <div className="relation-parent">{link(parent)}
      <button type="button" className="relation-clear" disabled={saving} onClick={() => void setParent(null)}>Clear</button>
    </div>}
    <select aria-label="Set source image" value="" disabled={saving}
      onChange={(event) => { if (event.target.value) void setParent(event.target.value); }}>
      <option value="">{parent ? 'Change source…' : 'Choose source image…'}</option>
      {choices.filter((choice) => choice.path !== path && choice.path !== parent)
        .map((choice) => <option key={choice.path} value={choice.path}>{choice.name}</option>)}
    </select>
    {children.length > 0 && <>
      <span>Derived images</span>
      <ul className="relation-children">{children.map((child) => <li key={child}>{link(child)}</li>)}</ul>
    </>}
    {error && <p className="delete-error" role="alert">{error}</p>}
  </div>;
}
