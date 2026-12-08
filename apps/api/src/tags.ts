import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const maxTagLength = 40;
export const maxTagsPerImage = 50;

export class InvalidTags extends Error {}

// Tags are case-insensitive and stored trimmed, lowercase, with single spaces.
export function normalizeTag(raw: unknown): string {
  if (typeof raw !== 'string') throw new InvalidTags('Tags must be text.');
  const tag = raw.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!tag || tag.length > maxTagLength || /[,\u0000-\u001f\u007f]/.test(tag)) {
    throw new InvalidTags('Tags must be 1 to ' + maxTagLength + ' characters and cannot contain commas.');
  }
  return tag;
}

export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) throw new InvalidTags('Tags must be a list.');
  const tags = [...new Set(raw.map(normalizeTag))].sort((a, b) => a.localeCompare(b));
  if (tags.length > maxTagsPerImage) throw new InvalidTags('An image can have at most ' + maxTagsPerImage + ' tags.');
  return tags;
}

// Tags live in one JSON file, keyed by public image path, so the library itself stays untouched.
export class TagStore {
  private images = new Map<string, string[]>();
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
      throw new Error(this.file + ' is not a valid imgbae tags file.');
    }
    for (const [path, tags] of Object.entries(data.images)) {
      const normalized = normalizeTags(tags);
      if (normalized.length) this.images.set(path, normalized);
    }
  }

  get(path: string): string[] {
    return this.images.get(path) ?? [];
  }

  counts(): { name: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const tags of this.images.values()) {
      for (const tag of tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
  }

  // Paths carrying every one of the given tags.
  matching(tags: string[]): Set<string> {
    const paths = new Set<string>();
    for (const [path, own] of this.images) {
      if (tags.every((tag) => own.includes(tag))) paths.add(path);
    }
    return paths;
  }

  set(path: string, tags: string[]): Promise<void> {
    return this.change((images) => {
      if (tags.length) images.set(path, tags);
      else images.delete(path);
    });
  }

  remove(path: string): Promise<void> {
    return this.images.has(path) ? this.change((images) => { images.delete(path); }) : Promise.resolve();
  }

  // Changes are applied in order; memory is updated only once the file is written.
  private change(apply: (images: Map<string, string[]>) => void): Promise<void> {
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
