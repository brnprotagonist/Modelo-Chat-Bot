/**
 * Lista de "Clientes esperando você" compartilhada entre o pop-up e a aba
 * Pendências. O pop-up é o único dono do poll de 60 s; a aba só assina o último
 * resultado e pede uma leitura nova ao abrir. Assim as duas telas mostram a
 * mesma coisa sem um segundo laço de requisições.
 */

import type { ReceiptMedia } from './payment-receipt.js';

export const WAITING_REFRESH_MS = 60_000;

export type WaitingKind =
  | 'QUOTE_REQUEST'
  | 'PAYMENT_VERIFICATION'
  | 'POLICY_EXCEPTION'
  | 'UNANSWERED_QUESTION'
  | 'HUMAN_REQUEST';

export type WaitingItem = {
  id: string;
  kind: WaitingKind;
  pendencyId: string | null;
  conversationId: string;
  contact: { name: string | null; whatsappUserId: string };
  openedAt: string;
  reasonCode: string | null;
  quote: { requestId: string; summary: string | null } | null;
  payment: {
    verificationId: string;
    amountCents: number;
    notIdentifiedMessage: string;
    receipt?: ReceiptMedia | null;
  } | null;
  requestText: string | null;
  requestSubject: string | null;
  requestedCondition: string | null;
  policyLimit: string | null;
};

export type WaitingList = { canAnswer: boolean; items: WaitingItem[] };

export type WaitingSnapshot = {
  items: WaitingItem[];
  /** Maior lista já vista nesta sessão, para o progresso do pop-up não regredir. */
  total: number;
};

const EMPTY: WaitingSnapshot = { items: [], total: 0 };

let snapshot: WaitingSnapshot = EMPTY;
const listeners = new Set<() => void>();
let reload: (() => void) | null = null;

export function getWaitingSnapshot(): WaitingSnapshot {
  return snapshot;
}

export function getWaitingServerSnapshot(): WaitingSnapshot {
  return EMPTY;
}

export function subscribeWaitingCustomers(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Publica a resposta do pop-up para todo mundo que estiver na aba Pendências. */
export function publishWaitingCustomers(list: WaitingList) {
  const items = list.items ?? [];
  snapshot = { items, total: Math.max(snapshot.total, items.length) };
  listeners.forEach((listener) => listener());
}

/** Troca de empresa ou saída: nada da empresa anterior pode sobrar na tela. */
export function resetWaitingCustomers() {
  snapshot = EMPTY;
  listeners.forEach((listener) => listener());
}

/** O pop-up registra a própria leitura; a aba pede uma atualização ao abrir. */
export function registerWaitingReload(next: (() => void) | null) {
  reload = next;
}

export function requestWaitingRefresh() {
  reload?.();
}
