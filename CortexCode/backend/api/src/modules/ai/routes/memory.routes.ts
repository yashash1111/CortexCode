import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../../../middleware/auth.middleware';
import prisma from '../../../config/prisma';
import { MemoryService } from '../services/memory.service';
import { GitHubService } from '../../github/services/github.service';
import { addIndexJob } from '../../../jobs/queues/indexing.queue';

const router = Router();

const MEMORY_CATEGORIES = [
  'Projects',
  'Skills',
  'Preferences',
  'Goals',
  'Facts',
  'Decisions',
  'Tasks',
  'Bugs',
] as const;

const upsertSchema = z.object({
  category: z.enum(MEMORY_CATEGORIES).optional(),
  projectKey: z.string().max(80).nullable().optional(),
  key: z.string().min(1).max(120),
  value: z.string().min(1).max(2000),
});

const updateSchema = z.object({
  category: z.enum(MEMORY_CATEGORIES).optional(),
  projectKey: z.string().max(80).nullable().optional(),
  key: z.string().min(1).max(120).optional(),
  value: z.string().min(1).max(2000).optional(),
});

router.use(authenticate);

router.get('/', async (req: Request, res: Response) => {
  try {
    const memories = await MemoryService.listMemories(req.user!.userId);
    return res.json({ success: true, data: { memories } });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to load memories.' } });
  }
});

router.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = upsertSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
    }
    const memory = await MemoryService.upsertMemory(req.user!.userId, parsed.data);
    return res.status(201).json({ success: true, data: { memory } });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to save memory.' } });
  }
});

router.patch('/:id', async (req: Request, res: Response) => {
  try {
    const parsed = updateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: { message: parsed.error.errors[0].message } });
    }
    const updated = await MemoryService.updateMemory(req.user!.userId, req.params.id, parsed.data);
    if (!updated) {
      return res.status(404).json({ success: false, error: { message: 'Memory not found.' } });
    }
    return res.json({ success: true, data: { memory: updated } });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to update memory.' } });
  }
});

router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const deleted = await MemoryService.deleteMemory(req.user!.userId, req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, error: { message: 'Memory not found.' } });
    }
    return res.json({ success: true });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to delete memory.' } });
  }
});

router.delete('/', async (req: Request, res: Response) => {
  try {
    const count = await MemoryService.clearMemories(req.user!.userId);
    return res.json({ success: true, data: { deletedCount: count } });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to clear memories.' } });
  }
});

router.get('/intelligence', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    const [memories, githubAccount, repositories, conversationCount] = await Promise.all([
      MemoryService.listMemories(userId),
      GitHubService.getAccount(userId),
      prisma.repository.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: {
          id: true,
          workspaceId: true,
          fullName: true,
          defaultBranch: true,
          language: true,
          lastAnalyzedAt: true,
          _count: { select: { files: true, codeChunks: true } },
        },
      }),
      prisma.conversation.count({ where: { userId } }),
    ]);

    const jobs =
      repositories.length > 0
        ? await prisma.ingestionJob.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            take: 20,
            select: { id: true, workspaceId: true, status: true, error: true, completedAt: true, createdAt: true },
          })
        : [];
    const latestJobByWorkspace = new Map<
      string,
      { id: string; status: string; errorMessage: string | null; completedAt: Date | null; createdAt: Date }
    >();
    for (const j of jobs) {
      if (j.workspaceId && !latestJobByWorkspace.has(j.workspaceId)) {
        latestJobByWorkspace.set(j.workspaceId, {
          id: j.id,
          status: j.status,
          errorMessage: j.error || null,
          completedAt: j.completedAt,
          createdAt: j.createdAt,
        });
      }
    }

    return res.json({
      success: true,
      data: {
        memories,
        githubAccount,
        conversationCount,
        repositories: repositories.map((r) => ({
          id: r.id,
          fullName: r.fullName,
          defaultBranch: r.defaultBranch,
          language: r.language,
          lastAnalyzedAt: r.lastAnalyzedAt,
          fileCount: r._count.files,
          chunkCount: r._count.codeChunks,
          latestJob: (r.workspaceId ? latestJobByWorkspace.get(r.workspaceId) : null) || null,
        })),
      },
    });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to load AI intelligence overview.' } });
  }
});

router.post('/sync', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.userId;
    GitHubService.invalidateUserRepoCache(userId);
    const repos = await prisma.repository.findMany({
      where: { userId },
      select: { id: true, workspaceId: true, fullName: true },
      take: 20,
    });
    let queued = 0;
    for (const r of repos) {
      await addIndexJob({
        repositoryId: r.id,
        userId,
        workspaceId: r.workspaceId || undefined,
        syncGitHub: true,
      }).catch(() => {});
      queued += 1;
    }
    const liveRepos = await GitHubService.getRepositories(userId).catch(() => []);
    return res.json({
      success: true,
      data: {
        queuedRepositories: queued,
        liveGitHubRepoCount: liveRepos.length,
        syncedAt: new Date().toISOString(),
      },
    });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to synchronize repository intelligence.' } });
  }
});

export default router;
