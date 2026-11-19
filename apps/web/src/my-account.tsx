import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from './api.js';
import {
  AccessError,
  AccessNotice,
  AccessPasswordField,
  AccessSubmit,
  AccessTextField,
  authErrorMessage,
  passwordProblem,
} from './access-form.js';
import { ProfileMenu } from './profile-menu.js';
import { Button, Page, Section } from './ui/index.js';
import './my-account.css';

const NAME_MAX_LENGTH = 120;

type AccountUser = { name: string | null; email: string };

/** Erro do provedor: senha atual errada tem texto próprio, não o do login. */
export async function myAccountErrorMessage(response: Response, fallback: string): Promise<string> {
  const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
  const code = typeof body?.code === 'string' ? body.code : '';
  if (code === 'INVALID_PASSWORD') return 'Senha atual incorreta.';
  return authErrorMessage(code) ?? fallback;
}

/** Formas de acesso ligadas à identidade, como `/list-accounts` devolve. */
export function accountSignInMethods(body: unknown): { password: boolean; google: boolean } | null {
  if (!Array.isArray(body)) return null;
  const providers = body
    .map((item) =>
      item && typeof item === 'object' ? (item as { providerId?: unknown }).providerId : null,
    )
    .filter((value): value is string => typeof value === 'string');
  if (providers.length === 0) return null;
  return { password: providers.includes('credential'), google: providers.includes('google') };
}

export function MyAccountPage({
  user,
  onNameSaved,
  onBack,
}: {
  user: AccountUser;
  onNameSaved: (name: string) => void;
  onBack: () => void;
}) {
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState('');
  const [nameNotice, setNameNotice] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordError, setPasswordError] = useState('');
  const [passwordNotice, setPasswordNotice] = useState('');
  const [passwordFormKey, setPasswordFormKey] = useState(0);
  const [signInMethods, setSignInMethods] = useState<
    { password: boolean; google: boolean } | null | 'loading'
  >('loading');

  useEffect(() => {
    let active = true;
    void apiFetch('/api/auth/list-accounts')
      .then(async (response) => {
        if (!active) return;
        setSignInMethods(
          response.ok ? accountSignInMethods(await response.json().catch(() => null)) : null,
        );
      })
      .catch(() => {
        if (active) setSignInMethods(null);
      });
    return () => {
      active = false;
    };
  }, []);

  const googleOnly =
    signInMethods !== 'loading' &&
    signInMethods !== null &&
    signInMethods.google &&
    !signInMethods.password;

  async function saveName(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingName) return;
    const name = String(new FormData(event.currentTarget).get('name') ?? '').trim();
    setNameError('');
    setNameNotice('');
    if (!name) {
      setNameError('Informe seu nome.');
      return;
    }
    if (name.length > NAME_MAX_LENGTH) {
      setNameError(`O nome pode ter no máximo ${NAME_MAX_LENGTH} caracteres.`);
      return;
    }
    setSavingName(true);
    try {
      const response = await apiFetch('/api/auth/update-user', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!response.ok) {
        setNameError(
          await myAccountErrorMessage(response, 'Não foi possível salvar o nome. Tente novamente.'),
        );
        return;
      }
      onNameSaved(name);
      setNameNotice('Nome atualizado.');
    } catch {
      setNameError('Não foi possível salvar o nome. Verifique sua conexão e tente novamente.');
    } finally {
      setSavingName(false);
    }
  }

  async function changePassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingPassword) return;
    const form = new FormData(event.currentTarget);
    const currentPassword = String(form.get('currentPassword') ?? '');
    const newPassword = String(form.get('newPassword') ?? '');
    setPasswordError('');
    setPasswordNotice('');
    if (!currentPassword) {
      setPasswordError('Informe a senha atual.');
      return;
    }
    const problem = passwordProblem(newPassword);
    if (problem) {
      setPasswordError(problem);
      return;
    }
    setSavingPassword(true);
    try {
      const response = await apiFetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword, revokeOtherSessions: true }),
      });
      if (!response.ok) {
        setPasswordError(
          await myAccountErrorMessage(
            response,
            'Não foi possível alterar a senha. Tente novamente.',
          ),
        );
        return;
      }
      setPasswordFormKey((current) => current + 1);
      setPasswordNotice('Senha alterada. As outras sessões foram encerradas.');
    } catch {
      setPasswordError(
        'Não foi possível alterar a senha. Verifique sua conexão e tente novamente.',
      );
    } finally {
      setSavingPassword(false);
    }
  }

  return (
    <Page
      title="Minha conta"
      description="Seu nome é o que aparece no painel. A senha é a mesma do acesso."
      actions={
        <Button variant="soft" onClick={onBack}>
          Voltar ao painel
        </Button>
      }
    >
      <div className="my-account-grid">
        <section className="my-account-card">
          <Section title="Nome e e-mail">
            <form className="my-account-form" onSubmit={saveName}>
              <AccessTextField
                name="email"
                label="E-mail"
                type="email"
                autoComplete="email"
                defaultValue={user.email}
                readOnly
                hint="O e-mail não pode ser alterado por aqui."
              />
              <AccessTextField
                name="name"
                label="Nome"
                autoComplete="name"
                defaultValue={user.name ?? ''}
                autoFocus
                hint="Aparece no cabeçalho do painel."
              />
              <AccessError message={nameError} />
              <AccessNotice message={nameNotice} />
              <div className="my-account-actions">
                <AccessSubmit busy={savingName} label="Salvar nome" busyLabel="Salvando…" />
              </div>
            </form>
          </Section>
        </section>

        <section className="my-account-card">
          <Section title="Senha">
            {signInMethods === 'loading' ? (
              <p role="status">Verificando sua forma de acesso…</p>
            ) : googleOnly ? (
              <>
                <p>Sua conta entra pelo Google e não tem senha.</p>
                <p>
                  Para criar uma senha, saia e use “Esqueci ou quero definir minha senha” na tela de
                  entrada.
                </p>
              </>
            ) : (
              <form className="my-account-form" key={passwordFormKey} onSubmit={changePassword}>
                <AccessPasswordField
                  name="currentPassword"
                  label="Senha atual"
                  autoComplete="current-password"
                />
                <AccessPasswordField
                  name="newPassword"
                  label="Nova senha"
                  autoComplete="new-password"
                  hint="As outras sessões abertas serão encerradas."
                  showStrength
                />
                <AccessError message={passwordError} />
                <AccessNotice message={passwordNotice} />
                <div className="my-account-actions">
                  <AccessSubmit
                    busy={savingPassword}
                    label="Alterar senha"
                    busyLabel="Alterando…"
                  />
                </div>
              </form>
            )}
          </Section>
        </section>
      </div>
    </Page>
  );
}

/** Rota da administração da Pulso: mantém o cabeçalho e o menu do perfil na tela. */
export function MyAccountStandalone({
  user,
  onSignOut,
  onNameSaved,
  onBack,
}: {
  user: AccountUser;
  onSignOut: () => Promise<void>;
  onNameSaved: (name: string) => void;
  onBack: () => void;
}) {
  return (
    <main className="platform-page">
      <header className="platform-header">
        <div>
          <img
            className="brand-logo brand-logo-header"
            src="/pulso-wordmark-light.svg"
            alt="Pulso"
          />
          <span>Administração</span>
        </div>
        <ProfileMenu user={user} role="Administrador da Pulso" onSignOut={onSignOut} />
      </header>
      <section className="platform-content">
        <MyAccountPage user={user} onNameSaved={onNameSaved} onBack={onBack} />
      </section>
    </main>
  );
}
