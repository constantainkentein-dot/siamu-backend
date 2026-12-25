import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_CREATIVE_MODEL,
  getGoogleApiKey,
  hasConfiguredLlmCredentials,
  resolveAgentModel,
  resolveAgentModelLabel,
} from './agent-model.factory.js';

const ENV_KEYS = [
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'MASTRA_GATEWAY_API_KEY',
  'AGENT_MODEL',
  'AGENT_MODEL_CREATIVE',
  'LLM_BASE_URL',
  'LLM_API_KEY',
  'LLM_PROVIDER_ID',
  'LLM_MODEL',
  'LLM_MODEL_CREATIVE',
] as const;

describe('agent-model.factory', () => {
  const snapshot: Record<string, string | undefined> = {};
  for (const key of ENV_KEYS) {
    snapshot[key] = process.env[key];
  }

  afterEach(() => {
    for (const key of ENV_KEYS) {
      const val = snapshot[key];
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  });

  function clearAllModelEnv() {
    for (const key of ENV_KEYS) {
      delete process.env[key];
    }
  }

  it('detects Google credentials from GEMINI_API_KEY fallback as well as GOOGLE_GENERATIVE_AI_API_KEY', () => {
    clearAllModelEnv();
    expect(hasConfiguredLlmCredentials()).toBe(false);
    expect(getGoogleApiKey()).toBeUndefined();

    process.env.GEMINI_API_KEY = 'ai-studio-gemini-key';
    expect(hasConfiguredLlmCredentials()).toBe(true);
    expect(getGoogleApiKey()).toBe('ai-studio-gemini-key');

    const resolvedDefault = resolveAgentModel('default');
    expect(resolvedDefault).toEqual({
      id: DEFAULT_AGENT_MODEL,
      apiKey: 'ai-studio-gemini-key',
    });

    const resolvedCreative = resolveAgentModel('creative');
    expect(resolvedCreative).toEqual({
      id: DEFAULT_CREATIVE_MODEL,
      apiKey: 'ai-studio-gemini-key',
    });
    expect(DEFAULT_CREATIVE_MODEL).toBe('google/gemini-3.5-flash');
  });

  it('separates creative model override from default model', () => {
    clearAllModelEnv();
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'goog-key';
    process.env.AGENT_MODEL = 'google/gemini-3.5-flash-lite';
    process.env.AGENT_MODEL_CREATIVE = 'google/gemini-2.5-pro';

    expect(resolveAgentModel('default')).toEqual({
      id: 'google/gemini-3.5-flash-lite',
      apiKey: 'goog-key',
    });
    expect(resolveAgentModel('creative')).toEqual({
      id: 'google/gemini-2.5-pro',
      apiKey: 'goog-key',
    });
    expect(resolveAgentModelLabel('creative')).toBe('google/gemini-2.5-pro');
  });

  it('supports official custom OpenAI-compatible URL + API key routing', () => {
    clearAllModelEnv();
    process.env.LLM_BASE_URL = 'https://openrouter.ai/api/v1';
    process.env.LLM_API_KEY = 'sk-or-test';
    process.env.LLM_PROVIDER_ID = 'openrouter';
    process.env.LLM_MODEL = 'google/gemini-2.5-flash';
    process.env.LLM_MODEL_CREATIVE = 'google/gemini-2.5-pro';

    expect(hasConfiguredLlmCredentials()).toBe(true);
    expect(resolveAgentModel('default')).toEqual({
      id: 'google/gemini-2.5-flash',
      url: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-or-test',
    });
    expect(resolveAgentModel('creative')).toEqual({
      id: 'google/gemini-2.5-pro',
      url: 'https://openrouter.ai/api/v1',
      apiKey: 'sk-or-test',
    });
  });

  it('auto-remaps deprecated google/gemini-2.5-flash env values to google/gemini-3.5-flash', () => {
    clearAllModelEnv();
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'goog-key';
    process.env.AGENT_MODEL = 'google/gemini-2.5-flash-lite';
    process.env.AGENT_MODEL_CREATIVE = 'google/gemini-2.5-flash';

    expect(resolveAgentModel('default')).toEqual({
      id: 'google/gemini-3.5-flash-lite',
      apiKey: 'goog-key',
    });
    expect(resolveAgentModel('creative')).toEqual({
      id: 'google/gemini-3.5-flash',
      apiKey: 'goog-key',
    });
    expect(resolveAgentModelLabel('creative')).toBe('google/gemini-3.5-flash');
  });
});
