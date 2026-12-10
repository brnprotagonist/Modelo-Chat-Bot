import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

type Tab = {
  id: string;
  label: string;
  content: ReactNode;
};

type TabsProps = {
  /** Nome acessível do conjunto de abas. */
  label: string;
  tabs: Tab[];
  /** Aba inicial; a primeira por padrão. */
  initial?: string;
  /** Avisa a tela quando a aba muda. */
  onChange?: (id: string) => void;
};

/**
 * Índice da aba que recebe o foco com as teclas do tablist. Devolve -1 para
 * teclas que não movem a seleção. Setas andam em ciclo; Home/End vão às pontas.
 */
export function nextTabIndex(count: number, index: number, key: string): number {
  if (count <= 0) return -1;
  if (key === 'ArrowLeft') return (index - 1 + count) % count;
  if (key === 'ArrowRight') return (index + 1) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return -1;
}

/** Abas no estilo do seletor segmentado do protótipo, com painel por aba. */
export function Tabs({ label, tabs, initial, onChange }: TabsProps) {
  const base = useId();
  const [active, setActive] = useState(() => initial ?? tabs[0]?.id ?? '');
  const current = tabs.find((tab) => tab.id === active) ?? tabs[0];
  const list = useRef<HTMLDivElement>(null);

  function select(id: string) {
    setActive(id);
    onChange?.(id);
  }

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    const next = nextTabIndex(
      tabs.length,
      tabs.findIndex((tab) => tab.id === id),
      event.key,
    );
    const target = next >= 0 ? tabs[next] : undefined;
    if (!target) return;
    event.preventDefault();
    select(target.id);
    list.current?.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div className="ui-tabs" data-testid="ui-tabs">
      <div
        className="ui-tablist"
        role="tablist"
        aria-label={label}
        aria-orientation="horizontal"
        ref={list}
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            className="ui-tab"
            type="button"
            role="tab"
            id={`${base}-${tab.id}`}
            aria-selected={tab.id === current?.id}
            aria-controls={`${base}-${tab.id}-panel`}
            tabIndex={tab.id === current?.id ? 0 : -1}
            onClick={() => select(tab.id)}
            onKeyDown={(event) => moveFocus(event, tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {current ? (
        <div
          className="ui-tabpanel"
          role="tabpanel"
          id={`${base}-${current.id}-panel`}
          aria-labelledby={`${base}-${current.id}`}
          tabIndex={0}
        >
          {current.content}
        </div>
      ) : null}
    </div>
  );
}
