import { apiFetch } from './api.js';
import { formatDateTime } from './format-date.js';
import { aiGateText, type AiGate } from './subscription-panel.js';

export type FieldValue = string | number | boolean;
export type FieldType = 'TEXT' | 'NUMBER' | 'BOOLEAN' | 'DATE';
export type Temperature = 'FRIO' | 'MORNO' | 'QUENTE' | null;

export type Tag = { id: string; name: string; color: string; archived: boolean };
export type Field = {
  id: string;
  key: string;
  name: string;
  type: FieldType;
  archived: boolean;
  aiEnabled: boolean;
};
export type Rule = { tagId: string; temperature: Temperature; commercialStage: string | null };
/**
 * A configuração guardada ainda carrega funis antigos; o painel não os mostra
 * e os devolve sem mudança ao salvar.
 */
export type Config = {
  revision: number;
  tags: Tag[];
  fields: Field[];
  pipelines: unknown[];
  automation: {
    tags: boolean;
    fields: boolean;
    stages: boolean;
    assignment: boolean;
    pipelineId: string | null;
    tagRules: Rule[];
    assignmentMode: 'DEFAULT' | 'ROUND_ROBIN';
    defaultAssignee: string | null;
  };
};

export type Contact = {
  id: string;
  name: string;
  phone: string;
  stage: string;
  conversationId: string | null;
  revision: number;
  tags: string[];
  fields: Record<string, FieldValue>;
};
export type ContactPage = { items: Contact[]; nextCursor: string | null };
export type BoardCard = {
  contactId: string;
  name: string;
  phone: string;
  stage: string;
  tags: string[];
  conversationId: string | null;
  controlState: 'AI_ACTIVE' | 'HUMAN_ACTIVE' | null;
  temperature: Temperature;
  classificationReason: string | null;
  ownerSummary: string | null;
  nextBestAction: string | null;
  lastActivityAt: string | null;
  pending: boolean;
  lastQuoteCents: number | null;
  lastQuoteItem: string | null;
};

const statusOf = (e: unknown): number | undefined => {
  const x = e as { status?: number; response?: { status?: number } };
  return x?.status ?? x?.response?.status;
};
export const errorText = (e: unknown) =>
  statusOf(e) === 409
    ? 'Este registro mudou em outra sessão. Recarregue os dados antes de salvar novamente.'
    : statusOf(e) === 400
      ? 'Confira os nomes, os valores dos campos e as regras antes de salvar.'
      : statusOf(e) === 403
        ? 'Seu acesso não permite esta alteração.'
        : statusOf(e) === 500
          ? 'Não foi possível concluir agora. Seus dados digitados foram preservados.'
          : e instanceof Error
            ? e.message
            : 'Falha na operação. Tente novamente.';
export const money = (cents: number) =>
  (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const activity = (iso: string | null) => (iso ? formatDateTime(iso) : 'Sem atividade');
/**
 * Data curta do rodapé do card, como no design: a hora de hoje, "Ontem" ou o
 * dia/mês. Sem atividade, o card não inventa data.
 */
export const dayLabel = (iso: string | null) => {
  if (!iso) return 'Sem atividade';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Sem atividade';
  const now = new Date();
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
  if (sameDay(date, now))
    return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(date, yesterday)) return 'Ontem';
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
};
export const temperatureText = (temperature: Temperature) =>
  temperature ? { FRIO: 'Frio', MORNO: 'Morno', QUENTE: 'Quente' }[temperature] : null;
export const controlStateText = (state: BoardCard['controlState'], gate?: AiGate | null) =>
  state === 'HUMAN_ACTIVE'
    ? 'Atendimento humano'
    : state === 'AI_ACTIVE'
      ? // Com a cobrança ou o `ai_enabled` bloqueando, o card não diz "IA ativa".
        (aiGateText(gate) ?? 'IA ativa')
      : 'Sem conversa';

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const raw: unknown = await apiFetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (raw instanceof Response) {
    if (!raw.ok) throw Object.assign(new Error(`HTTP ${raw.status}`), { status: raw.status });
    return raw.status === 204 ? (undefined as T) : ((await raw.json()) as T);
  }
  return raw as T;
}
