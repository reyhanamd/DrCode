import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { DEFAULT_GEMINI_MODEL, getGeminiClient } from '@/lib/gemini-server';

const assistantSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().min(1).max(2000),
      })
    )
    .min(1)
    .max(16),
  contextSummary: z.string().max(1000).optional(),
});

export async function POST(req: NextRequest) {
  let input: z.infer<typeof assistantSchema>;
  try {
    input = assistantSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid assistant request.' }, { status: 400 });
  }

  const startMs = Date.now();
  try {
    const ai = getGeminiClient();
    const transcript = input.messages
      .map((m) => `${m.role === 'user' ? 'Developer' : 'DrCode'}: ${m.content}`)
      .join('\n\n');

    const interaction = await ai.interactions.create({
      model: DEFAULT_GEMINI_MODEL,
      system_instruction:
        'You are DrCode, a helpful open-source engineering assistant inside the DrCode dashboard. Answer concisely (2-4 short sentences unless asked for detail), never fabricate scan metrics or PR numbers, and remind users to paste a GitHub URL if they want a live repository scan.',
      input: [
        input.contextSummary ? `Workspace context:\n${input.contextSummary}\n` : '',
        'Conversation:',
        transcript,
      ]
        .filter(Boolean)
        .join('\n'),
      store: false,
    });

    return NextResponse.json({
      model: DEFAULT_GEMINI_MODEL,
      latencyMs: Date.now() - startMs,
      reply: interaction.output_text?.trim() || 'No response returned.',
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Assistant request failed.' },
      { status: 500 }
    );
  }
}
