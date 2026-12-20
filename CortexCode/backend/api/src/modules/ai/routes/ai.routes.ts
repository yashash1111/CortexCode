import { Router, Request, Response } from 'express';
import multer from 'multer';
import { AIController } from '../controllers/ai.controller';
import { authenticate } from '../../../middleware/auth.middleware';
import {
  SpeechTranscriptionService,
  isSupportedAudioMime,
} from '../services/speechTranscription.service';
import { AgentOrchestratorService } from '../services/agentOrchestrator.service';
import { ToolRegistryService } from '../services/toolRegistry.service';

const router = Router({ mergeParams: true }); // Allows accessing :id from parent router

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
});

router.use(authenticate); // Protect all AI routes

router.post('/chat', AIController.chat);
router.post('/index', AIController.startIndexing);
router.post('/explain', AIController.explain);
router.post('/bugs', AIController.bugs);

router.get('/transcribe/status', (_req: Request, res: Response) => {
  const status = SpeechTranscriptionService.getAvailability();
  return res.json({ success: true, data: status });
});

router.post('/transcribe', audioUpload.single('audio'), async (req: Request, res: Response) => {
  try {
    const file = req.file;
    if (!file) {
      return res.status(400).json({
        success: false,
        error: { message: 'Audio file is required.' },
      });
    }
    if (!isSupportedAudioMime(file.mimetype)) {
      return res.status(400).json({
        success: false,
        error: { message: `Unsupported audio format: ${file.mimetype}` },
      });
    }
    const language = typeof req.body?.language === 'string' ? req.body.language : 'en-IN';
    const result = await SpeechTranscriptionService.transcribeAudio({
      buffer: file.buffer,
      mimeType: file.mimetype,
      language,
      filename: file.originalname,
    });
    return res.json({ success: true, data: result });
  } catch (err: any) {
    const status = typeof err?.status === 'number' ? err.status : 502;
    return res.status(status).json({
      success: false,
      error: { message: err?.message || 'Speech transcription failed.' },
    });
  }
});

router.get('/agents/catalog', (_req: Request, res: Response) => {
  return res.json({
    success: true,
    data: {
      agents: AgentOrchestratorService.getSpecializedAgents(),
      tools: ToolRegistryService.getCatalog(),
    },
  });
});

router.get('/agents/runs', (req: Request, res: Response) => {
  const runs = AgentOrchestratorService.listRunsForUser(req.user!.userId);
  return res.json({ success: true, data: { runs } });
});

router.post('/agents/run', async (req: Request, res: Response) => {
  try {
    const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
    if (!goal || goal.length < 3) {
      return res.status(400).json({ success: false, error: { message: 'A task goal is required.' } });
    }
    const requestedModel = typeof req.body?.model === 'string' ? req.body.model.trim() : undefined;
    const run = await AgentOrchestratorService.startRun({
      userId: req.user!.userId,
      userEmail: req.user?.email,
      goal,
      requestedModel,
    });
    return res.status(201).json({ success: true, data: { run } });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: { message: err?.message || 'Failed to execute multi-agent run.' },
    });
  }
});

router.post('/agents/runs/:runId/approve', async (req: Request, res: Response) => {
  try {
    const stepId = typeof req.body?.stepId === 'string' ? req.body.stepId : undefined;
    const run = await AgentOrchestratorService.approveStep({
      userId: req.user!.userId,
      userEmail: req.user?.email,
      runId: req.params.runId,
      stepId,
    });
    if (!run) {
      return res.status(404).json({ success: false, error: { message: 'Agent run not found.' } });
    }
    return res.json({ success: true, data: { run } });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: { message: err?.message || 'Failed to approve agent step.' },
    });
  }
});

export default router;
