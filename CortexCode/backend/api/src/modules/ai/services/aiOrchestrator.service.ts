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
  complexity: TaskComplexity;
  needsRag: boolean;
  needsGitHub: boolean;
  needsMemory: boolean;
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
   * Analyzes any general-purpose or technical prompt to determine intent,
   * task complexity, context-retrieval needs, token budget, and model tier.
   */
  static analyzePrompt(params: {
    prompt: string;
    mode?: string;
    requestedModel?: string;
  }): OrchestrationPlan {
    const text = (params.prompt || '').trim();
    const mode = (params.mode || 'chat').toLowerCase();

    let intent: OrchestratorIntent = 'general_knowledge';
    if (mode === 'debug' || /\b(error|exception|stack trace|bug|failing|crash|undefined|nullpointer|enetunreach|500|404|401)\b/i.test(text)) {
      intent = 'debugging';
    } else if (/\b(github|repo|repository|commit|branch|pull request|\bpr\b|codebase)\b/i.test(text)) {
      intent = 'repository_analysis';
    } else if (/\b(pdf|document|csv|excel|spreadsheet|docx|uploaded file|resume|report)\b/i.test(text)) {
      intent = 'document_analysis';
    } else if (/\b(architecture|system design|microservice|scalability|database design|schema|devops|kubernetes|docker)\b/i.test(text)) {
      intent = 'architecture';
    } else if (/\b(prove|equation|integral|derivative|probability|matrix|algorithm|big-o|complexity|math|calculate)\b/i.test(text)) {
      intent = 'math_logic';
    } else if (/\b(code|function|class|typescript|javascript|python|java|react|next\.js|sql|api|endpoint|test)\b/i.test(text)) {
      intent = 'programming';
    } else if (/\b(dataset|chart|statistics|regression|metrics|interpret data|correlation)\b/i.test(text)) {
      intent = 'data_analysis';
    } else if (/\b(roadmap|plan|strategy|milestone|business|okr|schedule)\b/i.test(text)) {
      intent = 'planning';
    } else if (/\b(write|rewrite|translate|essay|email|blog|summarize|grammar|tone)\b/i.test(text)) {
      intent = 'writing';
    }

    const wordCount = text.split(/\s+/).filter(Boolean).length;
    let complexity: TaskComplexity = 'standard';
    if (
      wordCount > 60 ||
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
      /\b(github|repo|repository|commit|branch|file|codebase|yesterday|last time|project)\b/i.test(text);
    const needsMemory = complexity !== 'simple' || /\b(my|our|remember|previous|yesterday|last time|prefer)\b/i.test(text);
    const needsRag = needsGitHub || needsMemory || intent === 'document_analysis' || intent === 'programming' || intent === 'debugging';

    const requested = (params.requestedModel || '').trim();
    const isAutoModel = !requested || requested.toLowerCase() === 'auto' || requested.startsWith('CortexCode AI');
    const recommendedModel = isAutoModel
      ? complexity === 'complex'
        ? 'gemini-2.5-pro'
        : 'gemini-2.5-flash'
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
}
