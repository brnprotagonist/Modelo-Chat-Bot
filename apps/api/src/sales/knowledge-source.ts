import type { ContextPack } from './contracts.js';
import { commercialWords } from './catalog-specificity.js';

const CATALOG_SECTIONS = new Set([
  'catalog',
  'catalogo',
  'approved_catalog',
  'draft_catalog',
  'simulation',
  'catalogentries',
]);

const COMPANY_SECTIONS = new Set([
  'playbook',
  'company_configuration',
  'companyconfiguration',
  'commercial_policy',
  'commercialpolicy',
  'businesssummary',
  'business_summary',
  'pricingpolicy',
  'requiredcustomerdata',
  'handoffrules',
]);

function sameName(left: string, right: string): boolean {
  const words = commercialWords(left).join(' ');
  return words !== '' && words === commercialWords(right).join(' ');
}

/**
 * Fonte aprovada a que uma citação do modelo se refere. O modelo recebe o
 * Context Pack e cita o nome da seção (`company_configuration.businessSummary`,
 * `simulation.draft_catalog`) ou o nome do item, não o identificador da lista
 * permitida. Citação que não aponta para uma seção aprovada devolve `null`.
 */
export function resolveKnowledgeSource(source: string, context: ContextPack): string | null {
  const playbookSource = `playbook:${context.playbook.version}`;
  const catalogSource = context.approved_sources.find((item) => item.startsWith('catalog:'));
  const section = source
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[.:[/\s]/u)[0]!;
  if (COMPANY_SECTIONS.has(section)) return playbookSource;
  if (!catalogSource) return null;
  if (CATALOG_SECTIONS.has(section)) return catalogSource;
  const catalog = [
    ...(context.approved_catalog ?? []),
    ...(context.simulation?.isolated === true ? context.simulation.draft_catalog : []),
  ];
  return catalog.some((item) => sameName(item.name, source)) ? catalogSource : null;
}
