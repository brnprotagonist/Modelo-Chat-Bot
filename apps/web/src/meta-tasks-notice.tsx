import { useId, useState } from 'react';
import './meta-tasks-notice.css';

/** A frase que o dono precisa ler uma vez, logo depois de conectar (#402). */
export const metaTasksLead =
  'A Meta mostra uma lista de tarefas no Gerenciador do WhatsApp. Você não precisa fazer nenhuma para a Pulso funcionar.';

/** A explicação curta do "Por quê?". */
export const metaTasksWhy =
  'A Pulso responde quem chama primeiro, e isso não depende dessas tarefas. A verificação da empresa só serve para quem quer mandar muitas mensagens por iniciativa própria.';

/**
 * Aviso de que as tarefas da Meta não são obrigatórias. O "Por quê?" é um
 * botão com `aria-expanded`: abre e fecha pelo teclado, sem sair da página.
 * `collapsed` é a versão compacta para caber dentro de uma aba do Perfil da
 * empresa, com a mesma frase e a mesma explicação.
 */
export function MetaTasksNotice({ collapsed = false }: { collapsed?: boolean }) {
  const [open, setOpen] = useState(false);
  const whyId = useId();
  return (
    <section
      className="meta-tasks-notice"
      data-collapsed={collapsed ? 'true' : 'false'}
      data-testid="meta-tasks-notice"
      aria-label="Tarefas da Meta"
    >
      <p className="meta-tasks-notice-lead">{metaTasksLead}</p>
      <button
        type="button"
        className="meta-tasks-notice-toggle"
        aria-expanded={open}
        aria-controls={whyId}
        onClick={() => setOpen((current) => !current)}
      >
        Por quê?
      </button>
      <p className="meta-tasks-notice-why" id={whyId} hidden={!open}>
        {metaTasksWhy}
      </p>
    </section>
  );
}
