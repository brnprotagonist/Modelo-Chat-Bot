import { readFile } from 'node:fs/promises';
import { createGatewayTranscriber } from '../apps/api/src/media-providers.js';
import { audioDuration } from '../apps/api/src/assistant-audio.js';
import {
  applyConfiguratorResult,
  createConfiguratorProvider,
  initialConfiguratorState,
} from '../apps/api/src/assistant-configurator.js';
import { simulateAssistant } from '../apps/api/src/assistant-simulation.js';
import { createEveSalesDecider } from '../apps/api/src/sales/eve.js';
import { parseSalesProviderEnv } from '../apps/api/src/config/env.js';

// Explicit synthetic smoke: at most one transcription, one configurator extraction and one sales turn.
const calls = { transcription: 0, configuration: 0, sales: 0 };
let stage = 'setup';
try {
  const file = process.argv[process.argv.indexOf('--audio-file') + 1];
  if (!process.argv.includes('--audio-file') || !file) throw new Error('missing_synthetic_audio');
  const bytes = await readFile(file);
  const seconds = audioDuration(bytes, 'audio/wav');
  const key = process.env.ASSISTANT_CONFIGURATOR_API_KEY;
  if (!key) throw new Error('missing_configurator_credential');
  const provider = createConfiguratorProvider({
    apiKey: key,
    baseURL: process.env.ASSISTANT_CONFIGURATOR_BASE_URL ?? 'https://ai-gateway.vercel.sh/v1',
    transcribe: createGatewayTranscriber({
      aiGatewayApiKey: key,
      aiGatewayBaseUrl:
        process.env.ASSISTANT_CONFIGURATOR_BASE_URL ?? 'https://ai-gateway.vercel.sh/v1',
      transcriptionModel:
        process.env.ASSISTANT_CONFIGURATOR_TRANSCRIPTION_MODEL ?? 'google/gemini-3.5-transcribe',
    }),
  });
  stage = 'transcription';
  calls.transcription++;
  const transcription = await provider.transcribe({
    bytes,
    mimeType: 'audio/wav',
    signal: AbortSignal.timeout(30_000),
  });
  bytes.fill(0);
  const text = transcription.text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (
    !/consultoria/.test(text) ||
    !/treinamento/.test(text) ||
    !/150|cento e cinquenta/.test(text) ||
    !/550|quinhentos e cinquenta/.test(text) ||
    !/3|tres/.test(text)
  )
    throw new Error('transcription_content_mismatch');
  const company = 'Empresa sintética de segurança do trabalho';
  const state = initialConfiguratorState(company);
  state.configuration = {
    ...state.configuration,
    assistantName: 'Lia',
    businessSummary: 'Segurança do trabalho, consultoria e treinamentos empresariais.',
    objectiveText:
      'Informar os serviços e preços fixos e avançar a venda sem perguntas desnecessárias.',
    personality: 'PROFESSIONAL_DIRECT',
    requiredCustomerData: 'Nome e serviço desejado.',
    handoffRules:
      'Encaminhe apenas solicitações fora dos serviços ou que precisem de orçamento especial. Pode informar os preços fixos.',
    pendingFields: ['pricing'],
    companyFieldsReviewed: ['business', 'objective', 'customerData', 'handoff'],
  };
  stage = 'configuration';
  calls.configuration++;
  const result = await provider.configure({
    state,
    message: transcription.text,
    signal: AbortSignal.timeout(30_000),
  });
  const next = applyConfiguratorResult(state, transcription.text, result, company);
  const entries = next.configuration.proposedCatalogEntries;
  if (
    !entries.some(
      (item) => /consultoria/i.test(item.name) && item.priceCents === 15000 && item.unit === 'UNIT',
    ) ||
    !entries.some(
      (item) =>
        /treinamento/i.test(item.name) &&
        item.priceCents === 55000 &&
        item.unit === 'COURSE' &&
        item.durationDays === 3,
    )
  )
    throw new Error('commercial_extraction_mismatch');
  const configuration = next.configuration;
  const companyConfiguration = {
    businessSummary: configuration.businessSummary,
    pricingPolicy: configuration.pricingPolicy,
    requiredCustomerData: configuration.requiredCustomerData,
    handoffRules: configuration.handoffRules,
    catalogEntries: entries,
    configuratorRevision: 1,
  };
  const env = parseSalesProviderEnv();
  if (env.SALES_AGENT_RUNTIME !== 'eve') throw new Error('expected_existing_eve_runtime');
  const decide = createEveSalesDecider({
    host: env.EVE_AGENT_URL,
    username: env.EVE_AGENT_BASIC_USERNAME,
    password: env.EVE_AGENT_BASIC_PASSWORD!,
  });
  stage = 'sales';
  const reply = await simulateAssistant({
    tenant: { id: '00000000-0000-4000-8000-000000000028', name: company },
    draft: {
      assistantName: 'Lia',
      personality: 'PROFESSIONAL_DIRECT',
      objectiveText: configuration.objectiveText,
      instructionsText: configuration.instructionsText,
      revision: 1,
      companyConfiguration,
    },
    playbook: null,
    approvedCatalog: [],
    messages: [
      { role: 'user', content: 'Quanto custa o treinamento empresarial completo de três dias?' },
    ],
    decider: {
      model: env.AI_GATEWAY_MODEL,
      decide: (context) => {
        calls.sales++;
        return decide(context);
      },
    },
  });
  if (!/550/.test(reply.join(' ')) || Object.values(calls).some((count) => count !== 1))
    throw new Error('draft_price_not_used');
  console.log(
    JSON.stringify({
      status: 'passed',
      calls,
      audioSeconds: seconds,
      transcript: transcription.text,
      extractedServices: entries,
      salesReply: reply,
      configuratorInputTokens: result.inputTokens,
      configuratorOutputTokens: result.outputTokens,
      externalSend: false,
      databaseWrites: false,
    }),
  );
} catch (error) {
  const safeReasons = [
    'missing_synthetic_audio',
    'missing_configurator_credential',
    'transcription_content_mismatch',
    'commercial_extraction_mismatch',
    'expected_existing_eve_runtime',
    'draft_price_not_used',
  ];
  console.error(
    JSON.stringify({
      status: 'failed',
      stage,
      calls,
      reason:
        error instanceof Error && safeReasons.includes(error.message)
          ? error.message
          : 'provider_or_validation_failed',
    }),
  );
  process.exitCode = 1;
}
