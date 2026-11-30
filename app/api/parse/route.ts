import { NextRequest, NextResponse } from 'next/server';
import { ParseRequestBodySchema, ServerLlmProvider } from '@/nlu/llmClient';

export async function POST(req: NextRequest) {
  let rawText = '';
  try {
    rawText = await req.text();
    if (rawText.length > 16_384) {
      return NextResponse.json(
        { ok: false, error: 'Payload too large' },
        { status: 413 }
      );
    }
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid request body' }, { status: 400 });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON' }, { status: 400 });
  }

  const parsed = ParseRequestBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid input' },
      { status: 400 }
    );
  }

  const provider = new ServerLlmProvider();
  const result = await provider.parse(parsed.data);

  if (process.env.NODE_ENV === 'development') {
    const first = result.intents[0];
    console.info('[voice] parse', JSON.stringify(parsed.data.transcript), '=>', first?.type, JSON.stringify(first?.slots ?? {}));
  }

  return NextResponse.json({
    ok: true,
    data: {
      ...result,
      parserUsed: provider.isConfigured() ? `llm:${provider.name}` : 'rules-basic-mode',
    },
  });
}
