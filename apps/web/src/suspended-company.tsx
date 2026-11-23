import { Badge, Page } from './ui/index.js';
import './setup-assistant.css';

/**
 * Empresa suspensa (#401): a mesma mensagem de antes, agora com os
 * componentes do design system em vez de JSX solto na rota.
 */
export function SuspendedCompanyPage({ companyName }: { companyName: string }) {
  return (
    <main className="suspended-page">
      <div className="suspended-card suspended-shell">
        <span className="brand-wordmark" role="img" aria-label="Pulso" />
        <Badge tone="danger">Empresa suspensa</Badge>
        <Page
          title="Acesso operacional temporariamente suspenso"
          description={`O painel de ${companyName} está em modo suspenso. Mensagens recebidas continuam registradas, mas o bot e as ações comerciais ficam parados até a reativação pela Pulso.`}
        />
      </div>
    </main>
  );
}
