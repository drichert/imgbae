import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { InvalidSet, SetNotFound, SetStore, normalizeSetName } from './sets.js';

test('creates numbered sets, adds images and persists them', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-sets-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'nested', 'sets.json');
  const store = new SetStore(file);
  await store.load();

  const first = await store.create(['Photos/a.png', 'Photos/a.png']);
  const second = await store.create(['Photos/b.png']);
  assert.equal(first.name, 'Set 1');
  assert.equal(second.name, 'Set 2');
  assert.deepEqual(first.paths, ['Photos/a.png']);

  assert.deepEqual(store.get(first.id).paths, ['Photos/a.png']);
  assert.throws(() => store.get('missing'), SetNotFound);
  assert.deepEqual(store.containing('Photos/a.png'), [{ id: first.id, name: 'Set 1' }]);
  assert.deepEqual(store.containing('Photos/zzz.png'), []);
  const { added } = await store.add(first.id, ['Photos/a.png', 'Photos/c.png']);
  assert.equal(added, 1);
  await assert.rejects(() => store.add('missing', ['Photos/a.png']), SetNotFound);

  const reloaded = new SetStore(file);
  await reloaded.load();
  assert.deepEqual(reloaded.list(), [
    { id: first.id, name: 'Set 1', count: 2 },
    { id: second.id, name: 'Set 2', count: 1 },
  ]);
  assert.equal((await reloaded.create([])).name, 'Set 3');
});

test('removes a deleted image from every set', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-sets-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new SetStore(join(directory, 'sets.json'));
  const set = await store.create(['Photos/a.png', 'Photos/b.png']);
  await store.remove('Photos/a.png');
  assert.equal(store.list().find(({ id }) => id === set.id)?.count, 1);
});

test('accepts custom set names and still numbers automatic ones', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-sets-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new SetStore(join(directory, 'sets.json'));
  assert.equal(normalizeSetName('  Best   of\n'), 'Best of');
  assert.equal(normalizeSetName(undefined), '');
  assert.throws(() => normalizeSetName('x'.repeat(81)), InvalidSet);
  assert.throws(() => normalizeSetName(5), InvalidSet);
  assert.equal((await store.create([], 'Favorites')).name, 'Favorites');
  assert.equal(store.nextName(), 'Set 1');
  assert.equal((await store.create([], 'Set 7')).name, 'Set 7');
  assert.equal(store.nextName(), 'Set 8');
});
