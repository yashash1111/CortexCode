import prisma from '../../../config/prisma';
import { redactSecrets } from './secretRedactor';

export type MemoryCategory =
  | 'Projects'
  | 'Skills'
  | 'Preferences'
  | 'Goals'
  | 'Facts'
  | 'Decisions'
  | 'Tasks'
  | 'Bugs';

export interface UserMemoryDTO {
  id: string;
  category: MemoryCategory;
  projectKey?: string | null;
  key: string;
  value: string;
  sourceConversationId?: string | null;
  confidence: 'confirmed' | 'inferred';
  verified: boolean;
  updatedAt: string;
}

const VALID_CATEGORIES: ReadonlySet<string> = new Set([
  'Projects',
  'Skills',
  'Preferences',
  'Goals',
  'Facts',
  'Decisions',
  'Tasks',
  'Bugs',
]);

function normalizeCategory(cat?: string): MemoryCategory {
  if (cat && VALID_CATEGORIES.has(cat)) {
    return cat as MemoryCategory;
  }
  return 'Facts';
}

function containsSensitiveSecret(text: string): boolean {
  return /(ghp_[a-zA-Z0-9]{20,}|gho_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AIza[0-9A-Za-z_-]{20,}|sk-[a-zA-Z0-9]{20,}|-----BEGIN [A-Z ]+ PRIVATE KEY-----|Bearer\s+[a-zA-Z0-9._-]{20,})/i.test(
    text
  );
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_+#.-]+/)
    .filter((t) => t.length >= 2);
}

export class MemoryService {
  static async listMemories(userId: string): Promise<UserMemoryDTO[]> {
    const rows = await prisma.userMemory.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
    });
    return rows.map((r) => ({
      id: r.id,
      category: normalizeCategory(r.category),
      projectKey: r.projectKey ?? null,
      key: r.key,
      value: r.value,
      sourceConversationId: r.sourceConversationId ?? null,
      confidence: r.confidence === 'inferred' ? 'inferred' : 'confirmed',
      verified: Boolean(r.verified),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  static detectProjectScope(text: string): string | null {
    const lower = (text || '').toLowerCase();
    if (/\bmasteryzone\b/.test(lower)) return 'masteryzone';
    if (/\bcortexcode\b/.test(lower)) return 'cortexcode';
    if (/\btraintrack\b/.test(lower)) return 'traintrack';
    if (/\bfloodalert\b/.test(lower)) return 'floodalert';
    const repoMatch = lower.match(/\b[a-z0-9_-]+\/([a-z0-9._-]+)\b/);
    if (repoMatch?.[1]) return repoMatch[1];
    return null;
  }

  static async upsertMemory(
    userId: string,
    input: {
      category?: string;
      projectKey?: string | null;
      key: string;
      value: string;
      sourceConversationId?: string | null;
      confidence?: 'confirmed' | 'inferred';
      verified?: boolean;
    }
  ): Promise<UserMemoryDTO> {
    if (containsSensitiveSecret(input.key) || containsSensitiveSecret(input.value)) {
      throw new Error('Secrets, tokens, and private keys cannot be stored in AI memory.');
    }
    const key = redactSecrets(input.key.trim()).slice(0, 120);
    const value = redactSecrets(input.value.trim()).slice(0, 2000);
    const category = normalizeCategory(input.category);
    const projectKey =
      input.projectKey !== undefined
        ? (input.projectKey ? input.projectKey.trim().toLowerCase().slice(0, 80) : null)
        : this.detectProjectScope(`${key} ${value}`);
    const confidence = input.confidence === 'inferred' ? 'inferred' : 'confirmed';
    const verified = input.verified ?? (confidence === 'confirmed');

    const row = await prisma.userMemory.upsert({
      where: { userId_key: { userId, key } },
      update: {
        category,
        value,
        ...(projectKey !== undefined ? { projectKey } : {}),
        ...(input.sourceConversationId !== undefined ? { sourceConversationId: input.sourceConversationId } : {}),
        confidence,
        verified,
      },
      create: {
        userId,
        category,
        projectKey,
        key,
        value,
        sourceConversationId: input.sourceConversationId ?? null,
        confidence,
        verified,
      },
    });

    return {
      id: row.id,
      category: normalizeCategory(row.category),
      projectKey: row.projectKey ?? null,
      key: row.key,
      value: row.value,
      sourceConversationId: row.sourceConversationId ?? null,
      confidence: row.confidence === 'inferred' ? 'inferred' : 'confirmed',
      verified: Boolean(row.verified),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  static async updateMemory(
    userId: string,
    id: string,
    input: { category?: string; projectKey?: string | null; key?: string; value?: string }
  ): Promise<UserMemoryDTO | null> {
    const existing = await prisma.userMemory.findFirst({ where: { id, userId } });
    if (!existing) return null;

    const updated = await prisma.userMemory.update({
      where: { id: existing.id },
      data: {
        ...(input.category ? { category: normalizeCategory(input.category) } : {}),
        ...(input.projectKey !== undefined
          ? { projectKey: input.projectKey ? input.projectKey.trim().toLowerCase().slice(0, 80) : null }
          : {}),
        ...(input.key?.trim() ? { key: redactSecrets(input.key.trim()).slice(0, 120) } : {}),
        ...(input.value?.trim() ? { value: redactSecrets(input.value.trim()).slice(0, 2000) } : {}),
        confidence: 'confirmed',
        verified: true,
      },
    });

    return {
      id: updated.id,
      category: normalizeCategory(updated.category),
      projectKey: updated.projectKey ?? null,
      key: updated.key,
      value: updated.value,
      sourceConversationId: updated.sourceConversationId ?? null,
      confidence: updated.confidence === 'inferred' ? 'inferred' : 'confirmed',
      verified: Boolean(updated.verified),
      updatedAt: updated.updatedAt.toISOString(),
    };
  }

  static async deleteMemory(userId: string, id: string): Promise<boolean> {
    const res = await prisma.userMemory.deleteMany({ where: { id, userId } });
    return res.count > 0;
  }

  static async clearMemories(userId: string): Promise<number> {
    const res = await prisma.userMemory.deleteMany({ where: { userId } });
    return res.count;
  }

  /**
   * Semantic/relevance-filtered retrieval:
   * - Never blindly injects every memory into every prompt.
   * - Scores memories by token overlap with the current query and always includes
   *   relevant user Preferences when coding/explanation context applies.
   */
  static async retrieveRelevantMemories(
    userId: string,
    query: string,
    limit: number = 5
  ): Promise<UserMemoryDTO[]> {
    const all = await this.listMemories(userId);
    if (all.length === 0) return [];

    const queryTokens = new Set(tokenize(query));
    if (queryTokens.size === 0) return [];

    const targetProject = this.detectProjectScope(query);

    const scored = all
      .filter((mem) => {
        // Project isolation: when a specific project is targeted, never mix memories from another project
        if (targetProject && mem.projectKey && mem.projectKey !== targetProject) {
          return false;
        }
        return true;
      })
      .map((mem) => {
        const memTokens = tokenize(`${mem.category} ${mem.projectKey || ''} ${mem.key} ${mem.value}`);
        let score = 0;
        for (const tok of memTokens) {
          if (queryTokens.has(tok)) score += 3;
        }
        if (targetProject && mem.projectKey === targetProject) score += 4;
        if (mem.verified) score += 1;
        // Always prioritize user instructions, decisions, and unresolved bugs when relevant
        if (mem.category === 'Decisions' || mem.category === 'Bugs' || mem.category === 'Tasks') {
          score += score > 0 ? 3 : 1;
        }
        if (mem.category === 'Preferences' && score > 0) score += 2;
        if (mem.category === 'Preferences' && /code|explain|debug|review|language|style|fix|implement/i.test(query)) {
          score += 2;
        }
        if (mem.category === 'Projects' && /repo|project|architecture|file|api|db|database|last|previous|yesterday/i.test(query)) {
          score += 2;
        }
        return { mem, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return scored.map((x) => x.mem);
  }

  /**
   * Cross-conversation retrieval: searches the user's previous conversations (excluding the active one)
   * so the AI remembers prior discussions, bug fixes, and instructions across sessions and logouts.
   */
  static async retrieveRelevantConversationSnippets(
    userId: string,
    query: string,
    excludeConversationId?: string,
    limit: number = 4
  ): Promise<Array<{ conversationTitle: string; role: string; snippet: string; createdAt: string }>> {
    const tokens = tokenize(query).slice(0, 6);
    const isContinuityQuery =
      /\b(yesterday|last time|previous|earlier|before|continue|same issue|discussed|remember|we made)\b/i.test(query);

    const recentMessages = await prisma.message.findMany({
      where: {
        conversation: {
          userId,
          ...(excludeConversationId ? { id: { not: excludeConversationId } } : {}),
        },
        ...(tokens.length > 0 && !isContinuityQuery
          ? {
              OR: tokens.map((tok) => ({
                content: { contains: tok, mode: 'insensitive' as const },
              })),
            }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 30,
      select: {
        role: true,
        content: true,
        createdAt: true,
        conversation: {
          select: { title: true },
        },
      },
    });

    if (recentMessages.length === 0) return [];

    const querySet = new Set(tokens);
    const ranked = recentMessages
      .map((m) => {
        const msgTokens = tokenize(m.content);
        let score = isContinuityQuery ? 1 : 0;
        for (const t of msgTokens) {
          if (querySet.has(t)) score += 2;
        }
        return { m, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.m.createdAt.getTime() - a.m.createdAt.getTime())
      .slice(0, limit);

    return ranked.map(({ m }) => ({
      conversationTitle: m.conversation?.title || 'Previous Conversation',
      role: m.role,
      snippet: redactSecrets(m.content).slice(0, 420),
      createdAt: m.createdAt.toISOString(),
    }));
  }

  /**
   * Automatically extracts explicit user instructions, decisions, bugs, and tasks from a chat turn
   * without storing credentials/tokens or unverified AI guesses as confirmed facts.
   */
  static async extractAndPersistFromTurn(params: {
    userId: string;
    conversationId: string;
    userMessage: string;
  }): Promise<void> {
    const text = (params.userMessage || '').trim();
    if (!text || text.length < 12 || containsSensitiveSecret(text)) return;

    const projectKey = this.detectProjectScope(text);

    const candidates: Array<{ category: MemoryCategory; key: string; value: string }> = [];

    if (/\b(always|never|do not|don't|prefer|must not|keep .* intact|do not break)\b/i.test(text)) {
      const shortKey = `Instruction: ${text.replace(/\s+/g, ' ').slice(0, 64)}`;
      candidates.push({
        category: 'Decisions',
        key: shortKey,
        value: `${text.slice(0, 500)} (from conversation ${params.conversationId.slice(0, 8)})`,
      });
    } else if (/\b(bug|error|broken|failing|crash|issue|fix)\b/i.test(text) && text.length >= 20) {
      const shortKey = `Issue: ${text.replace(/\s+/g, ' ').slice(0, 68)}`;
      candidates.push({
        category: 'Bugs',
        key: shortKey,
        value: `${text.slice(0, 500)} (reported ${new Date().toISOString().slice(0, 10)})`,
      });
    } else if (/\b(implement|build|add|create|refactor|migrate|upgrade)\b/i.test(text) && text.length >= 24) {
      const shortKey = `Task: ${text.replace(/\s+/g, ' ').slice(0, 68)}`;
      candidates.push({
        category: 'Tasks',
        key: shortKey,
        value: `${text.slice(0, 500)} (requested ${new Date().toISOString().slice(0, 10)})`,
      });
    }

    for (const item of candidates.slice(0, 2)) {
      await this.upsertMemory(params.userId, {
        ...item,
        projectKey,
        sourceConversationId: params.conversationId,
        confidence: 'inferred',
        verified: false,
      }).catch(() => {});
    }
  }
}
