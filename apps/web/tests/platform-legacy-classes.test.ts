import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const srcDir = fileURLToPath(new URL('../src/', import.meta.url));

async function listFiles(dir: string, suffix: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return listFiles(path, suffix);
      return entry.name.endsWith(suffix) ? [path] : [];
    }),
  );
  return nested.flat();
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, ' ');
}

/**
 * Classes `platform-*` usadas em `className` no fonte.
 * `platform-admin` fica fora: é o escopo das páginas novas (`pa-*`), não legado.
 */
function platformClassesIn(source: string): string[] {
  const found = new Set<string>();
  const collect = (value: string) => {
    for (const token of value.split(/\s+/)) {
      if (/^platform-[A-Za-z0-9-]+$/.test(token) && token !== 'platform-admin') found.add(token);
    }
  };
  let index = 0;
  while (index < source.length) {
    const at = source.indexOf('className', index);
    if (at === -1) break;
    let cursor = at + 'className'.length;
    while (cursor < source.length && /[\s=]/.test(source[cursor])) cursor += 1;
    const opener = source[cursor];
    if (opener === '"' || opener === "'" || opener === '`') {
      const end = source.indexOf(opener, cursor + 1);
      if (end === -1) break;
      collect(source.slice(cursor + 1, end));
      index = end + 1;
    } else if (opener === '{') {
      let depth = 0;
      let quote: string | null = null;
      let start = -1;
      let closed = false;
      for (let p = cursor; p < source.length; p += 1) {
        const ch = source[p];
        if (quote !== null) {
          if (ch === '\\') p += 1;
          else if (ch === quote) {
            collect(source.slice(start, p));
            quote = null;
          }
          continue;
        }
        if (ch === '"' || ch === "'" || ch === '`') {
          quote = ch;
          start = p + 1;
        } else if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            index = p + 1;
            closed = true;
            break;
          }
        }
      }
      if (!closed) break;
    } else {
      index = cursor;
    }
  }
  return [...found];
}

describe('classes legadas platform-*', () => {
  it('toda classe usada em className tem regra em algum CSS de src', async () => {
    const used = new Set<string>();
    for (const file of await listFiles(srcDir, '.tsx')) {
      for (const name of platformClassesIn(await readFile(file, 'utf8'))) used.add(name);
    }

    // Minha conta do admin da plataforma (my-account.tsx) ainda usa as três.
    expect([...used].sort()).toEqual(
      expect.arrayContaining(['platform-content', 'platform-header', 'platform-page']),
    );

    const cssFiles = await listFiles(srcDir, '.css');
    expect(cssFiles.length).toBeGreaterThan(0);
    const css = stripComments(
      (await Promise.all(cssFiles.map((file) => readFile(file, 'utf8')))).join('\n'),
    );

    const missing = [...used].filter((name) => !new RegExp(`\\.${name}(?![\\w-])`).test(css));
    expect(missing).toEqual([]);
  });
});
