import prisma from '../../../config/prisma';
import { decryptToken } from '../../../shared/utils/crypto';
import { GitHubClient } from '../../github/services/github.client';
import { GitHubService } from '../../github/services/github.service';
import { HybridRagService } from './hybridRag.service';
import { MemoryService } from './memory.service';
import { redactSecrets } from './secretRedactor';

export type AgentToolName =
  | 'inspect_github_repos'
  | 'inspect_repo_file'
  | 'search_code_index'
  | 'search_documents'
  | 'query_memory'
  | 'save_memory'
  | 'github_create_comment';

export interface ToolDefinition {
  name: AgentToolName;
  description: string;
  permission: 'read_only' | 'requires_approval';
}

export interface ToolExecutionResult {
  tool: AgentToolName;
  ok: boolean;
  requiresApproval?: boolean;
  output?: unknown;
  error?: string;
  durationMs: number;
}

const TOOL_CATALOG: Record<AgentToolName, ToolDefinition> = {
  inspect_github_repos: {
    name: 'inspect_github_repos',
    description: 'List authorized GitHub repositories for the authenticated user.',
    permission: 'read_only',
  },
  inspect_repo_file: {
    name: 'inspect_repo_file',
    description: 'Read a source file from an authorized GitHub repository (excludes secrets/keys).',
    permission: 'read_only',
  },
  search_code_index: {
    name: 'search_code_index',
    description: 'Search indexed repository code chunks and cross-file dependency edges.',
    permission: 'read_only',
  },
  search_documents: {
    name: 'search_documents',
    description: 'Search user-uploaded documents and KnowledgeChunk excerpts.',
    permission: 'read_only',
  },
  query_memory: {
    name: 'query_memory',
    description: 'Retrieve persistent user/project memories and prior conversation snippets.',
    permission: 'read_only',
  },
  save_memory: {
    name: 'save_memory',
    description: 'Persist a verified task, bug, or project decision into AI memory.',
    permission: 'read_only',
  },
  github_create_comment: {
    name: 'github_create_comment',
    description: 'Post a comment on a GitHub pull request (requires explicit user approval).',
    permission: 'requires_approval',
  },
};

function isForbiddenSecretPath(filePath: string): boolean {
  const base = (filePath || '').toLowerCase().split('/').pop() || '';
  return (
    base.startsWith('.env') ||
    base.endsWith('.pem') ||
    base.endsWith('.key') ||
    base.includes('secret') ||
    base.includes('credentials')
  );
}

export class ToolRegistryService {
  static getCatalog(): ToolDefinition[] {
    return Object.values(TOOL_CATALOG);
  }

  static getDefinition(name: AgentToolName): ToolDefinition {
    return TOOL_CATALOG[name];
  }

  static async executeTool(params: {
    userId: string;
    userEmail?: string;
    tool: AgentToolName;
    args: Record<string, unknown>;
    approved?: boolean;
  }): Promise<ToolExecutionResult> {
    const started = Date.now();
    const def = TOOL_CATALOG[params.tool];
    if (!def) {
      return { tool: params.tool, ok: false, error: `Unknown tool: ${params.tool}`, durationMs: 0 };
    }

    if (def.permission === 'requires_approval' && !params.approved) {
      return {
        tool: params.tool,
        ok: false,
        requiresApproval: true,
        error: `Tool "${params.tool}" modifies external resources and requires explicit user approval.`,
        durationMs: Date.now() - started,
      };
    }

    try {
      let output: unknown;
      switch (params.tool) {
        case 'inspect_github_repos': {
          const repos = await GitHubService.getRepositories(params.userId);
          output = repos.slice(0, 20).map((r) => ({
            fullName: r.full_name,
            private: r.private,
            language: r.language,
            defaultBranch: r.default_branch,
          }));
          break;
        }
        case 'inspect_repo_file': {
          const owner = String(params.args.owner || '').trim();
          const repo = String(params.args.repo || '').trim();
          const filePath = String(params.args.path || '').trim();
          const ref = String(params.args.ref || 'main').trim();
          if (!owner || !repo || !filePath) {
            throw new Error('owner, repo, and path are required.');
          }
          if (isForbiddenSecretPath(filePath)) {
            throw new Error('Access to secret, credential, or .env files is blocked by security policy.');
          }
          const ghAccount = await prisma.gitHubAccount.findUnique({ where: { userId: params.userId } });
          if (!ghAccount) throw new Error('GitHub account is not connected.');
          const token = decryptToken(ghAccount.accessTokenEncrypted);
          const content = await GitHubClient.getFileContent(owner, repo, filePath, ref, token);
          output = { path: filePath, ref, content: redactSecrets(content).slice(0, 6000) };
          break;
        }
        case 'search_code_index': {
          const query = String(params.args.query || '').trim();
          output = await HybridRagService.retrieveIndexedCodeChunks(params.userId, query, 6);
          break;
        }
        case 'search_documents': {
          const query = String(params.args.query || '').trim();
          output = await HybridRagService.retrieveDocumentAndKnowledgeChunks(params.userId, query, 4);
          break;
        }
        case 'query_memory': {
          const query = String(params.args.query || '').trim();
          const [memories, snippets] = await Promise.all([
            MemoryService.retrieveRelevantMemories(params.userId, query, 6),
            MemoryService.retrieveRelevantConversationSnippets(params.userId, query, undefined, 4),
          ]);
          output = { memories, snippets };
          break;
        }
        case 'save_memory': {
          const category = String(params.args.category || 'Tasks');
          const key = String(params.args.key || '').trim();
          const value = String(params.args.value || '').trim();
          if (!key || !value) throw new Error('key and value are required.');
          output = await MemoryService.upsertMemory(params.userId, {
            category,
            key,
            value,
            confidence: 'inferred',
            verified: false,
          });
          break;
        }
        case 'github_create_comment': {
          const owner = String(params.args.owner || '').trim();
          const repo = String(params.args.repo || '').trim();
          const prNumber = Number(params.args.prNumber);
          const body = String(params.args.body || '').trim();
          if (!owner || !repo || !Number.isFinite(prNumber) || !body) {
            throw new Error('owner, repo, prNumber, and body are required.');
          }
          const ghAccount = await prisma.gitHubAccount.findUnique({ where: { userId: params.userId } });
          if (!ghAccount) throw new Error('GitHub account is not connected.');
          const token = decryptToken(ghAccount.accessTokenEncrypted);
          output = await GitHubClient.postPullRequestComment(token, owner, repo, prNumber, body);
          break;
        }
      }

      await prisma.adminAuditLog
        .create({
          data: {
            actorId: params.userId,
            actorEmail: params.userEmail || 'user',
            actorLevel: 'USER',
            action: 'AGENT_TOOL_EXECUTED',
            targetType: 'AgentTool',
            targetId: params.tool,
            outcome: 'success',
            metadata: { durationMs: Date.now() - started, permission: def.permission },
          },
        })
        .catch(() => {});

      return { tool: params.tool, ok: true, output, durationMs: Date.now() - started };
    } catch (err: any) {
      const errMsg = redactSecrets(err?.message || 'Tool execution failed');
      await prisma.adminAuditLog
        .create({
          data: {
            actorId: params.userId,
            actorEmail: params.userEmail || 'user',
            actorLevel: 'USER',
            action: 'AGENT_TOOL_EXECUTED',
            targetType: 'AgentTool',
            targetId: params.tool,
            outcome: 'failure',
            metadata: { error: errMsg, durationMs: Date.now() - started },
          },
        })
        .catch(() => {});

      return { tool: params.tool, ok: false, error: errMsg, durationMs: Date.now() - started };
    }
  }
}
