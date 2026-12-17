import prisma from '../../../config/prisma';

export type MemoryCategory = 'Projects' | 'Skills' | 'Preferences' | 'Goals' | 'Facts';

export interface UserMemoryDTO {
  id: string;
  category: MemoryCategory;
  key: string;
  value: string;
  updatedAt: string;
}

function normalizeCategory(cat?: string): MemoryCategory {
  if (cat === 'Projects' || cat === 'Skills' || cat === 'Preferences' || cat === 'Goals' || cat === 'Facts') {
    return cat;
  }
  return 'Facts';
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
      key: r.key,
      value: r.value,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  static async upsertMemory(
    userId: string,
    input: { category?: string; key: string; value: string }
  ): Promise<UserMemoryDTO> {
    const key = input.key.trim().slice(0, 120);
    const value = input.value.trim().slice(0, 2000);
    const category = normalizeCategory(input.category);

    const row = await prisma.userMemory.upsert({
      where: { userId_key: { userId, key } },
      update: { category, value },
      create: { userId, category, key, value },
    });

    return {
      id: row.id,
      category: normalizeCategory(row.category),
      key: row.key,
      value: row.value,
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  static async updateMemory(
    userId: string,
    id: string,
    input: { category?: string; key?: string; value?: string }
  ): Promise<UserMemoryDTO | null> {
    const existing = await prisma.userMemory.findFirst({ where: { id, userId } });
    if (!existing) return null;

    const updated = await prisma.userMemory.update({
      where: { id: existing.id },
      data: {
        ...(input.category ? { category: normalizeCategory(input.category) } : {}),
        ...(input.key?.trim() ? { key: input.key.trim().slice(0, 120) } : {}),
        ...(input.value?.trim() ? { value: input.value.trim().slice(0, 2000) } : {}),
      },
    });

    return {
      id: updated.id,
      category: normalizeCategory(updated.category),
      key: updated.key,
      value: updated.value,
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

    const scored = all
      .map((mem) => {
        const memTokens = tokenize(`${mem.category} ${mem.key} ${mem.value}`);
        let score = 0;
        for (const tok of memTokens) {
          if (queryTokens.has(tok)) score += 3;
        }
        if (mem.category === 'Preferences' && score > 0) score += 2;
        if (mem.category === 'Preferences' && /code|explain|debug|review|language|style/i.test(query)) {
          score += 1;
        }
        return { mem, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    return scored.map((x) => x.mem);
  }
}
