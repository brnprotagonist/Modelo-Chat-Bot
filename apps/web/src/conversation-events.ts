/** Aviso de que uma ação mudou o estado de uma conversa (#A4). */
export const conversationChangedEvent = 'pulso:conversa-alterada';

export type ConversationChangedDetail = { conversationId: string };

/**
 * Anuncia a mudança para a tela Conversas e para o aviso de cliente esperando,
 * que recarregam a lista e o detalhe direto da API.
 */
export function notifyConversationChanged(conversationId: string) {
  window.dispatchEvent(
    new CustomEvent<ConversationChangedDetail>(conversationChangedEvent, {
      detail: { conversationId },
    }),
  );
}

/** Escuta a mudança e devolve a função que desfaz a escuta. */
export function onConversationChanged(listener: (conversationId: string) => void) {
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<ConversationChangedDetail>).detail;
    if (detail?.conversationId) listener(detail.conversationId);
  };
  window.addEventListener(conversationChangedEvent, handler);
  return () => window.removeEventListener(conversationChangedEvent, handler);
}
