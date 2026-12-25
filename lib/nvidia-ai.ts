import { isGeminiConfigured, runDrCodeAi } from './drcode-ai';

export const NVIDIA_NIM_BASE_URL = 'https://integrate.api.nvidia.com/v1';

// Live NVIDIA NIM flagship coding & detailed-explanation models (zero flash/lite models)
export const NVIDIA_REPAIR_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const NVIDIA_EXPLAIN_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const NVIDIA_FAST_MODEL = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
export const NVIDIA_CODING_FAST_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';

export const NVIDIA_MODEL_CANDIDATES = [
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'thinkingmachines/inkling-2-small',
  'qwen/qwen4-35b-a3b',
  'poolside/laguna-xs-2.1',
  'moonshotai/kimi-k3.1-pro',
  'stepfun-ai/step-5-preview',
] as const;

export const NVIDIA_EXPLAIN_CANDIDATES = [
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'thinkingmachines/inkling-2-small',
  'moonshotai/kimi-k3.1-pro',
  'qwen/qwen4-35b-a3b',
  'stepfun-ai/step-5-preview',
] as const;

export const NVIDIA_FAST_CANDIDATES = [
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'thinkingmachines/inkling-2-small',
  'qwen/qwen4-35b-a3b',
  'moonshotai/kimi-k3.1-pro',
] as const;

const DEPRECATED_MODELS = new Set([
  'nvidia/nemotron-3-ultra-550b-a55b',
  'meta/llama-3.3-70b-instruct',
  'meta/llama-3.1-70b-instruct',
  'meta/llama-3.1-8b-instruct',
  'qwen/qwen3-coder-480b-a35b-instruct',
]);

// Explicitly exclude any flash or lite variant as well as non-chat/utility models
const EXCLUDED_FLASH_LITE_RE = /(?:flash|lite)/i;

const NON_CHAT_MODEL_RE =
  /embed|rerank|nvclip|clip|guard|detector|translate|decision|decider|gliner|calibration|starcoder2/i;

const MODEL_CACHE_TTL_MS = 15 * 60 * 1000;
let cachedLiveModels: { ids: string[]; expiresAt: number } | null = null;
const runtimeDeadModels = new Set<string>();
const runtimeModelCooldownUntil = new Map<string, number>();
const modelsWithoutJsonFormat = new Set<string>();
const modelsWithoutThinkingToggle = new Set<string>();

function isDisallowedModelId(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    DEPRECATED_MODELS.has(lower) ||
    runtimeDeadModels.has(lower) ||
    EXCLUDED_FLASH_LITE_RE.test(lower)
  );
}

function sanitizeModelId(candidate: string | null | undefined, fallback: string): string {
  const trimmed = candidate?.trim() || '';
  if (!trimmed) return fallback;
  if (isDisallowedModelId(trimmed)) {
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

export function isNvidiaConfigured(): boolean {
  return Boolean((process.env['NVIDIA_API_KEY'] || process.env['NVAPI_KEY'] || '').trim());
}

export function getNvidiaApiKeyFromEnv(): string {
  const apiKey = (process.env['NVIDIA_API_KEY'] || process.env['NVAPI_KEY'] || '').trim();
  if (!apiKey) {
    throw new Error('NVIDIA_API_KEY is not set in server environment variables.');
  }
  return apiKey;
}

export function resolveNvidiaConfig(override?: {
  apiKey?: string | null;
  model?: string | null;
}): {
  apiKey: string | null;
  model: string;
  explainModel: string;
  fastModel: string;
  source: 'settings' | 'env' | 'none';
} {
  const overrideKey = override?.apiKey?.trim() || '';
  const envKey = (process.env['NVIDIA_API_KEY'] || process.env['NVAPI_KEY'] || '').trim();
  const model = sanitizeModelId(
    override?.model || process.env['NVIDIA_CODING_MODEL'],
    NVIDIA_REPAIR_MODEL
  );
  const explainModel = sanitizeModelId(
    process.env['NVIDIA_EXPLAIN_MODEL'],
    NVIDIA_EXPLAIN_MODEL
  );
  const fastModel = sanitizeModelId(process.env['NVIDIA_FAST_MODEL'], NVIDIA_FAST_MODEL);

  if (overrideKey) return { apiKey: overrideKey, model, explainModel, fastModel, source: 'settings' };
  if (envKey) return { apiKey: envKey, model, explainModel, fastModel, source: 'env' };
  return { apiKey: null, model, explainModel, fastModel, source: 'none' };
}

/**
 * Queries the live NVIDIA NIM /v1/models catalog (cached 15m) so retired model
 * IDs can automatically rotate to currently available chat/coding/explain models,
 * strictly excluding flash/lite or non-chat models.
 */
export async function discoverLiveNvidiaModels(apiKey?: string): Promise<string[]> {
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
      .filter((id) => id && !NON_CHAT_MODEL_RE.test(id) && !isDisallowedModelId(id));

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
  const modelKey = params.model.toLowerCase();
  const effectiveMaxTokens = Math.max(params.maxTokens, params.jsonMode ? 2400 : 1200);
  const totalBudgetMs = Math.max(params.timeoutMs ?? 60000, 20000);
  const stallTimeoutMs = 12000;

  const isNemotronReasoningModel = /nemotron/i.test(modelKey);
  const buildPayload = (withJsonFormat: boolean, withThinkingToggle: boolean): Record<string, unknown> => {
    const p: Record<string, unknown> = {
      model: params.model,
      messages: [
        { role: 'system', content: params.systemInstruction },
        { role: 'user', content: params.userPrompt },
      ],
      temperature: params.temperature,
      max_tokens: effectiveMaxTokens,
      stream: true,
    };
    if (withJsonFormat) {
      p.response_format = { type: 'json_object' };
    }
    if (withThinkingToggle) {
      // Nemotron reasoning models spend 35-55s emitting internal <think> tokens unless
      // enable_thinking=false is set; disabling hidden chain-of-thought drops latency from ~45s to ~1-3s.
      p.chat_template_kwargs = { enable_thinking: false };
    }
    return p;
  };

  const controller = new AbortController();
  const totalTimer = setTimeout(() => {
    controller.abort(new Error(`AI request exceeded ${Math.round(totalBudgetMs / 1000)}s total budget.`));
  }, totalBudgetMs);

  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const resetIdleTimer = (reason: string) => {
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      controller.abort(new Error(reason));
    }, stallTimeoutMs);
  };
  resetIdleTimer(`Model ${params.model} stalled before first token.`);

  const clearTimers = () => {
    clearTimeout(totalTimer);
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = undefined;
    }
  };

  const makeRequest = async (payload: Record<string, unknown>) =>
    fetch(`${NVIDIA_NIM_BASE_URL}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'text/event-stream, application/json',
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: controller.signal,
    });

  try {
    let useJsonFormat = Boolean(params.jsonMode && !modelsWithoutJsonFormat.has(modelKey));
    let useThinkingToggle = Boolean(isNemotronReasoningModel && !modelsWithoutThinkingToggle.has(modelKey));
    let res = await makeRequest(buildPayload(useJsonFormat, useThinkingToggle));

    if (!res.ok && (res.status === 400 || res.status === 422) && (useJsonFormat || useThinkingToggle)) {
      const errPreview = await res.text().catch(() => '');
      if (useThinkingToggle && /chat_template_kwargs|enable_thinking|extra|unknown|additional/i.test(errPreview)) {
        modelsWithoutThinkingToggle.add(modelKey);
        useThinkingToggle = false;
      } else if (useJsonFormat) {
        modelsWithoutJsonFormat.add(modelKey);
        useJsonFormat = false;
      } else if (useThinkingToggle) {
        modelsWithoutThinkingToggle.add(modelKey);
        useThinkingToggle = false;
      }
      resetIdleTimer(`Model ${params.model} stalled before retry response.`);
      res = await makeRequest(buildPayload(useJsonFormat, useThinkingToggle));
      if (!res.ok && (res.status === 400 || res.status === 422) && (useJsonFormat || useThinkingToggle)) {
        if (useJsonFormat) {
          modelsWithoutJsonFormat.add(modelKey);
          useJsonFormat = false;
        }
        if (useThinkingToggle) {
          modelsWithoutThinkingToggle.add(modelKey);
          useThinkingToggle = false;
        }
        res = await makeRequest(buildPayload(false, false));
      }
    }

    if (!res.ok) {
      const rawErr = await res.text().catch(() => '');
      let message = `AI request failed (${res.status})`;
      try {
        const parsedErr = JSON.parse(rawErr) as {
          error?: { message?: string };
          detail?: string;
          message?: string;
        };
        message = parsedErr.error?.message || parsedErr.detail || parsedErr.message || message;
      } catch {
        if (rawErr.trim()) message = rawErr.slice(0, 220);
      }
      throw new NvidiaRequestError(message, res.status);
    }

    resetIdleTimer(`Model ${params.model} stream stalled between chunks.`);

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/event-stream') || !res.body) {
      const rawText = await res.text();
      const data = JSON.parse(rawText) as {
        model?: string;
        choices?: Array<{
          message?: { content?: string | null; reasoning_content?: string | null };
        }>;
      };
      const msg = data.choices?.[0]?.message;
      const rawContent = msg?.content?.trim() || '';
      const reasoningContent = msg?.reasoning_content?.trim() || '';
      let cleaned = stripThinkingBlocks(rawContent) || rawContent;
      if (!cleaned && reasoningContent) {
        const firstBrace = reasoningContent.indexOf('{');
        const lastBrace = reasoningContent.lastIndexOf('}');
        if (firstBrace >= 0 && lastBrace > firstBrace) {
          cleaned = reasoningContent.slice(firstBrace, lastBrace + 1);
        }
      }
      if (!cleaned) throw new Error('AI service returned an empty completion.');
      return { text: cleaned, model: data.model || params.model };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let contentAcc = '';
    let reasoningAcc = '';
    let actualModel = params.model;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      resetIdleTimer(`Model ${params.model} stream stalled between chunks.`);
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;

        try {
          const chunk = JSON.parse(payload) as {
            model?: string;
            choices?: Array<{
              delta?: { content?: string | null; reasoning_content?: string | null };
              message?: { content?: string | null; reasoning_content?: string | null };
            }>;
          };
          if (chunk.model) actualModel = chunk.model;
          const choice = chunk.choices?.[0];
          const deltaText = choice?.delta?.content ?? choice?.message?.content;
          if (typeof deltaText === 'string') contentAcc += deltaText;
          const deltaReason = choice?.delta?.reasoning_content ?? choice?.message?.reasoning_content;
          if (typeof deltaReason === 'string') reasoningAcc += deltaReason;
        } catch {
          // ignore partial or keep-alive JSON comments
        }
      }
    }

    let cleaned = stripThinkingBlocks(contentAcc) || contentAcc.trim();
    if (!cleaned && reasoningAcc.trim()) {
      const rTrim = reasoningAcc.trim();
      const firstBrace = rTrim.indexOf('{');
      const lastBrace = rTrim.lastIndexOf('}');
      if (firstBrace >= 0 && lastBrace > firstBrace) {
        cleaned = rTrim.slice(firstBrace, lastBrace + 1);
      }
    }
    if (!cleaned) {
      throw new Error('AI service returned an empty completion.');
    }

    return {
      text: cleaned,
      model: actualModel || params.model,
    };
  } finally {
    clearTimers();
  }
}

/**
 * NVIDIA-first AI orchestrator for all DrCode coding, auditing, investigation,
 * PR authoring, and chat workflows. Uses live NVIDIA NIM models with fast real-time
 * failover and cooldowns whenever NVIDIA_API_KEY is configured, and falls back to
 * standard-tier Gemini only if no NVIDIA key is present.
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
  speed?: 'coding' | 'audit' | 'fast' | 'explain';
}): Promise<{ text: string; model: string }> {
  const configuredEnvKey = (process.env['NVIDIA_API_KEY'] || process.env['NVAPI_KEY'] || '').trim();
  const effectiveKey = params.apiKey?.trim() || configuredEnvKey;

  if (!effectiveKey) {
    if (isGeminiConfigured()) {
      return runDrCodeAi({
        systemInstruction: params.systemInstruction,
        userPrompt: params.userPrompt,
        speed: params.speed ?? 'fast',
        jsonMode: Boolean(params.jsonMode),
        responseSchema: params.responseSchema,
        timeoutMs: params.timeoutMs ?? 30000,
      });
    }
    throw new Error('NVIDIA_API_KEY is not set in server environment variables.');
  }

  const resolvedCfg = resolveNvidiaConfig({ apiKey: effectiveKey, model: params.model });
  const isCodingTask = params.speed === 'coding' || params.speed === 'audit';
  const isExplainTask = params.speed === 'explain';
  const defaultPrimary = isCodingTask
    ? resolvedCfg.model
    : isExplainTask
    ? resolvedCfg.explainModel
    : resolvedCfg.fastModel;
  const primaryModel = sanitizeModelId(params.model, defaultPrimary);
  const secondaryModel = sanitizeModelId(
    params.fallbackModel,
    isCodingTask || isExplainTask ? NVIDIA_CODING_FAST_MODEL : NVIDIA_FAST_MODEL
  );

  const now = Date.now();
  const tried = new Set<string>();
  const readyQueue: string[] = [];
  const cooledQueue: string[] = [];

  const pushUnique = (id: string) => {
    const clean = id.trim();
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (isDisallowedModelId(lower)) return;
    if (tried.has(clean) || readyQueue.includes(clean) || cooledQueue.includes(clean)) return;
    if ((runtimeModelCooldownUntil.get(lower) || 0) > now) {
      cooledQueue.push(clean);
    } else {
      readyQueue.push(clean);
    }
  };

  pushUnique(primaryModel);
  pushUnique(secondaryModel);
  const candidatePool = isExplainTask
    ? NVIDIA_EXPLAIN_CANDIDATES
    : isCodingTask
    ? NVIDIA_MODEL_CANDIDATES
    : NVIDIA_FAST_CANDIDATES;
  for (const candidate of candidatePool) {
    pushUnique(candidate);
  }

  const queue = [...readyQueue, ...cooledQueue];
  let discoveredCatalog = false;
  let lastError: unknown = null;
  const nvidiaErrors: string[] = [];
  const maxAttempts = 6;

  while (queue.length > 0 && tried.size < maxAttempts) {
    const model = queue.shift()!;
    tried.add(model);

    try {
      const attemptTimeout =
        params.timeoutMs ?? (isCodingTask || isExplainTask ? 60000 : 40000);
      return await runSingleNvidiaRequest({
        apiKey: effectiveKey,
        model,
        systemInstruction: params.systemInstruction,
        userPrompt: params.userPrompt,
        temperature: params.temperature ?? (isCodingTask ? 0.1 : isExplainTask ? 0.15 : 0.2),
        maxTokens: params.maxTokens ?? (isCodingTask ? 8192 : isExplainTask ? 4096 : 2400),
        jsonMode: Boolean(params.jsonMode),
        timeoutMs: attemptTimeout,
      });
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const status = err instanceof NvidiaRequestError ? err.status : undefined;
      nvidiaErrors.push(`${model} (${status ?? 'err'}): ${msg.slice(0, 110)}`);

      if (status === 401 || status === 403) {
        throw new Error('NVIDIA_API_KEY was rejected. Verify your NVIDIA NIM key and permissions.');
      }

      if (isModelUnavailableError(msg, status)) {
        runtimeDeadModels.add(model.toLowerCase());
        if (!discoveredCatalog) {
          discoveredCatalog = true;
          const liveModels = await discoverLiveNvidiaModels(effectiveKey);
          for (const liveId of liveModels) {
            pushUnique(liveId);
          }
          queue.push(...readyQueue.splice(0), ...cooledQueue.splice(0));
        }
      } else if (status === 429 || (status && status >= 500) || /timeout|aborted/i.test(msg)) {
        runtimeModelCooldownUntil.set(model.toLowerCase(), Date.now() + 90 * 1000);
      }
    }
  }

  // Last-resort safety fallback to Gemini if all NVIDIA attempts transiently failed and Gemini key exists
  if (isGeminiConfigured()) {
    try {
      return await runDrCodeAi({
        systemInstruction: params.systemInstruction,
        userPrompt: params.userPrompt,
        speed: params.speed ?? 'fast',
        jsonMode: Boolean(params.jsonMode),
        responseSchema: params.responseSchema,
        timeoutMs: params.timeoutMs ?? 28000,
      });
    } catch (fallbackErr) {
      const fbMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      throw new Error(
        `NVIDIA NIM attempts failed (${nvidiaErrors.slice(0, 3).join('; ')}) and fallback failed: ${fbMsg.slice(0, 160)}`
      );
    }
  }

  if (lastError instanceof Error) {
    const msg = lastError.message;
    if (isModelUnavailableError(msg)) {
      throw new Error('No compatible NVIDIA AI model is currently available. Please retry in a moment.');
    }
    throw lastError;
  }
  throw new Error('AI completion failed across available NVIDIA models.');
}
