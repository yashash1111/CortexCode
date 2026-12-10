import { Router } from 'express';
import multer from 'multer';
import { authenticate } from '../../../middleware/auth.middleware';
import { ResumeController } from '../controllers/resume.controller';
import { MAX_RESUME_PDF_BYTES } from '../services/pdfExtractor';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_RESUME_PDF_BYTES,
    files: 1,
  },
});

router.use(authenticate);

router.post('/upload', upload.single('resume') as any, ResumeController.uploadResume);
router.get('/analyses', ResumeController.listAnalyses);
router.get('/analyses/:id', ResumeController.getAnalysis);
router.post('/analyses/:id/refresh-jobs', ResumeController.refreshJobs);
router.delete('/analyses/:id', ResumeController.deleteAnalysis);

export default router;
