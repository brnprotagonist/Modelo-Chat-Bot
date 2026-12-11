import { type FormEvent } from 'react';
import { apiFetch } from '../api.js';
import { Badge, Button, EmptyState, Field, Icon, Section } from '../ui/index.js';
import {
  type PaymentMethod,
  type PixKeyType,
  type ProfileFeedback,
  type SettingsView,
} from './shared.js';
import './pagamento.css';

const pixKeyTypeLabels: Record<PixKeyType, string> = {
  CPF: 'CPF',
  CNPJ: 'CNPJ',
  EMAIL: 'E-mail',
  PHONE: 'Telefone',
  RANDOM: 'Chave aleatória',
};

/** Aba Pagamento: chaves Pix e o texto de Pagamento não identificado. */
export function PagamentoTab(props: { view: SettingsView; feedback: ProfileFeedback }) {
  const { view, feedback } = props;

  async function persistPaymentMethods(methods: PaymentMethod[], successMessage: string) {
    feedback.setError('');
    feedback.setNotice('');
    try {
      const response = await apiFetch('/api/settings/payment-methods', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          methods: methods.map(({ label, pixKeyType, pixKey, recipientName, isDefault }) => ({
            label,
            pixKeyType,
            pixKey,
            recipientName,
            isDefault,
          })),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        feedback.setError(
          body?.error === 'invalid_pix_key'
            ? 'A chave PIX não corresponde ao tipo selecionado.'
            : body?.error === 'duplicate_pix_key'
              ? 'Essa chave PIX já está cadastrada.'
              : body?.error === 'missing_permission'
                ? 'Somente o proprietário pode alterar as chaves de pagamento.'
                : 'Não foi possível salvar as chaves de pagamento.',
        );
        return false;
      }
      feedback.setNotice(successMessage);
      await feedback.reload();
      return true;
    } catch {
      feedback.setError('Não foi possível salvar as chaves de pagamento. Verifique sua conexão.');
      return false;
    }
  }

  async function addPaymentMethod(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const label = String(form.get('label') ?? '').trim();
    const recipientName = String(form.get('recipientName') ?? '').trim();
    const pixKeyType = String(form.get('pixKeyType') ?? '') as PixKeyType;
    const pixKey = String(form.get('pixKey') ?? '').trim();
    if (!label || !recipientName || !pixKey || !pixKeyTypeLabels[pixKeyType]) return;
    const shouldBeDefault = view.paymentMethods.length === 0 || form.get('isDefault') === 'on';
    const next = [
      ...view.paymentMethods.map((method) => ({
        ...method,
        isDefault: shouldBeDefault ? false : method.isDefault,
      })),
      {
        id: `new-${Date.now()}`,
        method: 'PIX' as const,
        label,
        pixKeyType,
        pixKey,
        recipientName,
        isDefault: shouldBeDefault,
      },
    ];
    if (await persistPaymentMethods(next, 'Chave PIX adicionada.')) formElement.reset();
  }

  async function makeDefaultPaymentMethod(id: string) {
    await persistPaymentMethods(
      view.paymentMethods.map((method) => ({ ...method, isDefault: method.id === id })),
      'Chave PIX padrão atualizada.',
    );
  }

  async function removePaymentMethod(id: string) {
    const remaining = view.paymentMethods.filter((method) => method.id !== id);
    if (remaining.length > 0 && !remaining.some((method) => method.isDefault)) {
      remaining[0] = { ...remaining[0]!, isDefault: true };
    }
    await persistPaymentMethods(remaining, 'Chave PIX removida.');
  }

  async function savePaymentNotIdentifiedText(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = String(new FormData(event.currentTarget).get('message') ?? '').trim();
    if (!message) return;
    feedback.setError('');
    feedback.setNotice('');
    try {
      const response = await apiFetch('/api/settings/payment-not-identified-text', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message }),
      });
      if (!response.ok) {
        feedback.setError(
          response.status === 403
            ? 'Seu acesso não permite alterar o texto de pagamento.'
            : 'Não foi possível salvar o texto.',
        );
        return;
      }
      feedback.setNotice('Texto de Pagamento não identificado salvo.');
      await feedback.reload();
    } catch {
      feedback.setError('Não foi possível salvar o texto. Verifique sua conexão.');
    }
  }

  return (
    <>
      <Section
        title="Como seus clientes pagam"
        meta={view.paymentMethods.length ? `${view.paymentMethods.length} de 5` : undefined}
      >
        <p className="profile-hint">A IA passa esses dados quando o cliente fecha.</p>
        {view.canManagePaymentMethods ? (
          <>
            <form className="profile-form pagamento-form" onSubmit={addPaymentMethod}>
              <p className="pagamento-form-title">Nova chave</p>
              <div className="profile-form-grid">
                <Field
                  label="Rótulo"
                  id="pix-label"
                  control={(fieldProps) => (
                    <input
                      {...fieldProps}
                      name="label"
                      placeholder="Ex.: Pix principal"
                      maxLength={80}
                      required
                    />
                  )}
                />
                <Field
                  label="Favorecido"
                  id="pix-recipient"
                  hint="Nome que o cliente verá."
                  control={(fieldProps) => (
                    <input
                      {...fieldProps}
                      name="recipientName"
                      placeholder="Nome que o cliente verá"
                      maxLength={160}
                      required
                    />
                  )}
                />
                <Field
                  label="Tipo da chave"
                  id="pix-key-type"
                  control={(fieldProps) => (
                    <select {...fieldProps} name="pixKeyType" defaultValue="PHONE">
                      {(Object.keys(pixKeyTypeLabels) as PixKeyType[]).map((type) => (
                        <option key={type} value={type}>
                          {pixKeyTypeLabels[type]}
                        </option>
                      ))}
                    </select>
                  )}
                />
                <Field
                  label="Chave PIX"
                  id="pix-key"
                  control={(fieldProps) => (
                    <input
                      {...fieldProps}
                      name="pixKey"
                      placeholder="Digite a chave"
                      maxLength={320}
                      required
                    />
                  )}
                />
              </div>
              {view.paymentMethods.length > 0 ? (
                <label className="profile-check">
                  <input name="isDefault" type="checkbox" /> Usar como chave padrão
                </label>
              ) : null}
              <Button variant="primary" type="submit">
                Adicionar chave
              </Button>
            </form>

            <div className="team-list profile-list pagamento-keys">
              {view.paymentMethods.length === 0 ? (
                <EmptyState
                  flat
                  title="Nenhuma chave Pix cadastrada"
                  description="A IA não envia dados de pagamento até uma chave ser configurada. Preencha o formulário acima."
                />
              ) : (
                view.paymentMethods.map((method) => (
                  <article className="team-member profile-list-item pagamento-key" key={method.id}>
                    <div className="profile-list-copy pagamento-key-copy">
                      <strong className="pagamento-key-label">
                        {method.label}
                        {method.isDefault ? <Badge tone="success">Padrão</Badge> : null}
                      </strong>
                      <span className="pagamento-key-value">
                        <span className="pagamento-key-type">
                          {pixKeyTypeLabels[method.pixKeyType]}
                        </span>
                        {method.pixKey}
                      </span>
                      <span>Favorecido: {method.recipientName}</span>
                    </div>
                    <div className="team-actions profile-actions">
                      {!method.isDefault ? (
                        <Button
                          variant="soft"
                          size="sm"
                          onClick={() => void makeDefaultPaymentMethod(method.id)}
                        >
                          Usar como padrão
                        </Button>
                      ) : null}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void removePaymentMethod(method.id)}
                      >
                        Remover
                      </Button>
                    </div>
                  </article>
                ))
              )}
            </div>
          </>
        ) : (
          <p className="profile-hint">
            Somente o proprietário pode alterar as chaves de pagamento.
          </p>
        )}
      </Section>

      <div className="perfil-block">
        <div className="toggle-row pagamento-proof">
          <div className="toggle-row-copy pagamento-proof-copy">
            <strong>Comprovantes passam por você</strong>
            <span>A IA pede o comprovante e abre uma pendência. Só você confirma uma venda.</span>
          </div>
          <span className="perfil-proof-mark" aria-hidden="true">
            <Icon name="shield" />
          </span>
        </div>
      </div>

      <Section title="Texto de Pagamento não identificado">
        <p className="profile-hint">
          Texto pronto que o card do CRM abre para revisão antes de avisar o cliente que o
          comprovante não foi identificado.
        </p>
        {view.canEditPaymentNotIdentifiedText ? (
          <form
            className="profile-form pagamento-message-form"
            onSubmit={savePaymentNotIdentifiedText}
          >
            <Field
              label="Mensagem padrão"
              id="payment-not-identified-text"
              control={(fieldProps) => (
                <textarea
                  {...fieldProps}
                  name="message"
                  rows={3}
                  maxLength={2_000}
                  defaultValue={view.paymentNotIdentifiedText}
                  required
                />
              )}
            />
            <Button variant="default" type="submit">
              Salvar texto
            </Button>
          </form>
        ) : (
          <p className="profile-text">{view.paymentNotIdentifiedText}</p>
        )}
      </Section>
    </>
  );
}
