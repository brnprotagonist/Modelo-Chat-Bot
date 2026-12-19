import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetchMock = vi.hoisted(() => vi.fn());
vi.mock('../src/api.js', () => ({ apiFetch: apiFetchMock }));

import {
  CREATE_TENANT_NETWORK_ERROR,
  CREATE_TENANT_SERVER_ERROR,
  CriarEmpresaModal,
  CriarEmpresaModalContent,
  buildCreateTenantBody,
  createTenantSuccessView,
  submitCreateTenant,
  validateCompanyName,
  validateCreateTenant,
  validateOwnerStep,
  type CriarEmpresaModalContentProps,
  type CriarEmpresaValues,
} from '../src/platform-empresa-criar';
import type { PlatformTenantCreated } from '../src/platform-types';

const values: CriarEmpresaValues = {
  name: 'Clínica Aurora',
  segment: 'Estética',
  billingChoice: 'trial',
  ownerName: 'Maria Teste',
  ownerEmail: 'maria@clinica.example.com',
  ownerWhatsapp: '(11) 99000-0000',
};

const createdByEmail: PlatformTenantCreated = {
  tenant: {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'clinica-aurora',
    name: 'Clínica Aurora',
    operationalStatus: 'ACTIVE',
  },
  ownerInvite: {
    id: '22222222-2222-4222-8222-222222222222',
    tenantId: '11111111-1111-4111-8111-111111111111',
    email: 'maria@clinica.example.com',
    inviteeName: 'Maria Teste',
    role: 'OWNER',
    permissions: [],
    status: 'PENDING',
    deliveryStatus: 'PENDING',
    expiresAt: '2026-12-24T12:00:00.000Z',
  },
  delivery: { mode: 'email' },
};

const manualUrl = 'https://pulso.example.com/convite/token-de-teste';
const createdByManualLink: PlatformTenantCreated = {
  ...createdByEmail,
  delivery: { mode: 'manual', url: manualUrl },
};

describe('buildCreateTenantBody', () => {
  it('inclui segmento, WhatsApp e a cobrança escolhida, já aparados', () => {
    const body = buildCreateTenantBody({
      name: '  Clínica Aurora  ',
      segment: ' Estética ',
      billingChoice: 'exempt',
      ownerName: '\tMaria Teste ',
      ownerEmail: ' maria@clinica.example.com\n',
      ownerWhatsapp: ' (11) 90000-0000 ',
    });
    expect(body).toEqual({
      name: 'Clínica Aurora',
      ownerName: 'Maria Teste',
      ownerEmail: 'maria@clinica.example.com',
      segment: 'Estética',
      ownerWhatsapp: '(11) 90000-0000',
      billingChoice: 'exempt',
    });
    expect(Object.keys(body)).toEqual([
      'name',
      'ownerName',
      'ownerEmail',
      'segment',
      'ownerWhatsapp',
      'billingChoice',
    ]);
  });

  it('segmento e WhatsApp vazios viram null, e a cobrança escolhida vai como está', () => {
    const body = buildCreateTenantBody({
      ...values,
      segment: '   ',
      ownerWhatsapp: '',
      billingChoice: 'normal',
    });
    expect(body.segment).toBeNull();
    expect(body.ownerWhatsapp).toBeNull();
    expect(body.billingChoice).toBe('normal');
  });

  it('ignora qualquer campo a mais que venha junto dos valores', () => {
    const body = buildCreateTenantBody({
      ...values,
      whatsapp: '(11) 90000-0000',
    } as CriarEmpresaValues);
    expect(body).not.toHaveProperty('whatsapp');
    expect(Object.keys(body)).toHaveLength(6);
  });
});

describe('validação dos passos (regras do servidor)', () => {
  it('passo 1: nome vazio, com 1 caractere ou longo demais não avança', () => {
    const message = 'Dê um nome para a empresa.';
    expect(validateCompanyName('')).toBe(message);
    expect(validateCompanyName('   ')).toBe(message);
    expect(validateCompanyName('A')).toBe(message);
    expect(validateCompanyName('x'.repeat(161))).toBe(message);
    expect(validateCompanyName('Ab')).toBeUndefined();
    expect(validateCompanyName('x'.repeat(160))).toBeUndefined();
    expect(validateCompanyName(' Clínica Aurora ')).toBeUndefined();
  });

  it('passo 2: nome do proprietário segue o mesmo mínimo e máximo', () => {
    const message = 'Informe o nome do proprietário.';
    const step = (ownerName: string) =>
      validateOwnerStep({ ownerName, ownerEmail: values.ownerEmail, ownerWhatsapp: '' });
    expect(step('').ownerName).toBe(message);
    expect(step('M').ownerName).toBe(message);
    expect(step('x'.repeat(161)).ownerName).toBe(message);
    expect(step('Maria Teste')).toEqual({});
  });

  it('passo 2: e-mail inválido ou longo demais é conferido', () => {
    const message = 'Confira o e-mail do proprietário.';
    const step = (ownerEmail: string) =>
      validateOwnerStep({ ownerName: 'Maria Teste', ownerEmail, ownerWhatsapp: '' });
    for (const ownerEmail of ['', 'sem-arroba', 'maria@clinica', 'maria @clinica.com']) {
      expect(step(ownerEmail).ownerEmail).toBe(message);
    }
    const longEmail = `${'a'.repeat(310)}@example.com`; // 322 caracteres
    expect(longEmail.length).toBeGreaterThan(320);
    expect(step(longEmail).ownerEmail).toBe(message);
    expect(step(values.ownerEmail)).toEqual({});
  });

  it('passo 2: WhatsApp obviamente inválido é conferido, e os plausíveis passam', () => {
    const message = 'Confira o WhatsApp do proprietário.';
    const step = (ownerWhatsapp: string) =>
      validateOwnerStep({ ownerName: 'Maria Teste', ownerEmail: values.ownerEmail, ownerWhatsapp });
    for (const ownerWhatsapp of [
      '123',
      '(11) 80000-0000',
      '(00) 90000-0000',
      '+01234567890',
      'sem números',
    ]) {
      expect(step(ownerWhatsapp).ownerWhatsapp, ownerWhatsapp).toBe(message);
    }
    for (const ownerWhatsapp of [
      '',
      '   ',
      '(11) 90000-0000',
      '5511900000000',
      '+55 11 90000-0000',
      '(11) 3400-0000',
      '+14155552671',
    ]) {
      expect(step(ownerWhatsapp).ownerWhatsapp, ownerWhatsapp).toBeUndefined();
    }
  });

  it('todos os campos juntos devolvem o erro de cada um', () => {
    expect(
      validateCreateTenant({
        name: '',
        segment: '',
        billingChoice: 'trial',
        ownerName: '',
        ownerEmail: 'x',
        ownerWhatsapp: '123',
      }),
    ).toEqual({
      name: 'Dê um nome para a empresa.',
      ownerName: 'Informe o nome do proprietário.',
      ownerEmail: 'Confira o e-mail do proprietário.',
      ownerWhatsapp: 'Confira o WhatsApp do proprietário.',
    });
    expect(validateCreateTenant(values)).toEqual({});
  });
});

describe('submitCreateTenant (mesma rota, corpo com os campos novos)', () => {
  beforeEach(() => {
    apiFetchMock.mockReset();
  });

  it('posta para /api/platform/tenants com segmento, WhatsApp e billingChoice do formulário', async () => {
    apiFetchMock.mockResolvedValue({ ok: true, json: async () => createdByEmail });
    await expect(
      submitCreateTenant({
        name: ' Clínica Aurora ',
        segment: ' Estética ',
        billingChoice: 'exempt',
        ownerName: ' Maria Teste',
        ownerEmail: 'maria@clinica.example.com ',
        ownerWhatsapp: '(11) 90000-0000',
      }),
    ).resolves.toEqual({ ok: true, created: createdByEmail });

    expect(apiFetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = apiFetchMock.mock.calls[0] as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ];
    expect(path).toBe('/api/platform/tenants');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({
      name: 'Clínica Aurora',
      ownerName: 'Maria Teste',
      ownerEmail: 'maria@clinica.example.com',
      segment: 'Estética',
      ownerWhatsapp: '(11) 90000-0000',
      billingChoice: 'exempt',
    });
    expect(Object.keys(JSON.parse(init.body) as object)).toEqual([
      'name',
      'ownerName',
      'ownerEmail',
      'segment',
      'ownerWhatsapp',
      'billingChoice',
    ]);
  });

  it('o 400 do servidor vira a mensagem de conferir o WhatsApp do proprietário', async () => {
    apiFetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: 'invalid_platform_tenant' }),
    });
    await expect(submitCreateTenant(values)).resolves.toEqual({
      ok: false,
      error: 'Confira o WhatsApp do proprietário.',
    });
  });

  it('resposta fora de 2xx mostra o erro atual do servidor', async () => {
    apiFetchMock.mockResolvedValue({ ok: false, json: async () => ({ error: 'invalid' }) });
    await expect(submitCreateTenant(values)).resolves.toEqual({
      ok: false,
      error: CREATE_TENANT_SERVER_ERROR,
    });
    expect(CREATE_TENANT_SERVER_ERROR).toBe('Não foi possível criar a empresa.');
  });

  it('falha de rede mostra o erro de conexão do legado', async () => {
    apiFetchMock.mockRejectedValue(new Error('sem rede'));
    await expect(submitCreateTenant(values)).resolves.toEqual({
      ok: false,
      error: CREATE_TENANT_NETWORK_ERROR,
    });
    expect(CREATE_TENANT_NETWORK_ERROR).toBe(
      'Não foi possível criar a empresa. Verifique sua conexão e tente novamente.',
    );
  });
});

describe('createTenantSuccessView', () => {
  it('entrega por e-mail: texto do legado, sem link para copiar', () => {
    expect(createTenantSuccessView({ mode: 'email' })).toEqual({
      title: 'Empresa criada',
      text: 'Empresa criada e convite do proprietário enviado.',
      manualUrl: null,
    });
  });

  it('entrega manual: texto do legado e a URL que o servidor devolveu', () => {
    expect(createTenantSuccessView({ mode: 'manual', url: manualUrl })).toEqual({
      title: 'Empresa criada',
      text: 'Empresa criada. Copie o link abaixo e envie ao proprietário.',
      manualUrl,
    });
  });
});

function contentTree(overrides: Partial<CriarEmpresaModalContentProps> = {}) {
  return CriarEmpresaModalContent({
    step: 1,
    values,
    onChange: vi.fn(),
    onContinue: vi.fn(),
    onBack: vi.fn(),
    onSubmit: vi.fn(),
    onCopy: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  });
}

function contentMarkup(overrides: Partial<CriarEmpresaModalContentProps> = {}) {
  return renderToStaticMarkup(contentTree(overrides));
}

/** Botões da árvore já renderizada, com o texto visível e o clique. */
function collectButtons(node: ReactNode): { text: string; onClick: () => void }[] {
  if (!isValidElement(node)) return [];
  const element = node as ReactElement<Record<string, unknown>>;
  const children = (element.props as { children?: ReactNode }).children;
  const list = Array.isArray(children) ? children : [children];
  const own =
    element.type === 'button' && typeof element.props.onClick === 'function'
      ? [
          {
            text: list.filter((child) => typeof child === 'string').join(''),
            onClick: element.props.onClick as () => void,
          },
        ]
      : [];
  return [...own, ...list.flatMap((child) => collectButtons(child))];
}

describe('CriarEmpresaModalContent passo 1', () => {
  it('mostra título, subtítulo do passo, barra com um passo e o nome da empresa', () => {
    const html = contentMarkup();
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-label="Fechar"');
    expect(html).toContain('>Criar empresa</h2>');
    expect(html).toContain('Passo 1 de 2 · A empresa');
    expect(html.match(/data-on=""/g)).toHaveLength(1);
    expect(html).toContain('>Nome da empresa</label>');
    expect(html).toContain('placeholder="Ex.: Clínica Aurora"');
    expect(html).toContain('name="name"');
    expect(html).toContain('maxLength="160"');
  });

  it('mostra Segmento opcional e os três cartões de cobrança, com o teste pré-selecionado', () => {
    const html = contentMarkup();
    expect(html).toContain('>Segmento<');
    expect(html).toContain('(opcional)');
    expect(html).toContain('placeholder="Ex.: Estética, treinamentos, loja"');
    expect(html).toContain('name="segment"');
    expect(html).toContain('maxLength="60"');
    expect(html).toContain('>Cobrança</span>');
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('>Teste de 7 dias</strong>');
    expect(html).toContain('>Depois, cobrança normal</span>');
    expect(html).toContain('>Cobrança normal</strong>');
    expect(html).toContain('>Começa a pagar já</span>');
    expect(html).toContain('>Isenta</strong>');
    expect(html).toContain('>Não paga a Pulso</span>');
    expect(html).toContain('name="billingChoice"');
    expect(html).toContain('value="trial"');
    expect(html).toMatch(/checked="" value="trial"/);
    expect(html).not.toMatch(/checked="" value="exempt"/);
  });

  it('escolher um cartão chama onBillingChoiceChange com o valor do cartão', () => {
    const onBillingChoiceChange = vi.fn();
    const tree = contentTree({ onBillingChoiceChange });
    const radios: { value: string; onChange: () => void }[] = [];
    const walk = (node: ReactNode): void => {
      if (!isValidElement(node)) return;
      const element = node as ReactElement<Record<string, unknown>>;
      if (element.type === 'input' && element.props.name === 'billingChoice') {
        radios.push({
          value: String(element.props.value),
          onChange: element.props.onChange as () => void,
        });
      }
      const children = (element.props as { children?: ReactNode }).children;
      (Array.isArray(children) ? children : [children]).forEach(walk);
    };
    walk(tree);
    expect(radios.map((radio) => radio.value)).toEqual(['trial', 'normal', 'exempt']);
    radios[2].onChange();
    expect(onBillingChoiceChange).toHaveBeenCalledWith('exempt');
  });

  it('nome já existente mostra o aviso não bloqueante, sem nome nada aparece', () => {
    const warning = 'Já existe uma empresa com esse nome. Confira antes de criar outra.';
    const html = contentMarkup({ existingNames: ['clínica aurora'] });
    expect(html).toContain(warning);
    expect(html).toContain('pa-create-dup-warn');

    const emptyHtml = contentMarkup({
      existingNames: ['Clínica Aurora'],
      values: { ...values, name: '' },
    });
    expect(emptyHtml).not.toContain(warning);
  });

  it('mostra o erro do nome quando ele vem marcado', () => {
    const html = contentMarkup({ errors: { name: 'Dê um nome para a empresa.' } });
    expect(html).toContain('Dê um nome para a empresa.');
    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-invalid="true"');
  });

  it('Cancelar fecha e Continuar avança, ligados às props', () => {
    const onClose = vi.fn();
    const onContinue = vi.fn();
    const buttons = collectButtons(contentTree({ onClose, onContinue }));
    expect(buttons.map((button) => button.text)).toEqual(['', 'Cancelar', 'Continuar']);

    buttons[1].onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
    buttons[2].onClick();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});

describe('CriarEmpresaModalContent passo 2', () => {
  it('mostra o passo do proprietário, o lead e a grade com e-mail e WhatsApp opcional', () => {
    const html = contentMarkup({ step: 2 });
    expect(html).toContain('Passo 2 de 2 · O proprietário');
    expect(html.match(/data-on=""/g)).toHaveLength(2);
    expect(html).toContain('Quem vai cuidar do painel. Ele recebe um convite para criar a senha.');
    expect(html).toContain('>Nome do proprietário</label>');
    expect(html).toContain('name="ownerName"');
    expect(html).toContain('maxLength="160"');
    expect(html).toContain('class="pa-grid2"');
    expect(html).toContain('>E-mail</label>');
    expect(html).toContain('name="ownerEmail"');
    expect(html).toContain('type="email"');
    expect(html).toContain('placeholder="nome@empresa.com"');
    expect(html).toContain('maxLength="320"');
    expect(html).toContain('>WhatsApp<');
    expect(html).toContain('(opcional)');
    expect(html).toContain('name="ownerWhatsapp"');
    expect(html).toContain('type="tel"');
    expect(html).toContain('placeholder="(11) 90000-0000"');
  });

  it('mostra os erros de validação do proprietário, do e-mail e do WhatsApp', () => {
    const html = contentMarkup({
      step: 2,
      errors: {
        ownerName: 'Informe o nome do proprietário.',
        ownerEmail: 'Confira o e-mail do proprietário.',
        ownerWhatsapp: 'Confira o WhatsApp do proprietário.',
      },
    });
    expect(html).toContain('Informe o nome do proprietário.');
    expect(html).toContain('Confira o e-mail do proprietário.');
    expect(html).toContain('Confira o WhatsApp do proprietário.');
    expect(html.match(/aria-invalid="true"/g)).toHaveLength(3);
  });

  it('mostra o erro do envio como alerta', () => {
    const html = contentMarkup({ step: 2, serverError: 'Não foi possível criar a empresa.' });
    expect(html).toContain('role="alert"');
    expect(html).toContain('>Não foi possível criar a empresa.</p>');
  });

  it('Voltar volta e Criar empresa envia; enviando, o botão diz Criando…', () => {
    const onBack = vi.fn();
    const onSubmit = vi.fn();
    const buttons = collectButtons(contentTree({ step: 2, onBack, onSubmit }));
    expect(buttons.map((button) => button.text)).toEqual(['', 'Voltar', 'Criar empresa']);

    buttons[1].onClick();
    expect(onBack).toHaveBeenCalledTimes(1);
    buttons[2].onClick();
    expect(onSubmit).toHaveBeenCalledTimes(1);

    expect(contentMarkup({ step: 2, submitting: true })).toContain('Criando…');
  });
});

describe('CriarEmpresaModalContent sucesso', () => {
  it('por e-mail: Empresa criada e o convite enviado, sem caixa de link', () => {
    const html = contentMarkup({ step: 2, created: createdByEmail });
    expect(html).toContain('class="pa-success-step"');
    expect(html).toContain('>Empresa criada</h3>');
    expect(html).toContain('Empresa criada e convite do proprietário enviado.');
    expect(html).not.toContain('pa-invite');
    expect(html).not.toContain('Copiar');
    expect(html).toContain('>Fechar</button>');
  });

  it('link manual: mostra a URL do servidor com Copiar, que vira Copiado', () => {
    const html = contentMarkup({ step: 2, created: createdByManualLink });
    expect(html).toContain('Empresa criada. Copie o link abaixo e envie ao proprietário.');
    expect(html).toContain('class="pa-invite"');
    expect(html).toContain(`<code>${manualUrl}</code>`);
    expect(html).toContain('Copiar');

    const copiedHtml = contentMarkup({ step: 2, created: createdByManualLink, copied: true });
    expect(copiedHtml).toContain('Copiado');
    expect(copiedHtml).not.toContain('>Copiar</button>');
  });

  it('Copiar chama a cópia e Fechar fecha o modal', () => {
    const onCopy = vi.fn();
    const onClose = vi.fn();
    const buttons = collectButtons(
      contentTree({ step: 2, created: createdByManualLink, onCopy, onClose }),
    );
    const copy = buttons.find((button) => button.text === 'Copiar');
    const close = buttons.filter((button) => button.text === 'Fechar');
    expect(copy).toBeDefined();
    copy?.onClick();
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(close).toHaveLength(1);
    close[0].onClick();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('CriarEmpresaModal', () => {
  it('fechado, não renderiza nada', () => {
    const html = renderToStaticMarkup(
      createElement(CriarEmpresaModal, { open: false, onClose: vi.fn(), onCreated: vi.fn() }),
    );
    expect(html).toBe('');
  });

  it('aberto no passo 1, renderiza a camada com o modal do desenho', () => {
    const html = renderToStaticMarkup(
      createElement(CriarEmpresaModal, { open: true, onClose: vi.fn(), onCreated: vi.fn() }),
    );
    expect(html).toContain('class="platform-admin pa-layer"');
    expect(html).toContain('class="pa-layer-backdrop"');
    expect(html).toContain('class="pa-modal"');
    expect(html).toContain('class="pa-modal-steps"');
    expect(html).toContain('>Criar empresa</h2>');
    expect(html).toContain('Passo 1 de 2 · A empresa');
    expect(html).toContain('>Nome da empresa</label>');
    expect(html).toContain('>Cancelar</button>');
    expect(html).toContain('Continuar');
  });
});
