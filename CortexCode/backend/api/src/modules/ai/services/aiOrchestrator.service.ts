import { CENTRAL_PROVIDERS, CentralAIProviderName } from './aiConfig';
import { ProviderHealthManager } from './providerHealth';

export type OrchestratorIntent =
  | 'general_knowledge'
  | 'programming'
  | 'repository_analysis'
  | 'debugging'
  | 'math_logic'
  | 'document_analysis'
  | 'architecture'
  | 'writing'
  | 'planning'
  | 'data_analysis';

export type TaskComplexity = 'simple' | 'standard' | 'complex';

export interface OrchestrationPlan {
  intent: OrchestratorIntent;
  secondaryIntents: OrchestratorIntent[];
  complexity: TaskComplexity;
  needsRag: boolean;
  needsGitHub: boolean;
  needsMemory: boolean;
  recommendedProvider?: CentralAIProviderName;
  recommendedModel: string | undefined;
  maxTokens: number;
  temperature: number;
  stageLabel: string;
}

const COMPLEX_SIGNALS =
  /\b(architecture|system design|refactor|migrate|full[- ]stack|multi[- ]step|compare|trade[- ]off|root cause|security audit|analyze (my|the|all|entire)|end[- ]to[- ]end|optimize|concurrency|distributed|database schema)\b/i;

const SIMPLE_SIGNALS =
  /^(what is|who is|define|hi|hello|hey|thanks|thank you|translate|summarize briefly)\b/i;

export class AIOrchestratorService {
  /**
   * Analyzes any general-purpose, mixed-category, or technical prompt to determine
   * primary + secondary intents, complexity, RAG needs, token budget, and model tier.
   */
  static analyzePrompt(params: {
    prompt: string;
    mode?: string;
    requestedModel?: string;
  }): OrchestrationPlan {
    const text = (params.prompt || '').trim();
    const mode = (params.mode || 'chat').toLowerCase();

    const matchedIntents: OrchestratorIntent[] = [];
    if (mode === 'debug' || /\b(error|exception|stack trace|bug|failing|crash|undefined|nullpointer|enetunreach|500|404|401)\b/i.test(text)) {
      matchedIntents.push('debugging');
    }
    if (/\b(github|repo|repository|commit|branch|pull request|\bpr\b|codebase)\b/i.test(text)) {
      matchedIntents.push('repository_analysis');
    }
    if (/\b(pdf|document|csv|excel|spreadsheet|docx|uploaded file|resume|report)\b/i.test(text)) {
      matchedIntents.push('document_analysis');
    }
    if (/\b(architecture|system design|microservice|scalability|database design|schema|devops|kubernetes|docker)\b/i.test(text)) {
      matchedIntents.push('architecture');
    }
    if (/\b(prove|equation|integral|derivative|probability|matrix|algorithm|big-o|complexity|math|calculate)\b/i.test(text)) {
      matchedIntents.push('math_logic');
    }
    if (/\b(code|function|class|typescript|javascript|python|java|react|next\.js|sql|api|endpoint|test)\b/i.test(text)) {
      matchedIntents.push('programming');
    }
    if (/\b(dataset|chart|statistics|regression|metrics|interpret data|correlation)\b/i.test(text)) {
      matchedIntents.push('data_analysis');
    }
    if (/\b(roadmap|plan|strategy|milestone|business|okr|schedule)\b/i.test(text)) {
      matchedIntents.push('planning');
    }
    if (/\b(write|rewrite|translate|essay|email|blog|summarize|grammar|tone)\b/i.test(text)) {
      matchedIntents.push('writing');
    }

    const intent: OrchestratorIntent = matchedIntents[0] || 'general_knowledge';
    const secondaryIntents = matchedIntents.slice(1);

    const wordCount = text.split(/\s+/).filter(Boolean).length;
    let complexity: TaskComplexity = 'standard';
    if (
      wordCount > 60 ||
      matchedIntents.length >= 2 ||
      COMPLEX_SIGNALS.test(text) ||
      intent === 'architecture' ||
      intent === 'repository_analysis' ||
      mode === 'review'
    ) {
      complexity = 'complex';
    } else if (wordCount <= 14 && SIMPLE_SIGNALS.test(text) && intent === 'general_knowledge') {
      complexity = 'simple';
    }

    const needsGitHub =
      intent === 'repository_analysis' ||
      secondaryIntents.includes('repository_analysis') ||
      /\b(github|repo|repos|repository|repositories|commit|commits|branch|branches|pull request|\bpr\b|prs|issue|issues|action|actions|workflow|workflows|ci|pipeline|release|tag|contributor|dependencies|vulnerabilit|file|codebase|my code|my project|yesterday|last time|project|endpoint|authentication|login|backend|frontend|architecture)\b/i.test(text);
    const needsMemory = complexity !== 'simple' || /\b(my|our|remember|previous|yesterday|last time|prefer)\b/i.test(text);
    const needsRag =
      needsGitHub ||
      needsMemory ||
      intent === 'document_analysis' ||
      secondaryIntents.includes('document_analysis') ||
      intent === 'programming' ||
      intent === 'debugging';

    const requested = (params.requestedModel || '').trim();
    const isAutoModel =
      !requested || requested.toLowerCase() === 'auto' || requested.startsWith('CortexCode AI');

    const recommendedModel = isAutoModel
      ? complexity === 'complex'
        ? 'gemini-3.8-flash'
        : CENTRAL_PROVIDERS.gemini.defaultModel
      : requested;

    const maxTokens = complexity === 'complex' ? 6144 : complexity === 'standard' ? 3072 : 1536;
    const temperature =
      intent === 'debugging' || intent === 'math_logic' || intent === 'programming' || intent === 'repository_analysis'
        ? 0.2
        : intent === 'writing'
          ? 0.65
          : 0.4;

    const stageLabel =
      intent === 'repository_analysis'
        ? 'Inspecting connected GitHub repositories & code index...'
        : intent === 'document_analysis'
          ? 'Retrieving indexed documents & workspace context...'
          : intent === 'debugging'
            ? 'Analyzing error context, memory & codebase...'
            : complexity === 'complex'
              ? 'Running deep multi-step reasoning & context retrieval...'
              : 'Synthesizing context-aware response...';

    return {
      intent,
      secondaryIntents,
      complexity,
      needsRag,
      needsGitHub,
      needsMemory,
      recommendedModel,
      maxTokens,
      temperature,
      stageLabel,
    };
  }

  /**
   * Resolves the highest-priority enabled and healthy streaming provider from admin configuration
   * when no explicit provider is pinned.
   */
  static async resolveDynamicRouting(
    plan: OrchestrationPlan,
    requestedProvider?: CentralAIProviderName | 'auto',
    requestedModel?: string
  ): Promise<{ provider?: CentralAIProviderName; model?: string }> {
    const hasExplicitProvider = Boolean(requestedProvider && requestedProvider !== 'auto');
    const explicitModel = (requestedModel || '').trim();
    const hasExplicitModel =
      Boolean(explicitModel) &&
      explicitModel.toLowerCase() !== 'auto' &&
      !explicitModel.startsWith('CortexCode AI');

    if (hasExplicitProvider && hasExplicitModel) {
      return { provider: requestedProvider as CentralAIProviderName, model: explicitModel };
    }

    try {
      const configs = await ProviderHealthManager.getEffectiveConfigs();
      const healthy = configs.find(
        (c) =>
          c.enabled &&
          c.configured &&
          ProviderHealthManager.isAvailable(c.provider) &&
          CENTRAL_PROVIDERS[c.provider]?.supportsStreaming
      );
      if (healthy) {
        const provider = hasExplicitProvider ? (requestedProvider as CentralAIProviderName) : healthy.provider;
        let model = hasExplicitModel ? explicitModel : healthy.selectedModel;
        if (!hasExplicitModel && provider === 'gemini') {
          model = plan.complexity === 'complex' ? 'gemini-3.8-flash' : healthy.selectedModel;
        }
        return { provider, model };
      }
    } catch {
      // Fall back to static plan
    }

    return {
      provider: hasExplicitProvider ? (requestedProvider as CentralAIProviderName) : undefined,
      model: hasExplicitModel ? explicitModel : plan.recommendedModel,
    };
  }
}
