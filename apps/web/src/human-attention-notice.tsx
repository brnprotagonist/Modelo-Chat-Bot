import { useCallback, useEffect, useState } from 'react';
import { apiFetch, getSessionGeneration } from './api.js';
import { notifyConversationChanged, onConversationChanged } from './conversation-events.js';
import { formatElapsedMinutes } from './duration.js';
import { pendencyReasonLabel } from './pendency-labels.js';
import { Button } from './ui/button.js';
import { Popup } from './ui/popup.js';
import './human-attention-notice.css';

/** Pendência que pede uma pessoa no assunto em espera (a IA segue o resto). */
type WaitingItem = {
  id: string;
  kind: 'HUMAN_REQUEST' | 'CRITICAL_BLOCK';
  conversationId: string | null;
  reasonCode: string | null;
  openedAt: string;
  contact: { name: string | null; whatsappUserId: string } | null;
};

const REFRESH_MS = 60_000;
const knowledgeReasons = new Set(['KNOWLEDGE_GAP', 'KNOWLEDGE_CONFLICT']);

function silencesAi(item: WaitingItem): item is WaitingItem & { conversationId: string } {
  if (!item.conversationId) return false;
  return item.kind === 'HUMAN_REQUEST' || knowledgeReasons.has(item.reasonCode ?? '');
}

function waitingName(item: WaitingItem): string {
  return item.contact?.name?.trim() || item.contact?.whatsappUserId || 'Um cliente';
}

function waitingFor(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return 'agora';
  return `há ${formatElapsedMinutes(minutes)}`;
}

function seenKey(tenantId: string) {
  return `pulso:cliente-esperando:${tenantId}`;
}

function readSeen(tenantId: string): Set<string> {
  try {
    const raw = sessionStorage.getItem(seenKey(tenantId));
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

/**
 * Aviso de cliente esperando: uma pessoa precisa responder ao assunto que ficou
 * com o dono. A IA continua atendendo o resto da conversa; o aviso destaca o
 * que depende de gente. O pop-up abre a cada acesso ao painel e sempre que
 * surgir uma conversa nova.
 */
export function HumanAttentionNotice({
  tenantId,
  onOpenConversation,
  pendingBlocker,
}: {
  tenantId: string;
  onOpenConversation: (conversationId: string) => void;
  /** Pendência real que trava a devolução para a IA naquela conversa. */
  pendingBlocker?: (conversationId: string) => string | null;
}) {
  const [items, setItems] = useState<Array<WaitingItem & { conversationId: string }>>([]);
  const [popupOpen, setPopupOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(
    async (signal?: AbortSignal) => {
      const generation = getSessionGeneration();
      const response = await apiFetch('/api/action-center', signal ? { signal } : {});
      if (!response.ok) return;
      const body = (await response.json()) as { humanAttention: { items: WaitingItem[] } };
      if (signal?.aborted || generation !== getSessionGeneration()) return;
      const waiting = body.humanAttention.items.filter(silencesAi);
      setItems(waiting);
      const seen = readSeen(tenantId);
      if (waiting.some((item) => !seen.has(item.id))) setPopupOpen(true);
    },
    [tenantId],
  );

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      if (document.visibilityState !== 'visible') return;
      void load(controller.signal).catch(() => undefined);
    };
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    // Uma ação na tela Conversas muda quem está esperando: recarrega na hora.
    const stopListening = onConversationChanged(() => refresh());
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      stopListening();
    };
  }, [load]);

  function closePopup() {
    try {
      const seen = readSeen(tenantId);
      for (const item of items) seen.add(item.id);
      sessionStorage.setItem(seenKey(tenantId), JSON.stringify([...seen]));
    } catch {
      // Sem armazenamento da sessão, o aviso só volta a abrir no próximo acesso.
    }
    setPopupOpen(false);
  }

  function open(conversationId: string) {
    closePopup();
    onOpenConversation(conversationId);
  }

  async function returnToAi(conversationId: string) {
    setBusyId(conversationId);
    setError('');
    try {
      const response = await apiFetch(`/api/conversations/${conversationId}/return-to-ai`, {
        method: 'POST',
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        // O backend recusa a devolução porque ainda há orçamento ou pagamento
        // aberto. O texto nomeia a pendência desta conversa; sem ela mapeada,
        // fala de "uma pendência aberta" em vez de afirmar as duas.
        if (body?.error === 'conversation_pending_action') {
          const blocker = pendingBlocker?.(conversationId);
          setError(
            blocker
              ? `Antes de devolver para a IA, resolva ${blocker} desta conversa.`
              : 'Esta conversa ainda tem uma pendência aberta. Resolva-a antes de devolver para a IA.',
          );
          return;
        }
        setError(body?.message ?? 'Não foi possível devolver a conversa para a IA. Tente de novo.');
        return;
      }
      notifyConversationChanged(conversationId);
    } catch {
      setError('Não foi possível devolver a conversa para a IA. Tente de novo.');
    } finally {
      setBusyId(null);
    }
  }

  if (items.length === 0) return null;
  const first = items[0]!;
  const headline =
    items.length === 1
      ? `${waitingName(first)} está esperando você. A equipe foi avisada.`
      : `${items.length} clientes estão esperando você. A equipe foi avisada.`;

  return (
    <>
      <div
        className="subscription-alert danger human-attention-banner"
        role="alert"
        data-testid="human-attention-banner"
      >
        <span>{headline}</span>
        <button type="button" onClick={() => setPopupOpen(true)}>
          {items.length === 1 ? 'Atender agora' : 'Ver clientes'}
        </button>
      </div>
      <Popup
        open={popupOpen}
        onClose={closePopup}
        icon="alert"
        title={items.length === 1 ? 'Cliente esperando você' : 'Clientes esperando você'}
        description="A IA avisou o cliente que a equipe vai atender. O assunto fica com você; a IA continua o resto do atendimento."
        className="human-attention-popup"
        footer={
          <Button variant="ghost" onClick={closePopup}>
            Ver depois
          </Button>
        }
      >
        <ul className="human-attention-list" data-testid="human-attention-list">
          {items.map((item) => (
            <li key={item.id} className="human-attention-item">
              <div className="human-attention-who">
                <strong>{waitingName(item)}</strong>
                <span>Esperando {waitingFor(item.openedAt)}</span>
                {item.reasonCode ? (
                  <span data-testid="human-attention-reason">
                    {pendencyReasonLabel(item.reasonCode)}
                  </span>
                ) : null}
              </div>
              <div className="human-attention-actions">
                <Button variant="primary" onClick={() => open(item.conversationId)}>
                  Abrir conversa
                </Button>
                <Button
                  variant="soft"
                  disabled={busyId !== null}
                  onClick={() => void returnToAi(item.conversationId)}
                >
                  {busyId === item.conversationId ? 'Devolvendo…' : 'Devolver para a IA'}
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {error ? (
          <p className="human-attention-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="human-attention-hint">
          Você também pode responder pelo WhatsApp Business. A IA volta sozinha 15 minutos depois da
          sua última resposta.
        </p>
      </Popup>
    </>
  );
}
