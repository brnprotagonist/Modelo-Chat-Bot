import { servicePriceLabel, type PublishService } from './assistant-publish-review.js';
import { Button, Icon } from './ui/index.js';
import './assistant-service-list.css';

/**
 * Serviços do rascunho em cartões. Adicionar e editar abrem o pop-up de
 * serviço; nada é publicado daqui.
 */
export function AssistantServiceList({
  services,
  highlightName,
  canEdit,
  label = 'Serviços do rascunho',
  emptyAction = true,
  onAdd,
  onEdit,
  onRemove,
}: {
  services: PublishService[];
  highlightName: string;
  canEdit: boolean;
  label?: string;
  /** `false` quando o título da lista já traz o botão de adicionar. */
  emptyAction?: boolean;
  onAdd: () => void;
  onEdit: (index: number) => void;
  onRemove: (index: number) => void;
}) {
  if (!services.length) {
    return (
      <div className="service-list-empty">
        <span className="service-list-empty-icon">
          <Icon name="tag" />
        </span>
        <div>
          <strong>Nenhum serviço ainda</strong>
          <p>Conte o que você vende e por quanto; a IA só repete o preço que você aprovar.</p>
        </div>
        {canEdit && emptyAction ? (
          <Button variant="soft" onClick={onAdd}>
            <Icon name="plus" />
            Adicionar o primeiro serviço
          </Button>
        ) : null}
      </div>
    );
  }
  const highlight = highlightName.toLocaleLowerCase('pt-BR');
  return (
    <ul className="service-list" aria-label={label}>
      {services.map((service, index) => (
        <li
          key={`${service.name}-${index}`}
          className={
            highlight && service.name.toLocaleLowerCase('pt-BR') === highlight
              ? 'is-new'
              : undefined
          }
        >
          <span className="service-list-icon">
            <Icon name="tag" />
          </span>
          <div className="service-list-copy">
            <strong>{service.name}</strong>
            <span className="service-list-price">
              {servicePriceLabel(service)}
              {service.durationDays ? ` · ${service.durationDays} dias` : ''}
            </span>
            {service.scope ? <small>{service.scope}</small> : null}
          </div>
          {canEdit ? (
            <div className="service-list-actions">
              <button
                type="button"
                aria-label={`Editar ${service.name}`}
                title="Editar"
                onClick={() => onEdit(index)}
              >
                <Icon name="edit" />
              </button>
              <button
                type="button"
                className="is-danger"
                aria-label={`Remover ${service.name}`}
                title="Remover"
                onClick={() => onRemove(index)}
              >
                <Icon name="trash" />
              </button>
            </div>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
