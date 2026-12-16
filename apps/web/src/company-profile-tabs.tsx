import { panelPathname } from './panel-base.js';
import './company-profile.css';

export { CompanyDataTab } from './profile/dados-tab.js';
export { IntegrationsTab } from './profile/integracoes-tab.js';
export {
  canSwapWhatsappNumber,
  connectActionLabel,
  connectionCheckLabel,
  connectionView,
  ProfileTabSkeleton,
  swapNumberConfirmation,
  swapNumberKapsoError,
  whatsappFooterStatus,
  whatsappNumberLabel,
  whatsappState,
  whatsappStates,
  type WhatsAppState,
  type WhatsAppSummary,
} from './profile/shared.js';
export { WhatsAppTab } from './profile/whatsapp-tab.js';

export const profileTabs = [
  { id: 'dados', label: 'Dados' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'integracoes', label: 'Integrações' },
  { id: 'produtos', label: 'Produtos e serviços' },
  { id: 'assistente', label: 'Meu Assistente' },
  { id: 'pagamento', label: 'Pagamento' },
  { id: 'equipe', label: 'Equipe' },
  { id: 'privacidade', label: 'Privacidade' },
  { id: 'assinatura', label: 'Assinatura' },
] as const;

export type ProfileTabId = (typeof profileTabs)[number]['id'];

export function tabFromLocation(): ProfileTabId {
  const fromHash = window.location.hash.slice(1).split('/')[1]?.split('?')[0];
  const fromQuery = new URLSearchParams(window.location.search).get('aba');
  const path = panelPathname();
  const value = fromHash || fromQuery || (path === '/conectar' ? 'whatsapp' : undefined);
  return profileTabs.find((tab) => tab.id === value)?.id ?? 'dados';
}
