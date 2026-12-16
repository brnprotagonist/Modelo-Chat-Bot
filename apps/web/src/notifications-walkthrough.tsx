import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Button } from './ui/index.js';
import {
  currentPushPlatform,
  detectPushPlatform,
  type PushPlatform,
} from './notifications-client.js';

/**
 * Passo a passo guiado de "Ativar notificações" (#515), no mesmo estilo do
 * tour do painel: um passo por vez, véu sobre a página e balão com o próximo
 * toque. No iPhone o alvo do toque vive fora do DOM (folha Compartilhar do
 * Safari), então o passo mostra a barra ou a folha como desenho destacado.
 */

export type NotificationGuideKind = PushPlatform;

export type NotificationGuideVisual = 'safari-share' | 'add-to-home' | 'open-icon';

export type NotificationGuideStep = {
  id: string;
  title: string;
  text: string;
  visual?: NotificationGuideVisual;
  /** Âncora `[data-notif-guide]` na página, quando o alvo é um elemento real. */
  anchor?: string;
  /** Rótulo da ação final (só no passo que pede a permissão). */
  actionLabel?: string;
};

export function notificationGuideKind(
  userAgent: string,
  standalone: boolean,
  maxTouchPoints = 0,
): NotificationGuideKind {
  return detectPushPlatform(userAgent, maxTouchPoints, standalone);
}

export function currentNotificationGuideKind(): NotificationGuideKind {
  return currentPushPlatform();
}

export type IosInstallPlatform = 'ios-safari' | 'ios-chrome' | 'ios-other-browser';

const iosShareStepText: Record<IosInstallPlatform, string> = {
  'ios-safari': 'Na barra do Safari, toque em Compartilhar.',
  'ios-chrome': 'Toque em Compartilhar, ao lado do endereço.',
  'ios-other-browser': 'Abra o menu do navegador e toque em Compartilhar.',
};

/**
 * Passos para instalar pelo ícone no iPhone/iPad. Com a folha aberta pela Web
 * Share API, o primeiro passo é "Adicionar à Tela de Início" dentro dela; sem
 * a folha, o primeiro passo mostra onde fica o Compartilhar de cada navegador.
 */
export function iosSafariGuideSteps(
  shared: boolean,
  platform: IosInstallPlatform = 'ios-safari',
): NotificationGuideStep[] {
  const addStep: NotificationGuideStep = {
    id: 'add-to-home',
    title: 'Adicionar à Tela de Início',
    text: 'Toque em Adicionar à Tela de Início.',
    visual: 'add-to-home',
  };
  const openStep: NotificationGuideStep = {
    id: 'open-icon',
    title: 'Abra a Pulso pelo ícone',
    text: 'Abra a Pulso pela Tela de Início e toque em Ativar notificações.',
    visual: 'open-icon',
  };
  if (shared) return [addStep, openStep];
  return [
    {
      id: 'share',
      title: 'Toque em Compartilhar',
      text: iosShareStepText[platform],
      visual: 'safari-share',
    },
    addStep,
    openStep,
  ];
}

/** Permissão negada no Android: como liberar no navegador e voltar. */
export function androidDeniedGuideSteps(): NotificationGuideStep[] {
  return [
    {
      id: 'unblock-address',
      title: 'Libere no endereço',
      text: 'Toque no ícone ao lado do endereço e abra Permissões.',
    },
    {
      id: 'unblock-notifications',
      title: 'Permita as notificações',
      text: 'Em Notificações, toque em Permitir e volte à Pulso.',
    },
  ];
}

/** Ícone opcional na tela inicial do Android, quando o navegador não disparou o aviso. */
export function androidHomeGuideSteps(): NotificationGuideStep[] {
  return [
    {
      id: 'home-menu',
      title: 'Toque no menu ⋮',
      text: 'Toque no menu ⋮ do navegador.',
    },
    {
      id: 'home-add',
      title: 'Coloque na tela inicial',
      text: 'Toque em Adicionar à tela inicial ou Instalar app.',
    },
  ];
}

/** Passos com o painel já aberto pelo ícone: o último pede a permissão. */
export function iosStandaloneGuideSteps(): NotificationGuideStep[] {
  return [
    {
      id: 'ready',
      title: 'Você abriu pelo ícone',
      text: 'É daqui que o iPhone entrega o aviso.',
      anchor: 'activate',
    },
    {
      id: 'activate',
      title: 'Ative os avisos',
      text: 'Toque em Ativar notificações e aceite o aviso.',
      anchor: 'activate',
      actionLabel: 'Ativar notificações',
    },
  ];
}

/** Abre a folha Compartilhar do painel; qualquer recusa volta para o desenho. */
export async function trySharePanel(): Promise<'shared' | 'fallback'> {
  const nav = navigator as Navigator & {
    share?: (data: { url: string; title: string }) => Promise<void>;
  };
  if (typeof nav.share !== 'function') return 'fallback';
  try {
    await nav.share({ url: window.location.href, title: 'Pulso' });
    return 'shared';
  } catch {
    return 'fallback';
  }
}

function ShareIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3v12M8 7l4-4 4 4M6 13v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6" />
    </svg>
  );
}

function SquarePlusIcon() {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

function GuideVisual({ visual }: { visual: NotificationGuideVisual }) {
  if (visual === 'safari-share') {
    return (
      <div className="notif-guide-visual notif-guide-safari" aria-hidden="true">
        <span className="notif-guide-safari-dot" />
        <span className="notif-guide-safari-dot" />
        <span className="notif-guide-highlight notif-guide-safari-share">
          <ShareIcon />
        </span>
      </div>
    );
  }
  if (visual === 'add-to-home') {
    return (
      <div className="notif-guide-visual notif-guide-sheet" aria-hidden="true">
        <span className="notif-guide-sheet-row">Copiar link</span>
        <span className="notif-guide-sheet-row notif-guide-highlight">
          <SquarePlusIcon /> Adicionar à Tela de Início
        </span>
      </div>
    );
  }
  return (
    <div className="notif-guide-visual notif-guide-home" aria-hidden="true">
      <span className="notif-guide-home-icon notif-guide-highlight">
        <img src="/pulso-mark.svg" alt="" width={34} height={34} />
      </span>
      <span>Pulso</span>
    </div>
  );
}

const PADDING = 10;
const GAP = 12;
const BALLOON_ESTIMATE = 230;

type Box = { left: number; top: number; width: number; height: number };

function measure(anchor: string): Box | null {
  const element = document.querySelector(`[data-notif-guide="${anchor}"]`);
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return null;
  const left = Math.max(0, rect.left - PADDING);
  const top = Math.max(0, rect.top - PADDING);
  return {
    left,
    top,
    width: Math.max(0, Math.min(rect.width + PADDING * 2, window.innerWidth - left)),
    height: Math.max(0, Math.min(rect.height + PADDING * 2, window.innerHeight - top)),
  };
}

function balloonPosition(box: Box | null, height: number): { left: number; top: number } {
  const width = Math.min(360, window.innerWidth - 24);
  const left = Math.max(
    12,
    Math.min((window.innerWidth - width) / 2, window.innerWidth - width - 12),
  );
  if (!box) return { left, top: Math.max(12, window.innerHeight - height - 12) };
  const below = box.top + box.height + GAP;
  const above = box.top - GAP - height;
  const top =
    below + height <= window.innerHeight
      ? below
      : above >= 12
        ? Math.max(12, above)
        : Math.max(12, Math.min(below, window.innerHeight - height - 12));
  return { left, top };
}

function focusables(container: HTMLElement) {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

export function NotificationWalkthrough({
  steps,
  busy = false,
  onClose,
  onAction,
}: {
  steps: NotificationGuideStep[];
  busy?: boolean;
  onClose: () => void;
  /** Ação do passo final (pedir a permissão); recebe o fim do passo guiado. */
  onAction: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [balloonHeight, setBalloonHeight] = useState(BALLOON_ESTIMATE);
  const balloonRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);

  const restoreFocus = useCallback(() => {
    document.getElementById('root')?.removeAttribute('inert');
    const target = returnFocusRef.current;
    if (target?.isConnected) {
      target.focus();
      return;
    }
    const fallback =
      document.querySelector<HTMLElement>('[data-notif-guide="activate"] button') ??
      Array.from(document.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('Enviar notificação de teste'),
      );
    fallback?.focus();
  }, []);

  useEffect(() => {
    document.getElementById('root')?.setAttribute('inert', '');
    return restoreFocus;
  }, [restoreFocus]);

  const step = steps[index] ?? null;
  const last = index + 1 >= steps.length;

  useLayoutEffect(() => {
    if (!step) return;
    setBox(step.anchor ? measure(step.anchor) : null);
    const frame = window.requestAnimationFrame(() => {
      balloonRef.current?.focus();
      setBalloonHeight(balloonRef.current?.offsetHeight || BALLOON_ESTIMATE);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [step]);

  useEffect(() => {
    if (!step?.anchor) return;
    let frame = 0;
    const refresh = () => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => setBox(measure(step.anchor!)));
    };
    window.addEventListener('resize', refresh);
    window.addEventListener('scroll', refresh, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('resize', refresh);
      window.removeEventListener('scroll', refresh, true);
    };
  }, [step]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const close = useCallback(() => {
    restoreFocus();
    onClose();
  }, [onClose, restoreFocus]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (event.key !== 'Tab' || !balloonRef.current) return;
    const items = focusables(balloonRef.current);
    if (!items.length) return;
    const first = items[0]!;
    const lastItem = items[items.length - 1]!;
    const current = document.activeElement;
    if (event.shiftKey && (current === first || current === balloonRef.current)) {
      event.preventDefault();
      lastItem.focus();
    } else if (!event.shiftKey && current === lastItem) {
      event.preventDefault();
      first.focus();
    }
  }

  if (!step) return null;
  const position = balloonPosition(box, balloonHeight);

  // Portal fora de `#root`: só assim o `inert` no app não prende o próprio balão.
  return createPortal(
    <div className="notif-guide-overlay" data-testid="notif-guide" data-step={index + 1}>
      {box ? (
        <div
          className="notif-guide-spotlight"
          style={{
            left: `${box.left}px`,
            top: `${box.top}px`,
            width: `${box.width}px`,
            height: `${box.height}px`,
          }}
          aria-hidden="true"
        />
      ) : (
        <div className="notif-guide-veil" aria-hidden="true" />
      )}
      <div
        className="notif-guide-balloon"
        ref={balloonRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="notif-guide-title"
        aria-describedby="notif-guide-text"
        tabIndex={-1}
        style={{ left: `${position.left}px`, top: `${position.top}px` }}
        onKeyDown={onKeyDown}
      >
        <div className="notif-guide-top">
          <span className="notif-guide-step">
            Passo {index + 1} de {steps.length}
          </span>
          <span className="notif-guide-progress" aria-hidden="true">
            {steps.map((item, positionIndex) => (
              <i key={item.id} data-on={positionIndex <= index ? '' : undefined} />
            ))}
          </span>
        </div>
        <h2 className="notif-guide-title" id="notif-guide-title">
          {step.title}
        </h2>
        <p className="notif-guide-text" id="notif-guide-text">
          {step.text}
        </p>
        {step.visual ? <GuideVisual visual={step.visual} /> : null}
        <div className="notif-guide-actions">
          <Button variant="ghost" onClick={close}>
            Pular
          </Button>
          {step.actionLabel ? (
            <Button variant="primary" onClick={onAction} disabled={busy}>
              {busy ? 'Ativando…' : step.actionLabel}
            </Button>
          ) : (
            <Button variant="primary" onClick={() => (last ? close() : setIndex(index + 1))}>
              {last ? 'Concluir' : 'Próximo'}
            </Button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
