import assert from 'node:assert/strict';
import { mkdtemp, mkdir, lstat, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DeleteRejected, matchesDeleteToken, permanentlyDeleteImage } from './deleteImage.js';

test('delete authorization requires an exact bearer token', () => {
  const secret = 'an-example-token-that-is-long-enough-for-testing';
  assert.equal(matchesDeleteToken('Bearer ' + secret, secret), true);
  assert.equal(matchesDeleteToken('Bearer wrong', secret), false);
  assert.equal(matchesDeleteToken(secret, secret), false);
  assert.equal(matchesDeleteToken(undefined, secret), false);
});

test('permanently deletes only the unchanged, confirmed image', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'imgbae-delete-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const image = join(root, 'keep-and-delete.png');
  await writeFile(image, 'test image bytes');
  const snapshot = await stat(image);
  const expected = { name: 'keep-and-delete.png', size: snapshot.size, modifiedAt: snapshot.mtime.toISOString() };
  await assert.rejects(permanentlyDeleteImage(root, image, { ...expected, size: expected.size + 1 }),
    (error: unknown) => error instanceof DeleteRejected && error.statusCode === 409);
  assert.equal((await readFile(image, 'utf8')), 'test image bytes');
  await permanentlyDeleteImage(root, image, expected);
  await assert.rejects(lstat(image), { code: 'ENOENT' });
});

test('rejects nonimages, directories, traversal and symlink aliases', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'imgbae-delete-roots-'));
  const other = await mkdtemp(join(tmpdir(), 'imgbae-delete-outside-'));
  t.after(async () => { await rm(root, { recursive: true, force: true }); await rm(other, { recursive: true, force: true }); });
  const image = join(root, 'actual.png');
  const outside = join(other, 'outside.png');
  const textFile = join(root, 'notes.txt');
  const directory = join(root, 'dir.png');
  await writeFile(image, 'image');
  await writeFile(outside, 'outside');
  await writeFile(textFile, 'text');
  await mkdir(directory);
  await symlink(image, join(root, 'alias.png'));
  await symlink(other, join(root, 'link-outside'));
  const fake = { name: 'actual.png', size: 5, modifiedAt: (await stat(image)).mtime.toISOString() };

  for (const file of [outside, textFile, directory, join(root, 'alias.png'),
    join(root, 'link-outside', 'outside.png')]) {
    await assert.rejects(permanentlyDeleteImage(root, file, fake));
  }
  assert.equal(await readFile(image, 'utf8'), 'image');
  assert.equal(await readFile(outside, 'utf8'), 'outside');
});
