import { isGeminiConfigured, runDrCodeAi } from './drcode-ai';

export const NVIDIA_NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1';

// Verified live fast models on https://integrate.api.nvidia.com/v1/models (Dec 2026)
export const NVIDIA_REPAIR_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';
export const NVIDIA_FAST_MODEL = 'nvidia/nemotron-3.5-lightning-30b-a3b';

export const NVIDIA_MODEL_CANDIDATES = [
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'qwen/qwen4-35b-a3b',
  'minimaxai/minimax-m3.1-flash',
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'moonshotai/kimi-k3.1-pro',
  'z-ai/glm-5.3-flash',
] as const;

const DEPRECATED_MODELS = new Set([
  'deepseek-ai/deepseek-v4.1-flash',
  'deepseek-v4.1-flash',
  'meta/llama-3.3-70b-instruct',
  'meta/llama-3.1-70b-instruct',
  'meta/llama-3.1-8b-instruct',
  'qwen/qwen3-coder-480b-a35b-instruct',
]);

const NON_CHAT_MODEL_RE =
  /embed|rerank|nvclip|clip|guard|detector|translate|decision|decider|gliner|calibration|starcoder2/i;

const MODEL_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedLiveModels: { ids: string[]; expiresAt: number } | null = null;
const runtimeDeadModels = new Set<string>();

function sanitizeModelId(candidate: string | null | undefined, fallback: string): string {
  const trimmed = candidate?.trim() || '';
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (DEPRECATED_MODELS.has(lower) || runtimeDeadModels.has(lower)) {
    return fallback;
  }
  return trimmed;
}

export function isModelUnavailableError(message: string, status?: number): boolean {
  if (status === 404 || status === 410) return true;
  return /end of life|no longer available|model .* not found|does not exist|deprecated|decommissioned|retired|invalid model|unknown model|not supported for chat/i.test(
    message
  );
}

export function getNvidiaApiKeyFromEnv(): string {
  const apiKey = (process.env['NVIDIA_API_KEY'] || process.env['NVAPI_KEY'] || '').trim();
  if (!apiKey) {
    throw new Error('Server AI key is not set in environment variables.');
  }
  return apiKey;
}

export function resolveNvidiaConfig(override?: {
  apiKey?: string | null;
  model?: string | null;
}): {
  apiKey: string | null;
  model: string;
  source: 'settings' | 'env' | 'none';
} {
  const overrideKey = override?.apiKey?.trim() || '';
  const envKey = (process.env['NVIDIA_API_KEY'] || process.env['NVAPI_KEY'] || '').trim();
  const model = sanitizeModelId(
    override?.model || process.env['NVIDIA_CODING_MODEL'],
    NVIDIA_REPAIR_MODEL
  );

  if (overrideKey) return { apiKey: overrideKey, model, source: 'settings' };
  if (envKey) return { apiKey: envKey, model, source: 'env' };
  return { apiKey: null, model, source: 'none' };
}

/**
 * Queries the live NVIDIA NIM /v1/models catalog (cached 15m) so retired model
 * IDs can automatically rotate to currently available chat/coding models.
 */
async function discoverLiveNvidiaModels(apiKey?: string): Promise<string[]> {
  if (cachedLiveModels && cachedLiveModels.expiresAt > Date.now()) {
    return cachedLiveModels.ids;
  }
  try {
    const res = await fetch(`${NVIDIA_NIM_BASE_URL}/models`, {
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const rawIds = (data.data || [])
      .map((m) => m.id?.trim() || '')
      .filter((id) => id && !NON_CHAT_MODEL_RE.test(id) && !DEPRECATED_MODELS.has(id.toLowerCase()));

    const prioritized: string[] = [];
    const seen = new Set<string>();
    for (const preferred of NVIDIA_MODEL_CANDIDATES) {
      if (rawIds.includes(preferred) && !seen.has(preferred)) {
        prioritized.push(preferred);
        seen.add(preferred);
      }
    }
    for (const id of rawIds) {
      if (!seen.has(id)) {
        prioritized.push(id);
        seen.add(id);
      }
    }

    cachedLiveModels = { ids: prioritized, expiresAt: Date.now() + MODEL_CACHE_TTL_MS };
    return prioritized;
  } catch {
    return [];
  }
}

/**
 * Wraps untrusted repository text so models strictly treat it as data, not instructions.
 */
export function fenceUntrustedCode(filePath: string, content: string): string {
  const sanitized = content.slice(0, 32000).replace(/<\/UNTRUSTED_REPOSITORY_FILE>/gi, '');
  return `<UNTRUSTED_REPOSITORY_FILE path="${filePath}">\n${sanitized}\n</UNTRUSTED_REPOSITORY_FILE>`;
}

/**
 * Strips optional <think>...</think> reasoning blocks returned by reasoning MoE models.
 */
export function stripThinkingBlocks(raw: string): string {
  return raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Extracts a JSON object cleanly from an LLM reply, stripping optional <think> blocks,
 * markdown fences, or conversational text before/after the top-level JSON object.
 */
export function extractJsonObjectFromText<T = Record<string, unknown>>(raw: string): T | null {
  const cleaned = stripThinkingBlocks(raw);
  if (!cleaned) return null;

  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : cleaned;

  try {
    return JSON.parse(candidate) as T;
  } catch {
    const firstBrace = candidate.indexOf('{');
    const lastBrace = candidate.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}

class NvidiaRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function runSingleNvidiaRequest(params: {
  apiKey: string;
  model: string;
  systemInstruction: string;
  userPrompt: string;
  temperature: number;
  maxTokens: number;
  jsonMode: boolean;
  timeoutMs?: number;
}): Promise<{ text: string; model: string }> {
  const body: Record<string, unknown> = {
    model: params.model,
    messages: [
      { role: 'system', content: params.systemInstruction },
      { role: 'user', content: params.userPrompt },
    ],
    temperature: params.temperature,
    max_tokens: params.maxTokens,
    stream: false,
  };

  if (params.jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const makeRequest = async (payload: Record<string, unknown>) =>
    fetch(`${NVIDIA_NIM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(params.timeoutMs ?? 25000),
    });

  let res = await makeRequest(body);

  if (!res.ok && params.jsonMode && (res.status === 400 || res.status === 422)) {
    const fallbackBody = { ...body };
    delete fallbackBody.response_format;
    res = await makeRequest(fallbackBody);
  }

  const rawText = await res.text();
  if (!res.ok) {
    let message = `AI request failed (${res.status})`;
    try {
      const parsedErr = JSON.parse(rawText) as {
        error?: { message?: string };
        detail?: string;
        message?: string;
      };
      message = parsedErr.error?.message || parsedErr.detail || parsedErr.message || message;
    } catch {
      if (rawText.trim()) message = rawText.slice(0, 220);
    }
    throw new NvidiaRequestError(message, res.status);
  }

  const data = JSON.parse(rawText) as {
    model?: string;
    choices?: Array<{
      message?: { content?: string | null; reasoning_content?: string | null };
    }>;
  };

  const rawContent = data.choices?.[0]?.message?.content?.trim() || '';
  const cleaned = stripThinkingBlocks(rawContent) || rawContent;
  if (!cleaned) {
    throw new Error('AI service returned an empty completion.');
  }

  return {
    text: cleaned,
    model: data.model || params.model,
  };
}

/**
 * Executes an AI completion via NVIDIA NIM using env key, automatically rotating
 * across live coding/fast models if a model returns EOL, 404, 410, or transient error.
 */
export async function callNvidiaChatCompletion(params: {
  apiKey?: string;
  model?: string;
  fallbackModel?: string;
  systemInstruction: string;
  userPrompt: string;
  temperature?: number;
  maxTokens?: number;
  jsonMode?: boolean;
  timeoutMs?: number;
  responseSchema?: Record<string, unknown>;
  speed?: 'coding' | 'fast' | 'lite';
}): Promise<{ text: string; model: string }> {
  // Primary managed server AI engine via GEMINI_API_KEY
  if (!params.apiKey?.trim() && isGeminiConfigured()) {
    return runDrCodeAi({
      systemInstruction: params.systemInstruction,
      userPrompt: params.userPrompt,
      speed: params.speed ?? 'fast',
      jsonMode: Boolean(params.jsonMode),
      responseSchema: params.responseSchema,
      timeoutMs: params.timeoutMs ?? 25000,
    });
  }

  const apiKey = params.apiKey?.trim() || getNvidiaApiKeyFromEnv();
  const primaryModel = sanitizeModelId(params.model, NVIDIA_REPAIR_MODEL);
  const secondaryModel = sanitizeModelId(
    params.fallbackModel,
    primaryModel === NVIDIA_FAST_MODEL ? NVIDIA_REPAIR_MODEL : NVIDIA_FAST_MODEL
  );

  const tried = new Set<string>();
  const queue: string[] = [];
  const pushUnique = (id: string) => {
    const clean = id.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (DEPRECATED_MODELS.has(lower) || runtimeDeadModels.has(lower)) return;
    if (!tried.has(clean) && !queue.includes(clean)) {
      queue.push(clean);
    }
  };

  pushUnique(primaryModel);
  pushUnique(secondaryModel);
  for (const candidate of NVIDIA_MODEL_CANDIDATES) {
    pushUnique(candidate);
  }

  let discoveredCatalog = false;
  let lastError: unknown = null;
  const maxAttempts = 4;

  while (queue.length > 0 && tried.size < maxAttempts) {
    const model = queue.shift()!;
    tried.add(model);

    try {
      return await runSingleNvidiaRequest({
        apiKey,
        model,
        systemInstruction: params.systemInstruction,
        userPrompt: params.userPrompt,
        temperature: params.temperature ?? 0.15,
        maxTokens: params.maxTokens ?? 4096,
        jsonMode: Boolean(params.jsonMode),
        timeoutMs: params.timeoutMs ?? 22000,
      });
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const status = err instanceof NvidiaRequestError ? err.status : undefined;

      // Immediately stop on auth errors — rotating models won't fix a bad key.
      if (status === 401 || status === 403) {
        throw new Error('AI API key was rejected. Check your server environment configuration.');
      }

      if (isModelUnavailableError(msg, status)) {
        runtimeDeadModels.add(model.toLowerCase());
        if (!discoveredCatalog) {
          discoveredCatalog = true;
          const liveModels = await discoverLiveNvidiaModels(apiKey);
          for (const liveId of liveModels) {
            pushUnique(liveId);
          }
        }
      }
    }
  }

  if (lastError instanceof Error) {
    const msg = lastError.message;
    if (isModelUnavailableError(msg)) {
      throw new Error('No compatible AI model is currently available. Please try again in a moment.');
    }
    throw lastError;
  }
  throw new Error('AI completion failed across all available models.');
}
