import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const maxNoteLength = 5000;

export class InvalidNote extends Error {}

export function normalizeNote(raw: unknown): string {
  if (typeof raw !== 'string') throw new InvalidNote('A note must be text.');
  const note = raw.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (note.length > maxNoteLength || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(note)) {
    throw new InvalidNote('Notes can be up to ' + maxNoteLength + ' characters.');
  }
  return note;
}

// Notes live in one JSON file, keyed by public image path, so the library itself stays untouched.
export class NoteStore {
  private images = new Map<string, string>();
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  async load(): Promise<void> {
    let text: string;
    try {
      text = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const data = JSON.parse(text) as { images?: Record<string, unknown> };
    if (!data || typeof data !== 'object' || typeof data.images !== 'object' || data.images === null) {
      throw new Error(this.file + ' is not a valid imgbae notes file.');
    }
    for (const [path, note] of Object.entries(data.images)) {
      const normalized = normalizeNote(note);
      if (normalized) this.images.set(path, normalized);
    }
  }

  get(path: string): string {
    return this.images.get(path) ?? '';
  }

  // Paths whose note contains the text, ignoring case.
  matching(text: string): Set<string> {
    const needle = text.toLowerCase();
    const paths = new Set<string>();
    for (const [path, note] of this.images) {
      if (note.toLowerCase().includes(needle)) paths.add(path);
    }
    return paths;
  }

  set(path: string, note: string): Promise<void> {
    return this.change((images) => {
      if (note) images.set(path, note);
      else images.delete(path);
    });
  }

  remove(path: string): Promise<void> {
    return this.images.has(path) ? this.change((images) => { images.delete(path); }) : Promise.resolve();
  }

  // Changes are applied in order; memory is updated only once the file is written.
  private change(apply: (images: Map<string, string>) => void): Promise<void> {
    const run = this.writing.then(async () => {
      const next = new Map(this.images);
      apply(next);
      await mkdir(dirname(this.file), { recursive: true });
      const temporary = this.file + '.tmp';
      await writeFile(temporary, JSON.stringify({ version: 1, images: Object.fromEntries(next) }, null, 2));
      await rename(temporary, this.file);
      this.images = next;
    });
    this.writing = run.catch(() => undefined);
    return run;
  }
}
