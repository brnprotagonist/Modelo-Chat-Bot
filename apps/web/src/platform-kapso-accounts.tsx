import { type FormEvent, useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import { PlatformAlerts } from './platform-alerts.js';
import { useConfirm } from './ui/index.js';

type KapsoAccountStatus = 'available' | 'in_use' | 'disabled';

type KapsoAccount = {
  id: string;
  label: string;
  status: KapsoAccountStatus;
  apiKeyLast4: string;
  tenantId: string | null;
  tenantName: string | null;
  createdAt: string;
};

const statusLabels: Record<KapsoAccountStatus, string> = {
  available: 'Disponível',
  in_use: 'Em uso',
  disabled: 'Desativada',
};

const statusChip: Record<KapsoAccountStatus, string> = {
  available: 'status-chip success',
  in_use: 'status-chip warning',
  disabled: 'status-chip danger',
};

const apiErrors: Record<string, string> = {
  invalid_kapso_account: 'Confira o nome da conta e a chave de API.',
  kapso_key_invalid: 'A Kapso não aceitou esta chave de API. Confira a chave e tente novamente.',
  kapso_project_has_number:
    'Este projeto Kapso já tem um número conectado. Use um projeto sem número conectado.',
  kapso_unavailable: 'A Kapso está indisponível agora. Tente novamente em instantes.',
  kapso_not_configured:
    'O cadastro de contas Kapso não está configurado neste ambiente. Avise o responsável técnico.',
  platform_admin_required: 'Seu acesso não permite administrar contas Kapso.',
  kapso_account_not_found: 'Conta não encontrada. Atualize a lista.',
  kapso_account_in_use:
    'Esta conta está em uso por uma empresa. Libere a conta antes de desativá-la.',
  kapso_account_not_in_use: 'Esta conta não está em uso. Atualize a lista.',
};

async function errorMessage(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as { error?: string };
    return (body.error && apiErrors[body.error]) || fallback;
  } catch {
    return fallback;
  }
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString('pt-BR');
}

export function PlatformKapsoAccounts() {
  const [accounts, setAccounts] = useState<KapsoAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [busyAccountId, setBusyAccountId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const confirm = useConfirm();

  async function refresh() {
    try {
      const response = await apiFetch('/api/platform/kapso-accounts');
      if (!response.ok) {
        setError(
          await errorMessage(
            response,
            'Não foi possível carregar as contas Kapso. Tente novamente.',
          ),
        );
        return;
      }
      setAccounts((await response.json()) as KapsoAccount[]);
      setError('');
    } catch {
      setError('Não foi possível carregar as contas Kapso. Verifique sua conexão.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const label = String(form.get('label') ?? '').trim();
    const apiKey = String(form.get('apiKey') ?? '');
    setSubmitting(true);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch('/api/platform/kapso-accounts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label, apiKey }),
      });
      if (!response.ok) {
        setError(
          await errorMessage(response, 'Não foi possível cadastrar a conta. Tente novamente.'),
        );
        return;
      }
      setNotice(`Conta "${label}" cadastrada na reserva.`);
      await refresh();
    } catch {
      setError('Não foi possível cadastrar a conta. Verifique sua conexão e tente novamente.');
    } finally {
      formElement.reset();
      setSubmitting(false);
    }
  }

  async function disableAccount(account: KapsoAccount) {
    setBusyAccountId(account.id);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`/api/platform/kapso-accounts/${account.id}/disable`, {
        method: 'POST',
      });
      if (!response.ok) {
        setError(await errorMessage(response, 'Não foi possível desativar a conta.'));
        return;
      }
      setNotice(`Conta "${account.label}" desativada.`);
      await refresh();
    } catch {
      setError('Não foi possível desativar a conta. Verifique sua conexão.');
    } finally {
      setBusyAccountId(null);
    }
  }

  async function releaseAccount(account: KapsoAccount) {
    const accepted = await confirm({
      title: `Liberar a conta "${account.label}"?`,
      text: 'O número de WhatsApp da empresa será desconectado na Kapso.',
      confirmLabel: 'Liberar conta',
      tone: 'danger',
    });
    if (!accepted) return;
    setBusyAccountId(account.id);
    setError('');
    setNotice('');
    try {
      const response = await apiFetch(`/api/platform/kapso-accounts/${account.id}/release`, {
        method: 'POST',
      });
      if (!response.ok) {
        setError(await errorMessage(response, 'Não foi possível liberar a conta.'));
        return;
      }
      setNotice(`Conta "${account.label}" liberada e disponível na reserva.`);
      await refresh();
    } catch {
      setError('Não foi possível liberar a conta. Verifique sua conexão.');
    } finally {
      setBusyAccountId(null);
    }
  }

  const availableCount = accounts.filter((account) => account.status === 'available').length;

  return (
    <>
      <div className="platform-title-row">
        <div>
          <span className="eyebrow">Pulso</span>
          <h1>Contas Kapso</h1>
          <p>Reserva de contas usadas para conectar o WhatsApp das empresas.</p>
        </div>
        <span className={availableCount > 0 ? 'status-chip success' : 'status-chip danger'}>
          Disponíveis: {loading ? '…' : availableCount}
        </span>
      </div>

      <PlatformAlerts />

      <form
        className="platform-create-form platform-kapso-form"
        onSubmit={createAccount}
        aria-label="Cadastrar conta Kapso"
      >
        <label>
          Nome da conta
          <input name="label" required maxLength={120} autoComplete="off" />
        </label>
        <label>
          Chave de API
          <input
            name="apiKey"
            type="password"
            required
            minLength={8}
            maxLength={512}
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button type="submit" disabled={submitting}>
          {submitting ? 'Cadastrando…' : 'Cadastrar conta'}
        </button>
      </form>
      <p className="platform-hint">
        A chave é enviada uma única vez e nunca volta a ser exibida. Depois de cadastrar, só os
        quatro últimos caracteres aparecem.
      </p>

      {error ? (
        <p className="error platform-feedback" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="platform-feedback" role="status">
          {notice}
        </p>
      ) : null}

      {loading ? (
        <p className="empty-state">Carregando contas Kapso…</p>
      ) : accounts.length === 0 ? (
        <p className="empty-state">Nenhuma conta Kapso cadastrada na reserva.</p>
      ) : (
        <div className="platform-tenant-list">
          {accounts.map((account) => (
            <article className="platform-tenant-card" key={account.id}>
              <div className="platform-tenant-main">
                <div>
                  <h2>{account.label}</h2>
                  <span className={statusChip[account.status]}>{statusLabels[account.status]}</span>
                </div>
                <dl className="platform-tenant-data">
                  <div>
                    <dt>Chave de API</dt>
                    <dd>•••• {account.apiKeyLast4}</dd>
                  </div>
                  <div>
                    <dt>Empresa</dt>
                    <dd>
                      {account.status === 'in_use'
                        ? (account.tenantName ?? 'Empresa vinculada')
                        : 'Sem empresa'}
                    </dd>
                  </div>
                  <div>
                    <dt>Cadastrada em</dt>
                    <dd>{formatDate(account.createdAt)}</dd>
                  </div>
                </dl>
              </div>
              <div className="platform-tenant-actions">
                {account.status === 'available' ? (
                  <button
                    className="secondary danger"
                    type="button"
                    disabled={busyAccountId === account.id}
                    aria-label={`Desativar conta ${account.label}`}
                    onClick={() => void disableAccount(account)}
                  >
                    {busyAccountId === account.id ? 'Desativando…' : 'Desativar conta'}
                  </button>
                ) : null}
                {account.status === 'in_use' ? (
                  <button
                    className="secondary"
                    type="button"
                    disabled={busyAccountId === account.id}
                    aria-label={`Liberar conta ${account.label}`}
                    onClick={() => void releaseAccount(account)}
                  >
                    {busyAccountId === account.id ? 'Liberando…' : 'Liberar conta'}
                  </button>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      )}
    </>
  );
}
