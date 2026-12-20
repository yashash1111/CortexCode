import { Request, Response } from 'express';
import { GitHubClient } from '../services/github.client';
import { GitHubService } from '../services/github.service';
import { signOAuthState, verifyOAuthState } from '../../../shared/utils/crypto';

export class GitHubController {
  static async connect(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required' } });
      }
      const state = signOAuthState(userId);
      const url = GitHubClient.getAuthUrl(state);
      return res.json({ success: true, data: { url } });
    } catch (error: any) {
      const status = typeof error?.status === 'number' ? error.status : 500;
      return res.status(status).json({ success: false, error: { message: error.message } });
    }
  }

  static async connectToken(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required' } });
      }
      const token = typeof req.body?.token === 'string' ? req.body.token : '';
      const account = await GitHubService.connectWithToken(userId, token);
      return res.json({ success: true, data: account });
    } catch (error: any) {
      console.error('[GitHubController.connectToken] Failed:', error?.message || error);
      const status = typeof error?.status === 'number' ? error.status : 400;
      const rawMsg = typeof error?.message === 'string' ? error.message : '';
      const safeMsg = /prisma\.|invocation|Unique constraint/i.test(rawMsg)
        ? 'Could not link this GitHub account right now. Please try again.'
        : rawMsg || 'Invalid GitHub token';
      return res.status(status).json({ success: false, error: { message: safeMsg } });
    }
  }

  static async callback(req: Request, res: Response) {
    const { code, state } = req.query;
    const appUrl = (process.env.FRONTEND_URL || process.env.CLIENT_URL || process.env.NEXT_PUBLIC_APP_URL || 'https://cortexcode-frontend.vercel.app').replace(/\/+$/, '');

    try {
      if (typeof code !== 'string' || typeof state !== 'string') {
        throw new Error('Missing OAuth code or state');
      }
      const { userId } = verifyOAuthState(state);
      await GitHubService.processCallback(userId, code);
      res.redirect(`${appUrl}/settings/github?success=true`);
    } catch (error: any) {
      res.redirect(`${appUrl}/settings/github?error=${encodeURIComponent(error.message || 'OAuth failed')}`);
    }
  }

  static async account(req: Request, res: Response) {
    try {
      const account = await GitHubService.getAccount(req.user!.userId);
      const oauthConfigured = Boolean(
        (process.env.GITHUB_CLIENT_ID || '').trim() &&
          (process.env.GITHUB_CLIENT_SECRET || '').trim()
      );
      res.json({ success: true, data: account, oauthConfigured });
    } catch (error: any) {
      res.status(400).json({ success: false, error: { message: error.message } });
    }
  }

  static async disconnect(req: Request, res: Response) {
    try {
      await GitHubService.disconnect(req.user!.userId);
      res.json({ success: true, data: { message: 'Disconnected successfully' } });
    } catch (error: any) {
      res.status(400).json({ success: false, error: { message: error.message } });
    }
  }

  static async repositories(req: Request, res: Response) {
    try {
      const repos = await GitHubService.getRepositories(req.user!.userId);
      res.json({ success: true, data: repos });
    } catch (error: any) {
      res.status(400).json({ success: false, error: { message: error.message } });
    }
  }
}
