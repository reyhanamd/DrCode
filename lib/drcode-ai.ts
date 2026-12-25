import { GoogleGenAI } from '@google/genai';

// Standard-tier Gemini models for DrCode (no flash/lite models, no paid key required):
// - gemini-4-hydrogen: strongest standard-tier coding, deep reasoning & detailed explanation model
// - gemini-helium: fast balanced reasoning, auditing & PR writing
export const DRCODE_CODING_MODEL = 'gemini-4-hydrogen';
export const DRCODE_AUDIT_MODEL = 'gemini-4-hydrogen';
export const DRCODE_EXPLAIN_MODEL = 'gemini-4-hydrogen';
export const DRCODE_FAST_MODEL = 'gemini-helium';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey = '';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env['GEMINI_API_KEY'] || '').trim();
  if (!apiKey) return null;
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

export function isGeminiConfigured(): boolean {
  return Boolean((process.env['GEMINI_API_KEY'] || '').trim());
}

export type DrCodeAiSpeed = 'coding' | 'audit' | 'fast' | 'explain';

export interface DrCodeAiRequest {
  systemInstruction: string;
  userPrompt: string;
  speed?: DrCodeAiSpeed;
  jsonMode?: boolean;
  responseSchema?: Record<string, unknown>;
  timeoutMs?: number;
}

export interface DrCodeAiResponse {
  text: string;
  model: string;
}

const modelCooldownUntil = new Map<string, number>();

function getThinkingLevel(
  model: string,
  speed: DrCodeAiSpeed
): 'minimal' | 'low' | 'medium' {
  if (model === DRCODE_FAST_MODEL) {
    return speed === 'coding' || speed === 'audit' || speed === 'explain' ? 'low' : 'minimal';
  }
  // gemini-4-hydrogen supports 'low', 'medium', 'high', 'xhigh' (not 'minimal')
  return speed === 'coding' || speed === 'audit' || speed === 'explain' ? 'medium' : 'low';
}

function buildModelOrder(speed: DrCodeAiSpeed): string[] {
  const now = Date.now();
  const baseOrder =
    speed === 'coding' || speed === 'audit' || speed === 'explain'
      ? [DRCODE_CODING_MODEL, DRCODE_FAST_MODEL]
      : [DRCODE_FAST_MODEL, DRCODE_CODING_MODEL];

  const ready = baseOrder.filter((m) => (modelCooldownUntil.get(m) || 0) <= now);
  const cooled = baseOrder.filter((m) => (modelCooldownUntil.get(m) || 0) > now);
  return [...ready, ...cooled];
}

function extractInteractionText(interaction: unknown): string {
  if (!interaction || typeof interaction !== 'object') return '';
  const obj = interaction as {
    output_text?: string;
    steps?: Array<{
      type?: string;
      content?: Array<{ type?: string; text?: string }>;
      text?: string;
    }>;
  };
  if (typeof obj.output_text === 'string' && obj.output_text.trim()) {
    return obj.output_text.trim();
  }
  if (Array.isArray(obj.steps)) {
    const collected: string[] = [];
    for (const step of obj.steps) {
      if (step.type === 'thought') continue;
      if (typeof step.text === 'string' && step.text.trim()) {
        collected.push(step.text);
      } else if (Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block.type === 'text' && typeof block.text === 'string') {
            collected.push(block.text);
          }
        }
      }
    }
    const joined = collected.join('').trim();
    if (joined) return joined;
  }
  return '';
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`AI request timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function formatSdkError(err: unknown): string {
  if (!err || typeof err !== 'object') return String(err || 'Unknown AI error');
  const rec = err as {
    message?: string;
    body?: string;
    statusCode?: number;
    status?: number;
    data_?: { error?: { message?: string } };
  };
  const bodyMsg =
    (typeof rec.data_?.error?.message === 'string' && rec.data_.error.message) ||
    (typeof rec.body === 'string' && rec.body.slice(0, 400)) ||
    '';
  if (bodyMsg) {
    return `${rec.statusCode || rec.status || ''} ${bodyMsg}`.trim();
  }
  return rec.message || String(err);
}

export async function runDrCodeAi(params: DrCodeAiRequest): Promise<DrCodeAiResponse> {
  const client = getGeminiClient();
  if (!client) {
    throw new Error('Server AI key is not configured. Check your server environment settings.');
  }

  const speed = params.speed ?? 'fast';
  const models = buildModelOrder(speed);
  const timeoutMs = params.timeoutMs ?? (speed === 'coding' || speed === 'audit' ? 50000 : 35000);
  let lastErrorMsg = '';

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const perAttemptTimeout = i === 0 ? timeoutMs : Math.min(timeoutMs, 32000);
    try {
      const responseFormat = params.responseSchema
        ? {
            type: 'text' as const,
            mime_type: 'application/json' as const,
            schema: params.responseSchema,
          }
        : params.jsonMode
        ? {
            type: 'text' as const,
            mime_type: 'application/json' as const,
          }
        : undefined;

      const interaction = await withTimeout(
        client.interactions.create(
          {
            model,
            input: params.userPrompt,
            system_instruction: params.systemInstruction,
            generation_config: {
              thinking_level: getThinkingLevel(model, speed),
            },
            ...(responseFormat ? { response_format: responseFormat } : {}),
            store: false,
          },
          {
            timeout_ms: perAttemptTimeout,
            retries: { strategy: 'none' },
          }
        ),
        perAttemptTimeout
      );

      const text = extractInteractionText(interaction);
      if (!text) {
        lastErrorMsg = `Empty response returned by ${model}.`;
        continue;
      }

      return { text, model };
    } catch (err) {
      const msg = formatSdkError(err);
      lastErrorMsg = msg;

      if (/API_KEY_INVALID|\b401\b/i.test(msg)) {
        throw new Error('AI API key was rejected. Check your server API key configuration.');
      }
      if (/per day|daily|requests per day/i.test(msg)) {
        modelCooldownUntil.set(model, Date.now() + 8 * 60 * 60 * 1000);
      } else if (/permission_denied|\b403\b|\b404\b|not found/i.test(msg)) {
        modelCooldownUntil.set(model, Date.now() + 60 * 60 * 1000);
      } else if (/429|rate limit|503|service_unavailable|high demand|timed out/i.test(msg)) {
        modelCooldownUntil.set(model, Date.now() + 180 * 1000);
      }
    }
  }

  throw new Error(lastErrorMsg || 'AI generation failed across available models.');
}
