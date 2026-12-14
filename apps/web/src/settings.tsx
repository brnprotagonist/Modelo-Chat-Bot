import { type ReactNode, useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import {
  CompanyDataTab,
  IntegrationsTab,
  type ProfileTabId,
  ProfileTabSkeleton,
  profileTabs,
  tabFromLocation,
  WhatsAppTab,
} from './company-profile-tabs.js';
import { usePanelResource } from './panel-resource.js';
import { AssistenteTab } from './profile/assistente-tab.js';
import { AssinaturaTab } from './profile/assinatura-tab.js';
import { EquipeTab } from './profile/equipe-tab.js';
import { PagamentoTab } from './profile/pagamento-tab.js';
import { PrivacidadeTab } from './profile/privacidade-tab.js';
import { ProdutosTab } from './profile/produtos-tab.js';
import { type ProfileFeedback, type SettingsView } from './profile/shared.js';
import { ErrorState, Icon, Page, type IconName } from './ui/index.js';

export { playbookSourceLabel } from './profile/shared.js';

const tabIcons: Record<ProfileTabId, IconName> = {
  dados: 'building',
  whatsapp: 'chat',
  integracoes: 'sliders',
  produtos: 'tag',
  assistente: 'sparkles',
  pagamento: 'briefcase',
  equipe: 'person',
  privacidade: 'shield',
  assinatura: 'check',
};

/** Resumo da seção na lista do celular: só fato que a API já devolve. */
function tabSummary(id: ProfileTabId, settings: SettingsView | null) {
  const summary: Record<ProfileTabId, string> = {
    dados: 'Nome, endereço e horário',
    whatsapp: settings
      ? settings.whatsapp.connected
        ? 'Conectado'
        : 'Não conectado'
      : 'Canal da empresa',
    integracoes: 'Google Agenda',
    produtos: 'Serviços e preços da IA',
    assistente: 'IA e versão publicada',
    pagamento: 'Chaves e comprovantes',
    equipe: settings ? `${settings.team.length} pessoas` : 'Quem acessa o painel',
    privacidade: 'Dados e LGPD',
    assinatura: 'Plano mensal',
  };
  return summary[id];
}

function Chevron() {
  return (
    <svg
      className="perfil-section-chevron"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

async function loadSettings(signal?: AbortSignal): Promise<SettingsView> {
  const response = await apiFetch('/api/settings', signal ? { signal } : {});
  if (!response.ok) throw new Error('settings_failed');
  return response.json() as Promise<SettingsView>;
}

export function SettingsPage(props: {
  tenantId: string;
  isOwner: boolean;
  ownerName: string | null;
  ownerEmail: string;
}) {
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [manualInviteUrl, setManualInviteUrl] = useState('');
  const [tab, setTabState] = useState<ProfileTabId>(tabFromLocation);
  // No celular o Perfil abre na lista de seções; escolher uma abre o painel.
  const [mobileOpen, setMobileOpen] = useState(
    () => tabFromLocation() !== 'dados' || window.location.hash.includes('/perfil/'),
  );
  useEffect(() => {
    const sync = () => {
      if (window.location.hash.startsWith('#perfil/')) {
        setTabState(tabFromLocation());
        setMobileOpen(true);
      }
    };
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const setTab = (next: ProfileTabId) => {
    // Um erro de carregamento precisa sobreviver à troca de aba, senão a aba
    // nova mostra esqueleto para sempre. Erros de ação somem porque há dados.
    if (settings) {
      setError('');
      setNotice('');
    }
    setTabState(next);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}#perfil/${next}`,
    );
    // O tour segue a aba aberta; sem isto ele só saberia da troca no recarregar.
    window.dispatchEvent(new Event('hashchange'));
  };
  const selectTab = (next: ProfileTabId) => {
    setTab(next);
    setMobileOpen(true);
  };
  const closePanel = () => {
    setMobileOpen(false);
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${window.location.search}#perfil`,
    );
    window.dispatchEvent(new Event('hashchange'));
  };

  const settingsResource = usePanelResource<SettingsView>({
    key: () => `settings:${props.tenantId}`,
    load: (signal) => loadSettings(signal),
    classifyError: () => ({ message: 'Não foi possível carregar as configurações.' }),
    onData: setSettings,
    onError: (message) => setError(message ?? ''),
  });

  const feedback: ProfileFeedback = {
    setError,
    setNotice,
    reload: settingsResource.reload,
  };

  function renderSettingsTab(content: (view: SettingsView) => ReactNode) {
    if (!settings) {
      return error ? (
        <ErrorState
          title="Não foi possível carregar o perfil da empresa."
          description="Confira sua conexão e tente de novo."
          onRetry={() => void settingsResource.reload()}
        />
      ) : (
        <ProfileTabSkeleton rows={5} />
      );
    }
    return content(settings);
  }

  const contents: Record<ProfileTabId, ReactNode> = {
    dados: <CompanyDataTab />,
    whatsapp: renderSettingsTab((view) => <WhatsAppTab whatsapp={view.whatsapp} />),
    integracoes: <IntegrationsTab />,
    produtos: <ProdutosTab />,
    assinatura: props.isOwner ? (
      renderSettingsTab((view) => (
        <AssinaturaTab
          isOwner
          ownerName={props.ownerName}
          ownerEmail={props.ownerEmail}
          billingEnabled={view.billingEnabled === true}
        />
      ))
    ) : (
      <AssinaturaTab isOwner={false} ownerName={props.ownerName} ownerEmail={props.ownerEmail} />
    ),
    assistente: renderSettingsTab((view) => (
      <AssistenteTab
        tenantId={props.tenantId}
        canRequestPlaybookChange={view.canRequestPlaybookChange}
        feedback={feedback}
      />
    )),
    pagamento: renderSettingsTab((view) => <PagamentoTab view={view} feedback={feedback} />),
    privacidade: renderSettingsTab((view) => <PrivacidadeTab retention={view.retention} />),
    equipe: renderSettingsTab((view) => (
      <EquipeTab
        view={view}
        ownerEmail={props.ownerEmail}
        manualInviteUrl={manualInviteUrl}
        setManualInviteUrl={setManualInviteUrl}
        feedback={feedback}
      />
    )),
  };

  return (
    <section className="profile-page" aria-label="Perfil da empresa">
      <Page
        title="Perfil da empresa"
        description="Dados, canais e permissões da empresa em um só lugar."
      >
        {error && settings ? (
          <p className="profile-feedback" data-tone="error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="profile-feedback" data-tone="success" role="status">
            {notice}
          </p>
        ) : null}

        <div className="perfil" data-mobile-open={mobileOpen}>
          <div
            className="ui-underline-tabs perfil-tabs"
            role="tablist"
            aria-label="Seções do perfil"
          >
            {profileTabs.map((entry) => (
              <button
                key={entry.id}
                className="ui-underline-tab"
                type="button"
                role="tab"
                id={`tab-${entry.id}`}
                aria-controls="perfil-panel"
                aria-selected={tab === entry.id}
                tabIndex={tab === entry.id ? 0 : -1}
                onClick={() => selectTab(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>

          <ul className="perfil-sectionlist">
            {profileTabs.map((entry) => (
              <li key={entry.id}>
                <button
                  className="perfil-section-row"
                  type="button"
                  role="tab"
                  id={`section-tab-${entry.id}`}
                  aria-label={entry.label}
                  aria-controls="perfil-panel"
                  aria-selected={tab === entry.id}
                  tabIndex={tab === entry.id ? 0 : -1}
                  onClick={() => selectTab(entry.id)}
                >
                  <span className="perfil-section-leading">
                    <Icon name={tabIcons[entry.id]} />
                  </span>
                  <span className="perfil-section-main">
                    <span className="perfil-section-title">{entry.label}</span>
                    <span className="perfil-section-description">
                      {tabSummary(entry.id, settings)}
                    </span>
                  </span>
                  <Chevron />
                </button>
              </li>
            ))}
          </ul>

          <div
            className="perfil-panel"
            id="perfil-panel"
            role="tabpanel"
            aria-labelledby={`tab-${tab}`}
          >
            <button
              className="ui-button perfil-back"
              data-variant="ghost"
              type="button"
              onClick={closePanel}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M19 12H5M11 6l-6 6 6 6" />
              </svg>{' '}
              Perfil da empresa
            </button>
            <h2 className="sr-only">
              {profileTabs.find((entry) => entry.id === tab)?.label ?? 'Dados'}
            </h2>
            <div className="perfil-body">{contents[tab]}</div>
          </div>
        </div>
      </Page>
    </section>
  );
}
