import { useEffect, useState } from 'react';
import { apiFetch, getSessionGeneration } from '../api.js';
import type { Item } from '../assistant-catalog.js';
import { AssistantServiceList } from '../assistant-service-list.js';
import { EmptyState, ErrorState } from '../ui/index.js';
import { ProfileTabSkeleton } from './shared.js';
import './produtos.css';

type PublishedAssistantView = {
  publishedProfile?: {
    companyConfiguration?: { catalogEntries?: Item[] } | null;
  } | null;
};

type PublishedCatalogView = {
  entries?: Item[];
};

const publishedMessage = 'Para adicionar ou mudar produtos e serviços, use o Meu Assistente.';
const openAssistantLabel = 'Abrir Meu Assistente';

/**
 * Só o que a IA usa agora: a configuração publicada da versão ativa manda nos
 * itens; sem ela, vale o catálogo publicado avulso. Item de rascunho nunca entra.
 * `profile.body=null` é a resposta que falhou (ou nem chegou): sem uma leitura
 * 200 do perfil não dá para saber se a versão ativa traz configuração, então o
 * catálogo avulso não pode ser exibido como se fosse o que a IA usa — quem
 * chama mostra o erro. A precedência é a do runtime (sales.ts/context.ts): só
 * com o perfil publicado conhecido o avulso pode substituir a ausência de
 * configuração.
 */
export function publishedCatalogItems(
  profile: PublishedAssistantView | null,
  catalog: PublishedCatalogView | null,
): Item[] | null {
  if (profile == null) return null;
  const configuration = profile.publishedProfile?.companyConfiguration;
  if (configuration != null) return configuration.catalogEntries ?? [];
  return catalog ? (catalog.entries ?? []) : null;
}

function openAssistantButton() {
  return (
    <a className="ui-button" data-variant="soft" href="#assistente">
      {openAssistantLabel}
    </a>
  );
}

/**
 * Aba Produtos e serviços: leitura do catálogo publicado. Editar e publicar só
 * no Meu Assistente; aqui nada muda o que a IA responde.
 */
export function ProdutosTab() {
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [items, setItems] = useState<Item[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const generation = getSessionGeneration();
    const current = () => !controller.signal.aborted && generation === getSessionGeneration();
    setLoading(true);
    setFailed(false);
    void (async () => {
      async function read<T>(url: string): Promise<{ status: number; body: T | null }> {
        try {
          const response = await apiFetch(url, { signal: controller.signal });
          if (!current()) return { status: 0, body: null };
          if (!response.ok) return { status: response.status, body: null };
          return { status: response.status, body: (await response.json()) as T };
        } catch {
          return { status: 0, body: null };
        }
      }
      const [profile, catalog] = await Promise.all([
        read<PublishedAssistantView>('/api/settings/assistant'),
        read<PublishedCatalogView>('/api/settings/assistant/catalog'),
      ]);
      if (!current()) return;
      // O fallback para o catálogo avulso só vale com uma resposta 200 do
      // perfil; falha ou resposta sem corpo cai no erro, nunca no avulso.
      const published =
        profile.status === 200 ? publishedCatalogItems(profile.body, catalog.body) : null;
      if (published) {
        setItems(published);
      } else if (profile.body && (catalog.status === 403 || catalog.status === 404)) {
        setItems([]);
      } else {
        setFailed(true);
      }
      setLoading(false);
    })();
    return () => controller.abort();
  }, [attempt]);

  return (
    <div className="perfil-produtos">
      <section className="perfil-produtos-readonly" aria-labelledby="perfil-produtos-title">
        <header className="perfil-produtos-head">
          <div>
            <h3 id="perfil-produtos-title">Produtos e serviços da empresa</h3>
            <p>{publishedMessage}</p>
          </div>
          {openAssistantButton()}
        </header>
        {failed ? (
          <ErrorState
            flat
            title="Não foi possível carregar o catálogo"
            description="Confira sua conexão e tente de novo."
            onRetry={() => setAttempt((value) => value + 1)}
          />
        ) : loading || !items ? (
          <ProfileTabSkeleton rows={2} />
        ) : items.length ? (
          <AssistantServiceList
            services={items}
            highlightName=""
            canEdit={false}
            label="Serviços do catálogo"
            emptyAction={false}
            onAdd={() => undefined}
            onEdit={() => undefined}
            onRemove={() => undefined}
          />
        ) : (
          <EmptyState flat title="A IA ainda não tem produtos ou serviços publicados." />
        )}
      </section>
    </div>
  );
}
