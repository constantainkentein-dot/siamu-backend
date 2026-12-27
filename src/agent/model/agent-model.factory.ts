import type { ModelWithRetries } from '@mastra/core/agent';
import type { MastraModelConfig } from '@mastra/core/llm';

export const DEFAULT_AGENT_MODEL = 'google/gemini-3.5-flash-lite';
export const DEFAULT_CREATIVE_MODEL = 'google/gemini-3.5-flash';
export const DEFAULT_IMAGE_GEN_MODEL = 'gemini-3.1-flash-image';

export type AgentModelTier = 'default' | 'creative';
export type ResolvedAgentModel =
  | string
  | { id: `${string}/${string}`; apiKey?: string; url?: string };
export type AgentModelSelection = MastraModelConfig | ModelWithRetries[];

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
 * Resolve optional backup OpenAI-compatible provider (different provider such as
 * Groq, OpenRouter, Together, or self-hosted vLLM) for Mastra native failover.
 */
export function resolveBackupAgentModel(
  tier: AgentModelTier = 'default',
): ResolvedAgentModel | null {
  const backupUrl = process.env.BACKUP_LLM_BASE_URL?.trim();
  const backupApiKey = process.env.BACKUP_LLM_API_KEY?.trim();
  if (!backupUrl || !backupApiKey) {
    return null;
  }

  const providerId = process.env.BACKUP_LLM_PROVIDER_ID?.trim() || 'backup';
  const rawModelId =
    tier === 'creative'
      ? process.env.BACKUP_LLM_MODEL_CREATIVE?.trim() ||
        process.env.BACKUP_LLM_MODEL?.trim() ||
        resolveAgentModelId(tier)
      : process.env.BACKUP_LLM_MODEL?.trim() || resolveAgentModelId(tier);

  return {
    id: normalizeGatewayModelId(rawModelId, providerId),
    url: backupUrl,
    apiKey: backupApiKey,
  };
}

function hasPrimaryLlmCredentials(): boolean {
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

/**
 * Check whether at least one official LLM credential / gateway (primary or backup) is configured.
 */
export function hasConfiguredLlmCredentials(): boolean {
  return Boolean(
    hasPrimaryLlmCredentials() || resolveBackupAgentModel('default'),
  );
}

export function hasBackupLlmConfigured(): boolean {
  return resolveBackupAgentModel('default') !== null;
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

export function resolveAgentModelFallbackChain(
  tier: AgentModelTier = 'default',
): ResolvedAgentModel | ModelWithRetries[] {
  const backup = resolveBackupAgentModel(tier);
  if (!backup) {
    return resolveAgentModel(tier);
  }

  // If only backup provider credentials are configured, route directly to backup
  if (!hasPrimaryLlmCredentials()) {
    return backup;
  }

  const primary = resolveAgentModel(tier);
  return [
    {
      id: 'primary',
      model: primary as MastraModelConfig,
      maxRetries: 1,
    },
    {
      id: 'backup',
      model: backup as MastraModelConfig,
      maxRetries: 1,
    },
  ];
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

/**
 * Pick model config for Mastra `Agent` constructors, enabling native
 * multi-provider failover (`ModelWithRetries[]`) whenever `BACKUP_LLM_*` is configured.
 */
export function pickAgentModelForAgent(
  tier: AgentModelTier,
  override?: unknown,
): AgentModelSelection {
  if (override) {
    return override as AgentModelSelection;
  }
  return resolveAgentModelFallbackChain(tier) as AgentModelSelection;
}

function formatSingleModelLabel(model: unknown): string | null {
  if (typeof model === 'string') {
    return model;
  }
  if (
    model &&
    typeof model === 'object' &&
    'id' in model &&
    typeof (model as { id?: unknown }).id === 'string'
  ) {
    return (model as { id: string }).id;
  }
  return null;
}

export function resolveAgentModelLabel(
  tier: AgentModelTier = 'default',
  override?: unknown,
): string {
  if (Array.isArray(override) && override.length > 0) {
    const first = override[0] as { model?: unknown };
    const firstLabel = formatSingleModelLabel(first?.model) ?? 'primary';
    if (override.length > 1) {
      const second = override[1] as { model?: unknown };
      const secondLabel = formatSingleModelLabel(second?.model) ?? 'backup';
      return `${firstLabel} (failover: ${secondLabel})`;
    }
    return firstLabel;
  }

  const overrideLabel = formatSingleModelLabel(override);
  if (overrideLabel) {
    return overrideLabel;
  }

  const resolved = resolveAgentModelFallbackChain(tier);
  if (Array.isArray(resolved)) {
    const primaryLabel = formatSingleModelLabel(resolved[0]?.model) ?? 'primary';
    const backupLabel = formatSingleModelLabel(resolved[1]?.model) ?? 'backup';
    return `${primaryLabel} (failover: ${backupLabel})`;
  }
  return formatSingleModelLabel(resolved) ?? DEFAULT_AGENT_MODEL;
}
