import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { StarStore } from './stars.js';

test('persists, unstars and removes stars', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-stars-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'nested', 'stars.json');
  const store = new StarStore(file);
  await store.load();
  await store.set('Photos/a.png', true);
  await store.set('Photos/b.png', true);
  await store.set('Photos/a.png', true);

  assert.equal(store.has('Photos/a.png'), true);
  assert.equal(store.has('Photos/c.png'), false);

  const reloaded = new StarStore(file);
  await reloaded.load();
  assert.deepEqual([...reloaded.all()].sort(), ['Photos/a.png', 'Photos/b.png']);

  await reloaded.set('Photos/a.png', false);
  await reloaded.remove('Photos/b.png');
  await reloaded.remove('Photos/missing.png');
  const empty = new StarStore(file);
  await empty.load();
  assert.deepEqual([...empty.all()], []);
});

test('rejects a malformed stars file', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-stars-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { writeFile } = await import('node:fs/promises');
  const file = join(directory, 'stars.json');
  await writeFile(file, JSON.stringify({ images: 'nope' }));
  await assert.rejects(new StarStore(file).load(), /not a valid imgbae stars file/);
});
