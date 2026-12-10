import { AssistantCatalog } from '../assistant-catalog.js';
import './produtos.css';

/**
 * Aba Produtos e serviços: o catálogo publicado, com preço vindo só do catálogo.
 * O `AssistantCatalog` é o mesmo do Meu Assistente (D7); aqui ele ocupa a aba
 * sem uma segunda moldura de cartão em volta.
 */
export function ProdutosTab() {
  return (
    <div className="perfil-produtos">
      <AssistantCatalog />
    </div>
  );
}
