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
import { ErrorState, Page, Tabs } from './ui/index.js';

export { playbookSourceLabel } from './profile/shared.js';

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
  useEffect(() => {
    const sync = () => {
      if (window.location.hash.startsWith('#perfil/')) setTabState(tabFromLocation());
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

  const tabs = profileTabs.map((entry) => ({
    id: entry.id,
    label: entry.label,
    content:
      entry.id === 'dados' ? (
        <CompanyDataTab />
      ) : entry.id === 'whatsapp' ? (
        renderSettingsTab((view) => <WhatsAppTab whatsapp={view.whatsapp} />)
      ) : entry.id === 'integracoes' ? (
        <IntegrationsTab />
      ) : entry.id === 'produtos' ? (
        <ProdutosTab />
      ) : entry.id === 'assinatura' ? (
        props.isOwner ? (
          renderSettingsTab((view) => (
            <AssinaturaTab
              isOwner
              ownerName={props.ownerName}
              ownerEmail={props.ownerEmail}
              billingEnabled={view.billingEnabled === true}
            />
          ))
        ) : (
          <AssinaturaTab
            isOwner={false}
            ownerName={props.ownerName}
            ownerEmail={props.ownerEmail}
          />
        )
      ) : entry.id === 'assistente' ? (
        renderSettingsTab((view) => (
          <AssistenteTab
            tenantId={props.tenantId}
            canRequestPlaybookChange={view.canRequestPlaybookChange}
            feedback={feedback}
          />
        ))
      ) : entry.id === 'pagamento' ? (
        renderSettingsTab((view) => <PagamentoTab view={view} feedback={feedback} />)
      ) : entry.id === 'privacidade' ? (
        renderSettingsTab((view) => <PrivacidadeTab retention={view.retention} />)
      ) : (
        renderSettingsTab((view) => (
          <EquipeTab
            view={view}
            ownerEmail={props.ownerEmail}
            manualInviteUrl={manualInviteUrl}
            setManualInviteUrl={setManualInviteUrl}
            feedback={feedback}
          />
        ))
      ),
  }));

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

        <Tabs
          key={tab}
          label="Abas do Perfil da empresa"
          initial={tab}
          tabs={tabs}
          onChange={(id) => setTab(id as ProfileTabId)}
        />
      </Page>
    </section>
  );
}
