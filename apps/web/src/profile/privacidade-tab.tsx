import './privacidade.css';
import { Section } from '../ui/index.js';
import { type SettingsView } from './shared.js';

/**
 * Aba Privacidade: a política de retenção que a API devolve, só leitura.
 * A copy de retenção e de auditoria é a aprovada no contrato de privacidade;
 * o desenho segue o Perfil de 10/12 (título, explicação e blocos de leitura).
 */
export function PrivacidadeTab(props: { retention: SettingsView['retention'] }) {
  const { retention } = props;
  return (
    <div className="privacidade-tab">
      <Section title="Privacidade">
        <p className="privacidade-intro">
          Os dados das conversas são da sua empresa. Seguimos a LGPD.
        </p>
        <span className="eyebrow privacidade-policy">Política de retenção</span>
        <div className="data-rows retention-grid">
          <div className="data-row">
            <div>
              <strong>Mídia bruta</strong>
              <br />
              <span>Após o encerramento da negociação</span>
            </div>
            <span className="right">{retention.rawMediaDaysAfterOpportunityClose} dias</span>
          </div>
          <div className="data-row">
            <div>
              <strong>Mensagens e transcrições</strong>
              <br />
              <span>Após o encerramento da negociação</span>
            </div>
            <span className="right">{retention.messagesDaysAfterOpportunityClose} dias</span>
          </div>
          <div className="data-row">
            <div>
              <strong>Memória comercial estruturada</strong>
              <br />
              <span>Desde a última atividade</span>
            </div>
            <span className="right">{retention.commercialMemoryMonthsAfterLastActivity} meses</span>
          </div>
          <div className="data-row">
            <div>
              <strong>Logs técnicos comuns</strong>
            </div>
            <span className="right">{retention.technicalLogsDays} dias</span>
          </div>
          <div className="data-row">
            <div>
              <strong>Auditoria comercial crítica</strong>
            </div>
            <span className="right">{retention.criticalAuditMonths} meses</span>
          </div>
        </div>
      </Section>
    </div>
  );
}
