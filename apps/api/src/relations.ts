import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export class InvalidRelation extends Error {}

// Each image has at most one parent (the image it was made from), so relations form a forest.
// Stored in one JSON file keyed by public image path, so the library itself stays untouched.
export class RelationStore {
  private parents = new Map<string, string>();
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
    const data = JSON.parse(text) as { parents?: Record<string, unknown> };
    if (!data || typeof data !== 'object' || typeof data.parents !== 'object' || data.parents === null) {
      throw new Error(this.file + ' is not a valid imgbae relations file.');
    }
    for (const [child, parent] of Object.entries(data.parents)) {
      if (typeof parent === 'string' && parent !== child) this.parents.set(child, parent);
    }
  }

  parent(path: string): string | null {
    return this.parents.get(path) ?? null;
  }

  children(path: string): string[] {
    return [...this.parents].filter(([, parent]) => parent === path).map(([child]) => child).sort((a, b) => a.localeCompare(b));
  }

  // Parents first, nearest to furthest.
  ancestors(path: string): string[] {
    const chain: string[] = [];
    for (let next = this.parents.get(path); next !== undefined && !chain.includes(next); next = this.parents.get(next)) {
      chain.push(next);
    }
    return chain;
  }

  setParent(path: string, parent: string | null): Promise<void> {
    if (parent !== null && (parent === path || this.ancestors(parent).includes(path))) {
      throw new InvalidRelation('An image cannot be its own ancestor.');
    }
    return this.change((parents) => {
      if (parent === null) parents.delete(path);
      else parents.set(path, parent);
    });
  }

  // Forget an image: it loses its parent and its children become roots.
  remove(path: string): Promise<void> {
    if (!this.parents.has(path) && !this.children(path).length) return Promise.resolve();
    return this.change((parents) => {
      parents.delete(path);
      for (const [child, parent] of parents) if (parent === path) parents.delete(child);
    });
  }

  private change(apply: (parents: Map<string, string>) => void): Promise<void> {
    const run = this.writing.then(async () => {
      const next = new Map(this.parents);
      apply(next);
      await mkdir(dirname(this.file), { recursive: true });
      const temporary = this.file + '.tmp';
      await writeFile(temporary, JSON.stringify({ version: 1, parents: Object.fromEntries(next) }, null, 2));
      await rename(temporary, this.file);
      this.parents = next;
    });
    this.writing = run.catch(() => undefined);
    return run;
  }
}
