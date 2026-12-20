import crypto from 'crypto';
import { emitRealtimeEvent } from '../../realtime/socket.service';
import { AIGateway } from './aiGateway';
import { AIOrchestratorService } from './aiOrchestrator.service';
import { HybridRagService } from './hybridRag.service';
import { MemoryService } from './memory.service';
import { AgentToolName, ToolExecutionResult, ToolRegistryService } from './toolRegistry.service';

export type SpecializedAgentRole =
  | 'coding'
  | 'repo_analysis'
  | 'debugging'
  | 'research'
  | 'testing'
  | 'documentation';

export interface AgentStepState {
  id: string;
  agent: SpecializedAgentRole;
  tool: AgentToolName;
  args: Record<string, unknown>;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'awaiting_approval';
  result?: ToolExecutionResult;
}

export interface AgentRunRecord {
  id: string;
  userId: string;
  goal: string;
  status: 'running' | 'awaiting_approval' | 'completed' | 'failed';
  steps: AgentStepState[];
  finalReport?: string;
  createdAt: string;
  updatedAt: string;
}

export const SPECIALIZED_AGENTS: Record<
  SpecializedAgentRole,
  { name: string; focus: string }
> = {
  coding: {
    name: 'Coding Agent',
    focus: 'Write, modify, and refactor maintainable code following project conventions.',
  },
  repo_analysis: {
    name: 'Repository Analysis Agent',
    focus: 'Inspect GitHub repositories, trace dependencies, and surface verified architectural/security findings.',
  },
  debugging: {
    name: 'Debugging Agent',
    focus: 'Analyze stack traces, isolate root causes in source files, and propose verified fixes.',
  },
  research: {
    name: 'Research Agent',
    focus: 'Synthesize indexed documents, prior conversations, and verified technical knowledge.',
  },
  testing: {
    name: 'Testing Agent',
    focus: 'Design regression tests and verify expected vs observed behavior.',
  },
  documentation: {
    name: 'Documentation Agent',
    focus: 'Document APIs, architecture, and implementation decisions accurately.',
  },
};

const agentRunsById = new Map<string, AgentRunRecord>();

export class AgentOrchestratorService {
  static getSpecializedAgents() {
    return SPECIALIZED_AGENTS;
  }

  static listRunsForUser(userId: string): AgentRunRecord[] {
    return Array.from(agentRunsById.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 20);
  }

  static planSteps(goal: string): AgentStepState[] {
    const plan = AIOrchestratorService.analyzePrompt({ prompt: goal });
    const steps: AgentStepState[] = [
      {
        id: `step_${crypto.randomUUID().slice(0, 8)}`,
        agent: 'research',
        tool: 'query_memory',
        args: { query: goal },
        status: 'pending',
      },
    ];

    if (plan.needsGitHub || plan.intent === 'repository_analysis' || plan.intent === 'programming' || plan.intent === 'debugging') {
      steps.push(
        {
          id: `step_${crypto.randomUUID().slice(0, 8)}`,
          agent: 'repo_analysis',
          tool: 'inspect_github_repos',
          args: {},
          status: 'pending',
        },
        {
          id: `step_${crypto.randomUUID().slice(0, 8)}`,
          agent: plan.intent === 'debugging' ? 'debugging' : 'coding',
          tool: 'search_code_index',
          args: { query: goal },
          status: 'pending',
        }
      );
    }

    if (plan.intent === 'document_analysis' || plan.secondaryIntents.includes('document_analysis')) {
      steps.push({
        id: `step_${crypto.randomUUID().slice(0, 8)}`,
        agent: 'documentation',
        tool: 'search_documents',
        args: { query: goal },
        status: 'pending',
      });
    }

    return steps;
  }

  static async startRun(params: {
    userId: string;
    userEmail?: string;
    goal: string;
    requestedModel?: string;
  }): Promise<AgentRunRecord> {
    const runId = `run_${crypto.randomUUID()}`;
    const steps = this.planSteps(params.goal);
    const run: AgentRunRecord = {
      id: runId,
      userId: params.userId,
      goal: params.goal.trim(),
      status: 'running',
      steps,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    agentRunsById.set(runId, run);

    for (const step of run.steps) {
      step.status = 'running';
      emitRealtimeEvent({
        eventId: `agent_step_${step.id}_start`,
        type: 'activity',
        userId: params.userId,
        title: `${SPECIALIZED_AGENTS[step.agent].name} Running`,
        summary: `Executing ${step.tool}`,
        data: { runId, stepId: step.id, agent: step.agent, tool: step.tool, status: 'running' },
      });

      const res = await ToolRegistryService.executeTool({
        userId: params.userId,
        userEmail: params.userEmail,
        tool: step.tool,
        args: step.args,
      });

      step.result = res;
      if (res.requiresApproval) {
        step.status = 'awaiting_approval';
        run.status = 'awaiting_approval';
        run.updatedAt = new Date().toISOString();
        emitRealtimeEvent({
          eventId: `agent_step_${step.id}_approval`,
          type: 'activity',
          userId: params.userId,
          title: 'Agent Approval Required',
          summary: `Approve ${step.tool} to continue`,
          data: { runId, stepId: step.id, tool: step.tool, status: 'awaiting_approval' },
        });
        return run;
      }

      step.status = res.ok ? 'completed' : 'failed';
      run.updatedAt = new Date().toISOString();
    }

    return this.finalizeRun(run, params.requestedModel);
  }

  static async approveStep(params: {
    userId: string;
    userEmail?: string;
    runId: string;
    stepId?: string;
  }): Promise<AgentRunRecord | null> {
    const run = agentRunsById.get(params.runId);
    if (!run || run.userId !== params.userId) return null;

    const pendingStep = run.steps.find(
      (s) => s.status === 'awaiting_approval' && (!params.stepId || s.id === params.stepId)
    );
    if (!pendingStep) return run;

    pendingStep.status = 'running';
    const res = await ToolRegistryService.executeTool({
      userId: params.userId,
      userEmail: params.userEmail,
      tool: pendingStep.tool,
      args: pendingStep.args,
      approved: true,
    });
    pendingStep.result = res;
    pendingStep.status = res.ok ? 'completed' : 'failed';
    run.status = 'running';

    return this.finalizeRun(run);
  }

  private static async finalizeRun(run: AgentRunRecord, requestedModel?: string): Promise<AgentRunRecord> {
    try {
      const unifiedContext = await HybridRagService.buildUnifiedContext({
        userId: run.userId,
        conversationId: run.id,
        query: run.goal,
      }).catch(() => '');

      const toolEvidence = run.steps
        .map(
          (s) =>
            `[${SPECIALIZED_AGENTS[s.agent].name} :: ${s.tool} :: ${s.status}]\n${JSON.stringify(
              s.result?.ok ? s.result.output : s.result?.error || 'no output'
            ).slice(0, 1800)}`
        )
        .join('\n\n');

      const aiRes = await AIGateway.generate({
        userId: run.userId,
        model: requestedModel,
        requestType: 'agent_orchestration',
        feature: 'multi_agent',
        maxTokens: 4096,
        temperature: 0.25,
        messages: [
          {
            role: 'system',
            content:
              'You are the CortexCode Multi-Agent Consolidator. Synthesize ONLY verified tool outputs, retrieved repository code, and persistent memory into a clear, actionable report. Never fabricate tool results or files.',
          },
          {
            role: 'user',
            content: `Goal: ${run.goal}\n\n[TOOL EXECUTION EVIDENCE]\n${toolEvidence}${unifiedContext}`,
          },
        ],
      });

      run.finalReport = aiRes.content;
      run.status = 'completed';
      run.updatedAt = new Date().toISOString();

      void MemoryService.upsertMemory(run.userId, {
        category: 'Tasks',
        key: `Agent Run: ${run.goal.slice(0, 64)}`,
        value: `Completed multi-agent analysis (${run.steps.filter((s) => s.status === 'completed').length}/${run.steps.length} steps succeeded).`,
        confidence: 'inferred',
        verified: false,
      }).catch(() => {});

      emitRealtimeEvent({
        eventId: `agent_run_${run.id}_done`,
        type: 'activity',
        userId: run.userId,
        title: 'Multi-Agent Task Completed',
        summary: run.goal.slice(0, 80),
        data: { runId: run.id, status: 'completed' },
      });
    } catch (err: any) {
      run.status = 'failed';
      run.finalReport = err?.message || 'Multi-agent synthesis failed.';
      run.updatedAt = new Date().toISOString();
    }

    return run;
  }
}
