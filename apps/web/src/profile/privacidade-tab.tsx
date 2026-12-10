import { Section } from '../ui/index.js';
import { type SettingsView } from './shared.js';

/** Aba Privacidade: a política de retenção que a API devolve, só leitura. */
export function PrivacidadeTab(props: { retention: SettingsView['retention'] }) {
  const { retention } = props;
  return (
    <Section title="Política de retenção">
      <dl className="retention-grid">
        <div>
          <dt>Mídia bruta</dt>
          <dd>
            {retention.rawMediaDaysAfterOpportunityClose} dias após o encerramento da negociação
          </dd>
        </div>
        <div>
          <dt>Mensagens e transcrições</dt>
          <dd>
            {retention.messagesDaysAfterOpportunityClose} dias após o encerramento da negociação
          </dd>
        </div>
        <div>
          <dt>Memória comercial estruturada</dt>
          <dd>
            {retention.commercialMemoryMonthsAfterLastActivity} meses desde a última atividade
          </dd>
        </div>
        <div>
          <dt>Logs técnicos comuns</dt>
          <dd>{retention.technicalLogsDays} dias</dd>
        </div>
        <div>
          <dt>Auditoria comercial crítica</dt>
          <dd>{retention.criticalAuditMonths} meses, salvo obrigação superior</dd>
        </div>
      </dl>
    </Section>
  );
}
