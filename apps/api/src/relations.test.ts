import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { InvalidRelation, RelationStore } from './relations.js';

test('tracks parents, children and ancestors across reloads', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-relations-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'nested', 'relations.json');
  const store = new RelationStore(file);
  await store.load();
  await store.setParent('b.png', 'a.png');
  await store.setParent('c.png', 'b.png');
  await store.setParent('d.png', 'a.png');
  assert.equal(store.parent('c.png'), 'b.png');
  assert.deepEqual(store.children('a.png'), ['b.png', 'd.png']);
  assert.deepEqual(store.ancestors('c.png'), ['b.png', 'a.png']);

  const reloaded = new RelationStore(file);
  await reloaded.load();
  assert.deepEqual(reloaded.ancestors('c.png'), ['b.png', 'a.png']);

  await store.setParent('c.png', null);
  assert.equal(store.parent('c.png'), null);
});

test('rejects cycles', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-relations-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new RelationStore(join(directory, 'relations.json'));
  await store.setParent('b.png', 'a.png');
  assert.throws(() => store.setParent('a.png', 'a.png'), InvalidRelation);
  assert.throws(() => store.setParent('a.png', 'b.png'), InvalidRelation);
});

test('removing an image detaches its children', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-relations-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new RelationStore(join(directory, 'relations.json'));
  await store.setParent('b.png', 'a.png');
  await store.setParent('c.png', 'b.png');
  await store.remove('b.png');
  assert.equal(store.parent('b.png'), null);
  assert.equal(store.parent('c.png'), null);
});
