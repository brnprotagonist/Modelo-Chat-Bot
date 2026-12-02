import type { ReactNode, RefObject } from 'react';
import type { Item } from './assistant-catalog.js';
import { MissingAssistantQuestions } from './assistant-configurator.js';
import { Icon, type IconName } from './ui/index.js';
import './assistant-publish-review.css';

type Tone = 'done' | 'warning' | 'pending' | 'busy';

export type PublishService = Pick<Item, 'name' | 'priceCents' | 'unit'> & {
  durationDays?: number | null;
  scope?: string;
};

const unitLabel: Record<Item['unit'], string> = {
  COURSE: 'por curso completo',
  SESSION: 'por sessão',
  UNIT: 'por unidade',
  UNSPECIFIED: '',
};

/** Preço do serviço como o cliente vai ler: "R$ 150,00 por curso completo". */
export function servicePriceLabel(service: PublishService): string {
  const price =
    service.priceCents === null
      ? 'Sob orçamento'
      : (service.priceCents / 100).toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        });
  return [price, unitLabel[service.unit]].filter(Boolean).join(' ');
}

function Step({
  icon,
  tone,
  title,
  detail,
  children,
}: {
  icon: IconName;
  tone: Tone;
  title: string;
  detail: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li className="publish-step" data-tone={tone}>
      <span className="publish-step-icon">
        <Icon name={icon} />
        <span className="publish-step-mark">
          {tone === 'done' ? <Icon name="check" /> : tone === 'warning' ? '!' : null}
        </span>
      </span>
      <div className="publish-step-body">
        <strong>{title}</strong>
        <span className="publish-step-detail">{detail}</span>
        {children}
      </div>
    </li>
  );
}

export type PublishReviewProps = {
  draftRevision: number | null;
  saved: boolean;
  saving: boolean;
  canSave: boolean;
  onSave?: () => void;
  onEditDraft?: () => void;
  services: PublishService[] | null;
  company: { businessSummary: string; requiredCustomerData: string; handoffRules: string } | null;
  objectiveText: string;
  instructionsText: string;
  gaps: number;
  /** Perguntas obrigatórias do Meu Assistente ainda em aberto. */
  missingQuestions?: readonly string[];
  published: boolean;
  publishing: boolean;
  publishedVersion: number | null;
  canEdit: boolean;
  approved: boolean;
  onApprovedChange: (value: boolean) => void;
  publishButton?: ReactNode;
  history: Array<{ version: number; label: string }>;
  restoreVersion: number;
  onRestoreVersionChange: (value: number) => void;
  restoreApproved: boolean;
  onRestoreApprovedChange: (value: boolean) => void;
  restoreDisabled: boolean;
  onRestore: () => void;
  message: string;
  messageRef: RefObject<HTMLParagraphElement | null>;
  unconfirmed: boolean;
  onCheckPublication: () => void;
};

/**
 * Conferência antes de publicar: quatro pontos com ícone e estado, a
 * autorização do dono e, recolhido, o histórico para restaurar.
 */
export function PublishReview(props: PublishReviewProps) {
  const services = props.services ?? [];
  return (
    <section className="publish-review" aria-label="Publicação do perfil">
      <ol className="publish-steps" aria-label="O que vai para o WhatsApp">
        <Step
          icon="edit"
          tone={props.saved ? 'done' : 'warning'}
          title="Rascunho"
          detail={
            props.saved
              ? `Salvo · revisão ${props.draftRevision ?? 1}`
              : 'Há alterações sem salvar. Salve antes de publicar.'
          }
        >
          {props.onSave || props.onEditDraft ? (
            <div className="publish-step-actions">
              {props.onEditDraft ? (
                <button type="button" className="publish-link" onClick={props.onEditDraft}>
                  Editar rascunho
                </button>
              ) : null}
              {props.onSave && !props.saved ? (
                <button
                  type="button"
                  className="publish-link"
                  disabled={!props.canSave}
                  onClick={props.onSave}
                >
                  {props.saving ? 'Salvando…' : 'Salvar rascunho'}
                </button>
              ) : null}
            </div>
          ) : null}
        </Step>
        <Step
          icon="tag"
          tone={services.length ? 'done' : 'pending'}
          title="Serviços e preços"
          detail={
            services.length === 0
              ? 'Nenhum serviço: a IA encaminha os pedidos de preço.'
              : services.length === 1
                ? '1 serviço'
                : `${services.length} serviços`
          }
        >
          {props.services ? (
            <section
              className="publish-services"
              aria-label="Configuração completa para testar e publicar"
            >
              {services.map((service) => (
                <span key={service.name} className="publish-chip">
                  <strong>{service.name}</strong>
                  <span>
                    {servicePriceLabel(service)}
                    {service.durationDays ? ` · ${service.durationDays} dias` : ''}
                  </span>
                </span>
              ))}
            </section>
          ) : null}
        </Step>
        <Step
          icon="building"
          tone={props.gaps ? 'warning' : 'done'}
          title="Dados da empresa"
          detail={
            props.gaps
              ? `Faltam ${props.gaps} ${props.gaps === 1 ? 'informação' : 'informações'} na conversa.`
              : 'Completos'
          }
        >
          {props.company ? (
            <details className="publish-details">
              <summary>Ver regras e dados</summary>
              <dl>
                <div>
                  <dt>Empresa</dt>
                  <dd>{props.company.businessSummary || 'Ainda não definido'}</dd>
                </div>
                <div>
                  <dt>Objetivo</dt>
                  <dd>{props.objectiveText || 'Ainda não definido'}</dd>
                </div>
                <div>
                  <dt>Dados para atender</dt>
                  <dd>{props.company.requiredCustomerData || 'Ainda não definidos'}</dd>
                </div>
                <div>
                  <dt>Encaminhamento e limites</dt>
                  <dd>{props.company.handoffRules || 'Ainda não definidos'}</dd>
                </div>
                {props.instructionsText ? (
                  <div>
                    <dt>Orientações</dt>
                    <dd>{props.instructionsText}</dd>
                  </div>
                ) : null}
              </dl>
            </details>
          ) : null}
        </Step>
        <Step
          icon="chat"
          tone={props.publishing ? 'busy' : props.published ? 'done' : 'pending'}
          title="No WhatsApp"
          detail={
            props.publishing
              ? 'Publicando…'
              : props.published
                ? 'Esta revisão já está ativa.'
                : props.publishedVersion
                  ? `Hoje atende com a versão ${props.publishedVersion}.`
                  : 'Ainda não publicado.'
          }
        />
      </ol>
      <MissingAssistantQuestions keys={props.missingQuestions ?? []} />
      {props.canEdit ? (
        <label className="publish-consent">
          <input
            type="checkbox"
            checked={props.approved}
            onChange={(event) => props.onApprovedChange(event.target.checked)}
          />
          <span>Conferi o rascunho salvo e autorizo os serviços, preços e regras no WhatsApp.</span>
        </label>
      ) : null}
      {props.canEdit ? props.publishButton : null}
      {props.message ? (
        <p ref={props.messageRef} className="publish-message" role="status" tabIndex={-1}>
          {props.message}
        </p>
      ) : null}
      {props.unconfirmed ? (
        <button
          type="button"
          className="secondary"
          disabled={props.publishing}
          onClick={props.onCheckPublication}
        >
          Consultar publicação
        </button>
      ) : null}
      {props.canEdit && props.history.length ? (
        <details className="publish-history">
          <summary>
            <Icon name="history" />
            Histórico e restauração
          </summary>
          <label>
            Recuperar versão anterior
            <select
              value={props.restoreVersion}
              onChange={(event) => props.onRestoreVersionChange(Number(event.target.value))}
            >
              <option value={0}>Selecione uma versão</option>
              {props.history.map((item) => (
                <option value={item.version} key={item.version}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="publish-history-confirm">
            <input
              type="checkbox"
              checked={props.restoreApproved}
              onChange={(event) => props.onRestoreApprovedChange(event.target.checked)}
            />
            Confirmo restaurar a versão selecionada no atendimento.
          </label>
          <button
            className="secondary"
            type="button"
            disabled={props.restoreDisabled}
            onClick={props.onRestore}
          >
            Restaurar versão aprovada
          </button>
        </details>
      ) : null}
    </section>
  );
}
