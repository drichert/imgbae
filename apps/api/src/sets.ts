import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export const maxPathsPerRequest = 5000;
export const maxSetNameLength = 80;

export class InvalidSet extends Error {}
export class SetNotFound extends Error {}

// Names are stored trimmed with single spaces; blank means "name it automatically".
export function normalizeSetName(raw: unknown): string {
  if (raw === undefined) return '';
  if (typeof raw !== 'string') throw new InvalidSet('A set name must be text.');
  const name = raw.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (name.length > maxSetNameLength || /[\u0000-\u001f\u007f]/.test(name)) {
    throw new InvalidSet('Set names can be up to ' + maxSetNameLength + ' characters.');
  }
  return name;
}

export type ImageSet = { id: string; name: string; paths: string[] };

// Sets are saved selections of images, keyed by public image path like tags and notes.
export class SetStore {
  private sets = new Map<string, ImageSet>();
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
    const data = JSON.parse(text) as { sets?: unknown };
    if (!data || typeof data !== 'object' || !Array.isArray(data.sets)) {
      throw new Error(this.file + ' is not a valid imgbae sets file.');
    }
    for (const entry of data.sets as Partial<ImageSet>[]) {
      if (typeof entry?.id !== 'string' || typeof entry.name !== 'string' ||
          !Array.isArray(entry.paths) || entry.paths.some((path) => typeof path !== 'string')) {
        throw new Error(this.file + ' is not a valid imgbae sets file.');
      }
      this.sets.set(entry.id, { id: entry.id, name: entry.name, paths: [...new Set(entry.paths)] });
    }
  }

  list(): { id: string; name: string; count: number }[] {
    return [...this.sets.values()].map(({ id, name, paths }) => ({ id, name, count: paths.length }));
  }

  get(id: string): ImageSet {
    const set = this.sets.get(id);
    if (!set) throw new SetNotFound('That set no longer exists.');
    return set;
  }

  containing(path: string): { id: string; name: string }[] {
    return [...this.sets.values()].filter((set) => set.paths.includes(path)).map(({ id, name }) => ({ id, name }));
  }

  // New sets are named "Set N", one past the highest N already in use.
  nextName(sets: Map<string, ImageSet> = this.sets): string {
    let highest = 0;
    for (const { name } of sets.values()) {
      const match = /^Set (\d+)$/.exec(name);
      if (match) highest = Math.max(highest, Number(match[1]));
    }
    return 'Set ' + (highest + 1);
  }

  create(paths: string[], name = ''): Promise<ImageSet> {
    let created!: ImageSet;
    return this.change((sets) => {
      created = { id: randomUUID(), name: name || this.nextName(sets), paths: [...new Set(paths)] };
      sets.set(created.id, created);
    }).then(() => created);
  }

  // Resolves with how many of the paths were not already in the set.
  add(id: string, paths: string[]): Promise<{ set: ImageSet; added: number }> {
    let result!: { set: ImageSet; added: number };
    return this.change((sets) => {
      const existing = sets.get(id);
      if (!existing) throw new SetNotFound('That set no longer exists.');
      const merged = new Set(existing.paths);
      for (const path of paths) merged.add(path);
      const set = { ...existing, paths: [...merged] };
      sets.set(id, set);
      result = { set, added: set.paths.length - existing.paths.length };
    }).then(() => result);
  }

  // Drops a deleted image from every set.
  remove(path: string): Promise<void> {
    return [...this.sets.values()].some((set) => set.paths.includes(path))
      ? this.change((sets) => {
        for (const [id, set] of sets) {
          if (set.paths.includes(path)) sets.set(id, { ...set, paths: set.paths.filter((entry) => entry !== path) });
        }
      })
      : Promise.resolve();
  }

  // Changes are applied in order; memory is updated only once the file is written.
  private change(apply: (sets: Map<string, ImageSet>) => void): Promise<void> {
    const run = this.writing.then(async () => {
      const next = new Map(this.sets);
      apply(next);
      await mkdir(dirname(this.file), { recursive: true });
      const temporary = this.file + '.tmp';
      await writeFile(temporary, JSON.stringify({ version: 1, sets: [...next.values()] }, null, 2));
      await rename(temporary, this.file);
      this.sets = next;
    });
    this.writing = run.catch(() => undefined);
    return run;
  }
}
