import fs from 'fs';
import path from 'path';
import { Router, Request, Response } from 'express';
import { authenticate } from '../../../middleware/auth.middleware';
import {
  GENERATED_IMAGES_DIR,
  ImageGenerationService,
} from '../services/imageGeneration.service';
import { redactSecrets } from '../services/secretRedactor';

const router = Router();

// Serve generated images safely
router.get('/files/:filename', async (req: Request, res: Response) => {
  const filename = path.basename(String(req.params.filename || ''));
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp)$/i.test(filename)) {
    return res.status(400).json({ success: false, error: { message: 'Invalid image filename' } });
  }
  const filePath = path.join(GENERATED_IMAGES_DIR, filename);
  try {
    await fs.promises.access(filePath, fs.constants.R_OK);
  } catch {
    return res.status(404).json({ success: false, error: { message: 'Generated image not found' } });
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  return res.sendFile(filePath);
});

router.post('/generate', authenticate, async (req: Request, res: Response) => {
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      return res.status(400).json({ success: false, error: { message: 'Image prompt is required.' } });
    }
    const result = await ImageGenerationService.generateImage({
      prompt,
      userId: req.user?.userId,
      workspaceId: req.body?.workspaceId,
      referenceImages: Array.isArray(req.body?.referenceImages) ? req.body.referenceImages : undefined,
      previousSpec: req.body?.previousSpec || null,
      excludeUrls: Array.isArray(req.body?.excludeUrls) ? req.body.excludeUrls : undefined,
    });
    return res.json({ success: true, data: result });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: { message: redactSecrets(err?.message || 'Image generation failed.') },
    });
  }
});

router.post('/feedback', authenticate, async (req: Request, res: Response) => {
  try {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const rating = req.body?.rating === 'down' ? 'down' : 'up';
    if (!prompt) {
      return res.status(400).json({ success: false, error: { message: 'Prompt is required.' } });
    }
    await ImageGenerationService.recordFeedback({
      userId: req.user?.userId,
      prompt,
      rating,
      notes: typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 500) : undefined,
      model: typeof req.body?.model === 'string' ? req.body.model : undefined,
    });
    return res.json({ success: true });
  } catch {
    return res.status(500).json({ success: false, error: { message: 'Failed to record image feedback.' } });
  }
});

router.post('/search', authenticate, async (req: Request, res: Response) => {
  try {
    const query = typeof req.body?.query === 'string' ? req.body.query.trim() : '';
    if (!query) {
      return res.status(400).json({ success: false, error: { message: 'Search query is required.' } });
    }
    const images = await ImageGenerationService.searchImages(query);
    return res.json({ success: true, data: { images } });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    return res.status(status).json({
      success: false,
      error: { message: redactSecrets(err?.message || 'Image search failed.') },
    });
  }
});

export default router;
