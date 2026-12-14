import { describe, expect, it } from 'vitest';
import { publishedCatalogItems } from '../src/profile/produtos-tab.js';

const item = (name: string) => ({
  kind: 'SERVICE' as const,
  name,
  priceCents: 15000,
  unit: 'UNIT' as const,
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
    expect(publishedCatalogItems(null, { entries: standalone })).toEqual(standalone);
  });

  it('não inventa itens sem nenhuma fonte publicada', () => {
    expect(publishedCatalogItems(null, null)).toBeNull();
  });
});
