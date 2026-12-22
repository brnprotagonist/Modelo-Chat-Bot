import { useEffect, useState } from 'react';
import {
  disconnectWhatsappNumber,
  loadSetupProgress,
  WhatsAppDisconnectError,
  type SetupProgress,
} from '../api.js';
import { ConnectBeforeDialog } from '../connect-before.js';
import { panelHref } from '../panel-base.js';
import { MetaTasksNotice } from '../meta-tasks-notice.js';
import { useNow } from '../relative-time.js';
import { Badge, Button, ConfirmDialog, ErrorState, Icon, Section } from '../ui/index.js';
import {
  canSwapWhatsappNumber,
  connectActionLabel,
  connectionCheckLabel,
  connectionView,
  Feedback,
  ProfileTabSkeleton,
  swapNumberConfirmation,
  swapNumberKapsoError,
  whatsappNumberLabel,
  whatsappStates,
  useCompanyProfile,
  type WhatsAppSummary,
} from './shared.js';
import { WhatsAppLinkCard } from './whatsapp-link-card.js';

const connectionErrors: Record<string, string> = {
  subscription_required: 'Assine a Pulso na aba Assinatura para conectar o WhatsApp.',
  reserve_empty: 'Estamos preparando sua conexão, avisaremos em breve.',
  owner_required: 'Somente o proprietário pode conectar o WhatsApp.',
};

const trialEndedConnectionError =
  'Seu teste grátis acabou. A IA e a conexão ficam pausadas até a assinatura.';

type SetupBilling = SetupProgress & {
  billingEnabled: boolean;
  facts: SetupProgress['facts'] & { trial?: { exempt?: boolean } };
};

function connectionErrorMessage(code: string, setup: SetupBilling | null) {
  if (
    code === 'subscription_required' &&
    setup &&
    !setup.billingEnabled &&
    setup.selfService &&
    setup.facts.trial?.exempt !== true
  ) {
    return trialEndedConnectionError;
  }
  return connectionErrors[code];
}

export function WhatsAppTab({ whatsapp }: { whatsapp: WhatsAppSummary }) {
  const { profile, failed, retry } = useCompanyProfile();
  const now = useNow(30_000);
  const [before, setBefore] = useState(false);
  const [swap, setSwap] = useState(false);
  const [error, setError] = useState('');
  const [setupBilling, setSetupBilling] = useState<SetupBilling | null>(null);
  const [setupError, setSetupError] = useState('');
  const [setupAttempt, setSetupAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setSetupError('');
    loadSetupProgress()
      .then((progress) => {
        if (!active) return;
        if (!progress) {
          setSetupError('Não foi possível carregar o status do teste grátis.');
          return;
        }
        setSetupBilling(progress as SetupBilling);
      })
      .catch(() => {
        if (active) setSetupError('Não foi possível carregar o status do teste grátis.');
      });
    return () => {
      active = false;
    };
  }, [setupAttempt]);

  if (failed) {
    return (
      <ErrorState
        title="Não foi possível carregar o status do WhatsApp."
        description="Confira sua conexão e tente de novo."
        onRetry={retry}
      />
    );
  }
  if (!profile) return <ProfileTabSkeleton rows={3} />;

  function openBefore() {
    setError('');
    setBefore(true);
  }

  /**
   * A troca recarrega o painel: a aba e o rodapé leem o mesmo perfil, e só um
   * carregamento novo garante que os dois mostrem "Nenhum número conectado".
   * Uma falha da Kapso fica só na confirmação, com "Tentar de novo".
   */
  async function swapNumber() {
    try {
      await disconnectWhatsappNumber();
    } catch (cause) {
      const code = cause instanceof WhatsAppDisconnectError ? cause.code : 'failed';
      throw new Error(
        code === 'kapso_error'
          ? swapNumberKapsoError
          : code === 'owner_required'
            ? 'Somente o proprietário pode desconectar o número.'
            : 'Não foi possível desconectar o número. Tente de novo.',
        { cause },
      );
    }
    window.location.reload();
  }

  const view = connectionView(profile.whatsapp, whatsapp);
  const { label, tone, hint } = whatsappStates[view.state];
  const checked = connectionCheckLabel(view.checkedAt, now);
  const showProblem = view.state === 'attention' || view.state === 'disconnected';
  const canSwap = canSwapWhatsappNumber(profile, whatsapp);
  // Título do design: "WhatsApp conectado"; o selo continua com o estado curto.
  const headline = {
    connected: 'WhatsApp conectado',
    attention: 'WhatsApp com atenção',
    disconnected: 'WhatsApp desconectado',
    never: 'WhatsApp não conectado',
  }[view.state];
  const number = whatsappNumberLabel(view.state, profile.whatsapp.number);
  return (
    <>
      <Section title="Conexão do WhatsApp">
        <div className="status-big" data-state={view.state} data-tour="whatsapp-status">
          <span className="status-icon" data-tone={tone} aria-hidden="true">
            <Icon name="chat" />
          </span>
          <div className="whatsapp-status-copy">
            <strong>{headline}</strong>
            <span data-testid="whatsapp-checked-at">
              {number}
              {checked ? ` · ${checked}` : ''}
            </span>
          </div>
          <Badge tone={tone}>{label}</Badge>
        </div>
        {showProblem ? (
          <div
            className="whatsapp-connection-reason"
            data-testid="whatsapp-connection-reason"
            role="status"
          >
            <strong>{view.reason?.title ?? 'A conexão precisa de atenção.'}</strong>
            {view.reason?.step ? <span>{view.reason.step}</span> : null}
          </div>
        ) : null}
        {view.state === 'disconnected' ? <p className="profile-hint">{hint}</p> : null}
        {error ? <Feedback tone="error">{error}</Feedback> : null}
        {setupError ? (
          <Feedback tone="error">
            {setupError}{' '}
            <Button variant="ghost" size="sm" onClick={() => setSetupAttempt((n) => n + 1)}>
              Tentar de novo
            </Button>
          </Feedback>
        ) : null}
        <div className="profile-form-actions" data-tour="whatsapp-actions">
          {view.state === 'connected' && setupBilling?.facts.aiEnabled === false ? (
            <a className="ui-button" data-variant="primary" href={panelHref('/ligar-ia')}>
              Continuar: ligar a IA
            </a>
          ) : null}
          {profile.canEdit ? (
            <Button
              variant={view.state === 'connected' ? 'default' : 'primary'}
              onClick={openBefore}
            >
              {connectActionLabel(view.state)}
            </Button>
          ) : (
            <p className="profile-hint">Somente o proprietário pode reconectar o WhatsApp.</p>
          )}
          {canSwap ? <Button onClick={() => setSwap(true)}>Trocar número</Button> : null}
        </div>
        <p className="profile-hint whatsapp-card-tip" data-tour="whatsapp-tip">
          Responder clientes não tem custo na Meta. A Meta só cobra conversas que a empresa inicia,
          e a Pulso não inicia conversas.
        </p>
        {view.state === 'never' ? null : <MetaTasksNotice collapsed />}
        {before ? (
          <ConnectBeforeDialog
            onClose={() => setBefore(false)}
            onError={setError}
            describeError={(code) => connectionErrorMessage(code, setupBilling)}
          />
        ) : null}
        {swap ? (
          <ConfirmDialog
            title={swapNumberConfirmation.title}
            text={swapNumberConfirmation.text}
            confirmLabel={swapNumberConfirmation.confirmLabel}
            cancelLabel={swapNumberConfirmation.cancelLabel}
            tone="danger"
            onConfirm={swapNumber}
            onClose={() => setSwap(false)}
          />
        ) : null}
      </Section>
      {view.state === 'connected' && profile.whatsapp.number ? (
        <WhatsAppLinkCard number={profile.whatsapp.number} />
      ) : null}
    </>
  );
}
