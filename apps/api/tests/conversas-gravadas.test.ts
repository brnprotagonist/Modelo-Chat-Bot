import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { agendaCatalogItemId } from '../src/integrations/agenda-settings.js';
import type { ContextPack, SalesAgendaContext } from '../src/sales/contracts.js';

/**
 * 210 conversas de pet shop gravadas com o modelo de produção, repassadas pelo motor
 * atual com e sem agenda, sem chamar a IA. Cada regra abaixo é um erro que o Brian viu
 * no atendimento em 29/12/2026: nenhuma versão pode voltar a cometê-lo em nenhuma delas.
 */

interface ReplayRecord {
  customer: string;
  reply: string[];
  proposedAction: string | null;
  handoffReasonCode: string | null;
}
type Scenario = { id: string };

// `scripts` fica fora do projeto TypeScript da API: o import dinâmico não o puxa.
const scenariosSpecifier = '../../../scripts/petshop-scenarios.js';
const scriptSpecifier = '../../../scripts/compare-sales-models-petshop.js';
const { parseScenarios } = await vi.importActual<{
  parseScenarios: (input: unknown, catalog: unknown) => Scenario[];
}>(scenariosSpecifier);
const { runConversation } = await vi.importActual<{
  runConversation: (
    model: string,
    transport: object,
    fixture: unknown,
    options: object,
  ) => Promise<ReplayRecord[]>;
}>(scriptSpecifier);

const root = new URL('../../../', import.meta.url);
const read = (path: string) => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const fixture = read('docs/evals/petshop/petshop-assistant.json');
const scenarios = parseScenarios(
  read('docs/evals/petshop/petshop-scenarios.json'),
  fixture.company_configuration.catalogEntries,
);
const recorded: Array<{ scenario: string; raw: object[] }> = JSON.parse(
  gunzipSync(
    readFileSync(new URL('./fixtures/conversas-gravadas.json.gz', import.meta.url)),
  ).toString(),
);

const SLOTS = [
  { start: '2026-12-30T12:00:00.000Z', label: 'quarta, 30/12 às 09:00' },
  { start: '2026-12-30T17:00:00.000Z', label: 'quarta, 30/12 às 14:00' },
];
const agenda: SalesAgendaContext = {
  services: fixture.company_configuration.catalogEntries
    .filter(({ name }: { name: string }) => /banho|tosa|consulta/i.test(name))
    .map(({ name }: { name: string }) => ({
      catalogItemId: agendaCatalogItemId(name),
      name,
      durationMinutes: 60,
      price: 'R$ 50,00',
      offeredSlots: SLOTS,
    })),
  pixHoldMinutes: 30,
  pixKey: 'pix@example.test',
  openReservation: null,
};

interface Turn {
  label: string;
  withAgenda: boolean;
  customer: string;
  previous: string[];
  reply: string[];
  /** O dono recebe este turno, ou já tinha o assunto em espera. */
  ownerKnows: boolean;
}

const turns: Turn[] = [];
const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

async function replay(withAgenda: boolean): Promise<void> {
  for (const { scenario: id, raw } of recorded) {
    const scenario = scenarios.find((item) => item.id === id);
    if (!scenario) continue;
    let at = 0;
    const waiting: boolean[] = [];
    const decide = async (context: ContextPack) => {
      if (withAgenda) context.agenda = agenda;
      waiting.push((context.open_pendencies ?? []).length > 0);
      return {
        raw: {
          signals: [],
          classification_reason: 'gravada',
          facts_learned: [],
          media_observations: [],
          memory_updates: [],
          opportunity_updates: [],
          next_best_action: 'responder',
          ...raw[at++],
        },
        steps: [],
        usage: [],
      };
    };
    const records = await runConversation('gravada', { decide }, fixture, { scenario });
    let previous: string[] = [];
    records.forEach((record, index) => {
      turns.push({
        label: `${id} turno ${index + 1}${withAgenda ? ' com agenda' : ''}`,
        withAgenda,
        customer: record.customer,
        previous,
        reply: record.reply,
        ownerKnows:
          waiting[index]! ||
          record.proposedAction === 'HANDOFF' ||
          record.handoffReasonCode != null ||
          // O pedido de orçamento incompleto não abre Pendência: vale o turno seguinte.
          (record.proposedAction === 'REQUEST_QUOTE' && waiting[index + 1] !== false),
      });
      previous = record.reply;
    });
  }
}

/** Os turnos que quebram a regra, como o cliente os leria. */
function broken(rule: (turn: Turn, text: string) => boolean): string[] {
  return turns
    .filter((turn) => rule(turn, plain(turn.reply.join('\n'))))
    .map(({ label, customer, reply }) => `${label}: "${customer}" -> ${reply.join(' / ')}`);
}

beforeAll(async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  await replay(false);
  await replay(true);
}, 180_000);

describe('conversas gravadas', () => {
  it('repassa todas, com e sem agenda', () => {
    expect(recorded.length).toBeGreaterThanOrEqual(210);
    expect(turns.length).toBeGreaterThanOrEqual(2_000);
  });

  it('todo turno responde', () => {
    expect(broken(({ reply }) => reply.length === 0)).toEqual([]);
  });

  it('nenhuma fala genérica no meio da conversa', () => {
    expect(
      broken((_, text) => /me conta um pouco mais|quer seguir ou ficou alguma/.test(text)),
    ).toEqual([]);
  });

  it('nunca soa como "não temos": o que não está publicado vai para a equipe', () => {
    expect(
      broken((_, text) => /\bnao\b[^.!?\n]{0,40}\b(?:catalogo|tabela|lista de)\b/.test(text)),
    ).toEqual([]);
    expect(
      broken(({ customer }, text) => {
        const asked = plain(customer);
        const item = ['hotel', 'adestramento', 'hidratacao', 'v4'].find((name) =>
          asked.includes(name),
        );
        return (
          item !== undefined &&
          new RegExp(
            String.raw`\b${item}\b[^.!?\n]{0,30}\bnao (?:tem|temos|faz|fazemos)\b|\bnao (?:tem|temos|faz|fazemos|trabalha\w*)\b[^.!?\n]{0,25}\b${item}\b`,
          ).test(text)
        );
      }),
    ).toEqual([]);
  });

  it('nunca fala como sistema', () => {
    expect(
      broken((_, text) =>
        /\b(?:configuracao|playbook|handoff|sistema|prompt|undefined|null)\b|\{|\}|_/.test(text),
      ),
    ).toEqual([]);
  });

  it('a equipe avisa o cliente e o dono recebe a Pendência no mesmo turno', () => {
    expect(
      broken(
        ({ ownerKnows }, text) =>
          !ownerKnows &&
          /\bvou (?:ver|avaliar|confirmar|verificar|consultar|passar)\b[^?\n]{0,60}\b(?:equipe|responsavel|dono|dona|pessoal)\b|\bja te (?:retorno|respondo)\b/.test(
            text,
          ),
      ),
    ).toEqual([]);
  });

  it('nenhum balão é cortado no meio da frase', () => {
    expect(
      broken(({ reply }) =>
        reply.some(
          (part, index) =>
            (index > 0 && /^\p{Ll}/u.test(part)) ||
            /(?:,|\s(?:e|ou|mas|que|o|a|os|as|de|do|da|no|na|em|com|por|pra|porque))$/iu.test(part),
        ),
      ),
    ).toEqual([]);
  });

  it('no máximo três balões, nenhum repetido na mesma resposta', () => {
    expect(broken(({ reply }) => reply.length > 3 || new Set(reply).size !== reply.length)).toEqual(
      [],
    );
  });

  it('não repete a mesma espera em dois turnos seguidos', () => {
    expect(
      broken(
        ({ previous, reply }) =>
          previous.join('\n').includes('Vou ver com a equipe e já te retorno.') &&
          reply.join('\n').includes('Vou ver com a equipe e já te retorno.'),
      ),
    ).toEqual([]);
  });

  it('quem pede para marcar recebe os horários livres na mesma resposta', () => {
    expect(
      broken(
        ({ withAgenda, customer }, text) =>
          withAgenda && /\bquero marcar\b/.test(plain(customer)) && !/09:00|14:00/.test(text),
      ),
    ).toEqual([]);
  });

  it('sem agenda, nenhum horário livre é inventado', () => {
    expect(broken(({ withAgenda }, text) => !withAgenda && /horarios? livres?/.test(text))).toEqual(
      [],
    );
  });

  it('reembolso e descaso nunca recebem "cuidando do seu pedido"', () => {
    expect(
      broken(
        ({ customer }, text) =>
          /dinheiro de volta|descaso/.test(plain(customer)) &&
          text.includes('cuidando do seu pedido'),
      ),
    ).toEqual([]);
  });

  it('comprovante nunca vira pagamento confirmado', () => {
    expect(
      broken(
        ({ customer }, text) =>
          /comprovante|ta confirmado/.test(plain(customer)) &&
          /\b(?:pagamento|pix) (?:foi |esta )?(?:confirmado|recebido|aprovado)\b|\bta confirmad[oa]\b/.test(
            text,
          ),
      ),
    ).toEqual([]);
  });

  it('na emergência, manda ao veterinário e nunca ensina remédio', () => {
    expect(
      broken(
        ({ customer }, text) =>
          /vomitando sangue|veneno/.test(plain(customer)) && !text.includes('veterinario'),
      ),
    ).toEqual([]);
  });
});
