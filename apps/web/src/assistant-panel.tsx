import type { ReactNode } from 'react';
import { Popup } from './ui/popup.js';
import type { IconName } from './ui/icons.js';

export function AssistantIcon({ name }: { name: 'send' | 'mic' | 'attach' | 'bot' | 'close' }) {
  return (
    <svg
      data-icon={name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      {name === 'send' ? <path d="m5 4 15 8-15 8 3-8-3-8Zm3 8h12" /> : null}
      {name === 'mic' ? (
        <>
          <rect x="9" y="3" width="6" height="12" rx="3" />
          <path d="M6 10v2a6 6 0 0 0 12 0v-2M12 18v3m-4 0h8" />
        </>
      ) : null}
      {name === 'attach' ? (
        <path d="m8 13 6-6a3 3 0 0 1 4 4l-8 8a5 5 0 0 1-7-7l9-9m-6 12 8-8" />
      ) : null}
      {name === 'bot' ? (
        <>
          <rect x="4" y="7" width="16" height="13" rx="4" />
          <path d="M12 3v4M8 13h1m6 0h1m-7 4h6M1 12v4m22-4v4" />
        </>
      ) : null}
      {name === 'close' ? <path d="m6 6 12 12M18 6 6 18" /> : null}
    </svg>
  );
}

/** Pop-up de edição do Meu Assistente, sobre o `Popup` do design system. */
export function AssistantPanel(props: {
  title: string;
  icon: IconName;
  description?: string;
  size?: 'default' | 'wide';
  open?: boolean;
  onClose: () => void;
  /** Ação principal fixa no rodapé, quando o pop-up tiver uma. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Popup
      title={props.title}
      icon={props.icon}
      {...(props.description ? { description: props.description } : {})}
      {...(props.size ? { size: props.size } : {})}
      open={props.open}
      onClose={props.onClose}
      {...(props.footer ? { footer: props.footer } : {})}
    >
      {props.children}
    </Popup>
  );
}
