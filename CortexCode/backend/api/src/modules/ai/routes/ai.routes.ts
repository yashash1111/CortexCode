import { Router, Request, Response } from 'express';
import multer from 'multer';
import { AIController } from '../controllers/ai.controller';
import { authenticate } from '../../../middleware/auth.middleware';
import {
  SpeechTranscriptionService,
  isSupportedAudioMime,
} from '../services/speechTranscription.service';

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

export default router;
