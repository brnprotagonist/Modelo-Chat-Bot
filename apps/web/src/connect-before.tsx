import { useState, type ReactNode } from 'react';
import { requestWhatsAppConnection } from './api.js';
import { Button, Icon, Popup, type IconName } from './ui/index.js';
import './connect-before.css';

export const connectBeforeTitle = 'Antes de conectar';
export const connectBeforeLead = 'Confira estes três pontos antes de ir para a Meta.';

const genericConnectError = 'Não foi possível abrir a conexão. Tente novamente.';

const checks: Array<{ icon: IconName; text: ReactNode }> = [
  {
    icon: 'phone',
    text: 'O número está no WhatsApp Business atualizado no celular.',
  },
  {
    icon: 'person',
    text: 'Entre com o Facebook de quem administra a empresa.',
  },
  {
    icon: 'briefcase',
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
              <Icon name={check.icon} className="connect-before-icon" />
            </span>
            <span>{check.text}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * Conferências antes do Embedded Signup da Meta, no pop-up do design
 * system: título, lista com respiro e a ação principal fixa no rodapé.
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
    <Popup
      title={connectBeforeTitle}
      icon="chat"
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
    </Popup>
  );
}
