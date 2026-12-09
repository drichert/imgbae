import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { InvalidNote, NoteStore, maxNoteLength, normalizeNote } from './notes.js';

test('normalizes and validates notes', () => {
  assert.equal(normalizeNote('  first\r\nsecond \n'), 'first\nsecond');
  assert.equal(normalizeNote('   '), '');
  assert.throws(() => normalizeNote('x'.repeat(maxNoteLength + 1)), InvalidNote);
  assert.throws(() => normalizeNote('a\u0000b'), InvalidNote);
  assert.throws(() => normalizeNote(42), InvalidNote);
});

test('persists, clears and removes notes', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-notes-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'nested', 'notes.json');
  const store = new NoteStore(file);
  await store.load();
  await store.set('Photos/a.png', 'Best of the batch');
  await store.set('Photos/b.png', 'Needs retouching');

  assert.deepEqual([...store.matching('BEST')], ['Photos/a.png']);
  assert.deepEqual([...store.matching('e')].sort(), ['Photos/a.png', 'Photos/b.png']);
  assert.deepEqual([...store.matching('zzz')], []);

  const reloaded = new NoteStore(file);
  await reloaded.load();
  assert.equal(reloaded.get('Photos/a.png'), 'Best of the batch');
  assert.equal(reloaded.get('Photos/missing.png'), '');

  await reloaded.set('Photos/a.png', '');
  await reloaded.remove('Photos/b.png');
  const empty = new NoteStore(file);
  await empty.load();
  assert.equal(empty.get('Photos/a.png'), '');
  assert.equal(empty.get('Photos/b.png'), '');
});
