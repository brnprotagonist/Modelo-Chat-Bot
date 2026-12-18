export type ConversationMedia = {
  id: string;
  kind: 'IMAGE' | 'AUDIO' | 'DOCUMENT';
  mimeType: string | null;
  filename: string | null;
  storageStatus: 'PENDING' | 'STORED' | 'DELETED' | 'FAILED';
  status: 'PENDING' | 'PROCESSED';
  contentExpired?: boolean;
  transcript: string | null;
  observation: {
    visibleFacts: string[];
    inferredFacts: string[];
    uncertainty: string[];
    needsMoreEvidence: boolean;
    suggestedQuestions: string[];
  } | null;
};

import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';

export type ConversationMessage = {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  type: string;
  body: string | null;
  deliveryStatus: 'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' | null;
  deliveryErrorCodes: number[];
  media: ConversationMedia | null;
  sentAt: string;
};
type Detail = {
  id: string;
  messages: ConversationMessage[];
  messagePage?: { nextCursor: string | null };
};
type DataPage = {
  conversationId: string;
  messages: ConversationMessage[];
  nextCursor: string | null;
};
type HistoryPage = DataPage & { binding: string; before: string; trail: string[] };
type Intent = 'older' | 'newer' | 'refresh';
type Target = { binding: string; before: string; trail: string[]; intent: Intent };
type Feedback = { binding: string; pending: boolean; denied: boolean; error: string };
type Anchor = { id: string | null; offset: number; top: number };
type ScrollPlan = { binding: string; position: 'top' | 'bottom' | 'anchor'; anchor: Anchor | null };

function anchorOf(element: HTMLDivElement | null): Anchor | null {
  if (!element) return null;
  const top = element.getBoundingClientRect().top;
  const toolbar = element.querySelector('nav')?.getBoundingClientRect().height ?? 0;
  const row = [...element.querySelectorAll<HTMLElement>('[data-message-id]')].find(
    (node) => node.getBoundingClientRect().bottom > top + toolbar + 8,
  );
  return {
    id: row?.dataset.messageId ?? null,
    offset: row ? row.getBoundingClientRect().top - top : 0,
    top: element.scrollTop,
  };
}
function validMessage(value: unknown): value is ConversationMessage {
  if (!value || typeof value !== 'object') return false;
  const m = value as ConversationMessage,
    media = m.media;
  return (
    typeof m.id === 'string' &&
    ['INBOUND', 'OUTBOUND'].includes(m.direction) &&
    typeof m.type === 'string' &&
    (m.body === null || typeof m.body === 'string') &&
    typeof m.sentAt === 'string' &&
    Number.isFinite(Date.parse(m.sentAt)) &&
    Array.isArray(m.deliveryErrorCodes) &&
    (media === null ||
      (typeof media === 'object' &&
        typeof media.id === 'string' &&
        ['IMAGE', 'AUDIO', 'DOCUMENT'].includes(media.kind) &&
        ['PENDING', 'STORED', 'DELETED', 'FAILED'].includes(media.storageStatus) &&
        (media.transcript === null || typeof media.transcript === 'string') &&
        (media.filename === null || typeof media.filename === 'string') &&
        (media.contentExpired === undefined || typeof media.contentExpired === 'boolean')))
  );
}

export function useConversationHistory(
  detail: Detail | null,
  tenantId: string,
  viewport: RefObject<HTMLDivElement | null>,
) {
  const generation = getSessionGeneration(),
    conversationId = detail?.id ?? null;
  const binding = generation + ':' + tenantId + ':' + (conversationId ?? '');
  const bindingRef = useRef(binding);
  bindingRef.current = binding;
  const [page, setPage] = useState<HistoryPage | null>(null);
  const pageRef = useRef(page);
  pageRef.current = page?.binding === binding ? page : null;
  const [feedback, setFeedback] = useState<Feedback>({
    binding,
    pending: false,
    denied: false,
    error: '',
  });
  const sequence = useRef(0),
    controller = useRef<AbortController | null>(null);
  const target = useRef<Target | null>(null),
    retryTarget = useRef<Target | null>(null);
  const scroll = useRef<ScrollPlan | null>(null);
  const visiblePage = page?.binding === binding ? page : null;
  const status =
    feedback.binding === binding ? feedback : { binding, pending: false, denied: false, error: '' };

  const read = useCallback(
    async (before: string, trail: string[], intent: Intent, replace = false) => {
      if (
        !conversationId ||
        bindingRef.current !== binding ||
        generation !== getSessionGeneration()
      )
        return;
      if (!replace && target.current?.binding === binding) return;
      controller.current?.abort();
      const abort = new AbortController(),
        id = ++sequence.current;
      controller.current = abort;
      const requested = { binding, before, trail, intent };
      target.current = requested;
      retryTarget.current = null;
      const anchor = intent === 'refresh' ? anchorOf(viewport.current) : null;
      setFeedback({ binding, pending: true, denied: false, error: '' });
      const current = () =>
        !abort.signal.aborted &&
        sequence.current === id &&
        bindingRef.current === binding &&
        generation === getSessionGeneration();
      try {
        const response = await apiFetch(
          '/api/conversations/' + conversationId + '/messages?before=' + encodeURIComponent(before),
          { signal: abort.signal },
        );
        if (!current()) return;
        if ([401, 403, 404, 423].includes(response.status)) {
          pageRef.current = null;
          setPage(null);
          scroll.current = null;
          setFeedback({
            binding,
            pending: false,
            denied: true,
            error:
              response.status === 423
                ? 'Acesso ao histórico indisponível: empresa suspensa.'
                : 'Acesso ao histórico indisponível. Atualize o painel.',
          });
          return;
        }
        if (!response.ok)
          throw new Error(response.status === 400 ? 'invalid_cursor' : 'read_failed');
        const result = (await response.json()) as DataPage;
        if (!current()) return;
        if (
          !result ||
          result.conversationId?.toLowerCase() !== conversationId.toLowerCase() ||
          !Array.isArray(result.messages) ||
          result.messages.length > 100 ||
          !result.messages.every(validMessage) ||
          !(
            result.nextCursor === null ||
            (typeof result.nextCursor === 'string' &&
              result.nextCursor.length > 0 &&
              result.nextCursor.length <= 512)
          )
        )
          throw new Error('invalid_page');
        scroll.current = {
          binding,
          position: intent === 'refresh' ? 'anchor' : intent === 'older' ? 'bottom' : 'top',
          anchor,
        };
        const next = { ...result, binding, before, trail };
        pageRef.current = next;
        setPage(next);
        setFeedback({ binding, pending: false, denied: false, error: '' });
      } catch (cause) {
        if (!current()) return;
        const invalid = cause instanceof Error && cause.message === 'invalid_cursor';
        retryTarget.current = invalid ? null : requested;
        setFeedback({
          binding,
          pending: false,
          denied: false,
          error: invalid
            ? 'Atualize o painel para consultar o histórico.'
            : 'Não foi possível consultar o histórico. Última página preservada; tente novamente.',
        });
      } finally {
        if (current()) {
          controller.current = null;
          target.current = null;
          setFeedback((previous) =>
            previous.binding === binding ? { ...previous, pending: false } : previous,
          );
        }
      }
    },
    [binding, conversationId, generation, viewport],
  );

  useEffect(() => {
    // Copia a ref, não o valor: o incremento no cleanup invalida a leitura em
    // voo, seja qual for o contador então.
    const sequenceRef = sequence;
    pageRef.current = null;
    setPage(null);
    retryTarget.current = null;
    scroll.current = null;
    setFeedback({ binding, pending: false, denied: false, error: '' });
    return () => {
      sequenceRef.current++;
      controller.current?.abort();
      controller.current = null;
      target.current = null;
    };
  }, [binding]);

  useEffect(() => {
    if (!detail) return;
    const requested = target.current?.binding === binding ? target.current : null;
    const previous = pageRef.current;
    // A new authorized detail invalidates an in-flight historical snapshot too.
    if (requested) void read(requested.before, requested.trail, requested.intent, true);
    else if (previous) void read(previous.before, previous.trail, 'refresh', true);
    else
      setFeedback((current) =>
        current.binding === binding && current.denied
          ? { binding, pending: false, denied: false, error: '' }
          : current,
      );
  }, [detail, binding, read]);

  useLayoutEffect(() => {
    const plan = scroll.current,
      element = viewport.current;
    if (!plan || plan.binding !== binding || !element) return;
    scroll.current = null;
    if (plan.position === 'bottom') element.scrollTop = element.scrollHeight;
    else if (plan.position === 'top') element.scrollTop = 0;
    else if (plan.anchor) {
      const row = [...element.querySelectorAll<HTMLElement>('[data-message-id]')].find(
        (node) => node.dataset.messageId === plan.anchor!.id,
      );
      if (row)
        element.scrollTop +=
          row.getBoundingClientRect().top -
          element.getBoundingClientRect().top -
          plan.anchor.offset;
      else element.scrollTop = plan.anchor.top;
    }
  }, [page, binding, viewport]);

  const recent = () => {
    sequence.current++;
    controller.current?.abort();
    controller.current = null;
    target.current = null;
    retryTarget.current = null;
    scroll.current = { binding, position: 'bottom', anchor: null };
    pageRef.current = null;
    setPage(null);
    setFeedback({ binding, pending: false, denied: false, error: '' });
  };
  const nextCursor = visiblePage
    ? visiblePage.nextCursor
    : (detail?.messagePage?.nextCursor ?? null);
  return {
    messages: status.denied ? [] : (visiblePage?.messages ?? detail?.messages ?? []),
    historical: Boolean(visiblePage),
    pending: status.pending,
    denied: status.denied,
    error: status.error,
    hasOlder: nextCursor !== null,
    hasNewer: (visiblePage?.trail.length ?? 0) > 1,
    showNavigation: Boolean(visiblePage || nextCursor || status.error),
    older: () => {
      if (nextCursor) void read(nextCursor, [...(visiblePage?.trail ?? []), nextCursor], 'older');
    },
    newer: () => {
      if (!visiblePage || visiblePage.trail.length <= 1) return recent();
      const trail = visiblePage.trail.slice(0, -1);
      void read(trail.at(-1)!, trail, 'newer');
    },
    recent,
    retry:
      retryTarget.current?.binding === binding
        ? () => {
            const r = retryTarget.current;
            if (r) void read(r.before, r.trail, r.intent);
          }
        : null,
  };
}
