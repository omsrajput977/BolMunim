import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseConfig } from '@/server/security';

const HealthResponseSchema = z.object({
  ok: z.literal(true),
  data: z.object({
    llm: z.boolean(),
    sttFile: z.boolean(),
    supabase: z.boolean(),
    llmProvider: z.string().nullable(),
    sttFileProvider: z.string().nullable(),
    timestamp: z.string(),
  }),
});

export async function GET() {
  const hasLlm = Boolean(process.env.LLM_API_KEY && process.env.LLM_API_KEY.trim().length > 0);
  const hasSttFile = Boolean(
    process.env.STT_FILE_API_KEY && process.env.STT_FILE_API_KEY.trim().length > 0
  );
  const hasSupabase = getSupabaseConfig() !== null;

  const payload = HealthResponseSchema.parse({
    ok: true,
    data: {
      llm: hasLlm,
      sttFile: hasSttFile,
      supabase: hasSupabase,
      llmProvider: hasLlm ? (process.env.LLM_PROVIDER || 'anthropic') : null,
      sttFileProvider: hasSttFile ? (process.env.STT_FILE_PROVIDER || 'whisper') : null,
      timestamp: new Date().toISOString(),
    },
  });

  return NextResponse.json(payload);
}
