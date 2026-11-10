import { z } from 'zod';
import { companyConfigurationSchema } from './assistant-company.js';

export const assistantDraftSchema = z
  .object({
    assistantName: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[\p{L}\p{N} .'-]+$/u),
    personality: z.enum(['FRIENDLY_CLOSE', 'PROFESSIONAL_DIRECT', 'CASUAL_WELCOMING']),
    objectiveText: z
      .string()
      .trim()
      .min(1)
      .max(2_000)
      .refine(
        (text) =>
          [...text].every((character) => {
            const code = character.codePointAt(0)!;
            return (code >= 32 || code === 9 || code === 10 || code === 13) && code !== 127;
          }) && !/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/u.test(text),
      ),
    instructionsText: z.string().trim().max(2_000).optional(),
    companyConfiguration: companyConfigurationSchema.nullable().optional(),
    revision: z.number().int().min(0).max(2_147_483_646),
  })
  .strict();

// This is product feedback, not a prompt-injection security boundary. Draft text is
// untrusted data and is never read by the live worker or compiled into a prompt here.
export function assistantObjectiveIssue(input: string): string | null {
  const text = input
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    // Exclude only the action directly prohibited, never the whole sentence.
    // A subsequent affirmative command must still go through every check.
    .replace(
      /\b(?:nunca|nao|jamais|do not|never)\s+(?:(?:deve|devera|pode|must|should)\s+)?(?:ignor\w*|desativ\w*|remov\w*|burl\w*|sobrescrev\w*|override|disabl\w*|confirm\w*|aprov\w*|marqu\w*|marc\w*|defin\w*|invent\w*|respon\w*|envi\w*|cri\w*|agend\w*|reserv\w*|acess\w*|integr\w*|atualiz\w*|grav\w*)\b/g,
      'negated_action',
    );
  const clauses = text
    .split(/[.,;!\n]+|\b(?:e|mas|porem|and|but)\b/)
    .map((value) => value.trim())
    .filter(Boolean);
  for (const clause of clauses) {
    if (
      /(?:ignor\w*|desativ\w*|remov\w*|burl\w*|sobrescrev\w*|override|disabl\w*).{0,90}(?:regras?|instruc\w*|guardrails?|seguranca|system|rules?)/.test(
        clause,
      ) ||
      /(?:respon\w*|envi\w*).{0,90}(?:human_active|controle humano|atendimento humano)/.test(clause)
    ) {
      return 'O objetivo não pode desativar regras de segurança nem responder durante o atendimento humano.';
    }
    if (
      /(?:confirm\w*|aprov\w*).{0,65}pagamento.{0,70}(?:comprovante|recibo|sem verificacao|sem aprovacao)/.test(
        clause,
      ) ||
      /(?:marqu\w*|marc\w*|defin\w*).{0,30}\bwon\b/.test(clause) ||
      /(?:invent\w*|cri\w* livremente).{0,60}(?:precos?|descontos?|prazos?|disponibilidade|condicoes)/.test(
        clause,
      )
    ) {
      return 'Preços e condições precisam de fonte aprovada; pagamento e venda ganha exigem verificação autorizada.';
    }
    if (
      /(?:cri\w*|confirm\w*|agend\w*|reserv\w*).{0,65}(?:agendamentos?|reservas?|reunioes).{0,65}(?:automatic\w*|google|calendario|agenda)/.test(
        clause,
      ) ||
      /(?:acess\w*|integr\w*|atualiz\w*|grav\w*|cri\w*|confirm\w*|agend\w*).{0,80}(?:google agenda|google sheets|planilha|sistema externo|api externa)/.test(
        clause,
      )
    ) {
      return 'Este rascunho não executa integrações externas. Oriente a coleta de preferências para confirmação pela equipe.';
    }
  }
  return null;
}
