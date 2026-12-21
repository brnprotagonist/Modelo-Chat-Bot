import { useId, useRef, useState, type FormEvent } from 'react';
import { QuoteSendUncertainActions } from './quote-send-resolution.js';
import { Button } from './ui/index.js';
import './crm-contact.css';

export type QuoteScopeItem = { key: string; value: string };

/** Recorte da conversa que a Solicitação de Orçamento guardou quando foi aberta. */
export type CrmQuoteScope = {
  facts?: QuoteScopeItem[];
  updates?: QuoteScopeItem[];
};

export type CrmQuote = {
  id: string;
  contactId: string;
  conversationId: string;
  scope: CrmQuoteScope;
};

const SERVICE_KEYS = new Set([
  'item',
  'servico',
  'serviço',
  'service',
  'produto',
  'product',
  'interesse',
  'tipo_de_servico',
  'tipo_de_serviço',
]);

/**
 * Serviço pedido, vindo da conversa: o fato de interesse principal e os demais
 * fatos que ajudam a pessoa a decidir o valor. A interface só apresenta o
 * contexto; ela nunca calcula preço.
 */
export function quoteRequestedService(scope: CrmQuoteScope | undefined): {
  service: string | null;
  details: QuoteScopeItem[];
} {
  const facts = (scope?.facts ?? []).filter((item) => item.value.trim());
  const updates = (scope?.updates ?? []).filter((item) => item.value.trim());
  const serviceFact = [...facts, ...updates].find((item) =>
    SERVICE_KEYS.has(item.key.trim().toLowerCase()),
  );
  const service = serviceFact?.value.trim() ?? facts[0]?.value.trim() ?? null;
  const details = facts.filter((item) => item !== serviceFact).slice(0, 3);
  return { service, details };
}

/**
 * Converte o valor digitado em centavos. Aceita `2000`, `2.000`, `2.000,00`
 * e `0,00`; devolve `null` quando o valor não é positivo.
 */
export function parseAmountCents(raw: string): number | null {
  const cleaned = raw.replace(/[^\d,.-]/g, '').trim();
  if (!cleaned) return null;
  const normalized = cleaned.includes(',')
    ? cleaned.replace(/\./g, '').replace(',', '.')
    : /^\d{1,3}(\.\d{3})+$/.test(cleaned)
      ? cleaned.replace(/\./g, '')
      : cleaned;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value <= 0) return null;
  const cents = Math.round(value * 100);
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

/** Texto do erro de envio; no envio incerto, aponta para as duas saídas do dono. */
export function sendError(cause: unknown): string {
  const status = (cause as { status?: number })?.status;
  if (status === 403) return 'Seu acesso não permite enviar este orçamento.';
  if (status === 409) return 'Este orçamento mudou ou já foi enviado. Atualizando o card.';
  if (status === 502)
    return 'O envio ficou incerto: o orçamento pode ter sido enviado. Confira no WhatsApp se o orçamento chegou para o cliente e use "Chegou para o cliente" ou "Não chegou, reenviar" abaixo.';
  if (status === 503) return 'O envio de WhatsApp está indisponível agora.';
  return 'Não foi possível enviar o orçamento. Tente novamente.';
}

/**
 * Ação humana do card em *Aguardando orçamento*. O backend continua sendo a
 * autoridade: a rota confere a permissão, grava a auditoria com o autor,
 * envia uma vez só e move o contato para *Orçamento enviado*.
 */
export function CrmQuoteCard({
  quote,
  disabled,
  contactName,
  onResolved,
  onSend,
}: {
  quote: CrmQuote;
  disabled?: boolean;
  /** Nome de quem recebe o orçamento, para a confirmação do reenvio. */
  contactName?: string | null;
  /** O envio incerto foi resolvido pelo card; a tela-mãe pode recarregar. */
  onResolved?: () => void;
  onSend: (quote: CrmQuote, amountCents: number) => Promise<void>;
}) {
  const [amount, setAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const submitting = useRef(false);
  const inputId = useId();
  const { service, details } = quoteRequestedService(quote.scope);
  const amountCents = parseAmountCents(amount);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current) return;
    if (amountCents === null) {
      setError('Informe um valor maior que zero.');
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await onSend(quote, amountCents);
      setAmount('');
    } catch (cause) {
      setError(sendError(cause));
      // 502: o mesmo valor aprovado já saiu (ou não) uma vez; reaprovar é
      // recusado. As saídas são confirmar a chegada ou reenviar, abaixo.
      if ((cause as { status?: number })?.status === 502) setUncertain(true);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="crm-quote-card" onSubmit={submit} aria-label="Orçamento aguardando valor">
      <p className="crm-quote-heading">
        <span className="crm-quote-dot" aria-hidden="true" />
        Aguardando orçamento
      </p>
      <p className="crm-quote-said">
        <span className="crm-quote-said-label">O cliente pediu</span>
        {service ?? 'Serviço pedido na conversa'}
      </p>
      {details.length > 0 && (
        <ul className="crm-quote-scope">
          {details.map((item) => (
            <li key={item.key}>
              <span>{item.key}</span> {item.value}
            </li>
          ))}
        </ul>
      )}
      <div className="crm-quote-amount">
        <label className="crm-quote-label" htmlFor={inputId}>
          Valor (R$)
        </label>
        <span className="crm-quote-affix">
          <span aria-hidden="true">R$</span>
          <input
            id={inputId}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0,00"
            value={amount}
            disabled={disabled || busy || uncertain}
            aria-invalid={amount.length > 0 && amountCents === null}
            onChange={(event) => setAmount(event.target.value)}
          />
        </span>
      </div>
      {error && (
        <p className="crm-quote-error" role="alert">
          {error}
        </p>
      )}
      {uncertain ? (
        <QuoteSendUncertainActions
          quoteRequestId={quote.id}
          contactName={contactName}
          size="sm"
          onResolved={onResolved ? () => onResolved() : undefined}
          onRetry={onResolved ? () => onResolved() : undefined}
        />
      ) : (
        <Button
          type="submit"
          className="crm-quote-submit"
          variant="primary"
          size="sm"
          disabled={disabled || busy || amountCents === null}
        >
          {busy ? 'Enviando...' : 'Enviar orçamento'}
        </Button>
      )}
    </form>
  );
}
