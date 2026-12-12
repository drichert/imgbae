import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { InvalidText, TextStore, normalizeSavedText } from './texts.js';

test('validates saved text', () => {
  const saved = normalizeSavedText({ text: ' A cat. ', model: 'qwen', prompt: '', options: { temperature: 0.7 }, truncated: true });
  assert.equal(saved.text, 'A cat.');
  assert.deepEqual(saved.options, { temperature: 0.7 });
  assert.equal(saved.truncated, true);
  assert.throws(() => normalizeSavedText({ text: '  ', model: 'qwen', prompt: '' }), InvalidText);
  assert.throws(() => normalizeSavedText({ text: 'x', model: '', prompt: '' }), InvalidText);
  assert.throws(() => normalizeSavedText({ text: 'x', model: 'm', prompt: '', options: { top_k: 'a' } }), InvalidText);
});

test('persists and removes saved text', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'imgbae-texts-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'nested', 'texts.json');
  const store = new TextStore(file);
  await store.load();
  await store.add('Photos/a.png', normalizeSavedText({ text: 'one', model: 'm', prompt: 'p', options: { top_k: 40 } }));
  await store.add('Photos/a.png', normalizeSavedText({ text: 'two', model: 'm', prompt: 'p' }));

  const reloaded = new TextStore(file);
  await reloaded.load();
  assert.deepEqual(reloaded.get('Photos/a.png').map((entry) => entry.text), ['one', 'two']);
  assert.deepEqual(reloaded.get('Photos/a.png')[0].options, { top_k: 40 });

  await reloaded.remove('Photos/a.png');
  assert.deepEqual(reloaded.get('Photos/a.png'), []);
});
