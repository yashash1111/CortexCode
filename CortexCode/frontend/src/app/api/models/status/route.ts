import { NextRequest, NextResponse } from 'next/server';
import { MODEL_LIST, type ModelDefinition } from '@/lib/modelRegistry';

export type ProviderHealthState = 'available' | 'degraded' | 'unavailable';

export interface ModelStatusItem {
  id: ModelDefinition['id'];
  shortName: string;
  provider: ModelDefinition['provider'];
  providerName: string;
  apiModel: string;
  description: string;
  status: ProviderHealthState;
  latencyMs: number | null;
  reason?: string;
  checkedAt: string;
}

const CACHE_TTL_MS = 30_000;
let cachedStatuses: { expiresAt: number; items: ModelStatusItem[] } | null = null;

async function probeProvider(model: ModelDefinition): Promise<ModelStatusItem> {
  const checkedAt = new Date().toISOString();
  const apiKey = process.env[model.envKey]?.trim();
  if (!apiKey) {
    return {
      id: model.id,
      shortName: model.shortName,
      provider: model.provider,
      providerName: model.providerName,
      apiModel: model.apiModel,
      description: model.description,
      status: 'unavailable',
      latencyMs: null,
      reason: `${model.envKey} is not configured`,
      checkedAt,
    };
  }

  const startedAt = Date.now();
  try {
    let res: Response;
    if (model.provider === 'google') {
      res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model.apiModel}?key=${encodeURIComponent(apiKey)}`,
        { signal: AbortSignal.timeout(3500), cache: 'no-store' }
      );
    } else if (model.provider === 'openai') {
      res = await fetch('https://api.openai.com/v1/models/gpt-4o', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(3500),
        cache: 'no-store',
      });
    } else if (model.provider === 'anthropic') {
      res = await fetch('https://api.anthropic.com/v1/models', {
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
        },
        signal: AbortSignal.timeout(3500),
        cache: 'no-store',
      });
    } else {
      res = await fetch('https://api.deepseek.com/models', {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(3500),
        cache: 'no-store',
      });
    }

    const latencyMs = Date.now() - startedAt;

    if (res.ok) {
      return {
        id: model.id,
        shortName: model.shortName,
        provider: model.provider,
        providerName: model.providerName,
        apiModel: model.apiModel,
        description: model.description,
        status: latencyMs > 2200 ? 'degraded' : 'available',
        latencyMs,
        reason: latencyMs > 2200 ? 'High provider latency' : undefined,
        checkedAt,
      };
    }

    if (res.status === 429) {
      return {
        id: model.id,
        shortName: model.shortName,
        provider: model.provider,
        providerName: model.providerName,
        apiModel: model.apiModel,
        description: model.description,
        status: 'degraded',
        latencyMs,
        reason: 'Rate limited (HTTP 429)',
        checkedAt,
      };
    }

    return {
      id: model.id,
      shortName: model.shortName,
      provider: model.provider,
      providerName: model.providerName,
      apiModel: model.apiModel,
      description: model.description,
      status: 'unavailable',
      latencyMs,
      reason: res.status === 401 || res.status === 403 ? 'Invalid API key' : `HTTP ${res.status}`,
      checkedAt,
    };
  } catch (err: unknown) {
    const isTimeout = (err as { name?: string })?.name === 'TimeoutError';
    return {
      id: model.id,
      shortName: model.shortName,
      provider: model.provider,
      providerName: model.providerName,
      apiModel: model.apiModel,
      description: model.description,
      status: 'unavailable',
      latencyMs: null,
      reason: isTimeout ? 'Health check timed out' : 'Provider unreachable',
      checkedAt,
    };
  }
}

export async function GET(req: NextRequest) {
  const forceRefresh = req.nextUrl.searchParams.get('refresh') === '1';
  if (!forceRefresh && cachedStatuses && Date.now() < cachedStatuses.expiresAt) {
    return NextResponse.json({
      success: true,
      data: { models: cachedStatuses.items, cached: true },
    });
  }

  const items = await Promise.all(MODEL_LIST.map((m) => probeProvider(m)));
  cachedStatuses = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    items,
  };

  return NextResponse.json({
    success: true,
    data: { models: items, cached: false },
  });
}
