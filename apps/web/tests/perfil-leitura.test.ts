import { describe, expect, it } from 'vitest';
import { publishedCatalogItems } from '../src/profile/produtos-tab.js';

const item = (name: string) => ({
  kind: 'SERVICE' as const,
  name,
  priceCents: 15000,
  chargedBy: 'por unidade' as const,
});

describe('Produtos e serviços publicados', () => {
  it('usa só os itens da versão publicada, nunca o rascunho', () => {
    const published = [item('Serviço publicado')];
    expect(
      publishedCatalogItems(
        { publishedProfile: { companyConfiguration: { catalogEntries: published } } },
        { entries: [item('Serviço avulso')] },
      ),
    ).toEqual(published);
  });

  it('mostra vazio quando a versão publicada não tem itens', () => {
    expect(
      publishedCatalogItems(
        { publishedProfile: { companyConfiguration: { catalogEntries: [] } } },
        { entries: [item('Serviço avulso')] },
      ),
    ).toEqual([]);
  });

  it('cai para o catálogo publicado quando a versão não traz configuração', () => {
    const standalone = [item('Produto publicado')];
    expect(
      publishedCatalogItems(
        { publishedProfile: { companyConfiguration: null } },
        {
          entries: standalone,
        },
      ),
    ).toEqual(standalone);
    expect(publishedCatalogItems({ publishedProfile: null }, { entries: standalone })).toEqual(
      standalone,
    );
  });

  it('não usa o catálogo avulso quando a leitura do perfil falhou (body null)', () => {
    const standalone = [item('Produto publicado')];
    // profile.body=null: a resposta não foi um 200 com perfil; exibir o avulso
    // seria afirmar um catálogo que talvez não seja o que a IA usa.
    expect(publishedCatalogItems(null, { entries: standalone })).toBeNull();
  });

  it('não inventa itens sem nenhuma fonte publicada', () => {
    expect(publishedCatalogItems(null, null)).toBeNull();
  });
});
