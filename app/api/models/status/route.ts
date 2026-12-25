import { NextRequest, NextResponse } from 'next/server';
import {
  NVIDIA_CODING_FAST_MODEL,
  NVIDIA_EXPLAIN_CANDIDATES,
  NVIDIA_MODEL_CANDIDATES,
  NVIDIA_NIM_BASE_URL,
  discoverLiveNvidiaModels,
  isNvidiaConfigured,
  resolveNvidiaConfig,
} from '@/lib/nvidia-ai';

export async function GET(req: NextRequest) {
  const resolved = resolveNvidiaConfig();
  const nvidiaConfigured = isNvidiaConfigured();
  const liveCatalog = await discoverLiveNvidiaModels(resolved.apiKey || undefined).catch(
    () => [] as string[]
  );

  const shouldProbe = req.nextUrl.searchParams.get('probe') === '1';
  let probeResults: Array<{ id: string; status: number | string; latencyMs: number; detail?: string }> | undefined;

  if (shouldProbe && resolved.apiKey) {
    const candidates = Array.from(
      new Set([
        ...NVIDIA_MODEL_CANDIDATES,
        ...NVIDIA_EXPLAIN_CANDIDATES,
        ...liveCatalog,
      ])
    ).slice(0, 16);

    probeResults = await Promise.all(
      candidates.map(async (id) => {
        const t0 = Date.now();
        try {
          const r = await fetch(`${NVIDIA_NIM_BASE_URL}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${resolved.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: id,
              messages: [{ role: 'user', content: 'Reply OK' }],
              max_tokens: 16,
              stream: false,
            }),
            cache: 'no-store',
            signal: AbortSignal.timeout(12000),
          });
          await r.text().catch(() => '');
          return {
            id,
            status: r.status,
            latencyMs: Date.now() - t0,
            detail: r.ok ? 'ok' : 'unavailable',
          };
        } catch {
          return {
            id,
            status: 'timeout/err',
            latencyMs: Date.now() - t0,
            detail: 'request failed',
          };
        }
      })
    );
  }

  return NextResponse.json({
    provider: nvidiaConfigured ? 'nvidia-nim' : 'managed-fallback',
    nvidiaConfigured,
    codingModel: resolved.model,
    explainModel: resolved.explainModel,
    codingFastModel: NVIDIA_CODING_FAST_MODEL,
    fastModel: resolved.fastModel,
    codingCandidates: [...NVIDIA_MODEL_CANDIDATES],
    explainCandidates: [...NVIDIA_EXPLAIN_CANDIDATES],
    recommendedModels: [...NVIDIA_MODEL_CANDIDATES],
    liveModelsCount: liveCatalog.length,
    liveModelsSample: liveCatalog.slice(0, 12),
    confidenceTarget: 100,
    ...(probeResults ? { probeResults } : {}),
  });
}
