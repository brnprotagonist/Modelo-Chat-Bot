import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { apiFetch } from './api.js';
import type { PlatformInvitationDelivery, PlatformTenantCreated } from './platform-types.js';
import { Field } from './ui/field.js';
import { cycleFocus, focusableItems } from './ui/popup.js';

/**
 * Modal "Criar empresa" da administração, em 2 passos (desenho novo): passo 1,
 * a empresa (nome, segmento opcional e a cobrança inicial escolhida); passo 2,
 * o proprietário (nome, e-mail e WhatsApp opcional). O corpo do POST espelha
 * o schema da rota (`apps/api/src/app.ts`), que aceita os três campos novos.
 */

/** Cobrança inicial escolhida no passo 1; a web manda sempre a escolha. */
export type CriarEmpresaBillingChoice = 'trial' | 'normal' | 'exempt';

export type CriarEmpresaValues = {
  name: string;
  segment: string;
  billingChoice: CriarEmpresaBillingChoice;
  ownerName: string;
  ownerEmail: string;
  ownerWhatsapp: string;
};

export type CriarEmpresaFieldErrors = Partial<Record<keyof CriarEmpresaValues, string>>;

/** Mensagens de validação do desenho, agora espelhando as regras do servidor. */
export const CRIAR_EMPRESA_VALIDATION_MESSAGES = {
  name: 'Dê um nome para a empresa.',
  ownerName: 'Informe o nome do proprietário.',
  ownerEmail: 'Confira o e-mail do proprietário.',
  ownerWhatsapp: 'Confira o WhatsApp do proprietário.',
} as const;

/** Os três cartões de rádio da cobrança inicial (desenho), na ordem exibida. */
export const CRIAR_EMPRESA_BILLING_OPTIONS: {
  value: CriarEmpresaBillingChoice;
  title: string;
  description: string;
}[] = [
  { value: 'trial', title: 'Teste de 7 dias', description: 'Depois, cobrança normal' },
  { value: 'normal', title: 'Cobrança normal', description: 'Começa a pagar já' },
  { value: 'exempt', title: 'Isenta', description: 'Não paga a Pulso' },
];

/** Erros do envio, com os textos atuais do formulário legado. */
export const CREATE_TENANT_SERVER_ERROR = 'Não foi possível criar a empresa.';
export const CREATE_TENANT_NETWORK_ERROR =
  'Não foi possível criar a empresa. Verifique sua conexão e tente novamente.';

/** Limites do schema da rota: `name`/`ownerName` 2–160, `ownerEmail` até 320, `segment` até 60. */
const NAME_MIN_LENGTH = 2;
const NAME_MAX_LENGTH = 160;
const SEGMENT_MAX_LENGTH = 60;
const OWNER_NAME_MAX_LENGTH = 160;
const OWNER_EMAIL_MAX_LENGTH = 320;

/** O mesmo formato de e-mail que o protótipo conferia ao avançar. */
const OWNER_EMAIL_PATTERN = /^\S+@\S+\.\S+$/;

/**
 * Espelho rápido do normalizador do servidor (`normalizeOwnerWhatsapp` em
 * `packages/database/src/platform.ts`): o servidor é a autoridade e o 400 dele
 * vira a mesma mensagem; aqui só o óbvio é barrado na hora. Vazio é válido
 * (o campo é opcional).
 */
export function isPlausibleOwnerWhatsapp(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === '') return true;
  const cleaned = trimmed.replace(/[\s.()-]/g, '');
  if (cleaned.startsWith('+')) {
    const digits = cleaned.slice(1);
    return (
      /^\d+$/.test(digits) && digits.length >= 7 && digits.length <= 15 && !digits.startsWith('0')
    );
  }
  if (!/^\d+$/.test(cleaned)) return false;
  let national: string | null = null;
  if (cleaned.length === 10 || cleaned.length === 11) national = cleaned;
  else if ((cleaned.length === 12 || cleaned.length === 13) && cleaned.startsWith('55')) {
    national = cleaned.slice(2);
  }
  if (!national) return false;
  const ddd = Number(national.slice(0, 2));
  if (ddd < 11 || ddd > 99) return false;
  return national.length !== 11 || national[2] === '9';
}

/** Corpo exato do POST /api/platform/tenants, já aparado; segmento/WhatsApp vazios viram `null`. */
export type CriarEmpresaBody = {
  name: string;
  ownerName: string;
  ownerEmail: string;
  segment: string | null;
  ownerWhatsapp: string | null;
  billingChoice: CriarEmpresaBillingChoice;
};

export function buildCreateTenantBody(values: CriarEmpresaValues): CriarEmpresaBody {
  const segment = values.segment.trim();
  const ownerWhatsapp = values.ownerWhatsapp.trim();
  return {
    name: values.name.trim(),
    ownerName: values.ownerName.trim(),
    ownerEmail: values.ownerEmail.trim(),
    segment: segment === '' ? null : segment,
    ownerWhatsapp: ownerWhatsapp === '' ? null : ownerWhatsapp,
    billingChoice: values.billingChoice,
  };
}

/** Validação do passo 1: o nome da empresa entre 2 e 160 caracteres. */
export function validateCompanyName(name: string): string | undefined {
  const trimmed = name.trim();
  return trimmed.length < NAME_MIN_LENGTH || trimmed.length > NAME_MAX_LENGTH
    ? CRIAR_EMPRESA_VALIDATION_MESSAGES.name
    : undefined;
}

/**
 * Validação do passo 2: nome do proprietário (2–160), e-mail válido (até 320)
 * e o WhatsApp opcional conferido pelo espelho rápido do servidor.
 */
export function validateOwnerStep(
  values: Pick<CriarEmpresaValues, 'ownerName' | 'ownerEmail' | 'ownerWhatsapp'>,
): CriarEmpresaFieldErrors {
  const errors: CriarEmpresaFieldErrors = {};
  const ownerName = values.ownerName.trim();
  if (ownerName.length < NAME_MIN_LENGTH || ownerName.length > OWNER_NAME_MAX_LENGTH) {
    errors.ownerName = CRIAR_EMPRESA_VALIDATION_MESSAGES.ownerName;
  }
  const ownerEmail = values.ownerEmail.trim();
  if (ownerEmail.length > OWNER_EMAIL_MAX_LENGTH || !OWNER_EMAIL_PATTERN.test(ownerEmail)) {
    errors.ownerEmail = CRIAR_EMPRESA_VALIDATION_MESSAGES.ownerEmail;
  }
  if (!isPlausibleOwnerWhatsapp(values.ownerWhatsapp)) {
    errors.ownerWhatsapp = CRIAR_EMPRESA_VALIDATION_MESSAGES.ownerWhatsapp;
  }
  return errors;
}

/** Os três campos de uma vez, com as mesmas regras dos dois passos. */
export function validateCreateTenant(values: CriarEmpresaValues): CriarEmpresaFieldErrors {
  const errors = validateOwnerStep(values);
  const nameError = validateCompanyName(values.name);
  if (nameError) errors.name = nameError;
  return errors;
}

export type CreateTenantResult =
  { ok: true; created: PlatformTenantCreated } | { ok: false; error: string };

/**
 * Envio: POST com `content-type` JSON e todos os campos do schema; o 400 do
 * servidor (autoridade sobre o WhatsApp do dono) vira a mesma mensagem de
 * conferência do campo, e os demais não-2xx viram o erro do servidor.
 */
export async function submitCreateTenant(values: CriarEmpresaValues): Promise<CreateTenantResult> {
  try {
    const response = await apiFetch('/api/platform/tenants', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(buildCreateTenantBody(values)),
    });
    if (!response.ok) {
      return {
        ok: false,
        error:
          response.status === 400
            ? CRIAR_EMPRESA_VALIDATION_MESSAGES.ownerWhatsapp
            : CREATE_TENANT_SERVER_ERROR,
      };
    }
    const created = (await response.json()) as PlatformTenantCreated;
    return { ok: true, created };
  } catch {
    return { ok: false, error: CREATE_TENANT_NETWORK_ERROR };
  }
}

export type CriarEmpresaSuccessView = {
  title: string;
  text: string;
  /** Só quando o servidor entrega o link manual; e-mail enviado não tem URL. */
  manualUrl: string | null;
};

/**
 * Tela de sucesso a partir da resposta: os textos são os avisos atuais do
 * legado, e a URL sai de `delivery.url` — nunca montada no cliente.
 */
export function createTenantSuccessView(
  delivery: PlatformInvitationDelivery,
): CriarEmpresaSuccessView {
  if (delivery.mode === 'manual') {
    return {
      title: 'Empresa criada',
      text: 'Empresa criada. Copie o link abaixo e envie ao proprietário.',
      manualUrl: delivery.url,
    };
  }
  return {
    title: 'Empresa criada',
    text: 'Empresa criada e convite do proprietário enviado.',
    manualUrl: null,
  };
}

/** Traços do protótipo para este modal: o conjunto de ícones de `ui/icons.tsx` não os tem. */
const modalIcons: Record<
  'squarePlus' | 'x' | 'arrowL' | 'arrowR' | 'check' | 'copy' | 'link',
  ReactNode
> = {
  squarePlus: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </>
  ),
  x: <path d="M18 6 6 18M6 6l12 12" />,
  arrowL: <path d="M19 12H5M12 19l-7-7 7-7" />,
  arrowR: <path d="M5 12h14M12 5l7 7-7 7" />,
  check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
  copy: (
    <>
      <rect x="8" y="8" width="13" height="13" rx="2" />
      <path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" />
      <path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
    </>
  ),
};

/** Ícone decorativo do modal; o texto (ou o `aria-label`) ao lado dá o sentido. */
function ModalIcon({ name }: { name: keyof typeof modalIcons }) {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {modalIcons[name]}
    </svg>
  );
}

export type CriarEmpresaModalContentProps = {
  step: 1 | 2;
  values: CriarEmpresaValues;
  errors?: CriarEmpresaFieldErrors;
  /** Erro do envio (servidor ou rede), mostrado como alerta no corpo. */
  serverError?: string;
  submitting?: boolean;
  /** Resposta do POST; com ela, o corpo vira a tela de sucesso. */
  created?: PlatformTenantCreated | null;
  copied?: boolean;
  /** Nomes já existentes, para o aviso não bloqueante do passo 1. */
  existingNames?: readonly string[];
  onChange?: (field: keyof CriarEmpresaValues, value: string) => void;
  onBillingChoiceChange?: (choice: CriarEmpresaBillingChoice) => void;
  onContinue?: () => void;
  onBack?: () => void;
  onSubmit?: () => void;
  onCopy?: () => void;
  onClose?: () => void;
  panelRef?: Ref<HTMLDivElement>;
  onPanelKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  nameInputRef?: Ref<HTMLInputElement>;
  ownerInputRef?: Ref<HTMLInputElement>;
  emailInputRef?: Ref<HTMLInputElement>;
  whatsappInputRef?: Ref<HTMLInputElement>;
  successCloseRef?: Ref<HTMLButtonElement>;
};

const MODAL_TITLE_ID = 'pa-criar-empresa-title';

/**
 * Miolo do modal (cabeça, barra de passos, corpo e rodapé), sem estado próprio:
 * quem guarda valores, foco e envio é `CriarEmpresaModal`.
 */
export function CriarEmpresaModalContent({
  step,
  values,
  errors = {},
  serverError = '',
  submitting = false,
  created = null,
  copied = false,
  existingNames = [],
  onChange,
  onBillingChoiceChange,
  onContinue,
  onBack,
  onSubmit,
  onCopy,
  onClose,
  panelRef,
  onPanelKeyDown,
  nameInputRef,
  ownerInputRef,
  emailInputRef,
  whatsappInputRef,
  successCloseRef,
}: CriarEmpresaModalContentProps) {
  const success = created ? createTenantSuccessView(created.delivery) : null;

  /** Enter num campo avança ou envia, como o formulário legado fazia. */
  function submitOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (step === 1) onContinue?.();
    else onSubmit?.();
  }

  /** Aviso não bloqueante do desenho quando o nome digitado já existe. */
  const duplicateName = existingNames.some(
    (name) => name.trim().toLowerCase() === values.name.trim().toLowerCase(),
  );

  return (
    <div
      ref={panelRef}
      className="pa-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby={MODAL_TITLE_ID}
      tabIndex={-1}
      onKeyDown={onPanelKeyDown}
    >
      <div className="pa-modal-glow" aria-hidden="true" />
      <div className="pa-modal-head">
        <span className="pa-modal-icon" aria-hidden="true">
          <ModalIcon name="squarePlus" />
        </span>
        <div className="pa-modal-titles">
          <h2 id={MODAL_TITLE_ID}>Criar empresa</h2>
          <p>{step === 1 ? 'Passo 1 de 2 · A empresa' : 'Passo 2 de 2 · O proprietário'}</p>
        </div>
        <button
          type="button"
          className="pa-icon-button pa-modal-close"
          aria-label="Fechar"
          onClick={() => onClose?.()}
        >
          <ModalIcon name="x" />
        </button>
      </div>
      <div className="pa-modal-steps" aria-hidden="true">
        {[1, 2].map((index) => (
          <i key={index} data-on={index <= step ? '' : undefined} />
        ))}
      </div>

      {success ? (
        <>
          <div className="pa-modal-body">
            <div className="pa-success-step" role="status">
              <span className="pa-success-mark" aria-hidden="true">
                <svg className="pa-done-check" viewBox="0 0 48 48" aria-hidden="true">
                  <circle cx="24" cy="24" r="22" />
                  <path d="m14.5 24.5 6.5 6.5 12.5-13" />
                </svg>
              </span>
              <h3>{success.title}</h3>
              <p>{success.text}</p>
            </div>
            {success.manualUrl ? (
              <div className="pa-invite">
                <ModalIcon name="link" />
                <code>{success.manualUrl}</code>
                <button
                  type="button"
                  className="ui-button"
                  data-variant="soft"
                  data-size="sm"
                  onClick={() => onCopy?.()}
                >
                  <ModalIcon name={copied ? 'check' : 'copy'} />
                  {copied ? 'Copiado' : 'Copiar'}
                </button>
              </div>
            ) : null}
          </div>
          <div className="pa-modal-foot">
            <button
              ref={successCloseRef}
              type="button"
              className="ui-button"
              data-variant="primary"
              onClick={() => onClose?.()}
            >
              Fechar
            </button>
          </div>
        </>
      ) : step === 1 ? (
        <>
          <div className="pa-modal-body">
            <Field
              label="Nome da empresa"
              error={errors.name}
              control={(controlProps) => (
                <input
                  {...controlProps}
                  ref={nameInputRef}
                  className="ui-input"
                  name="name"
                  autoComplete="off"
                  placeholder="Ex.: Clínica Aurora"
                  maxLength={NAME_MAX_LENGTH}
                  value={values.name}
                  onChange={(event) => onChange?.('name', event.target.value)}
                  onKeyDown={submitOnEnter}
                />
              )}
            />
            {duplicateName && values.name.trim() !== '' ? (
              <p className="pa-create-dup-warn">
                Já existe uma empresa com esse nome. Confira antes de criar outra.
              </p>
            ) : null}
            <Field
              label="Segmento"
              optional
              error={errors.segment}
              control={(controlProps) => (
                <input
                  {...controlProps}
                  className="ui-input"
                  name="segment"
                  autoComplete="off"
                  placeholder="Ex.: Estética, treinamentos, loja"
                  maxLength={SEGMENT_MAX_LENGTH}
                  value={values.segment}
                  onChange={(event) => onChange?.('segment', event.target.value)}
                  onKeyDown={submitOnEnter}
                />
              )}
            />
            <div className="ui-field">
              <span className="ui-field-label" id="pa-criar-cobranca-label">
                Cobrança
              </span>
              <div
                className="pa-seg-pick"
                role="radiogroup"
                aria-labelledby="pa-criar-cobranca-label"
              >
                {CRIAR_EMPRESA_BILLING_OPTIONS.map((option) => (
                  <label key={option.value}>
                    <input
                      type="radio"
                      name="billingChoice"
                      value={option.value}
                      checked={values.billingChoice === option.value}
                      onChange={() => onBillingChoiceChange?.(option.value)}
                    />
                    <strong>{option.title}</strong>
                    <span>{option.description}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="pa-modal-foot">
            <button
              type="button"
              className="ui-button"
              data-variant="ghost"
              onClick={() => onClose?.()}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="ui-button"
              data-variant="primary"
              disabled={submitting}
              onClick={() => onContinue?.()}
            >
              Continuar
              <ModalIcon name="arrowR" />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="pa-modal-body">
            <p className="pa-lead">
              Quem vai cuidar do painel. Ele recebe um convite para criar a senha.
            </p>
            <Field
              label="Nome do proprietário"
              error={errors.ownerName}
              control={(controlProps) => (
                <input
                  {...controlProps}
                  ref={ownerInputRef}
                  className="ui-input"
                  name="ownerName"
                  autoComplete="off"
                  maxLength={OWNER_NAME_MAX_LENGTH}
                  value={values.ownerName}
                  onChange={(event) => onChange?.('ownerName', event.target.value)}
                  onKeyDown={submitOnEnter}
                />
              )}
            />
            <div className="pa-grid2">
              <Field
                label="E-mail"
                error={errors.ownerEmail}
                control={(controlProps) => (
                  <input
                    {...controlProps}
                    ref={emailInputRef}
                    className="ui-input"
                    type="email"
                    name="ownerEmail"
                    autoComplete="off"
                    placeholder="nome@empresa.com"
                    maxLength={OWNER_EMAIL_MAX_LENGTH}
                    value={values.ownerEmail}
                    onChange={(event) => onChange?.('ownerEmail', event.target.value)}
                    onKeyDown={submitOnEnter}
                  />
                )}
              />
              <Field
                label="WhatsApp"
                optional
                error={errors.ownerWhatsapp}
                control={(controlProps) => (
                  <input
                    {...controlProps}
                    ref={whatsappInputRef}
                    className="ui-input"
                    type="tel"
                    name="ownerWhatsapp"
                    autoComplete="off"
                    placeholder="(11) 90000-0000"
                    value={values.ownerWhatsapp}
                    onChange={(event) => onChange?.('ownerWhatsapp', event.target.value)}
                    onKeyDown={submitOnEnter}
                  />
                )}
              />
            </div>
            {serverError ? (
              <p className="ui-field-error" role="alert">
                {serverError}
              </p>
            ) : null}
          </div>
          <div className="pa-modal-foot">
            <button
              type="button"
              className="ui-button"
              data-variant="ghost"
              disabled={submitting}
              onClick={() => onBack?.()}
            >
              <ModalIcon name="arrowL" />
              Voltar
            </button>
            <button
              type="button"
              className="ui-button"
              data-variant="primary"
              disabled={submitting}
              onClick={() => onSubmit?.()}
            >
              {submitting ? 'Criando…' : 'Criar empresa'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

export type CriarEmpresaModalProps = {
  open: boolean;
  onClose: () => void;
  /** Chamado uma vez, logo que a criação responde com sucesso. */
  onCreated?: (created: PlatformTenantCreated) => void;
  /** Nomes já existentes, para o aviso não bloqueante do passo 1. */
  existingNames?: readonly string[];
};

const emptyValues: CriarEmpresaValues = {
  name: '',
  segment: '',
  billingChoice: 'trial',
  ownerName: '',
  ownerEmail: '',
  ownerWhatsapp: '',
};

/**
 * Camada do modal: guarda o passo e os valores, foca o primeiro campo ao abrir,
 * prende o Tab, fecha com Esc ou no fundo e devolve o foco a quem abriu. Em
 * ≤880px as classes `.pa-layer`/`.pa-modal` de `platform.css` o viram folha
 * inferior em largura total, como os demais pop-ups do painel.
 */
export function CriarEmpresaModal({
  open,
  onClose,
  onCreated,
  existingNames,
}: CriarEmpresaModalProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [values, setValues] = useState<CriarEmpresaValues>(emptyValues);
  const [errors, setErrors] = useState<CriarEmpresaFieldErrors>({});
  const [serverError, setServerError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [created, setCreated] = useState<PlatformTenantCreated | null>(null);
  const [copied, setCopied] = useState(false);

  const panelRef = useRef<HTMLDivElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const ownerInputRef = useRef<HTMLInputElement>(null);
  const emailInputRef = useRef<HTMLInputElement>(null);
  const whatsappInputRef = useRef<HTMLInputElement>(null);
  const successCloseRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const createdRef = useRef(onCreated);
  createdRef.current = onCreated;

  /** Devolve o foco ao botão que abriu o modal, uma única vez. */
  function restoreOpenerFocus() {
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && opener.isConnected) opener.focus();
  }

  function handleClose() {
    restoreOpenerFocus();
    closeRef.current();
  }

  // Ao abrir, guarda quem chamou e recomeça do passo 1, sempre do zero.
  useEffect(() => {
    if (!open) return;
    openerRef.current = document.activeElement as HTMLElement | null;
    setStep(1);
    setValues(emptyValues);
    setErrors({});
    setServerError('');
    setSubmitting(false);
    setCreated(null);
    setCopied(false);
  }, [open]);

  // Fechar por fora (sem passar por handleClose) também devolve o foco.
  useEffect(() => {
    if (open) return;
    restoreOpenerFocus();
    // Só na transição de aberto para fechado; o opener já foi limpo no handleClose.
  }, [open]);

  // O primeiro campo de cada passo recebe o foco; no sucesso, o "Fechar".
  useEffect(() => {
    if (!open) return;
    if (created) successCloseRef.current?.focus();
    else if (step === 1) nameInputRef.current?.focus();
    else ownerInputRef.current?.focus();
  }, [open, step, created]);

  // Esc fecha; o Tab fica preso dentro do painel, como no desenho.
  useEffect(() => {
    if (!open) return;
    function closeOnEscape(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return;
      handleClose();
    }
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
    // handleClose lê as refs estáveis; só o `open` liga e desliga a escuta.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handleClose lê apenas refs estáveis; incluí-la religaria a escuta a cada render sem efeito
  }, [open]);

  function handlePanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab' || !panelRef.current) return;
    const items = focusableItems(panelRef.current);
    const next = cycleFocus(items, document.activeElement as HTMLElement | null, event.shiftKey);
    if (!next) return;
    event.preventDefault();
    next.focus();
  }

  function handleChange(field: keyof CriarEmpresaValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => (current[field] ? { ...current, [field]: undefined } : current));
    setServerError('');
  }

  function handleBillingChoiceChange(choice: CriarEmpresaBillingChoice) {
    setValues((current) => ({ ...current, billingChoice: choice }));
  }

  function handleContinue() {
    const nameError = validateCompanyName(values.name);
    if (nameError) {
      setErrors({ name: nameError });
      nameInputRef.current?.focus();
      return;
    }
    setErrors((current) => ({ ...current, name: undefined }));
    setStep(2);
  }

  function handleBack() {
    setServerError('');
    setStep(1);
  }

  async function handleSubmit() {
    if (submitting) return;
    const stepErrors = validateOwnerStep(values);
    if (stepErrors.ownerName) {
      setErrors(stepErrors);
      ownerInputRef.current?.focus();
      return;
    }
    if (stepErrors.ownerEmail) {
      setErrors(stepErrors);
      emailInputRef.current?.focus();
      return;
    }
    if (stepErrors.ownerWhatsapp) {
      setErrors(stepErrors);
      whatsappInputRef.current?.focus();
      return;
    }
    setErrors({});
    setServerError('');
    setSubmitting(true);
    try {
      const result = await submitCreateTenant(values);
      if (!result.ok) {
        // O 400 do servidor é a autoridade sobre o WhatsApp: mesma mensagem, no campo.
        if (result.error === CRIAR_EMPRESA_VALIDATION_MESSAGES.ownerWhatsapp) {
          setErrors({ ownerWhatsapp: result.error });
          whatsappInputRef.current?.focus();
        } else {
          setServerError(result.error);
        }
        return;
      }
      setCreated(result.created);
      setCopied(false);
      createdRef.current?.(result.created);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopy() {
    const view = created ? createTenantSuccessView(created.delivery) : null;
    if (!view?.manualUrl) return;
    try {
      await navigator.clipboard.writeText(view.manualUrl);
      setCopied(true);
    } catch {
      // Sem área de transferência, o link continua visível para copiar à mão.
    }
  }

  if (!open) return null;

  return (
    <div className="platform-admin pa-layer">
      <div className="pa-layer-backdrop" aria-hidden="true" onClick={handleClose} />
      <CriarEmpresaModalContent
        step={step}
        values={values}
        errors={errors}
        serverError={serverError}
        submitting={submitting}
        created={created}
        copied={copied}
        existingNames={existingNames}
        onChange={handleChange}
        onBillingChoiceChange={handleBillingChoiceChange}
        onContinue={handleContinue}
        onBack={handleBack}
        onSubmit={() => void handleSubmit()}
        onCopy={() => void handleCopy()}
        onClose={handleClose}
        panelRef={panelRef}
        onPanelKeyDown={handlePanelKeyDown}
        nameInputRef={nameInputRef}
        ownerInputRef={ownerInputRef}
        emailInputRef={emailInputRef}
        whatsappInputRef={whatsappInputRef}
        successCloseRef={successCloseRef}
      />
    </div>
  );
}
