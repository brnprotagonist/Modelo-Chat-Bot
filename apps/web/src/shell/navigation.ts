/**
 * Navegação do painel da empresa (issue #383).
 *
 * O menu lateral e a barra inferior compartilham esta lista. O item
 * `Atendimento` cobre Conversas e Pendências: as duas abas internas continuam
 * na página, porque são o mesmo setor comercial.
 */
export type PanelPage = 'hoje' | 'conversas' | 'pendencias' | 'perfil' | 'assistente' | 'crm';

export type PanelNavItem = {
  page: PanelPage;
  label: string;
  /** Nome curto da barra inferior, quando o rótulo completo não cabe. */
  short?: string;
};

export const PANEL_NAV_ITEMS: readonly PanelNavItem[] = [
  { page: 'hoje', label: 'Hoje' },
  { page: 'conversas', label: 'Atendimento' },
  { page: 'crm', label: 'CRM' },
  { page: 'assistente', label: 'Meu Assistente', short: 'Assistente' },
  { page: 'perfil', label: 'Perfil da empresa' },
];

/** Sub-itens do Atendimento no menu lateral, na ordem do design. */
export const ATTENDANCE_SUBITEMS: readonly PanelNavItem[] = [
  { page: 'conversas', label: 'Conversas' },
  { page: 'pendencias', label: 'Pendências' },
];

/** Itens que a barra inferior do celular mostra direto; o resto vai em "Mais". */
export const MOBILE_BAR_PAGES: readonly PanelPage[] = ['hoje', 'conversas', 'crm', 'assistente'];

export type MenuState = 'expanded' | 'collapsed';
export const MENU_STORAGE_KEY = 'pulso.painel.menu';

export function navItemsFor(crmEnabled: boolean): PanelNavItem[] {
  return PANEL_NAV_ITEMS.filter((item) => item.page !== 'crm' || crmEnabled);
}

/**
 * `Pendências` é uma aba interna do Atendimento: o menu continua marcando
 * `Atendimento` como área atual nas duas abas.
 */
export function isPageActive(current: PanelPage, candidate: PanelPage): boolean {
  if (candidate === 'conversas') return current === 'conversas' || current === 'pendencias';
  return current === candidate;
}

/** Lê o estado recolhido do navegador; qualquer falha mantém o menu aberto. */
export function readMenuState(): MenuState {
  if (typeof window === 'undefined') return 'expanded';
  try {
    return window.localStorage.getItem(MENU_STORAGE_KEY) === 'collapsed' ? 'collapsed' : 'expanded';
  } catch {
    return 'expanded';
  }
}

export function saveMenuState(state: MenuState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(MENU_STORAGE_KEY, state);
  } catch {
    // Navegador sem armazenamento (modo privado restrito): o menu só não lembra.
  }
}
