import { SubscriptionPanel } from '../subscription-panel.js';
import { EmptyState } from '../ui/index.js';

/**
 * Aba Assinatura: o plano e o preço vêm só do backend. Quem não é proprietário
 * vê o caminho para falar com quem decide.
 */
export function AssinaturaTab(props: {
  isOwner: boolean;
  ownerName: string | null;
  ownerEmail: string;
  billingEnabled?: boolean;
}) {
  if (!props.isOwner) {
    return (
      <EmptyState
        title="Somente o proprietário gerencia a assinatura."
        description="Peça ao proprietário para mudar o plano ou a forma de pagamento."
        action={
          <a
            className="ui-button"
            data-variant="soft"
            href={`mailto:${props.ownerEmail}?subject=${encodeURIComponent('Assinatura da empresa no Pulso')}`}
          >
            Falar com o proprietário
          </a>
        }
      />
    );
  }
  return (
    <SubscriptionPanel
      billingEnabled={props.billingEnabled === true}
      defaultCustomer={{ name: props.ownerName ?? '', email: props.ownerEmail }}
    />
  );
}
