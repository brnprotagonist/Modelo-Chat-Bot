import { useRef, useState } from 'react';
import { Button, Field, Section } from '../ui/index.js';
import { Feedback } from './shared.js';
import './whatsapp-link-card.css';

/**
 * Link `https://wa.me/<dígitos>` para o número exibido no painel. A mensagem
 * inicial, quando preenchida, vai em `?text=`. Sem dígitos não há link.
 */
export function whatsappLink(number: string, message = '') {
  const digits = number.replace(/\D/g, '');
  if (!digits) return null;
  const text = message.trim();
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}

export function WhatsAppLinkCard({ number }: { number: string }) {
  const [message, setMessage] = useState('');
  const [copy, setCopy] = useState<'copied' | 'selected' | null>(null);
  const linkText = useRef<HTMLParagraphElement>(null);
  const link = whatsappLink(number, message);
  if (!link) return null;

  async function copyLink(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopy('copied');
    } catch {
      if (linkText.current) window.getSelection()?.selectAllChildren(linkText.current);
      setCopy('selected');
    }
  }

  return (
    <Section title="Link para seus clientes">
      <p className="whatsapp-link-url" ref={linkText} data-testid="whatsapp-link">
        {link}
      </p>
      <div className="profile-form-actions">
        <Button variant="soft" onClick={() => void copyLink(link)}>
          Copiar link
        </Button>
        <a className="ui-button" data-variant="default" href={link} target="_blank" rel="noopener">
          Abrir
        </a>
      </div>
      {copy === 'copied' ? <Feedback tone="success">Copiado</Feedback> : null}
      {copy === 'selected' ? (
        <Feedback tone="error">Não deu para copiar. O link está selecionado: copie à mão.</Feedback>
      ) : null}
      <Field
        label="Mensagem inicial"
        optional
        control={(props) => (
          <input
            {...props}
            type="text"
            placeholder="Olá! Vim pelo Instagram"
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
              setCopy(null);
            }}
          />
        )}
      />
      <p className="profile-hint">
        Coloque no Instagram, no Google ou num QR code. Quem tocar abre uma conversa com a sua IA.
      </p>
    </Section>
  );
}
