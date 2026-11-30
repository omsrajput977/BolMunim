import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseConfig } from '@/server/security';

const HealthResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({
    llm: z.boolean(),
    sttFile: z.boolean(),
    tts: z.boolean().optional(),
    supabase: z.boolean(),
    llmProvider: z.string().nullable(),
    sttFileProvider: z.string().nullable(),
    ttsProvider: z.string().nullable().optional(),
    timestamp: z.string(),
  }),
});

export async function GET() {
  const hasLlm = Boolean(process.env.LLM_API_KEY && process.env.LLM_API_KEY.trim().length > 0);
  const hasSttFile = Boolean(
    process.env.STT_FILE_API_KEY && process.env.STT_FILE_API_KEY.trim().length > 0
  );
  const sttFileProvider = hasSttFile ? (process.env.STT_FILE_PROVIDER || 'whisper') : null;
  const explicitTtsProvider = process.env.TTS_PROVIDER?.trim().toLowerCase() || '';
  const hasTtsKey = Boolean(
    process.env.TTS_API_KEY?.trim() ||
      ((explicitTtsProvider === '' || explicitTtsProvider === 'sarvam') &&
        sttFileProvider?.toLowerCase() === 'sarvam' &&
        hasSttFile)
  );
  const ttsProvider = hasTtsKey
    ? explicitTtsProvider || sttFileProvider || 'sarvam'
    : null;
  const hasSupabase = getSupabaseConfig() !== null;

  const payload = HealthResponseSchema.parse({
    ok: true,
    data: {
      llm: hasLlm,
      sttFile: hasSttFile,
      tts: Boolean(hasTtsKey && ttsProvider === 'sarvam'),
      supabase: hasSupabase,
      llmProvider: hasLlm ? (process.env.LLM_PROVIDER || 'anthropic') : null,
      sttFileProvider,
      ttsProvider: hasTtsKey && ttsProvider === 'sarvam' ? 'sarvam' : null,
      timestamp: new Date().toISOString(),
    },
  });

  return NextResponse.json(payload);
}
