import { readFile } from 'node:fs/promises';

export const ROBINSON_PLAYBOOK_VERSION = '0.4';
export const ROBINSON_PLAYBOOK_PATH = 'docs/clients/tapecaria-robinson-robinson/PLAYBOOK.md';
export const ROBINSON_CATALOG_PATH =
  'docs/clients/tapecaria-robinson-robinson/CATALOG-REFERENCE-SET.md';

export async function loadRobinsonPlaybookSnapshot() {
  const [playbookMarkdown, catalogMarkdown] = await Promise.all([
    readFile(new URL(`../../../${ROBINSON_PLAYBOOK_PATH}`, import.meta.url), 'utf8'),
    readFile(new URL(`../../../${ROBINSON_CATALOG_PATH}`, import.meta.url), 'utf8'),
  ]);

  return {
    version: ROBINSON_PLAYBOOK_VERSION,
    contentMarkdown: `${playbookMarkdown.trim()}\n\n${catalogMarkdown.trim()}\n`,
    sourceRefs: [ROBINSON_PLAYBOOK_PATH, ROBINSON_CATALOG_PATH],
  };
}
