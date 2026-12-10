import './google-agenda-guidance.css';

const permissionsUrl = 'https://myaccount.google.com/permissions';

function CalendarIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M7 3v3M17 3v3M4 9h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z" />
    </svg>
  );
}

/** Estado da integração: ícone, conectado/desconectado e o que a IA faz. */
export function GoogleAgendaStatus({ connected }: { connected: boolean }) {
  return (
    <div className="google-agenda-status" data-testid="google-agenda-status">
      <span
        className="google-agenda-status-icon"
        data-tone={connected ? 'on' : 'off'}
        aria-hidden="true"
      >
        <CalendarIcon />
      </span>
      <div className="google-agenda-status-copy">
        <strong>{connected ? 'Conectado' : 'Desconectado'}</strong>
        <span>
          {connected
            ? 'A IA consulta horários livres e cria reservas na sua agenda principal; você recebe as notificações no celular pelo app do Google Agenda.'
            : 'A IA consulta horários livres e cria reservas na sua agenda principal. Conecte a agenda para começar.'}
        </span>
      </div>
    </div>
  );
}

/**
 * Aviso pré-conexão do Google Agenda (D10).
 *
 * Enquanto a verificação do Google não termina, a tela de consentimento mostra
 * "O Google não verificou este app". Sem explicação, a conexão parece quebrada
 * ou insegura. O aviso aparece antes do CTA e diz o caminho ("Avançado" →
 * "Acessar Pulso (não seguro)"). O OAuth não muda: nada aqui contorna o Google.
 */
export function GoogleAgendaGuidance() {
  return (
    <aside
      className="google-agenda-guidance"
      aria-labelledby="google-agenda-guidance-title"
      data-testid="google-agenda-guidance"
    >
      <h3 className="google-agenda-guidance-title" id="google-agenda-guidance-title">
        Antes de conectar
      </h3>
      <p>
        O Google vai mostrar <strong>“O Google não verificou este app”</strong>. Isso é esperado
        enquanto o acesso está em validação. Toque em <strong>Avançado</strong> e depois em{' '}
        <strong>Acessar Pulso (não seguro)</strong>.
      </p>
      <p>
        É seguro: o login é o oficial do Google e o Pulso só pede seu e-mail para identificar a
        conta, os eventos e os horários livres da agenda. Não pede acesso a e-mails, Drive ou
        contatos. Você pode revogar o acesso quando quiser em{' '}
        <a href={permissionsUrl} target="_blank" rel="noreferrer">
          myaccount.google.com/permissions
        </a>
        .
      </p>
      <p className="google-agenda-guidance-note">
        Para parar, use <strong>Desconectar</strong> nesta página. O acesso também pode ser revogado
        no Google pelo link acima.
      </p>
    </aside>
  );
}

/** O mesmo link de revogação, para o estado já conectado. */
export function GoogleAgendaRevokeHint() {
  return (
    <p className="google-agenda-revoke">
      Para revogar o acesso, acesse{' '}
      <a href={permissionsUrl} target="_blank" rel="noreferrer">
        myaccount.google.com/permissions
      </a>
      .
    </p>
  );
}
