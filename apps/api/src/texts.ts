import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class InvalidText extends Error {}

export type SavedText = {
  savedAt: string;
  text: string;
  model: string;
  prompt: string;
  options: Record<string, number>;
  truncated: boolean;
};

const maxTextLength = 100_000;

export function normalizeSavedText(raw: unknown, now = new Date()): SavedText {
  if (typeof raw !== 'object' || raw === null) throw new InvalidText('Invalid generated text.');
  const { text, model, prompt, options, truncated } = raw as Record<string, unknown>;
  if (typeof text !== 'string' || !text.trim() || text.length > maxTextLength) throw new InvalidText('Invalid generated text.');
  if (typeof model !== 'string' || !model || model.length > 200) throw new InvalidText('Invalid model name.');
  if (typeof prompt !== 'string' || prompt.length > 2000) throw new InvalidText('Invalid prompt.');
  const saved: Record<string, number> = {};
  if (typeof options === 'object' && options !== null && !Array.isArray(options)) {
    for (const [name, value] of Object.entries(options)) {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw new InvalidText('Invalid setting: ' + name);
      saved[name] = value;
    }
  } else if (options !== undefined) {
    throw new InvalidText('Invalid settings.');
  }
  return { savedAt: now.toISOString(), text: text.trim(), model, prompt, options: saved, truncated: truncated === true };
}

// Saved generated text lives in one JSON file, keyed by public image path, so the library itself stays untouched.
export class TextStore {
  private images = new Map<string, SavedText[]>();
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
      throw new Error(this.file + ' is not a valid imgbae texts file.');
    }
    for (const [path, entries] of Object.entries(data.images)) {
      if (!Array.isArray(entries)) throw new Error(this.file + ' is not a valid imgbae texts file.');
      const saved = entries.map((entry) => ({ ...normalizeSavedText(entry), savedAt: String((entry as SavedText).savedAt) }));
      if (saved.length) this.images.set(path, saved);
    }
  }

  get(path: string): SavedText[] {
    return this.images.get(path) ?? [];
  }

  add(path: string, entry: SavedText): Promise<void> {
    return this.change((images) => { images.set(path, [...(images.get(path) ?? []), entry]); });
  }

  remove(path: string): Promise<void> {
    return this.images.has(path) ? this.change((images) => { images.delete(path); }) : Promise.resolve();
  }

  // Changes are applied in order; memory is updated only once the file is written.
  private change(apply: (images: Map<string, SavedText[]>) => void): Promise<void> {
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
