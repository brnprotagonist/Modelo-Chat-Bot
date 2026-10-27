import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, unlink, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CONFIGURATOR_MODEL,
  configuratorOutputSchema,
  createConfiguratorProvider,
  initialConfiguratorState,
  applyConfiguratorResult,
  companyBriefComplete,
} from '../apps/api/src/assistant-configurator.js';
import { createGatewayTranscriber } from '../apps/api/src/media-providers.js';
import { audioDuration } from '../apps/api/src/assistant-audio.js';

// Explicit real-provider smoke. No database, Meta, customer content or publication.
const fromClipboard = process.argv.includes('--from-clipboard');
let apiKey = process.env.ASSISTANT_CONFIGURATOR_API_KEY?.trim() ?? '';
let directory: string | undefined;
let audioPath: string | undefined;
try {
  if (fromClipboard) {
    if (process.platform !== 'win32') throw new Error('clipboard_smoke_requires_windows');
    apiKey = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', 'Get-Clipboard -Raw'],
      { encoding: 'utf8', windowsHide: true },
    ).trim();
    // Do not leave the authorized copied credential in the clipboard.
    execFileSync(
      'powershell.exe',
      [
        '-STA',
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::Clear()',
      ],
      { stdio: 'ignore', windowsHide: true },
    );
  }
  if (apiKey.length < 20 || /\s/.test(apiKey)) throw new Error('missing_configurator_credential');
  const baseURL = process.env.ASSISTANT_CONFIGURATOR_BASE_URL ?? 'https://ai-gateway.vercel.sh/v1';
  const provider = createConfiguratorProvider({
    apiKey,
    baseURL,
    transcribe: createGatewayTranscriber({
      aiGatewayApiKey: apiKey,
      aiGatewayBaseUrl: baseURL,
      transcriptionModel: 'google/gemini-3.5-transcribe',
    }),
  });
  const textResult = await provider.configure({
    state: initialConfiguratorState('Empresa sintética de validação'),
    message:
      'Dados da empresa: fazemos limpeza de estofados para residências. O objetivo é entender o pedido e encaminhar para orçamento humano. Não há preços fixos, tudo sob orçamento. Pedir nome, cidade e o tipo de estofado. Encaminhar ao humano quando pedir preço; nunca prometer valor, prazo ou disponibilidade.',
    signal: AbortSignal.timeout(30_000),
  });
  const state = applyConfiguratorResult(
    initialConfiguratorState('Empresa sintética de validação'),
    'Dados sintéticos da empresa informados.',
    textResult,
    'Empresa sintética de validação',
  );
  if (!companyBriefComplete(state.configuration)) throw new Error('company_brief_not_complete');
  const personalized = await provider.configure({
    state,
    message:
      'O assistente deve se chamar Lia e ter tom profissional e objetivo, com respostas curtas.',
    signal: AbortSignal.timeout(30_000),
  });
  const parsed = configuratorOutputSchema.parse(personalized.output);
  if (
    parsed.configuration.assistantName !== 'Lia' ||
    parsed.configuration.proposedCatalogEntries.some((item) => item.priceCents !== null)
  )
    throw new Error('unexpected_configuration');
  console.log(
    JSON.stringify({
      stage: 'text',
      status: 'passed',
      model: CONFIGURATOR_MODEL,
      schemaValidated: true,
      companyBeforePersonalization: true,
      inputTokens: textResult.inputTokens,
      outputTokens: textResult.outputTokens,
      actualCostUsd: textResult.actualCostUsd ?? null,
    }),
  );

  const audioFileIndex = process.argv.indexOf('--audio-file');
  const suppliedAudio = audioFileIndex >= 0 ? process.argv[audioFileIndex + 1] : undefined;
  if (!suppliedAudio && process.platform !== 'win32')
    throw new Error('provide_synthetic_audio_on_windows');
  if (!suppliedAudio) {
    directory = await mkdtemp(join(tmpdir(), 'pulso-configurator-smoke-'));
    audioPath = join(directory, 'synthetic.wav');
    const speech = `Add-Type -AssemblyName System.Speech; $speech = New-Object System.Speech.Synthesis.SpeechSynthesizer; try { $speech.SetOutputToWaveFile($env:ASSISTANT_SMOKE_AUDIO_PATH); $speech.Speak('I would like to name my assistant Lia.'); } finally { $speech.Dispose() }`;
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(speech, 'utf16le').toString('base64'),
      ],
      {
        windowsHide: true,
        stdio: 'ignore',
        timeout: 20_000,
        env: {
          SystemRoot: process.env.SystemRoot,
          WINDIR: process.env.WINDIR,
          PATH: process.env.PATH,
          TEMP: process.env.TEMP,
          TMP: process.env.TMP,
          ASSISTANT_SMOKE_AUDIO_PATH: audioPath,
        },
      },
    );
  }
  const bytes = await readFile(suppliedAudio ?? audioPath!);
  try {
    const seconds = audioDuration(bytes, 'audio/wav');
    const result = await provider.transcribe({
      bytes,
      mimeType: 'audio/wav',
      signal: AbortSignal.timeout(30_000),
    });
    if (!result.text.trim()) throw new Error('empty_transcription');
    console.log(
      JSON.stringify({
        stage: 'audio',
        status: 'passed',
        model: 'google/gemini-3.5-transcribe',
        durationSeconds: seconds,
        editableTranscriptReceived: true,
        inputTokens: result.inputTokens ?? null,
        outputTokens: result.outputTokens ?? null,
        actualCostUsd: result.actualCostUsd ?? null,
      }),
    );
  } finally {
    bytes.fill(0);
  }
} catch (error) {
  const value = error as {
    status?: number;
    message?: string;
    issues?: Array<{ path: unknown; code: unknown }>;
  };
  const message = String(value.message ?? 'smoke_failed')
    .split(apiKey || '\u0000')
    .join('[REDACTED]')
    .replace(/vck_[\w-]+/g, '[REDACTED]')
    .slice(0, 1000);
  console.error(
    JSON.stringify({
      status: 'failed',
      httpStatus: value.status && value.status >= 400 ? value.status : null,
      message,
      ...(Array.isArray(value.issues)
        ? { issues: value.issues.map(({ path, code }) => ({ path, code })) }
        : {}),
    }),
  );
  process.exitCode = 1;
} finally {
  if (audioPath) await unlink(audioPath).catch(() => undefined);
  if (directory) await rmdir(directory).catch(() => undefined);
}
