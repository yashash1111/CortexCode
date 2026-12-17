export type AIProviderId = 'google' | 'openai' | 'anthropic' | 'deepseek';

export type ModelOptionId =
  | 'CortexCode AI (Gemini Pro)'
  | 'CortexCode AI (GPT-4o)'
  | 'CortexCode AI (Claude 3.5)'
  | 'CortexCode AI (DeepSeek R1)';

export interface ModelDefinition {
  id: ModelOptionId;
  shortName: string;
  provider: AIProviderId;
  providerName: string;
  apiModel: string;
  fallbackApiModel?: string;
  description: string;
  envKey: string;
  maxTokens: number;
}

export const MODEL_REGISTRY: Record<ModelOptionId, ModelDefinition> = {
  'CortexCode AI (Gemini Pro)': {
    id: 'CortexCode AI (Gemini Pro)',
    shortName: 'Gemini Pro',
    provider: 'google',
    providerName: 'Google',
    apiModel: 'gemini-3.5-flash-lite',
    fallbackApiModel: 'gemini-3.8-flash',
    description: 'Fast multimodal reasoning, coding & vision',
    envKey: 'GEMINI_API_KEY',
    maxTokens: 4096,
  },
  'CortexCode AI (GPT-4o)': {
    id: 'CortexCode AI (GPT-4o)',
    shortName: 'GPT-4o',
    provider: 'openai',
    providerName: 'OpenAI',
    apiModel: 'gpt-4o',
    description: 'Flagship general intelligence & code synthesis',
    envKey: 'OPENAI_API_KEY',
    maxTokens: 4096,
  },
  'CortexCode AI (Claude 3.5)': {
    id: 'CortexCode AI (Claude 3.5)',
    shortName: 'Claude 3.5',
    provider: 'anthropic',
    providerName: 'Anthropic',
    apiModel: 'claude-3-5-sonnet-latest',
    description: 'Precision engineering, architecture & review',
    envKey: 'ANTHROPIC_API_KEY',
    maxTokens: 4096,
  },
  'CortexCode AI (DeepSeek R1)': {
    id: 'CortexCode AI (DeepSeek R1)',
    shortName: 'DeepSeek R1',
    provider: 'deepseek',
    providerName: 'DeepSeek',
    apiModel: 'deepseek-reasoner',
    description: 'Deep multi-step analytical reasoning',
    envKey: 'DEEPSEEK_API_KEY',
    maxTokens: 4096,
  },
};

export const MODEL_LIST: ModelDefinition[] = Object.values(MODEL_REGISTRY);

export function resolveModelDefinition(model?: string | null): ModelDefinition {
  if (!model) return MODEL_REGISTRY['CortexCode AI (Gemini Pro)'];
  const trimmed = model.trim();
  if (trimmed in MODEL_REGISTRY) {
    return MODEL_REGISTRY[trimmed as ModelOptionId];
  }
  const lower = trimmed.toLowerCase();
  if (lower.includes('gpt-4o') || lower.includes('openai')) return MODEL_REGISTRY['CortexCode AI (GPT-4o)'];
  if (lower.includes('claude')) return MODEL_REGISTRY['CortexCode AI (Claude 3.5)'];
  if (lower.includes('deepseek')) return MODEL_REGISTRY['CortexCode AI (DeepSeek R1)'];
  return MODEL_REGISTRY['CortexCode AI (Gemini Pro)'];
}
