import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { authenticate } from '../../../middleware/auth.middleware';
import { MemoryService } from '../services/memory.service';

const router = Router();

const upsertSchema = z.object({
  category: z.enum(['Projects', 'Skills', 'Preferences', 'Goals', 'Facts']).optional(),
  key: z.string().min(1).max(120),
  value: z.string().min(1).max(2000),
});

const updateSchema = z.object({
  category: z.enum(['Projects', 'Skills', 'Preferences', 'Goals', 'Facts']).optional(),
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

export default router;
