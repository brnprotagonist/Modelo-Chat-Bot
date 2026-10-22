export type PreviewPersonality = 'FRIENDLY_CLOSE' | 'PROFESSIONAL_DIRECT' | 'CASUAL_WELCOMING';

// Illustrative local replies. Never claim that they execute the draft's free-text instructions.
export function guidedAssistantReply(
  message: string,
  personality: PreviewPersonality,
  objectiveText: string,
): string {
  const normalized = message.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const goal = objectiveText.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/\b(humano|atendente|pessoa|falar com alguem|reclamac(?:ao|oes))\b/u.test(normalized)) {
    return 'Entendi. Posso registrar seu pedido para a equipe assumir o atendimento. Nesta prévia, nenhum encaminhamento é realizado.';
  }
  if (/\b(orcamento|preco|precos|valor|valores|quanto custa|desconto)\b/u.test(normalized)) {
    return 'Claro! Me conte qual serviço você procura e os detalhes do pedido. A equipe precisa confirmar os valores antes de qualquer proposta.';
  }
  if (/\b(agendar|agendamento|marcar|horario|reservar|reserva)\b/u.test(normalized)) {
    return 'Qual dia e horário você prefere? Posso coletar sua preferência para a equipe verificar, sem confirmar um agendamento.';
  }
  if (/\b(oi|ola|bom dia|boa tarde|boa noite)\b/u.test(normalized)) {
    const greeting =
      personality === 'PROFESSIONAL_DIRECT'
        ? 'Olá. Como posso ajudar?'
        : personality === 'CASUAL_WELCOMING'
          ? 'Oi! Que bom ter você por aqui. Como posso ajudar?'
          : 'Oi! Seja bem-vindo. Como posso ajudar você hoje?';
    if (/agend|reserv/u.test(goal)) return greeting + ' Gostaria de solicitar um horário?';
    if (/orcament|venda/u.test(goal))
      return greeting + ' Quer contar o que precisa para um orçamento?';
    return greeting;
  }
  return 'Esta é uma prévia de roteiro, sem IA. Para avaliar como o assistente entende perguntas livres e suas instruções, salve o rascunho e use “Teste com IA”.';
}
