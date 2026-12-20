import prisma from '../../../config/prisma';
import { wrapUntrustedContext } from '../../../shared/utils/promptGuard';
import { GitHubService } from '../../github/services/github.service';
import { MemoryService } from './memory.service';

function extractCodeQueryTokens(query: string): string[] {
  return Array.from(
    new Set(
      query
        .toLowerCase()
        .split(/[^a-z0-9_./-]+/)
        .filter((t) => t.length >= 3 && !['the', 'and', 'for', 'with', 'that', 'this', 'from', 'what', 'how'].includes(t))
    )
  ).slice(0, 8);
}

export class HybridRagService {
  /**
   * Hybrid code-aware retrieval over the user's indexed repositories (`CodeChunk` + `RepositoryFile`),
   * strictly isolated by `userId` and reranked by symbol, path, and keyword hits.
   */
  static async retrieveIndexedCodeChunks(userId: string, query: string, limit = 6): Promise<string> {
    const tokens = extractCodeQueryTokens(query);
    if (tokens.length === 0) return '';

    const userRepos = await prisma.repository.findMany({
      where: { userId },
      select: { id: true, fullName: true, defaultBranch: true, lastAnalyzedAt: true },
      take: 20,
    });
    if (userRepos.length === 0) return '';

    const repoIds = userRepos.map((r) => r.id);
    const repoMap = new Map(userRepos.map((r) => [r.id, r]));

    const candidates = await prisma.codeChunk.findMany({
      where: {
        repositoryId: { in: repoIds },
        OR: tokens.flatMap((tok) => [
          { filePath: { contains: tok, mode: 'insensitive' as const } },
          { symbolName: { contains: tok, mode: 'insensitive' as const } },
          { content: { contains: tok, mode: 'insensitive' as const } },
        ]),
      },
      take: 30,
      select: {
        repositoryId: true,
        filePath: true,
        symbolName: true,
        language: true,
        startLine: true,
        endLine: true,
        content: true,
      },
    });

    if (candidates.length === 0) return '';

    const ranked = candidates
      .map((chunk) => {
        const lowerPath = chunk.filePath.toLowerCase();
        const lowerSym = (chunk.symbolName || '').toLowerCase();
        const lowerContent = chunk.content.toLowerCase();
        let score = 0;
        for (const tok of tokens) {
          if (lowerPath.includes(tok)) score += 5;
          if (lowerSym.includes(tok)) score += 4;
          if (lowerContent.includes(tok)) score += 2;
        }
        return { chunk, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    const blocks = ranked.map(({ chunk }) => {
      const repo = repoMap.get(chunk.repositoryId);
      const loc =
        chunk.startLine && chunk.endLine
          ? `${chunk.filePath}:${chunk.startLine}-${chunk.endLine}`
          : chunk.filePath;
      const sym = chunk.symbolName ? ` [symbol: ${chunk.symbolName}]` : '';
      return `--- ${repo?.fullName || 'repo'} (${repo?.defaultBranch || 'main'}) :: ${loc}${sym} (${chunk.language || 'text'}) ---\n${chunk.content.slice(0, 1200)}`;
    });

    const matchedFiles = Array.from(new Set(ranked.map((r) => r.chunk.filePath)));
    const edges =
      matchedFiles.length > 0
        ? await prisma.codeGraphEdge
            .findMany({
              where: {
                repositoryId: { in: repoIds },
                OR: [{ sourceFile: { in: matchedFiles } }, { targetFile: { in: matchedFiles } }],
              },
              take: 20,
              select: { sourceFile: true, targetFile: true, edgeType: true, sourceSymbol: true, targetSymbol: true },
            })
            .catch(() => [])
        : [];

    const depSection =
      edges.length > 0
        ? `\n\n[CROSS-FILE DEPENDENCIES]\n${edges
            .map(
              (e) =>
                `- ${e.sourceFile}${e.sourceSymbol ? `#${e.sourceSymbol}` : ''} --(${e.edgeType})--> ${e.targetFile}${e.targetSymbol ? `#${e.targetSymbol}` : ''}`
            )
            .join('\n')}`
        : '';

    return `\n\n[INDEXED REPOSITORY CODE INTELLIGENCE — VERIFIED SOURCE CHUNKS]\n${blocks.join('\n\n')}${depSection}`;
  }

  /**
   * Retrieves relevant user-uploaded documents & KnowledgeChunk entries (PDF, DOCX, CSV, XLSX, TXT, code)
   * strictly scoped by `userId` / user-owned workspaces.
   */
  static async retrieveDocumentAndKnowledgeChunks(userId: string, query: string, limit = 4): Promise<string> {
    const tokens = extractCodeQueryTokens(query);
    if (tokens.length === 0) return '';

    const workspaces = await prisma.workspace.findMany({
      where: { userId },
      select: { id: true },
      take: 20,
    });
    const workspaceIds = workspaces.map((w) => w.id);

    const [chunks, docs] = await Promise.all([
      workspaceIds.length > 0
        ? prisma.knowledgeChunk.findMany({
            where: {
              workspaceId: { in: workspaceIds },
              OR: tokens.map((tok) => ({
                content: { contains: tok, mode: 'insensitive' as const },
              })),
            },
            take: 16,
            select: { sourcePath: true, moduleType: true, content: true },
          })
        : Promise.resolve([]),
      prisma.document.findMany({
        where: {
          userId,
          status: 'INDEXED',
          OR: tokens.flatMap((tok) => [
            { title: { contains: tok, mode: 'insensitive' as const } },
            { fileName: { contains: tok, mode: 'insensitive' as const } },
            { content: { contains: tok, mode: 'insensitive' as const } },
          ]),
        },
        take: 6,
        select: { title: true, fileName: true, mimeType: true, content: true },
      }),
    ]);

    const entries: string[] = [];
    for (const c of chunks.slice(0, limit)) {
      entries.push(`--- Document Chunk (${c.moduleType}) :: ${c.sourcePath} ---\n${c.content.slice(0, 900)}`);
    }
    for (const d of docs.slice(0, Math.max(1, limit - entries.length))) {
      if (d.content) {
        entries.push(`--- Uploaded Document :: ${d.fileName} (${d.mimeType}) ---\n${d.content.slice(0, 900)}`);
      }
    }

    if (entries.length === 0) return '';
    return `\n\n[USER DOCUMENTS & KNOWLEDGE BASE — VERIFIED EXCERPTS]\n${entries.join('\n\n')}`;
  }

  /**
   * Builds unified, source-verified context combining:
   * 1. Persistent Memory Layers (Projects, Decisions, Tasks, Bugs, Preferences, Goals, Skills, Facts)
   * 2. Cross-Conversation Continuity (previous relevant conversations)
   * 3. Indexed Code Intelligence (CodeChunk hybrid retrieval)
   * 4. Live GitHub Context (connected repositories, trees, commits, README)
   */
  static async buildUnifiedContext(params: {
    userId: string;
    conversationId: string;
    query: string;
  }): Promise<string> {
    const [memories, priorSnippets, indexedCode, docContext, githubContext] = await Promise.all([
      MemoryService.retrieveRelevantMemories(params.userId, params.query, 6).catch(() => []),
      MemoryService.retrieveRelevantConversationSnippets(
        params.userId,
        params.query,
        params.conversationId,
        4
      ).catch(() => []),
      this.retrieveIndexedCodeChunks(params.userId, params.query, 5).catch(() => ''),
      this.retrieveDocumentAndKnowledgeChunks(params.userId, params.query, 4).catch(() => ''),
      GitHubService.getChatContextForUser(params.userId, params.query).catch(() => ''),
    ]);

    const memorySection =
      memories.length > 0
        ? `\n\n[PERSISTENT AI MEMORY — VERIFIED USER & PROJECT KNOWLEDGE]\n${memories
            .map((m) => `- [${m.category}] ${m.key}: ${m.value}`)
            .join('\n')}`
        : '';

    const continuitySection =
      priorSnippets.length > 0
        ? `\n\n[PREVIOUS CONVERSATION CONTINUITY]\n${priorSnippets
            .map((s) => `- (${s.conversationTitle} · ${s.role}): ${s.snippet}`)
            .join('\n')}`
        : '';

    const rawRetrievedData = `${indexedCode}${docContext}${githubContext}`.trim();
    const fencedRetrievedData = rawRetrievedData
      ? `\n\n${wrapUntrustedContext('RETRIEVED_REPOSITORY_AND_DOCUMENTS', rawRetrievedData)}`
      : '';

    const verificationPolicy =
      memorySection || continuitySection || fencedRetrievedData
        ? `\n\n[SOURCE VERIFICATION POLICY]\nCite exact file paths, symbol names, and line ranges when referencing code. Distinguish verified repository/memory/document facts from assumptions. Never invent files, functions, or commits that are not present in the verified context.`
        : '';

    return `${memorySection}${continuitySection}${fencedRetrievedData}${verificationPolicy}`;
  }
}
