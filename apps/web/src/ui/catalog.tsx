import { Badge } from './badge';
import { Button } from './button';
import { EmptyState } from './empty-state';
import { ErrorState } from './error-state';
import { Field } from './field';
import { List, ListRow } from './list';
import { Page } from './page';
import { Section } from './section';
import { Skeleton, SkeletonText } from './skeleton';
import { Tabs } from './tabs';
import { Toast } from './toast';

/**
 * Catálogo interno dos componentes base. Só existe no modo dev: `app.tsx`
 * importa este arquivo por `import.meta.env.DEV`, então o build de produção
 * não gera este chunk nem a rota `#ui`.
 */
export function UiCatalog() {
  return (
    <main className="ui-catalog" data-testid="ui-catalog" aria-label="Catálogo de componentes">
      <Page
        title="Catálogo de componentes"
        description="Base visual do painel, tirada do protótipo aprovado. Página só do modo de desenvolvimento."
        actions={
          <>
            <Button variant="ghost">Ação secundária</Button>
            <Button variant="primary">Ação principal</Button>
          </>
        }
      >
        <Section title="Botões" meta="3 variantes" action={<Badge tone="brand">Base</Badge>}>
          <div className="ui-catalog-groups">
            <div className="ui-catalog-group">
              <h2>Button</h2>
              <div className="ui-catalog-row">
                <Button variant="primary">Salvar</Button>
                <Button variant="soft">Usar como base</Button>
                <Button>Ação neutra</Button>
                <Button variant="ghost">Cancelar</Button>
                <Button size="sm">Pequeno</Button>
                <Button variant="primary" disabled>
                  Desabilitado
                </Button>
              </div>
              <p className="ui-catalog-note">Altura mínima de 32 px; 28 px na variante sm.</p>
            </div>
            <div className="ui-catalog-group">
              <h2>Badge de estado</h2>
              <div className="ui-catalog-row">
                <Badge>Novo</Badge>
                <Badge tone="brand">Em atendimento</Badge>
                <Badge tone="success">Comprou</Badge>
                <Badge tone="info">Orçamento enviado</Badge>
                <Badge tone="warning">Aguardando orçamento</Badge>
                <Badge tone="danger">Sem interesse</Badge>
              </div>
            </div>
          </div>
        </Section>

        <Section title="Formulário" meta="Rótulo, dica, exemplo e erro">
          <div className="ui-catalog-groups">
            <div className="ui-catalog-group">
              <h2>Field normal</h2>
              <Field
                id="catalogo-nome"
                label="Nome do assistente"
                hint="Aparece nos testes e nas conversas."
                control={(props) => <input {...props} defaultValue="Lia" />}
              />
              <h2>Field com exemplo</h2>
              <Field
                id="catalogo-preco"
                label="Quando chamar o dono"
                example="Chame o dono quando o cliente pedir desconto acima de 10% ou prazo fora do combinado."
                control={(props) => <textarea {...props} rows={3} />}
              />
              <h2>Field opcional</h2>
              <Field
                id="catalogo-apelido"
                label="Apelido"
                optional
                control={(props) => <input {...props} />}
              />
            </div>
            <div className="ui-catalog-group">
              <h2>Field com erro</h2>
              <Field
                id="catalogo-erro"
                label="Preço da sessão"
                hint="Valor em reais."
                error="Informe um valor em reais, como 150,00."
                control={(props) => <input {...props} defaultValue="cento e cinquenta" />}
              />
              <h2>Abas</h2>
              <Tabs
                label="Abas do catálogo"
                tabs={[
                  { id: 'entrevista', label: 'Entrevista', content: 'Pergunta atual do dono.' },
                  { id: 'teste', label: 'Teste', content: 'Conversa de teste com a IA.' },
                  { id: 'publicar', label: 'Publicar', content: 'Confirmação antes de publicar.' },
                ]}
              />
            </div>
          </div>
        </Section>

        <Section title="Lista densa" meta="Linha de 64 px">
          <List label="Pendências do catálogo">
            <ListRow
              leading="OR"
              title="Orçamento aguardando resposta"
              description="Maria Silva perguntou o preço da limpeza de sofá."
              trailing="12 min"
              actionLabel="Abrir pendência de orçamento"
              onClick={() => undefined}
            />
            <ListRow
              leading="PG"
              title="Comprovante para conferir"
              description="João Pereira enviou um comprovante de R$ 150,00."
              trailing="1 h"
            />
          </List>
          <div style={{ height: 'var(--ui-space-3)' }} />
          <List label="Lista vazia do catálogo">{null}</List>
        </Section>

        <Section title="Estados" meta="Vazio, carregando e erro">
          <div className="ui-catalog-groups">
            <div className="ui-catalog-group">
              <h2>EmptyState</h2>
              <EmptyState
                icon="plus"
                title="Nenhuma pendência aberta"
                description="Quando um cliente pedir um orçamento que depende de você, a pendência aparece aqui."
                action={<Button variant="soft">Ver conversas</Button>}
              />
            </div>
            <div className="ui-catalog-group">
              <h2>Skeleton com as dimensões reais</h2>
              <div className="ui-catalog-skeleton-block">
                <Skeleton width="180px" height="26px" label="Carregando título" />
                <SkeletonText lines={2} label="Carregando descrição" />
                <Skeleton height="64px" radius="14px" label="Carregando linha" />
                <Skeleton height="64px" radius="14px" label="Carregando linha" />
              </div>
            </div>
            <div className="ui-catalog-group">
              <h2>ErrorState</h2>
              <ErrorState
                description="A lista de pendências não carregou."
                onRetry={() => undefined}
              />
            </div>
            <div className="ui-catalog-group">
              <h2>Toast</h2>
              <div className="ui-catalog-toast">
                <Toast message="Rascunho salvo" tone="success" />
              </div>
              <p className="ui-catalog-note">
                No painel fica fixo no rodapé da tela; aqui aparece na moldura para o print.
              </p>
            </div>
          </div>
        </Section>
      </Page>
    </main>
  );
}

export default UiCatalog;
