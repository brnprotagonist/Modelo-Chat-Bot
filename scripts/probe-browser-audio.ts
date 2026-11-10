import { chromium } from '@playwright/test';
import { audioDuration } from '../apps/api/src/assistant-audio.js';
import { readFile, writeFile } from 'node:fs/promises';
import ts from 'typescript';

const browser = await chromium.launch({
  ...(process.env.BRAVE_EXECUTABLE_PATH
    ? { executablePath: process.env.BRAVE_EXECUTABLE_PATH }
    : {}),
});
try {
  const page = await browser.newPage();
  const speechPath = process.argv[process.argv.indexOf('--speech-file') + 1];
  const speech = process.argv.includes('--speech-file') ? [...(await readFile(speechPath!))] : null;
  const recording = await page.evaluate(async (speech) => {
    const context = new AudioContext();
    const oscillator = speech ? context.createBufferSource() : context.createOscillator();
    if (speech && oscillator instanceof AudioBufferSourceNode)
      oscillator.buffer = await context.decodeAudioData(new Uint8Array(speech).buffer);
    const destination = context.createMediaStreamDestination();
    oscillator.connect(destination);
    const recorder = new MediaRecorder(destination.stream, { mimeType: 'audio/webm;codecs=opus' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const result = new Promise<{ bytes: number[]; mimeType: string }>((resolve) => {
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: recorder.mimeType });
        resolve({ bytes: [...new Uint8Array(await blob.arrayBuffer())], mimeType: blob.type });
      };
    });
    recorder.start(1000);
    oscillator.start();
    await new Promise<void>((resolve) => {
      if (speech) oscillator.onended = () => resolve();
      else setTimeout(resolve, 2200);
    });
    recorder.stop();
    const value = await result;
    oscillator.stop();
    await context.close();
    return value;
  }, speech);
  const bytes = Buffer.from(recording.bytes);
  const helper = ts.transpileModule(
    await readFile(new URL('../apps/web/src/assistant-recording.ts', import.meta.url), 'utf8'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } },
  ).outputText;
  await page.addScriptTag({
    type: 'module',
    content: helper + '\nglobalThis.prepareRecordedAudio = prepareRecordedAudio;',
  });
  const normalized = await page.evaluate(async (recording) => {
    const prepare = (
      globalThis as unknown as {
        prepareRecordedAudio(blob: Blob): Promise<{ blob: Blob; durationSeconds: number }>;
      }
    ).prepareRecordedAudio;
    const result = await prepare(
      new Blob([new Uint8Array(recording.bytes)], { type: recording.mimeType }),
    );
    return {
      bytes: [...new Uint8Array(await result.blob.arrayBuffer())],
      mimeType: result.blob.type,
      durationSeconds: result.durationSeconds,
    };
  }, recording);
  const normalizedDuration = audioDuration(Buffer.from(normalized.bytes), normalized.mimeType);
  if (normalized.mimeType !== 'audio/wav' || normalizedDuration !== normalized.durationSeconds)
    throw new Error('normalized_audio_not_accepted');
  if (process.argv.includes('--output')) {
    const output = process.argv[process.argv.indexOf('--output') + 1];
    if (!output) throw new Error('missing_output');
    await writeFile(output, Buffer.from(normalized.bytes));
  }
  try {
    console.log(
      JSON.stringify({
        bytes: bytes.length,
        mimeType: recording.mimeType,
        seconds: audioDuration(bytes, recording.mimeType.split(';')[0]!),
        normalizedSeconds: normalizedDuration,
        normalizedBytes: normalized.bytes.length,
      }),
    );
  } catch (error) {
    console.log(
      JSON.stringify({
        bytes: bytes.length,
        mimeType: recording.mimeType,
        error: (error as Error).message,
      }),
    );
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
