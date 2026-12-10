import './assinatura.css';
import { SubscriptionPanel } from '../subscription-panel.js';
import { Icon } from '../ui/index.js';

/**
 * Aba Assinatura: o plano e o preço vêm só do backend. Quem não é proprietário
 * vê o caminho para falar com quem decide, no mesmo desenho da aba.
 */
export function AssinaturaTab(props: {
  isOwner: boolean;
  ownerName: string | null;
  ownerEmail: string;
  billingEnabled?: boolean;
}) {
  if (!props.isOwner) {
    return (
      <div className="assinatura-tab">
        <header className="assinatura-head">
          <div>
            <h2>Assinatura</h2>
            <p>Pagamento mensal por Pix.</p>
          </div>
        </header>
        <div className="assinatura-status" data-tone="off">
          <span className="assinatura-status-icon" aria-hidden="true">
            <Icon name="shield" />
          </span>
          <div>
            <strong>Somente o proprietário gerencia a assinatura.</strong>
            <span>Peça ao proprietário para mudar o plano ou a forma de pagamento.</span>
          </div>
        </div>
        <div className="assinatura-actions">
          <a
            className="ui-button"
            data-variant="soft"
            href={`mailto:${props.ownerEmail}?subject=${encodeURIComponent('Assinatura da empresa no Pulso')}`}
          >
            Falar com o proprietário
          </a>
        </div>
      </div>
    );
  }
  return (
    <SubscriptionPanel
      billingEnabled={props.billingEnabled === true}
      defaultCustomer={{ name: props.ownerName ?? '', email: props.ownerEmail }}
    />
  );
}
