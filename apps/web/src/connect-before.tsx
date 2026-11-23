import { useState, type ReactNode } from 'react';
import { requestWhatsAppConnection } from './api.js';
import { Button, SidePanel } from './ui/index.js';
import './connect-before.css';

export const connectBeforeTitle = 'Antes de conectar';
export const connectBeforeLead = 'Confira estes três pontos antes de ir para a Meta.';

const genericConnectError = 'Não foi possível abrir a conexão. Tente novamente.';

/** Ícones de traço da própria tela: nada de imagem nova nem dependência. */
function CheckIcon({ name }: { name: 'phone' | 'person' | 'portfolio' }) {
  return (
    <svg
      className="connect-before-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === 'phone' ? (
        <>
          <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
          <path d="M10.5 18.5h3" />
        </>
      ) : null}
      {name === 'person' ? (
        <>
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5 20a7 7 0 0 1 14 0" />
        </>
      ) : null}
      {name === 'portfolio' ? (
        <>
          <rect x="3" y="7.5" width="18" height="13" rx="2.5" />
          <path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3 12.5h18" />
        </>
      ) : null}
    </svg>
  );
}

const checks: Array<{ icon: 'phone' | 'person' | 'portfolio'; text: ReactNode }> = [
  {
    icon: 'phone',
    text: 'O número está no WhatsApp Business atualizado no celular.',
  },
  {
    icon: 'person',
    text: 'Entre com o Facebook de quem administra a empresa.',
  },
  {
    icon: 'portfolio',
    text: (
      <>
        Já tem um portfólio empresarial na Meta? <strong>Selecione-o. Não crie outro.</strong>
      </>
    ),
  },
];

export type ConnectBeforeProps = {
  /** Voltar, `Esc` ou clique fora: quem abriu decide o que acontece. */
  onClose: () => void;
  /** O pedido falhou: a mensagem já vem no vocabulário do painel. */
  onError: (message: string) => void;
  describeError?: (code: string) => string | null | undefined;
};

/** As três conferências, para quem quiser só o conteúdo (testes e reuso). */
export function ConnectBeforeChecks() {
  return (
    <>
      <p className="connect-before-lead">{connectBeforeLead}</p>
      <ul className="connect-before-checks">
        {checks.map((check) => (
          <li key={check.icon}>
            <span className="connect-before-icon-frame">
              <CheckIcon name={check.icon} />
            </span>
            <span>{check.text}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Conferências antes do Embedded Signup da Meta, no painel lateral do design
 * system (#401): título, lista com respiro e a ação principal fixa no rodapé.
 * A tela não abre nada sozinha: só "Conectar agora" pede o link à API e sai
 * para a Kapso.
 */
export function ConnectBeforeDialog({ onClose, onError, describeError }: ConnectBeforeProps) {
  const [connecting, setConnecting] = useState(false);

  async function connect() {
    setConnecting(true);
    const result = await requestWhatsAppConnection().catch(() => ({ error: 'network' }));
    if ('url' in result) {
      window.location.assign(result.url);
      return;
    }
    setConnecting(false);
    onError(describeError?.(result.error) ?? genericConnectError);
    onClose();
  }

  return (
    <SidePanel
      title={connectBeforeTitle}
      onClose={onClose}
      footer={
        <>
          <Button variant="primary" disabled={connecting} onClick={() => void connect()}>
            {connecting ? 'Abrindo…' : 'Conectar agora'}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Voltar
          </Button>
        </>
      }
    >
      <ConnectBeforeChecks />
    </SidePanel>
  );
}
