/**
 * Ramo do negócio para os exemplos da configuradora.
 *
 * O exemplo é só texto de apoio para o dono: nunca entra no Playbook sem ele
 * salvar. O ramo sai do resumo do negócio (ou do nome da empresa), para que uma
 * loja de roupa veja exemplo de loja de roupa e não de tapeçaria.
 */
export type ExampleKey =
  | 'business'
  | 'objective'
  | 'pricing'
  | 'customerData'
  | 'handoff'
  | 'discount'
  | 'installments'
  | 'deposit';

type Segment = {
  id: string;
  match: RegExp;
  examples: Record<ExampleKey, string>;
};

const commonPolicies = {
  discount: 'Exemplo: não dou desconto.',
  installments: 'Exemplo: não parcelo.',
  deposit: 'Exemplo: não peço sinal.',
};

export const generalExamples: Record<ExampleKey, string> = {
  business:
    'Somos uma empresa de [ramo] em [cidade]: vendemos [produtos ou serviços] para [quem costuma comprar].',
  objective:
    'Entender o que a pessoa procura, tirar as dúvidas e encaminhar o pedido sem prometer preço fechado.',
  pricing: 'Exemplo: cada pedido é orçado conforme o que o cliente precisa; não temos preço fixo.',
  customerData: 'Nome e o que a pessoa procura.',
  handoff:
    'Exemplo: chamar uma pessoa quando o cliente pedir desconto, prazo fechado ou garantia; o assistente não promete data de entrega.',
  ...commonPolicies,
};

const segments: Segment[] = [
  {
    id: 'moda',
    match:
      /(?<!\p{L})(roupas?|moda|boutique|vestu[aá]rio|cal[cç]ados?|sapatos?|t[eê]nis|lingerie|bolsas?|acess[oó]rios|bijuterias?|confec[cç][aã]o)(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma loja de roupas femininas em Campinas: vendemos peças casuais e de festa para mulheres de 25 a 50 anos.',
      objective:
        'Ajudar a cliente a achar a peça certa, informar tamanhos e cores disponíveis e fechar o pedido.',
      pricing: 'Exemplo: cada peça tem o preço da etiqueta; não fazemos preço por encomenda.',
      customerData: 'Nome, peça de interesse, tamanho e cor.',
      handoff:
        'Exemplo: chamar uma pessoa para troca, devolução ou peça fora do estoque; o assistente não promete reserva.',
      ...commonPolicies,
    },
  },
  {
    id: 'beleza',
    match:
      /(?<!\p{L})(sal[aã]o|cabelo|cabeleireir[oa]|barbearia|barbeiro|est[eé]tica|manicure|unhas?|depila[cç][aã]o|maquiagem|sobrancelhas?|c[ií]lios|spa)(?!\p{L})/iu,
    examples: {
      business:
        'Somos um salão de beleza em Recife: fazemos corte, coloração e escova para mulheres do bairro.',
      objective: 'Entender o serviço que a cliente quer, mostrar os horários livres e agendar.',
      pricing: 'Exemplo: o preço depende do comprimento do cabelo; avaliamos no salão.',
      customerData: 'Nome, serviço desejado e melhor dia e horário.',
      handoff:
        'Exemplo: chamar uma pessoa para pedido de desconto ou reclamação; o assistente não promete resultado de química.',
      ...commonPolicies,
    },
  },
  {
    id: 'saude',
    match:
      /(?<!\p{L})(cl[ií]nica|consult[oó]rio|odonto\p{L}*|dentista|fisioterapi\p{L}*|psic[oó]log\p{L}*|nutricionista|m[eé]dic[oa]s?|terapia|exames?|sa[uú]de)(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma clínica odontológica em Curitiba: fazemos limpeza, clareamento e implante para adultos.',
      objective: 'Entender o que o paciente precisa e marcar a avaliação, sem dar diagnóstico.',
      pricing: 'Exemplo: o tratamento é orçado na avaliação; a consulta tem valor de tabela.',
      customerData: 'Nome, telefone e o que o paciente sente ou procura.',
      handoff:
        'Exemplo: chamar uma pessoa em caso de dor forte ou urgência; o assistente não dá diagnóstico.',
      ...commonPolicies,
    },
  },
  {
    id: 'alimentacao',
    match:
      /(?<!\p{L})(restaurante|lanchonete|pizzaria|hamburgueria|marmitas?|padaria|confeitaria|bolos?|doces?|salgados?|delivery|card[aá]pio|comida|caf[eé]teria|a[cç]a[ií])(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma pizzaria em Belo Horizonte: entregamos pizzas e esfirras no bairro, de terça a domingo.',
      objective: 'Anotar o pedido completo, confirmar o endereço e informar o tempo de entrega.',
      pricing: 'Exemplo: os preços são os do cardápio; a taxa de entrega depende do bairro.',
      customerData: 'Nome, endereço com referência e forma de pagamento.',
      handoff:
        'Exemplo: chamar uma pessoa para reclamação de pedido ou encomenda grande; o assistente não promete horário exato.',
      ...commonPolicies,
    },
  },
  {
    id: 'educacao',
    match:
      /(?<!\p{L})(cursos?|escola|aulas?|treinamentos?|professor[a]?|mentoria|idiomas?|ingl[eê]s|refor[cç]o escolar|capacita[cç][aã]o)(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma escola de inglês em Porto Alegre: damos aulas em grupo e particulares para adultos.',
      objective: 'Entender o nível e o objetivo do aluno e marcar uma aula experimental.',
      pricing: 'Exemplo: a mensalidade depende da turma; informamos depois do teste de nível.',
      customerData: 'Nome, nível de inglês e horários livres.',
      handoff:
        'Exemplo: chamar uma pessoa para matrícula de empresa ou bolsa; o assistente não promete certificado.',
      ...commonPolicies,
    },
  },
  {
    id: 'tecnologia',
    match:
      /(?<!\p{L})(software|desenvolv\p{L}*|programa[cç][aã]o|programador\p{L}*|aplicativos?|apps?|sites?|sistemas?|tecnologia|automa[cç][aã]o|web|saas|startup)(?!\p{L})/iu,
    examples: {
      business:
        'Desenvolvo sites e sistemas sob medida para pequenas empresas, do projeto à publicação.',
      objective: 'Entender o projeto do cliente, o prazo desejado e marcar uma conversa de escopo.',
      pricing: 'Exemplo: cada projeto é orçado depois de entender o escopo; não temos preço fixo.',
      customerData: 'Nome, empresa e uma descrição curta do projeto.',
      handoff:
        'Exemplo: chamar uma pessoa para fechar escopo, prazo ou contrato; o assistente não promete data de entrega.',
      ...commonPolicies,
    },
  },
  {
    id: 'reforma',
    match:
      /(?<!\p{L})(reformas?|obras?|tape[cç]aria|marcenaria|m[oó]veis|m[oó]vel|pintura|el[eé]trica|encanamento|constru[cç][aã]o|gesso|serralheria|vidra[cç]aria|instala[cç][aã]o)(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma tapeçaria em São Paulo: reformamos sofás, poltronas e cadeiras para famílias e escritórios.',
      objective:
        'Entender o que a pessoa precisa, explicar como funciona a visita e agendar o orçamento.',
      pricing: 'Exemplo: cada móvel é orçado na visita; não trabalhamos com preço fixo.',
      customerData: 'Nome, tipo de serviço e bairro, para verificar a visita.',
      handoff:
        'Exemplo: chamar uma pessoa quando o cliente pedir desconto ou prazo fechado; o assistente não promete data de entrega.',
      ...commonPolicies,
    },
  },
  {
    id: 'imoveis',
    match:
      /(?<!\p{L})(imobili[aá]ria|im[oó]veis|im[oó]vel|aluguel|corretor\p{L}*|apartamentos?|lotes?)(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma imobiliária em Florianópolis: alugamos e vendemos apartamentos e casas na região.',
      objective: 'Entender o imóvel que a pessoa procura e agendar a visita.',
      pricing: 'Exemplo: o valor é o do anúncio de cada imóvel; não negociamos pelo WhatsApp.',
      customerData: 'Nome, bairro de interesse, número de quartos e faixa de valor.',
      handoff:
        'Exemplo: chamar o corretor para proposta ou documentação; o assistente não promete aprovação de cadastro.',
      ...commonPolicies,
    },
  },
  {
    id: 'automotivo',
    match:
      /(?<!\p{L})(oficina|mec[aâ]nica|autope[cç]as|carros?|motos?|ve[ií]culos?|funilaria|lava[- ]?jato|pneus?)(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma oficina mecânica em Goiânia: fazemos revisão, freio e suspensão de carros.',
      objective: 'Entender o problema do carro e agendar a avaliação na oficina.',
      pricing: 'Exemplo: o serviço é orçado depois da avaliação do carro.',
      customerData: 'Nome, modelo e ano do carro e o que está acontecendo.',
      handoff:
        'Exemplo: chamar uma pessoa para aprovar orçamento ou garantia; o assistente não promete prazo de conserto.',
      ...commonPolicies,
    },
  },
  {
    id: 'pet',
    match:
      /(?<!\p{L})(pet|petshop|veterin[aá]ri\p{L}*|banho e tosa|cachorros?|gatos?|ra[cç][aã]o)(?!\p{L})/iu,
    examples: {
      business:
        'Somos um pet shop em Campinas: fazemos banho e tosa e vendemos ração e acessórios.',
      objective: 'Entender o que o tutor precisa e agendar o banho e tosa.',
      pricing: 'Exemplo: o banho depende do porte e do pelo do animal.',
      customerData: 'Nome do tutor, nome, raça e porte do animal.',
      handoff:
        'Exemplo: chamar uma pessoa quando o animal estiver doente; o assistente não dá orientação veterinária.',
      ...commonPolicies,
    },
  },
  {
    id: 'eventos',
    match:
      /(?<!\p{L})(eventos?|festas?|buffet|casamentos?|fotograf\p{L}*|decora[cç][aã]o|cerimonial|aniversários?)(?!\p{L})/iu,
    examples: {
      business:
        'Somos um buffet em Salvador: fazemos festas de aniversário e casamento para até 200 pessoas.',
      objective: 'Entender a data, o tipo de festa e o número de convidados e marcar uma visita.',
      pricing: 'Exemplo: o pacote é orçado pelo número de convidados e pela data.',
      customerData: 'Nome, data do evento, tipo de festa e número de convidados.',
      handoff:
        'Exemplo: chamar uma pessoa para fechar contrato ou reservar data; o assistente não confirma data livre.',
      ...commonPolicies,
    },
  },
  {
    id: 'loja',
    match: /(?<!\p{L})(loja|varejo|e-?commerce|produtos?|revenda|distribuidora|atacado)(?!\p{L})/iu,
    examples: {
      business:
        'Somos uma loja em Fortaleza: vendemos utilidades para casa na loja física e com entrega na cidade.',
      objective:
        'Ajudar o cliente a achar o produto, informar a disponibilidade e fechar o pedido.',
      pricing: 'Exemplo: cada produto tem preço fixo; a entrega é calculada pelo bairro.',
      customerData: 'Nome, produto de interesse e bairro para a entrega.',
      handoff:
        'Exemplo: chamar uma pessoa para troca ou pedido grande; o assistente não promete estoque reservado.',
      ...commonPolicies,
    },
  },
];

/** Classifica o ramo pelo texto do negócio. Sem pista, devolve `null` (exemplos gerais). */
export function classifyBusinessSegment(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  return segments.find((segment) => segment.match.test(value))?.id ?? null;
}

/** Exemplo do ramo para a pergunta; cai no exemplo geral quando o ramo é desconhecido. */
export function segmentExample(key: ExampleKey, text: string): string {
  const id = classifyBusinessSegment(text);
  const segment = segments.find((item) => item.id === id);
  return segment?.examples[key] ?? generalExamples[key];
}
