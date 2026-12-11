/**
 * Dados de exemplo da demonstração de 60 s (#/demo).
 *
 * Tudo aqui é inventado e só existe no navegador: nenhuma empresa, contato,
 * valor ou mensagem sai do banco nem chega à API. A empresa fictícia existe
 * para a demonstração nunca misturar dados de um tenant real.
 */

export type DemoStage =
  | 'Em atendimento'
  | 'Aguardando orçamento'
  | 'Orçamento enviado'
  | 'Aguardando pagamento'
  | 'Comprovante enviado'
  | 'Comprou';

export const DEMO_COMPANY = {
  name: 'Aurora Treinamentos',
  owner: 'Camila',
  ownerInitials: 'CD',
  ownerRole: 'Proprietária',
} as const;

export const DEMO_CONTACT = {
  id: 'marcos',
  name: 'Marcos Andrade',
  company: 'Construtora Andrade',
  phone: '(13) 99110-2480',
  request: 'Somos 40 no total, divididos em 2 canteiros aqui em Santos. Queria começar em janeiro.',
  interest: 'PGR para 40 funcionários · 2 canteiros',
} as const;

export const DEMO_OTHER_CONTACT = {
  id: 'rafael',
  name: 'Rafael Lima',
  company: 'Colégio São Bento',
  phone: '(13) 98842-7130',
  question: 'O certificado da NR-35 sai no mesmo dia do treinamento?',
} as const;

export const DEMO_QUOTE = {
  amount: '4.800,00',
  note: 'Inclui visita técnica nos 2 canteiros.',
  pix: '4.560,00',
  pixMessage:
    'Ótimo, Marcos! No Pix fica R$ 4.560,00, com 5% de desconto. A chave é o CNPJ da Aurora Treinamentos. Quando pagar, me manda o comprovante.',
} as const;

export type DemoMessage = {
  from: 'cliente' | 'ia';
  time: string;
  text: string;
  file?: string;
};

/** Conversa do Marcos: aparece na demonstração antes e depois do orçamento. */
export function demoThread(quoteSent: boolean): DemoMessage[] {
  const base: DemoMessage[] = [
    { from: 'cliente', time: '09:41', text: DEMO_CONTACT.request },
    {
      from: 'ia',
      time: '09:42',
      text: 'Claro! Vou confirmar o valor do PGR para 40 funcionários e já te respondo por aqui.',
    },
  ];
  if (!quoteSent) return base;
  return [
    ...base,
    {
      from: 'ia',
      time: '09:47',
      text: 'Orçamento do PGR: R$ 4.800,00, incluindo visita técnica nos 2 canteiros. Quer seguir?',
    },
    { from: 'cliente', time: '09:52', text: 'Fechado! Pode mandar o Pix.' },
    { from: 'ia', time: '09:53', text: DEMO_QUOTE.pixMessage },
  ];
}

export type DemoStep = {
  duration: number;
  caption: string;
  screen: 'hoje' | 'crm';
};

/**
 * Os mesmos dez passos e a mesma duração do design de 10/12/2026
 * (`DEMO` em docs/design/claude-design-20261210/app.js).
 */
export const DEMO_STEPS: readonly DemoStep[] = [
  {
    duration: 6500,
    screen: 'hoje',
    caption: 'Hoje a IA já atendeu 4 conversas sozinha. 2 clientes esperam você.',
  },
  {
    duration: 5000,
    screen: 'hoje',
    caption: 'O Marcos pediu um orçamento de PGR. Você responde aqui mesmo, sem abrir o WhatsApp.',
  },
  {
    duration: 7000,
    screen: 'hoje',
    caption: 'Você digita o valor. A IA envia o orçamento ao cliente.',
  },
  {
    duration: 6000,
    screen: 'crm',
    caption: 'No CRM, a IA move o card sozinha: Orçamento enviado.',
  },
  {
    duration: 6000,
    screen: 'crm',
    caption: 'O Marcos aceitou. A IA manda o Pix e move o card de novo.',
  },
  {
    duration: 6000,
    screen: 'crm',
    caption: 'Chegou o comprovante. Só você confirma o pagamento.',
  },
  {
    duration: 5000,
    screen: 'crm',
    caption: 'Confirmar pagamento é o único caminho para Comprou.',
  },
  {
    duration: 6500,
    screen: 'crm',
    caption: 'Venda confirmada. O card vai para Comprou.',
  },
  {
    duration: 7000,
    screen: 'hoje',
    caption: 'No Hoje, a venda já entrou nas métricas.',
  },
  {
    duration: 0,
    screen: 'hoje',
    caption: 'Pronto: do pedido de orçamento à venda confirmada, sem sair do painel.',
  },
] as const;

export const DEMO_STAGE_COLUMNS: readonly DemoStage[] = [
  'Em atendimento',
  'Aguardando orçamento',
  'Orçamento enviado',
  'Aguardando pagamento',
  'Comprovante enviado',
  'Comprou',
] as const;

export const DEMO_STAGE_TONE: Record<DemoStage, string> = {
  'Em atendimento': 'atendimento',
  'Aguardando orçamento': 'aguard-orcamento',
  'Orçamento enviado': 'orcamento-enviado',
  'Aguardando pagamento': 'aguard-pagamento',
  'Comprovante enviado': 'comprovante',
  Comprou: 'comprou',
};
