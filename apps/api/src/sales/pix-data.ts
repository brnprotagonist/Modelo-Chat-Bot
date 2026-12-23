import type { ContextPack } from './contracts.js';

const PIX_DATA_PATTERN = /\b(?:chave\s+pix|pix\s*[:=-]|favorecid[oa])\b/i;
/** O que serviria de chave: e-mail, telefone, CPF, CNPJ ou chave aleatória. */
const KEY_VALUE_PATTERN = /\S@\S|\d(?:[\s.\-/()]*\d){7,}|\b[0-9a-f]{8}-[0-9a-f]{4}\b/i;

const TEAM = '(?:equipe|pessoal|dono|dona|responsavel|time)';
const TEAM_PATTERN = new RegExp(String.raw`\b${TEAM}\b`);
const SENDS = String.raw`(?:mand|pass|envi|confirm)(?:a|am|e|em|ar|ara|arao)`;
const MISSING_KEY_PATTERN = new RegExp(
  [
    String.raw`\bnao\s+(?:\S+\s+){0,2}?(?:tenho|temos|consigo|posso|sei|esta|tem)\b`,
    String.raw`\bsem\s+(?:a|essa|nossa)\s+chave\b`,
    String.raw`\b${TEAM}\b.{0,40}\b${SENDS}\b`,
    String.raw`\b${SENDS}\b.{0,30}\b${TEAM}\b`,
  ].join('|'),
);
/** Diz qual é a chave ou quem recebe: "a chave Pix é o nome da loja". */
const AFFIRMED_KEY_PATTERN = new RegExp(
  String.raw`\bfavorecid[oa]\b|\bpix\s*[:=]|\bchave\s+pix\b[^,]{0,30}?\s(?:e|eh|seria)\s+(?!com(?:igo)?\b|quem\b|(?:[ao]\s+)?${TEAM}\b)`,
);

/** "A chave Pix eu não tenho aqui, quem confirma é a equipe": não manda chave nenhuma. */
function explainsMissingKey(sentence: string): boolean {
  const text = sentence.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  return MISSING_KEY_PATTERN.test(text) && !AFFIRMED_KEY_PATTERN.test(text);
}

/** "A chave Pix eu não tenho aqui, quem te envia é a equipe": a equipe ficou de mandar. */
export function leavesPixKeyToTeam(text: string): boolean {
  return text
    .split(/[.!?\n]+/)
    .some(
      (sentence) =>
        PIX_DATA_PATTERN.test(sentence) &&
        explainsMissingKey(sentence) &&
        TEAM_PATTERN.test(sentence.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()),
    );
}

/**
 * O texto traz dados de Pix. Sem chave aprovada no Context Pack, dizer que a
 * chave falta ou que a equipe a envia não é mandar um dado.
 */
export function statesPixData(text: string, context: ContextPack): boolean {
  if (!PIX_DATA_PATTERN.test(text)) return false;
  if (context.payment.pix || KEY_VALUE_PATTERN.test(text)) return true;
  return text
    .split(/[.!?\n]+/)
    .some((sentence) => PIX_DATA_PATTERN.test(sentence) && !explainsMissingKey(sentence));
}
