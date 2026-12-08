import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { InvalidTags, TagStore, normalizeTags } from './tags.js';

test('normalizes, dedupes and validates tags', () => {
  assert.deepEqual(normalizeTags(['  Cat  Photo ', 'cat photo', 'Dog']), ['cat photo', 'dog']);
  assert.throws(() => normalizeTags(['a,b']), InvalidTags);
  assert.throws(() => normalizeTags(['   ']), InvalidTags);
  assert.throws(() => normalizeTags(['x'.repeat(41)]), InvalidTags);
  assert.throws(() => normalizeTags('cat'), InvalidTags);
  assert.throws(() => normalizeTags(Array.from({ length: 51 }, (_, i) => 't' + i)), InvalidTags);
});

test('persists tags, counts them and matches all requested tags', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-tags-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'nested', 'tags.json');
  const store = new TagStore(file);
  await store.load();
  await store.set('Photos/a.png', ['cat', 'night']);
  await store.set('Photos/b.png', ['cat']);
  assert.deepEqual(store.counts(), [{ name: 'cat', count: 2 }, { name: 'night', count: 1 }]);
  assert.deepEqual([...store.matching(['cat'])].sort(), ['Photos/a.png', 'Photos/b.png']);
  assert.deepEqual([...store.matching(['cat', 'night'])], ['Photos/a.png']);

  const reloaded = new TagStore(file);
  await reloaded.load();
  assert.deepEqual(reloaded.get('Photos/a.png'), ['cat', 'night']);
  await reloaded.remove('Photos/a.png');
  await reloaded.set('Photos/b.png', []);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).images, {});
});

test('keeps memory unchanged when the file cannot be written', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-tags-fail-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  // A path below a regular file can never be created.
  const blocker = new TagStore(join(directory, 'tags.json'));
  await blocker.set('seed.png', ['y']);
  const failing = new TagStore(join(directory, 'tags.json', 'inner.json'));
  await assert.rejects(failing.set('a.png', ['x']));
  assert.deepEqual(failing.get('a.png'), []);
});
