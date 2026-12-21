import { useState } from 'react';
import { apiFetch } from './api.js';
import { Button, confirm } from './ui/index.js';
import './quote-send-resolution.css';

/** Desfecho que o dono escolheu para o envio incerto de um orçamento aprovado. */
export type QuoteSendOutcome = 'arrived' | 'resend';

/** Resultado da rota de resolução, já traduzido para a tela. */
export type QuoteSendResolutionResult =
  | { kind: 'sent' }
  | { kind: 'uncertain' }
  | { kind: 'conflict' }
  | { kind: 'forbidden' }
  | { kind: 'error' };

type Fetcher = (path: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status'>>;

/**
 * Chama `POST /api/quote-requests/:requestId/send-resolution` uma vez e
 * traduz o contrato do backend: 200 enviado, 502 reenvio incerto de novo,
 * 409 já resolvido por outro caminho, 403 sem permissão.
 */
export async function postQuoteSendResolution(
  quoteRequestId: string,
  outcome: QuoteSendOutcome,
  fetchFn: Fetcher = apiFetch,
): Promise<QuoteSendResolutionResult> {
  try {
    const response = await fetchFn(
      `/api/quote-requests/${encodeURIComponent(quoteRequestId)}/send-resolution`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ outcome }),
      },
    );
    if (response.ok) return { kind: 'sent' };
    if (response.status === 502) return { kind: 'uncertain' };
    if (response.status === 409) return { kind: 'conflict' };
    if (response.status === 403) return { kind: 'forbidden' };
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

/** Aviso de sucesso da resolução, conforme o desfecho escolhido. */
export function quoteSendResolutionSuccessText(outcome: QuoteSendOutcome): string {
  return outcome === 'arrived' ? 'Orçamento marcado como enviado.' : 'Orçamento reenviado.';
}

/**
 * As duas saídas do envio incerto de orçamento, iguais no cartão de
 * Pendências, na faixa da conversa e no card do CRM: o dono confirma que o
 * orçamento já chegou ou pede o reenvio do mesmo valor aprovado. Enquanto um
 * pedido está em andamento os dois botões ficam desabilitados, então o mesmo
 * orçamento nunca é reenviado duas vezes por clique duplo.
 */
export function QuoteSendUncertainActions({
  quoteRequestId,
  contactName,
  size = 'md',
  onResolved,
  onRetry,
}: {
  quoteRequestId: string;
  /** Nome de quem recebe, para o texto da confirmação de reenvio. */
  contactName?: string | null;
  size?: 'sm' | 'md';
  /**
   * A resolução saiu: a tela-mãe mostra o aviso e recarrega a lista ou a
   * conversa, tirando a pendência da frente.
   */
  onResolved?: (message: string) => void;
  /** A pendência já tinha sido resolvida (409): recarregar para sair da frente. */
  onRetry?: () => void;
}) {
  const [busy, setBusy] = useState<QuoteSendOutcome | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const client = contactName?.trim() ? contactName.trim() : 'o cliente';

  async function resolve(outcome: QuoteSendOutcome) {
    if (busy) return;
    if (outcome === 'resend') {
      const accepted = await confirm({
        title: 'Reenviar orçamento',
        text: `Reenviar o mesmo orçamento para ${client}? O valor e as condições não mudam.`,
        confirmLabel: 'Reenviar orçamento',
      });
      if (!accepted || busy) return;
    }
    setBusy(outcome);
    setError('');
    setNotice('');
    const result = await postQuoteSendResolution(quoteRequestId, outcome);
    setBusy(null);
    if (result.kind === 'sent') {
      const message = quoteSendResolutionSuccessText(outcome);
      // Quem recebe `onResolved` mostra o aviso na própria tela e recarrega a
      // lista; sem ele, o aviso fica aqui mesmo para não sumir com o cartão.
      if (!onResolved) setNotice(message);
      onResolved?.(message);
      return;
    }
    if (result.kind === 'conflict') {
      onRetry?.();
      return;
    }
    if (result.kind === 'uncertain') {
      setError('O reenvio também não foi confirmado. Confira no WhatsApp antes de tentar de novo.');
      return;
    }
    if (result.kind === 'forbidden') {
      setError('Seu acesso não permite resolver este orçamento.');
      return;
    }
    setError('Não foi possível concluir. Verifique sua conexão e tente de novo.');
  }

  const arrivedLabel = busy === 'arrived' ? 'Confirmando…' : 'Chegou para o cliente';
  const resendLabel = busy === 'resend' ? 'Reenviando…' : 'Não chegou, reenviar';

  return (
    <>
      {notice ? (
        <p className="quote-send-notice" role="status">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="quote-send-error" role="alert">
          {error}
        </p>
      ) : null}
      <div className="quote-send-actions">
        <Button
          variant="primary"
          size={size}
          aria-label={`Chegou para o cliente · ${client}`}
          disabled={busy !== null}
          onClick={() => void resolve('arrived')}
        >
          {arrivedLabel}
        </Button>
        <Button
          variant="soft"
          size={size}
          aria-label={`Não chegou, reenviar · ${client}`}
          disabled={busy !== null}
          onClick={() => void resolve('resend')}
        >
          {resendLabel}
        </Button>
      </div>
    </>
  );
}
