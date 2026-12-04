import { mkdir, writeFile, link, copyFile, access } from 'node:fs/promises';
import path from 'node:path';

export async function ensureDir(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
}

/**
 * Write a text file, tolerating a file that another program holds open (Windows EBUSY/EPERM,
 * typically Excel on products.csv): retry briefly, then fall back to `<file>.new` so a long crawl
 * never loses its results. The fallback path is returned so callers can warn.
 */
export async function writeTextResilient(file: string, text: string, attempts = 5): Promise<string> {
  await ensureDir(path.dirname(file));
  for (let i = 0; i < attempts; i++) {
    try {
      await writeFile(file, text, 'utf8');
      return file;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EBUSY' && code !== 'EPERM' && code !== 'EACCES') throw err;
      await new Promise((r) => setTimeout(r, 500 * (i + 1)));
    }
  }
  const fallback = `${file}.new`;
  await writeFile(fallback, text, 'utf8');
  return fallback;
}

export async function writeJson(file: string, data: unknown): Promise<string> {
  return writeTextResilient(file, JSON.stringify(data, null, 2));
}

export async function writeText(file: string, text: string): Promise<string> {
  return writeTextResilient(file, text);
}

export async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

/** Hard-link when the filesystem allows it, otherwise copy. Used for duplicate images so no byte is downloaded twice. */
export async function linkOrCopy(source: string, target: string): Promise<'link' | 'copy'> {
  await ensureDir(path.dirname(target));
  try {
    await link(source, target);
    return 'link';
  } catch {
    await copyFile(source, target);
    return 'copy';
  }
}

/**
 * Join a base directory with untrusted path segments, refusing anything that escapes the base.
 * Segments are sanitised to a conservative character set so scraped data can never produce
 * a path like `../../etc`.
 */
export function safeJoin(base: string, ...segments: string[]): string {
  const cleaned = segments.map((s) => s.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, ''));
  const target = path.resolve(base, ...cleaned);
  const root = path.resolve(base);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(`Refusing to write outside output directory: ${target}`);
  }
  return target;
}
