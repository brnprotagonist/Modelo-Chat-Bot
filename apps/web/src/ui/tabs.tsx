import { useId, useState, type ReactNode } from 'react';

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

/** Abas no estilo do seletor segmentado do protótipo, com painel por aba. */
export function Tabs({ label, tabs, initial, onChange }: TabsProps) {
  const base = useId();
  const [active, setActive] = useState(() => initial ?? tabs[0]?.id ?? '');
  const current = tabs.find((tab) => tab.id === active) ?? tabs[0];

  return (
    <div className="ui-tabs" data-testid="ui-tabs">
      <div className="ui-tablist" role="tablist" aria-label={label}>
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
            onClick={() => {
              setActive(tab.id);
              onChange?.(tab.id);
            }}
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
        >
          {current.content}
        </div>
      ) : null}
    </div>
  );
}
