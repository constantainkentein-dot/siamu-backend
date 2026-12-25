import type { MastraModelConfig } from '@mastra/core/llm';

export const DEFAULT_AGENT_MODEL = 'google/gemini-3.5-flash-lite';
export const DEFAULT_CREATIVE_MODEL = 'google/gemini-3.5-flash';
export const DEFAULT_IMAGE_GEN_MODEL = 'gemini-3.1-flash-image';

export type AgentModelTier = 'default' | 'creative';
export type ResolvedAgentModel =
  | string
  | { id: `${string}/${string}`; apiKey?: string; url?: string };

/**
 * Resolve Google AI Studio API key from either Mastra's canonical env var
 * (`GOOGLE_GENERATIVE_AI_API_KEY`) or Gemini SDK's `GEMINI_API_KEY`.
 */
export function getGoogleApiKey(): string | undefined {
  const key =
    process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim();
  return key ? key : undefined;
}

/**
 * Check whether at least one official LLM credential / gateway is configured.
 */
export function hasConfiguredLlmCredentials(): boolean {
  const hasCustomGateway = Boolean(
    process.env.LLM_BASE_URL?.trim() && process.env.LLM_API_KEY?.trim(),
  );
  return Boolean(
    getGoogleApiKey() ||
      hasCustomGateway ||
      process.env.OPENAI_API_KEY?.trim() ||
      process.env.ANTHROPIC_API_KEY?.trim() ||
      process.env.MASTRA_GATEWAY_API_KEY?.trim(),
  );
}

function normalizeGatewayModelId(rawId: string, providerPrefix: string): `${string}/${string}` {
  const trimmed = rawId.trim();
  if (trimmed.includes('/')) {
    return trimmed as `${string}/${string}`;
  }
  return `${providerPrefix}/${trimmed}` as `${string}/${string}`;
}

const DEPRECATED_GOOGLE_MODEL_MAP: Record<string, string> = {
  'google/gemini-2.5-flash': 'google/gemini-3.5-flash',
  'gemini-2.5-flash': 'google/gemini-3.5-flash',
  'google/gemini-2.5-flash-lite': 'google/gemini-3.5-flash-lite',
  'gemini-2.5-flash-lite': 'google/gemini-3.5-flash-lite',
  'google/gemini-2.5-pro': 'google/gemini-3.5-flash',
  'gemini-2.5-pro': 'google/gemini-3.5-flash',
  'google/gemini-2.0-flash': 'google/gemini-3.5-flash',
  'gemini-2.0-flash': 'google/gemini-3.5-flash',
  'google/gemini-2.0-flash-lite': 'google/gemini-3.5-flash-lite',
  'gemini-2.0-flash-lite': 'google/gemini-3.5-flash-lite',
};

const DEPRECATED_GOOGLE_IMAGE_MODEL_MAP: Record<string, string> = {
  'gemini-2.5-flash-image': DEFAULT_IMAGE_GEN_MODEL,
  'gemini-2.5-flash-preview-image': DEFAULT_IMAGE_GEN_MODEL,
};

export function normalizeGoogleModelId(modelId: string): string {
  const trimmed = modelId.trim();
  return DEPRECATED_GOOGLE_MODEL_MAP[trimmed] ?? trimmed;
}

export function normalizeGoogleRestModelId(modelId: string): string {
  return normalizeGoogleModelId(modelId).replace(/^google\//, '');
}

export function normalizeGoogleImageModelId(modelId: string): string {
  const trimmed = modelId.trim().replace(/^google\//, '');
  return DEPRECATED_GOOGLE_IMAGE_MODEL_MAP[trimmed] ?? trimmed;
}

export function resolveAgentModelId(tier: AgentModelTier = 'default'): string {
  const creativeOverride = process.env.AGENT_MODEL_CREATIVE?.trim();
  const defaultModel = process.env.AGENT_MODEL?.trim() || DEFAULT_AGENT_MODEL;

  if (tier === 'creative') {
    return (
      creativeOverride ||
      process.env.AGENT_MODEL?.trim() ||
      DEFAULT_CREATIVE_MODEL
    );
  }

  return defaultModel;
}

/**
 * Build a resolved model config supporting:
 * 1. Official OpenAI-compatible custom URL (`LLM_BASE_URL` + `LLM_API_KEY`)
 * 2. Google AI Studio official key (`GOOGLE_GENERATIVE_AI_API_KEY` or `GEMINI_API_KEY`)
 * 3. Standard Mastra router ID string for other providers.
 *
 * Uses widened `ResolvedAgentModel` so TypeScript does not hang reducing the massive `ModelRouterModelId` union.
 */
export function resolveAgentModel(
  tier: AgentModelTier = 'default',
): ResolvedAgentModel {
  const customUrl = process.env.LLM_BASE_URL?.trim();
  const customApiKey = process.env.LLM_API_KEY?.trim();
  const rawModelId = resolveAgentModelId(tier);

  if (customUrl && customApiKey) {
    const providerId = process.env.LLM_PROVIDER_ID?.trim() || 'custom';
    const customModelOverride =
      tier === 'creative'
        ? process.env.LLM_MODEL_CREATIVE?.trim() ||
          process.env.LLM_MODEL?.trim() ||
          rawModelId
        : process.env.LLM_MODEL?.trim() || rawModelId;

    return {
      id: normalizeGatewayModelId(customModelOverride, providerId),
      url: customUrl,
      apiKey: customApiKey,
    };
  }

  const normalizedGoogleId = normalizeGoogleModelId(rawModelId);
  const googleApiKey = getGoogleApiKey();
  if (normalizedGoogleId.startsWith('google/') && googleApiKey) {
    return {
      id: normalizedGoogleId as `${string}/${string}`,
      apiKey: googleApiKey,
    };
  }

  return normalizedGoogleId;
}

export function pickAgentModel(
  tier: AgentModelTier,
  override?: unknown,
): MastraModelConfig {
  if (override) {
    return override as MastraModelConfig;
  }
  return resolveAgentModel(tier) as MastraModelConfig;
}

export function resolveAgentModelLabel(
  tier: AgentModelTier = 'default',
  override?: unknown,
): string {
  if (typeof override === 'string') {
    return override;
  }
  if (override && typeof override === 'object' && 'id' in override && typeof (override as { id?: unknown }).id === 'string') {
    return (override as { id: string }).id;
  }

  const resolved = resolveAgentModel(tier);
  if (typeof resolved === 'string') {
    return resolved;
  }
  return resolved.id;
}
