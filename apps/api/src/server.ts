import fastify from 'fastify';
import { permanentlyDeleteImage, DeleteRejected } from './deleteImage.js';
import { apiAddress, isObject, parseJson, readConfig, resolveDeleteRoots, resolveTagsFile } from './config.js';
import { StarStore } from './stars.js';
import { InvalidTags, TagStore, normalizeTag, normalizeTags } from './tags.js';
import { InvalidNote, NoteStore, normalizeNote } from './notes.js';
import { InvalidText, TextStore, normalizeSavedText } from './texts.js';
import { InvalidSet, SetNotFound, SetStore, maxPathsPerRequest, normalizeSetName } from './sets.js';
import sharp from 'sharp';
import { hasComfyUiMetadata, readPngTextMetadata } from './comfyui.js';
import { estimateLoadedBytes, freeGpuBytes, judgeGpuFit, type LoadedModel } from './gpuMemory.js';
import { StatusMonitor, comfyUrl, defaultIntervalMs, maxIntervalMs, minIntervalMs } from './status.js';
import { UpscaleRejected, listUpscaleModels, loadPrintPresets, upscaleImage, upscaleScale } from './upscale.js';
import { createReadStream, type Stats } from 'node:fs';
import { lstat, realpath, readdir } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const imageMime: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif',
  '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.bmp': 'image/bmp', '.heic': 'image/heic', '.heif': 'image/heif',
};

type Item = {
  name: string;
  path: string;
  kind: 'directory' | 'image' | 'file';
  size: number;
  modifiedAt: string;
  hasComfyUiMetadata: boolean;
  tags?: string[];
  starred?: boolean;
};

// ASCII fallback for old clients, with the exact UTF-8 name in filename*.
function attachment(name: string): string {
  const fallback = name.replace(/[^\x20-\x7e]|["\\]/g, '_');
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

async function imageDimensions(file: string) {
  const metadata = await sharp(file).metadata().catch(() => null);
  return { width: metadata?.autoOrient.width ?? null, height: metadata?.autoOrient.height ?? null };
}

type SortKey = 'name' | 'modified' | 'size';
type BrowseQuery = { path?: string; page?: string; pageSize?: string; sort?: string; order?: string; includeFileNames?: string };
const sortKeys: readonly SortKey[] = ['name', 'modified', 'size'];
type PathQuery = { path?: string };
type DeleteBody = { path?: unknown; confirmName?: unknown; size?: unknown; modifiedAt?: unknown };
type ImageQuery = PathQuery & { download?: string };
type SearchQuery = { starred?: string; name?: string; note?: string; set?: string; page?: string; pageSize?: string; tag?: string | string[] };
type NoteBody = { path?: unknown; note?: unknown };
type StarBody = { path?: unknown; starred?: unknown };
type TagsBody = { path?: unknown; tags?: unknown };
type SetBody = { paths?: unknown; name?: unknown };
const pageSizes = [48, 96, 192, 384] as const; // keep in step with pageSizes in App.tsx
const defaultPageSize = 96;
// The gallery stacks this many folders in the space of one image; keep in step with App.tsx.
const foldersPerSlot = 4;

function pageNumber(raw: string | undefined): number {
  const page = Number(raw ?? '0');
  return Number.isSafeInteger(page) ? Math.max(0, Math.min(page, 100000)) : 0;
}

// Pages are measured in gallery slots. Folders are listed first and share slots.
function pageSizeNumber(raw: string | undefined): number {
  const size = Number(raw);
  return pageSizes.find((allowed) => allowed === size) ?? defaultPageSize;
}

function browsePage(page: number, pageSize: number, folders: number, total: number) {
  const folderSlots = Math.ceil(folders / foldersPerSlot);
  const slots = folderSlots + total - folders;
  const entryAt = (slot: number) => slot < folderSlots ? slot * foldersPerSlot : folders + slot - folderSlots;
  return {
    start: entryAt(page * pageSize),
    end: entryAt((page + 1) * pageSize),
    totalPages: Math.ceil(slots / pageSize),
  };
}

class ForbiddenPath extends Error {}

// Avoid issuing dozens of concurrent random reads against a network share.
async function mapLimited<T, U>(
  entries: T[], limit: number, fn: (entry: T) => Promise<U>,
): Promise<U[]> {
  const output = new Array<U>(entries.length);
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, entries.length) }, async () => {
    while (cursor < entries.length) {
      const i = cursor++;
      output[i] = await fn(entries[i]);
    }
  }));
  return output;
}


function isWithinRoot(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

function compareNames(a: string, b: string): number {
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

type LibraryRoot = { name: string; directory: string; stat: Stats };

function publicPath(root: LibraryRoot, file: string): string {
  const path = relative(root.directory, file).split(sep).join('/');
  return [root.name, path].filter(Boolean).join('/');
}

async function loadRoots(config: Record<string, unknown>): Promise<LibraryRoot[]> {
  const configuredRoots = process.env.IMGBAE_ROOTS;
  let namedRoots: unknown = config.roots;
  let source = namedRoots === undefined ? undefined : 'The roots property in ' + process.env.IMGBAE_CONFIG;

  if (configuredRoots !== undefined) {
    source = 'IMGBAE_ROOTS';
    namedRoots = parseJson(configuredRoots, source);
  }

  let entries: [string, unknown][] = [['', process.env.IMGBAE_ROOT]];
  if (source) {
    if (!isObject(namedRoots) || !Object.keys(namedRoots).length) {
      throw new Error(source + ' must be a nonempty JSON object mapping folder names to absolute paths.');
    }
    entries = Object.entries(namedRoots);
  }

  return Promise.all(entries.map(async ([name, path]) => {
    if (source && (!name.trim() || name === '.' || name === '..' || /[/\\\u0000-\u001f]/.test(name))) {
      throw new Error(source + ' must use valid single path segments as folder names.');
    }
    if (typeof path !== 'string' || !isAbsolute(path)) {
      throw new Error('Library folders must be configured with absolute paths.');
    }
    const directory = await realpath(path);
    const stat = await lstat(directory);
    if (!stat.isDirectory()) throw new Error('Each library folder must refer to a directory.');
    return { name, directory, stat };
  }));
}

async function main(): Promise<void> {
  const config = readConfig();
  const address = apiAddress(config);
  const roots = await loadRoots(config);
  const rootsByName = new Map(roots.map((root) => [root.name, root]));
  const legacyRoot = rootsByName.get('');

  const deleteRoots = resolveDeleteRoots(config, rootsByName);
  const printPresets = loadPrintPresets();
  const upscaleBinary = process.env.IMGBAE_REALESRGAN?.trim() || config.realesrgan;
  if (upscaleBinary !== undefined && (typeof upscaleBinary !== 'string' || !isAbsolute(upscaleBinary))) {
    throw new Error('IMGBAE_REALESRGAN and the config realesrgan property must be an absolute path to realesrgan-ncnn-vulkan.');
  }
  const tagStore = new TagStore(resolveTagsFile(config));
  await tagStore.load();
  const noteStore = new NoteStore(join(dirname(resolveTagsFile(config)), 'notes.json'));
  await noteStore.load();
  const textStore = new TextStore(join(dirname(resolveTagsFile(config)), 'texts.json'));
  await textStore.load();
  const starStore = new StarStore(join(dirname(resolveTagsFile(config)), 'stars.json'));
  await starStore.load();
  const setStore = new SetStore(join(dirname(resolveTagsFile(config)), 'sets.json'));
  await setStore.load();

  async function resolveSafe(input: string | undefined = '') {
    if (typeof input !== 'string' || input.length > 4096 || input.includes('\0')) {
      throw new ForbiddenPath('Invalid path');
    }
    const [name, ...parts] = input.split('/');
    const root = legacyRoot ?? rootsByName.get(name);
    if (!root) throw new ForbiddenPath('Unknown library folder');
    const path = legacyRoot ? input : parts.join('/');
    const candidate = resolve(root.directory, path || '.');
    if (!isWithinRoot(root.directory, candidate)) throw new ForbiddenPath('Path is outside library root');
    const file = await realpath(candidate);
    if (!isWithinRoot(root.directory, file)) throw new ForbiddenPath('Path is outside library root');
    return { root, file };
  }

  async function imageFile(path: string | undefined) {
    if (!path) throw new ForbiddenPath('Missing image path');
    const { root, file } = await resolveSafe(path);
    const mime = imageMime[extname(file).toLowerCase()];
    if (!mime || !(await lstat(file)).isFile()) throw new ForbiddenPath('Not a supported image');
    return { root, file, mime };
  }

  const app = fastify({ logger: true });
  const metadataCache = new Map<string, boolean>();

  async function metadataFor(file: string, size: number, modified: number): Promise<boolean> {
    if (extname(file).toLowerCase() !== '.png') return false;
    const key = file + '\0' + size + '\0' + modified;
    if (metadataCache.has(key)) return metadataCache.get(key) ?? false;
    const detected = await hasComfyUiMetadata(file);
    metadataCache.set(key, detected);
    // Small process-local cache; no disk index and no image bytes retained.
    if (metadataCache.size > 2048) metadataCache.delete(metadataCache.keys().next().value!);
    return detected;
  }

  app.setErrorHandler((error, request, reply) => {
    const code = (error as NodeJS.ErrnoException).code;
    if (error instanceof ForbiddenPath) {
      void reply.code(403).send({ error: error.message });
    } else if (error instanceof InvalidTags || error instanceof InvalidNote || error instanceof InvalidSet) {
      void reply.code(400).send({ error: error.message });
    } else if (error instanceof SetNotFound) {
      void reply.code(404).send({ error: error.message });
    } else if (error instanceof UpscaleRejected) {
      void reply.code(error.statusCode).send({ error: error.message });
    } else if (error instanceof DeleteRejected) {
      void reply.code(error.statusCode).send({ error: error.message });
    } else if (code === 'EACCES' || code === 'EPERM') {
      void reply.code(403).send({ error: 'Permission denied' });
    } else if (code === 'ENOENT' || code === 'ENOTDIR') {
      void reply.code(404).send({ error: 'Not found' });
    } else {
      request.log.error(error);
      void reply.code(500).send({ error: 'Unable to read the requested file' });
    }
  });

  const visionModel = process.env.IMGBAE_VISION_MODEL?.trim() || 'qwen3-vl:4b';
  const ollamaUrl = 'http://127.0.0.1:11434';
  const ollamaGet = async (path: string): Promise<unknown> => (await fetch(ollamaUrl + path, { signal: AbortSignal.timeout(3_000) })).json();
  const ollamaEntries = (data: unknown): Record<string, unknown>[] =>
    isObject(data) && Array.isArray(data.models) ? data.models.filter(isObject) : [];
  // Text generation must not silently fall back to the CPU, which is far too slow: confirm the model fits in free VRAM first.
  // Returns an error message, or null when it is fine to proceed (including when GPU memory can't be read).
  async function gpuShortfall(model: string): Promise<string | null> {
    const freeBytes = await freeGpuBytes();
    if (freeBytes === null) return null;
    const [tags, running] = await Promise.all([ollamaGet('/api/tags'), ollamaGet('/api/ps')]);
    const sizeOf = (entry: Record<string, unknown>, key: string) => typeof entry[key] === 'number' ? entry[key] : 0;
    let loaded: LoadedModel | null = null;
    let otherVramBytes = 0;
    for (const entry of ollamaEntries(running)) {
      if (entry.name === model) loaded = { size: sizeOf(entry, 'size'), sizeVram: sizeOf(entry, 'size_vram') };
      else otherVramBytes += sizeOf(entry, 'size_vram');
    }
    const installed = ollamaEntries(tags).find((entry) => entry.name === model);
    const verdict = judgeGpuFit({ name: model, neededBytes: estimateLoadedBytes(installed ? sizeOf(installed, 'size') : 0), loaded }, freeBytes, otherVramBytes);
    if (!verdict.ok) return verdict.message;
    // Reload a model that was loaded onto the CPU while the GPU was busy, so it lands on the GPU now.
    if (verdict.unload) {
      await fetch(ollamaUrl + '/api/generate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({ model, keep_alive: 0 }),
      });
    }
    return null;
  }
  // Installed Ollama models that report the "vision" capability; empty when Ollama is unreachable.
  async function listVisionModels(): Promise<string[]> {
    const signal = AbortSignal.timeout(3_000);
    const tags = await (await fetch(ollamaUrl + '/api/tags', { signal })).json();
    const names: string[] = isObject(tags) && Array.isArray(tags.models)
      ? tags.models.flatMap((entry: unknown) => isObject(entry) && typeof entry.name === 'string' ? [entry.name] : [])
      : [];
    const vision = await Promise.all(names.map(async (name) => {
      const response = await fetch(ollamaUrl + '/api/show', {
        method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: name }),
      });
      const info = await response.json();
      return isObject(info) && Array.isArray(info.capabilities) && info.capabilities.includes('vision') ? [name] : [];
    }));
    return vision.flat().sort(compareNames);
  }
  app.get('/api/health', async () => ({ ok: true }));

  // Server-sent events: ComfyUI and Ollama status plus host load, once a second while a page is open.
  const statusMonitor = new StatusMonitor(comfyUrl(config), ollamaUrl);
  app.get('/api/status/stream', (request, reply) => {
    reply.hijack();
    reply.raw.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
    const { interval, meters } = request.query as { interval?: string; meters?: string };
    const intervalMs = Number.isFinite(Number(interval)) && interval ? Math.min(Math.max(Number(interval), minIntervalMs), maxIntervalMs) : defaultIntervalMs;
    const unsubscribe = statusMonitor.subscribe(
      (status) => reply.raw.write('data: ' + JSON.stringify(status) + '\n\n'),
      { intervalMs, meters: meters !== '0' },
    );
    request.raw.on('close', unsubscribe);
  });
  app.get('/api/capabilities', async (request) => ({
    deleteRoots: [...deleteRoots],
    vision: {
      model: visionModel,
      models: await listVisionModels().catch((cause: unknown) => {
        request.log.warn({ err: cause }, 'Could not list Ollama vision models');
        return [];
      }),
    },
    upscale: upscaleBinary
      ? { scale: upscaleScale, printPresets, models: await listUpscaleModels(upscaleBinary).catch((cause: unknown) => {
        request.log.warn({ err: cause }, 'Could not list upscale models');
        return [];
      }) }
      : { scale: upscaleScale, printPresets, models: [] },
  }));

  app.get('/api/roots', async () => ({
    roots: roots.filter(({ name }) => name)
      .map(({ name }) => ({ name, path: name }))
      .sort((a, b) => compareNames(a.name, b.name)),
  }));

  app.get<{ Querystring: BrowseQuery }>('/api/browse', async (request) => {
    const page = pageNumber(request.query.page);
    const pageSize = pageSizeNumber(request.query.pageSize);
    const sort = sortKeys.find((key) => key === request.query.sort) ?? 'name';
    const direction = request.query.order === 'desc' ? -1 : 1;
    const order = direction === -1 ? 'desc' : 'asc';

    if (!legacyRoot && (request.query.path === undefined || request.query.path === '')) {
      const items = [...roots].sort((a, b) => direction * (
        (sort === 'modified' ? a.stat.mtimeMs - b.stat.mtimeMs : 0) || compareNames(a.name, b.name)
      ));
      const { start, end, totalPages } = browsePage(page, pageSize, items.length, items.length);
      return {
        path: '', page, pageSize, totalPages, total: items.length, sort, order,
        hasMore: page + 1 < totalPages,
        ...(request.query.includeFileNames === '1' ? { fileNames: [] } : {}),
        items: items.slice(start, end).map((root): Item => ({
          name: root.name, path: root.name, kind: 'directory', size: root.stat.size,
          modifiedAt: root.stat.mtime.toISOString(), hasComfyUiMetadata: false,
        })),
      };
    }

    const { root, file: dir } = await resolveSafe(request.query.path);
    if (!(await lstat(dir)).isDirectory()) throw new ForbiddenPath('Not a directory');

    const listed = (await readdir(dir, { withFileTypes: true }))
      // Deliberately exclude symlinks in v1; the root itself may be a symlink.
      .filter((entry) => entry.isDirectory() || entry.isFile())
      .map((entry) => ({
        entry,
        kind: entry.isDirectory()
          ? 'directory' as const
          : imageMime[extname(entry.name).toLowerCase()]
            ? 'image' as const : 'file' as const,
      }));
    // Date and size ordering must stat every entry before paging; name ordering avoids that.
    const stats = sort === 'name' ? null
      : await mapLimited(listed, 16, ({ entry }) => lstat(join(dir, entry.name)).catch(() => null));
    const byKey = (a: Stats | null, b: Stats | null): number =>
      !a || !b ? 0
        : sort === 'modified' ? a.mtimeMs - b.mtimeMs
          : sort === 'size' && a.isFile() && b.isFile() ? a.size - b.size : 0;
    const entries = listed
      .map((value, i) => ({ ...value, stat: stats?.[i] ?? null }))
      // The directory may change while it is being listed.
      .filter((value) => !stats || value.stat)
      .sort((a, b) =>
        (a.kind === 'directory' ? 0 : 1) - (b.kind === 'directory' ? 0 : 1)
        || direction * (byKey(a.stat, b.stat)
          || compareNames(a.entry.name, b.entry.name))
      );

    const folderCount = entries.filter(({ kind }) => kind === 'directory').length;
    const { start, end, totalPages } = browsePage(page, pageSize, folderCount, entries.length);
    const slice = entries.slice(start, end);
    const values = await mapLimited(slice, 8, async ({ entry, kind, stat: listedStat }): Promise<Item | null> => {
      const file = join(dir, entry.name);
      try {
        const stat = listedStat ?? await lstat(file);
        if (!stat.isDirectory() && !stat.isFile()) return null;
        let hasComfyUiMetadata = false;
        if (kind === 'image') {
          try {
            hasComfyUiMetadata = await metadataFor(file, stat.size, stat.mtimeMs);
          } catch (cause) {
            request.log.warn({ err: cause }, 'Could not inspect image metadata');
          }
        }
        const path = publicPath(root, file);
        return {
          name: entry.name, path, kind,
          size: stat.size, modifiedAt: stat.mtime.toISOString(), hasComfyUiMetadata,
          ...(kind === 'image' ? { tags: tagStore.get(path), starred: starStore.has(path), ...await imageDimensions(file) } : {}),
        };
      } catch {
        // The directory may change while it is being listed.
        return null;
      }
    });

    return {
      path: publicPath(root, dir),
      page, pageSize, totalPages, total: entries.length, sort, order,
      hasMore: page + 1 < totalPages,
      ...(request.query.includeFileNames === '1' ? {
        fileNames: listed.filter(({ kind }) => kind !== 'directory').map(({ entry }) => entry.name),
      } : {}),
      items: values.filter((value): value is Item => value !== null),
    };
  });

  app.get('/api/tags', async () => ({ tags: tagStore.counts() }));

  app.put<{ Body: TagsBody }>('/api/tags', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body.path !== 'string') {
      return reply.code(400).send({ error: 'Invalid tag request.' });
    }
    const { root, file } = await imageFile(body.path);
    const path = publicPath(root, file);
    if (path !== body.path) throw new ForbiddenPath('Non-canonical image path');
    const tags = normalizeTags(body.tags);
    await tagStore.set(path, tags);
    return { path, tags };
  });

  app.put<{ Body: StarBody }>('/api/stars', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body.path !== 'string' || typeof body.starred !== 'boolean') {
      return reply.code(400).send({ error: 'Invalid star request.' });
    }
    const { root, file } = await imageFile(body.path);
    const path = publicPath(root, file);
    if (path !== body.path) throw new ForbiddenPath('Non-canonical image path');
    await starStore.set(path, body.starred);
    return { path, starred: body.starred };
  });

  app.put<{ Body: NoteBody }>('/api/notes', async (request, reply) => {
    const body = request.body;
    if (!body || typeof body.path !== 'string') {
      return reply.code(400).send({ error: 'Invalid note request.' });
    }
    const { root, file } = await imageFile(body.path);
    const path = publicPath(root, file);
    if (path !== body.path) throw new ForbiddenPath('Non-canonical image path');
    const note = normalizeNote(body.note);
    await noteStore.set(path, note);
    return { path, note };
  });

  app.get<{ Querystring: PathQuery }>('/api/texts', async (request) => {
    const { root, file } = await imageFile(request.query.path);
    return { texts: [...textStore.get(publicPath(root, file))].reverse() };
  });

  app.post<{ Body: { path?: unknown } & Record<string, unknown> }>('/api/texts', async (request, reply) => {
    const body = request.body;
    if (!isObject(body) || typeof body.path !== 'string') {
      return reply.code(400).send({ error: 'Invalid generated text request.' });
    }
    const { root, file } = await imageFile(body.path);
    const path = publicPath(root, file);
    if (path !== body.path) throw new ForbiddenPath('Non-canonical image path');
    let saved;
    try {
      saved = normalizeSavedText(body);
    } catch (error) {
      if (error instanceof InvalidText) return reply.code(400).send({ error: error.message });
      throw error;
    }
    await textStore.add(path, saved);
    return { path, savedAt: saved.savedAt };
  });

  // Every path must name an existing library image in its canonical form.
  async function setPaths(raw: unknown): Promise<string[]> {
    if (!Array.isArray(raw) || !raw.length || raw.length > maxPathsPerRequest || raw.some((path) => typeof path !== 'string')) {
      throw new InvalidSet('Choose between 1 and ' + maxPathsPerRequest + ' images.');
    }
    const paths = [...new Set(raw as string[])];
    await mapLimited(paths, 8, async (path) => {
      const { root, file } = await imageFile(path);
      if (publicPath(root, file) !== path) throw new ForbiddenPath('Non-canonical image path');
    });
    return paths;
  }

  app.get('/api/sets', async () => ({ sets: setStore.list(), nextName: setStore.nextName() }));

  app.post<{ Body: SetBody }>('/api/sets', async (request, reply) => {
    const name = normalizeSetName(request.body?.name);
    const created = await setStore.create(await setPaths(request.body?.paths), name);
    const { id, paths } = created;
    return reply.code(201).send({ id, name: created.name, count: paths.length, added: paths.length });
  });

  app.post<{ Params: { id: string }; Body: SetBody }>('/api/sets/:id/images', async (request) => {
    const { set, added } = await setStore.add(request.params.id, await setPaths(request.body?.paths));
    return { id: set.id, name: set.name, count: set.paths.length, added };
  });

  // Searches walk the folders and look only at names and the tag file; image contents are never read.
  app.get<{ Querystring: SearchQuery }>('/api/search', async (request, reply) => {
    const rawName = request.query.name;
    const nameInvalid = rawName !== undefined && (typeof rawName !== 'string' || rawName.length > 255 || rawName.includes('\0'));
    const nameFilter = typeof rawName === 'string' ? rawName.trim().toLowerCase() : '';
    const rawNote = request.query.note;
    const noteInvalid = rawNote !== undefined && (typeof rawNote !== 'string' || rawNote.length > 255 || rawNote.includes('\0'));
    const noteFilter = typeof rawNote === 'string' ? rawNote.trim() : '';
    const rawTags = Array.isArray(request.query.tag) ? request.query.tag :
      request.query.tag === undefined ? [] : [request.query.tag];
    let requestedTags: string[] = [];
    let tagsInvalid = false;
    try {
      requestedTags = [...new Set(rawTags.map(normalizeTag))];
    } catch {
      tagsInvalid = true;
    }
    const rawSet = request.query.set;
    if (rawSet !== undefined && typeof rawSet !== 'string') return reply.code(400).send({ error: 'Invalid set.' });
    const rawStarred = request.query.starred;
    if (rawStarred !== undefined && rawStarred !== '1') return reply.code(400).send({ error: 'Invalid starred filter.' });
    const starredOnly = rawStarred === '1';
    if (nameInvalid || noteInvalid || tagsInvalid || (!nameFilter && !noteFilter && !requestedTags.length && !rawSet && !starredOnly)) {
      return reply.code(400).send({ error: 'Enter a filename, note text or valid tags.' });
    }
    const setPaths = rawSet ? new Set(setStore.get(rawSet).paths) : null;
    const taggedPaths = requestedTags.length ? tagStore.matching(requestedTags) : null;
    const starredPaths = starredOnly ? starStore.all() : null;
    const notedPaths = noteFilter ? noteStore.matching(noteFilter) : null;

    const page = pageNumber(request.query.page);
    const pageSize = pageSizeNumber(request.query.pageSize);
    const items: { item: Item; file: string }[] = [];
    const directories = roots.map((root) => ({ root, directory: root.directory })).reverse();
    let total = 0;
    let incomplete = false;

    while (directories.length && !reply.raw.destroyed) {
      const { root, directory } = directories.pop()!;
      try {
        if (await realpath(directory) !== directory) continue;
        const entries = await readdir(directory, { withFileTypes: true });
        entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }) ||
          (a.name < b.name ? -1 : Number(a.name > b.name)));
        const childDirectories: string[] = [];
        for (const entry of entries) {
          if (reply.raw.destroyed) break;
          const file = join(directory, entry.name);
          if (entry.isDirectory()) {
            childDirectories.push(file);
            continue;
          }
          if (!entry.isFile() || !(extname(file).toLowerCase() in imageMime)) continue;
          if (!entry.name.toLowerCase().includes(nameFilter)) continue;
          const path = publicPath(root, file);
          if (taggedPaths && !taggedPaths.has(path)) continue;
          if (notedPaths && !notedPaths.has(path)) continue;
          if (setPaths && !setPaths.has(path)) continue;
          if (starredPaths && !starredPaths.has(path)) continue;
          try {
            const stat = await lstat(file);
            if (!stat.isFile() || await realpath(file) !== file) continue;
            if (total >= page * pageSize && items.length < pageSize) {
              const hasMetadata = extname(file).toLowerCase() === '.png' &&
                await metadataFor(file, stat.size, stat.mtimeMs).catch(() => false);
              items.push({ file, item: {
                name: entry.name, path, kind: 'image',
                size: stat.size, modifiedAt: stat.mtime.toISOString(), hasComfyUiMetadata: hasMetadata,
                tags: tagStore.get(path), starred: starStore.has(path),
              } });
            }
            total++;
          } catch {
            incomplete = true;
          }
        }
        for (const child of childDirectories.reverse()) directories.push({ root, directory: child });
      } catch (error) {
        if (legacyRoot && directory === root.directory) throw error;
        incomplete = true;
      }
    }

    const results = await mapLimited(items, 8, async ({ item, file }) => ({
      ...item,
      ...await imageDimensions(file),
    }));
    return { path: '', page, pageSize, totalPages: Math.ceil(total / pageSize), total, hasMore: (page + 1) * pageSize < total, items: results, incomplete };
  });

  app.get<{ Querystring: PathQuery }>('/api/details', async (request) => {
    const { root, file } = await imageFile(request.query.path);
    const [stat, metadata] = await Promise.all([lstat(file), sharp(file).metadata()]);
    let hasComfyUiMetadata = false;
    try {
      hasComfyUiMetadata = await metadataFor(file, stat.size, stat.mtimeMs);
    } catch (cause) {
      request.log.warn({ err: cause }, 'Could not inspect image metadata');
    }
    return {
      path: publicPath(root, file),
      tags: tagStore.get(publicPath(root, file)),
      starred: starStore.has(publicPath(root, file)),
      note: noteStore.get(publicPath(root, file)),
      sets: setStore.containing(publicPath(root, file)),
      name: file.split(sep).pop(),
      size: stat.size, modifiedAt: stat.mtime.toISOString(),
      width: metadata.autoOrient.width ?? null, height: metadata.autoOrient.height ?? null,
      format: metadata.format ?? null, orientation: metadata.orientation ?? null,
      pages: metadata.pages ?? null,
      hasComfyUiMetadata,
    };
  });

  // Thinking models spend part of num_predict on reasoning, so the default must leave room for the answer.
  const defaultPrompt = 'Describe this image in three to five sentences in a single paragraph. ' +
    'Write plainly and factually, covering the main subject, composition, colors and style. ' +
    'Start directly with the content, without phrases like "This image shows". ' +
    'Do not use markdown, headings, or speculation about intent, and do not repeat yourself.';
  const defaultNumPredict = 2048;
  const samplingLimits = {
    temperature: [0, 2], top_k: [0, 1000], top_p: [0, 1], repeat_penalty: [0, 2], num_predict: [1, 8192],
  } as const;
  const integerSamplingOptions = new Set(['top_k', 'num_predict']);
  const maxPromptLength = 2000;
  let describing = false;
  app.post<{ Querystring: PathQuery }>('/api/description', async (request, reply) => {
    const body = isObject(request.body) ? request.body : {};
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (prompt.length > maxPromptLength) return reply.code(400).send({ error: 'Prompt is too long.' });
    const sampling: Record<string, number> = {};
    const requested = isObject(body.options) ? body.options : {};
    for (const [name, [min, max]] of Object.entries(samplingLimits)) {
      const value = requested[name];
      if (value === undefined || value === null) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
        return reply.code(400).send({ error: `${name} must be between ${min} and ${max}.` });
      }
      sampling[name] = integerSamplingOptions.has(name) ? Math.round(value) : value;
    }
    let model = visionModel;
    if (body.model !== undefined && body.model !== null && body.model !== '') {
      if (typeof body.model !== 'string') return reply.code(400).send({ error: 'Choose a model.' });
      if (body.model !== visionModel) {
        const installed = await listVisionModels().catch((): string[] => []);
        if (!installed.includes(body.model)) return reply.code(400).send({ error: 'That vision model is not installed in Ollama.' });
      }
      model = body.model;
    }
    const { file } = await imageFile(request.query.path);
    if (describing) return reply.code(429).send({ error: 'Another description is running. Try again shortly.' });
    describing = true;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    reply.raw.once('close', cancel);
    try {
      const shortfall = await gpuShortfall(model).catch((cause: unknown) => {
        request.log.warn({ err: cause }, 'Could not check GPU memory for text generation');
        return null;
      });
      if (shortfall) return reply.code(503).send({ error: shortfall });
      const preview = await sharp(file, { animated: false })
        .rotate()
        .resize({ width: 1280, height: 1280, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 85 })
        .toBuffer();
      // Stay below the reverse proxy's read timeout (300s in the nginx config) so the client gets JSON, not an HTML 504.
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(280_000)]);
      try {
        const response = await fetch(ollamaUrl + '/api/chat', {
          method: 'POST', redirect: 'error', signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model, stream: false, think: false,
            messages: [{
              role: 'user',
              content: prompt || defaultPrompt,
              images: [preview.toString('base64')],
            }],
            options: { num_predict: defaultNumPredict, ...sampling },
          }),
        });
        if (response.status === 404) return reply.code(503).send({ error: 'Install the Ollama model on the API host: ' + model });
        if (!response.ok) return reply.code(502).send({ error: 'Ollama could not describe this image. Check that the configured model supports vision.' });
        const result = await response.json();
        const message = isObject(result) ? result.message : null;
        const description = isObject(message) && typeof message.content === 'string' && message.content.trim();
        if (!description) return reply.code(502).send({ error: 'Ollama returned an empty description.' });
        return { description, model, prompt: prompt || defaultPrompt, options: { num_predict: defaultNumPredict, ...sampling }, truncated: isObject(result) && result.done_reason === 'length' };
      } catch {
        if (controller.signal.aborted) return;
        if (signal.aborted) return reply.code(504).send({ error: 'Ollama took too long to generate text. Try a lower Max tokens.' });
        return reply.code(502).send({ error: 'Could not read a response from Ollama. Check that it is running on the API host.' });
      }
    } finally {
      reply.raw.off('close', cancel);
      describing = false;
    }
  });

  let upscaling = false;
  app.post<{ Querystring: PathQuery & { model?: string; print?: string; crop?: string } }>('/api/upscale', async (request, reply) => {
    if (!upscaleBinary) return reply.code(403).send({ error: 'Upscaling is not configured on this server.' });
    const { root, file } = await imageFile(request.query.path);
    if (typeof request.query.model !== 'string') return reply.code(400).send({ error: 'Choose an upscale model.' });
    let downscale: { width: number; height: number; crop: boolean } | undefined;
    if (request.query.print !== undefined) {
      const preset = printPresets.find(({ name }) => name === request.query.print);
      if (!preset) return reply.code(400).send({ error: 'Unknown print size.' });
      downscale = { width: preset.dim_px[0], height: preset.dim_px[1], crop: request.query.crop === 'true' };
    }
    if (upscaling) return reply.code(429).send({ error: 'Another upscale is running. Try again shortly.' });
    upscaling = true;
    const controller = new AbortController();
    const cancel = () => controller.abort();
    reply.raw.once('close', cancel);
    try {
      const result = await upscaleImage(upscaleBinary, file, request.query.model, controller.signal, downscale);
      const path = publicPath(root, join(dirname(file), result.name));
      await tagStore.set(path, ['upscale']);
      return { ...result, path };
    } catch (cause) {
      if (cause instanceof UpscaleRejected) throw cause;
      if (controller.signal.aborted) return;
      request.log.error(cause);
      return reply.code(502).send({ error: 'Upscaling failed. Check the API log.' });
    } finally {
      reply.raw.off('close', cancel);
      upscaling = false;
    }
  });

  app.get<{ Querystring: PathQuery }>('/api/metadata', async (request) => {
    const { file } = await imageFile(request.query.path);
    if (extname(file).toLowerCase() !== '.png') throw new ForbiddenPath('Metadata inspection requires a PNG');
    return readPngTextMetadata(file);
  });

  app.get<{ Querystring: PathQuery }>('/api/thumbnail', async (request, reply) => {
    const { file } = await imageFile(request.query.path);
    const buffer = await sharp(file, { animated: false })
      .rotate()
      .resize({ width: 360, height: 260, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 76 })
      .toBuffer();
    return reply.type('image/webp').header('Cache-Control', 'private, max-age=300').send(buffer);
  });

  // Preview unsupported browser formats without changing the original.
  app.get<{ Querystring: PathQuery }>('/api/preview', async (request, reply) => {
    const { file } = await imageFile(request.query.path);
    const buffer = await sharp(file, { animated: false })
      .rotate()
      .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toBuffer();
    return reply.type('image/webp').header('Cache-Control', 'private, max-age=300').send(buffer);
  });

  // Full-resolution PNG for copying: browsers only reliably accept PNG images on the clipboard.
  app.get<{ Querystring: PathQuery }>('/api/png', async (request, reply) => {
    const { file, mime } = await imageFile(request.query.path);
    reply.type('image/png').header('Cache-Control', 'private, max-age=300');
    if (mime === 'image/png') return reply.send(createReadStream(file));
    // Light compression: speed matters more than size for a one-off copy.
    return reply.send(await sharp(file, { animated: false }).rotate().png({ compressionLevel: 2 }).toBuffer());
  });

  app.get<{ Querystring: ImageQuery }>('/api/image', async (request, reply) => {
    const { file, mime } = await imageFile(request.query.path);
    if (request.query.download === '1') reply.header('Content-Disposition', attachment(basename(file)));
    return reply.type(mime).header('Cache-Control', 'private, max-age=300').send(createReadStream(file));
  });

  app.delete<{ Body: DeleteBody }>('/api/image', async (request, reply) => {
    if (!deleteRoots.size) {
      return reply.code(403).send({ error: 'Permanent deletion is disabled on this server.' });
    }
    const body = request.body;
    if (!body || typeof body.path !== 'string' || typeof body.confirmName !== 'string' ||
        typeof body.size !== 'number' || !Number.isSafeInteger(body.size) || body.size < 0 ||
        typeof body.modifiedAt !== 'string' || body.modifiedAt.length > 50 ||
        body.confirmName.length > 255) {
      return reply.code(400).send({ error: 'Invalid image deletion request.' });
    }
    const { root, file } = await resolveSafe(body.path);
    if (!deleteRoots.has(root.name) || roots.some((other) =>
      isWithinRoot(root.directory, other.directory) &&
      isWithinRoot(other.directory, file) && !deleteRoots.has(other.name))) {
      return reply.code(403).send({ error: 'Deletion is not permitted for this library root.' });
    }
    if (publicPath(root, file) !== body.path) throw new ForbiddenPath('Non-canonical image path');
    await permanentlyDeleteImage(root.directory, file, {
      name: body.confirmName, size: body.size, modifiedAt: body.modifiedAt,
    });
    metadataCache.clear();
    await tagStore.remove(body.path);
    await noteStore.remove(body.path);
    await textStore.remove(body.path);
    await setStore.remove(body.path);
    await starStore.remove(body.path);
    return { deleted: true, path: body.path };
  });

  await app.listen(address);
  app.log.info({ roots: roots.map(({ directory }) => directory), deletionEnabled: deleteRoots.size > 0 }, 'Serving image library');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
