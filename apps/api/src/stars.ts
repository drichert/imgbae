import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

// Starred images live in one JSON file, keyed by public image path, so the library itself stays untouched.
export class StarStore {
  private paths = new Set<string>();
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
    const data = JSON.parse(text) as { images?: unknown };
    if (!data || typeof data !== 'object' || !Array.isArray(data.images) ||
        data.images.some((path) => typeof path !== 'string')) {
      throw new Error(this.file + ' is not a valid imgbae stars file.');
    }
    this.paths = new Set(data.images as string[]);
  }

  has(path: string): boolean {
    return this.paths.has(path);
  }

  all(): Set<string> {
    return new Set(this.paths);
  }

  set(path: string, starred: boolean): Promise<void> {
    return this.paths.has(path) === starred ? Promise.resolve() : this.change((paths) => {
      if (starred) paths.add(path);
      else paths.delete(path);
    });
  }

  remove(path: string): Promise<void> {
    return this.set(path, false);
  }

  // Changes are applied in order; memory is updated only once the file is written.
  private change(apply: (paths: Set<string>) => void): Promise<void> {
    const run = this.writing.then(async () => {
      const next = new Set(this.paths);
      apply(next);
      await mkdir(dirname(this.file), { recursive: true });
      const temporary = this.file + '.tmp';
      await writeFile(temporary, JSON.stringify({ version: 1, images: [...next].sort() }, null, 2));
      await rename(temporary, this.file);
      this.paths = next;
    });
    this.writing = run.catch(() => undefined);
    return run;
  }
}
