import { createHash, timingSafeEqual } from 'node:crypto';
import { lstat, realpath, unlink } from 'node:fs/promises';
import { basename, extname, isAbsolute, relative, sep } from 'node:path';

const imageExtensions = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.tif', '.tiff', '.bmp', '.heic', '.heif']);

export class DeleteRejected extends Error {
  constructor(message: string, readonly statusCode: number = 403) {
    super(message);
  }
}

// Authentication never relies on the browser's Origin or on the confirmation dialog.
export function matchesDeleteToken(authorization: string | undefined, secret: string): boolean {
  if (!authorization?.startsWith('Bearer ') || authorization.length > 1024) return false;
  const actual = createHash('sha256').update(authorization.slice(7)).digest();
  const expected = createHash('sha256').update(secret).digest();
  return timingSafeEqual(actual, expected);
}

export type ExpectedImage = { name: string; size: number; modifiedAt: string };

export async function permanentlyDeleteImage(root: string, file: string, expected: ExpectedImage): Promise<void> {
  const rel = relative(root, file);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new DeleteRejected('Path is outside the permitted library root');
  }

  // Reject symlink files AND any symlink in the parent path. Never delete through an alias.
  const [canonical, stat] = await Promise.all([realpath(file), lstat(file)]);
  if (canonical !== file || !stat.isFile() || !imageExtensions.has(extname(file).toLowerCase())) {
    throw new DeleteRejected('Only regular image files at canonical paths may be deleted');
  }

  // The snapshot must still match the image the user confirmed in the gallery.
  if (basename(file) !== expected.name || stat.size !== expected.size ||
      stat.mtime.toISOString() !== expected.modifiedAt) {
    throw new DeleteRejected('Image changed since it was displayed. Refresh and try again.', 409);
  }
  await unlink(file); // Permanent deletion, never a trash or recycling operation.
}
