import { useState } from 'react';

const maxNoteLength = 5000; // keep in step with maxNoteLength in the API

export default function ImageNotes({ path, note, loading = false }: { path: string; note: string; loading?: boolean }) {
  const [saved, setSaved] = useState(note);
  const [text, setText] = useState(note);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    if (saving || text === saved) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/notes', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path, note: text }),
        cache: 'no-store',
      });
      const result = await response.json().catch(() => ({})) as { error?: string; note?: string };
      if (!response.ok || result.note === undefined) throw new Error(result.error || 'Unable to save note (' + response.status + ')');
      setSaved(result.note);
      setText(result.note);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to save note');
    } finally {
      setSaving(false);
    }
  }

  return <div className="inspector-row note-editor">
    <span>Notes</span>
    <textarea aria-label="Notes" placeholder="Add a note" rows={4} maxLength={maxNoteLength}
      value={text} disabled={saving || loading} onChange={(event) => setText(event.target.value)} onBlur={() => void save()} />
    {text !== saved && <button type="button" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save note'}</button>}
    {error && <p className="delete-error" role="alert">{error}</p>}
  </div>;
}
