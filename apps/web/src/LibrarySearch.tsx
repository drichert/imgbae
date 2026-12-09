import { Search } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

export default function LibrarySearch({
  active, onSearch, onClear,
}: {
  active: boolean;
  onSearch: (criteria: string) => void;
  onClear: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [tags, setTags] = useState<string[]>([]);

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
    if (criteria.size) onSearch(criteria.toString());
    else onClear();
  }

  return (
    <details className="metadata-search" onToggle={(event) => {
      if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
    }}>
      <summary><Search size={16} aria-hidden="true" /> Search filenames, tags and notes</summary>
      <form onSubmit={submit} onReset={onClear}>
        <p>Search the whole library by part of a filename, by tag, or by text in a note.</p>
        <div className="search-fields">
          <label className="search-prompt">Filename<input name="name" maxLength={255} placeholder="Part of a filename" /></label>
          <label className="search-prompt">Tags (comma-separated; images must have all)
            <input name="tags" list="search-tag-values" placeholder="e.g. landscape, favorite" />
          </label>
          <label className="search-prompt">Note text<input name="note" maxLength={255} placeholder="Text inside a note" /></label>
          <datalist id="search-tag-values">{tags.map((name) => <option key={name} value={name} />)}</datalist>
        </div>
        <div className="search-actions">
          <button type="submit">Search library</button>
          {active && <button type="reset">Clear search</button>}
        </div>
      </form>
    </details>
  );
}
