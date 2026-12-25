import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  NVIDIA_FAST_MODEL,
  NVIDIA_REPAIR_MODEL,
  callNvidiaChatCompletion,
  sanitizePublicError,
} from '@/lib/nvidia-ai';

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
    const transcript = input.messages
      .map((m) => `${m.role === 'user' ? 'Developer' : 'DrCode'}: ${m.content}`)
      .join('\n\n');

    const res = await callNvidiaChatCompletion({
      model: NVIDIA_FAST_MODEL,
      fallbackModel: NVIDIA_REPAIR_MODEL,
      systemInstruction:
        'You are DrCode, a helpful open-source engineering assistant inside the DrCode dashboard. Answer concisely (2-4 short sentences unless asked for detail), never fabricate scan metrics or PR numbers, and remind users to paste a GitHub URL if they want a live repository scan.',
      userPrompt: [
        input.contextSummary ? `Workspace context:\n${input.contextSummary}\n` : '',
        'Conversation:',
        transcript,
      ]
        .filter(Boolean)
        .join('\n'),
      temperature: 0.25,
      maxTokens: 1024,
      jsonMode: false,
    });

    return NextResponse.json({
      latencyMs: Date.now() - startMs,
      reply: res.text,
    });
  } catch (err) {
    return NextResponse.json(
      { error: sanitizePublicError(err, 'Assistant is temporarily unavailable. Please try again.') },
      { status: 500 }
    );
  }
}
