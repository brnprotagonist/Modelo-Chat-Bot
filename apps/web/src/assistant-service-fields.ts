/** Preço como o cliente lê: `R$ 2.000,00 por turma`; sem base, só o preço. */
export function formatServicePrice(service: {
  priceCents: number | null;
  chargedBy?: string | null | undefined;
}): string {
  const price =
    service.priceCents === null
      ? 'Sob orçamento'
      : (service.priceCents / 100).toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        });
  const chargedBy = service.chargedBy?.trim() ?? '';
  return [price, chargedBy].filter(Boolean).join(' ');
}

export type ServiceFieldErrors = {
  name?: string;
  price?: string;
  chargedBy?: string;
};

const serviceNamePattern = /^[\p{L}\p{N} .,&/()-]{2,100}$/u;

/**
 * Validação do pop-up "Adicionar serviço" com uma mensagem por campo.
 * Preço pode ficar vazio (sob orçamento) e `chargedBy` é opcional: preço com
 * base vazia é válido.
 */
export function validateServiceFields(input: {
  name: string;
  price: string;
  chargedBy: string;
  existingNames: readonly string[];
}): { errors: ServiceFieldErrors; name: string; priceCents: number | null; chargedBy: string } {
  const errors: ServiceFieldErrors = {};
  const name = input.name.trim();
  if (!serviceNamePattern.test(name)) errors.name = 'Informe o nome do serviço.';
  else if (
    input.existingNames.some(
      (item) => item.toLocaleLowerCase('pt-BR') === name.toLocaleLowerCase('pt-BR'),
    )
  )
    errors.name = 'Já existe um serviço com esse nome.';

  const raw = input.price.trim();
  const validCurrency = !raw || /^\d{1,7}(?:[,.]\d{1,2})?$/.test(raw);
  const priceCents = raw && validCurrency ? Math.round(Number(raw.replace(',', '.')) * 100) : null;
  if (
    raw &&
    (!validCurrency ||
      priceCents === null ||
      !Number.isSafeInteger(priceCents) ||
      priceCents < 100 ||
      priceCents > 100_000_000)
  )
    errors.price = 'Informe um preço válido, como 150 ou 150,00.';

  const chargedBy = input.chargedBy.trim();
  if (chargedBy.length > 40) errors.chargedBy = 'Use até 40 caracteres em Cobrado por.';

  return { errors, name, priceCents, chargedBy };
}
