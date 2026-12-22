import { describe, expect, it } from 'vitest';
import { whatsappLink } from '../src/profile/whatsapp-link-card.js';

describe('link wa.me do número conectado', () => {
  it.each([
    ['+55 13 99159-7588', 'https://wa.me/5513991597588'],
    ['+55 (13) 99159-7588', 'https://wa.me/5513991597588'],
    ['5513991597588', 'https://wa.me/5513991597588'],
    ['+1 555 000 0000', 'https://wa.me/15550000000'],
  ])('usa só os dígitos de %s', (label, link) => {
    expect(whatsappLink(label)).toBe(link);
  });

  it('codifica acentos, espaços e símbolos da mensagem inicial', () => {
    expect(whatsappLink('+55 13 99159-7588', 'Olá! Vim pelo Instagram & Google?')).toBe(
      'https://wa.me/5513991597588?text=Ol%C3%A1!%20Vim%20pelo%20Instagram%20%26%20Google%3F',
    );
  });

  it('não põe ?text= quando a mensagem está vazia ou só tem espaços', () => {
    expect(whatsappLink('+55 13 99159-7588', '')).toBe('https://wa.me/5513991597588');
    expect(whatsappLink('+55 13 99159-7588', '   ')).toBe('https://wa.me/5513991597588');
  });

  it('não monta link sem nenhum dígito', () => {
    expect(whatsappLink('Ainda não informado pela Meta')).toBeNull();
  });
});
