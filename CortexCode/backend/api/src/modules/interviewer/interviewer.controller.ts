import { Request, Response, NextFunction } from 'express';
import prisma from '../../config/prisma';
import { setAuthCookies } from '../../shared/utils/cookies';
import { recordLoginSecurityEvent } from '../users/services/securityService';
import { emitRealtimeEvent } from '../realtime/socket.service';
import { isMainSuperAdminEmail } from '../admin/services/adminHierarchy';
import { InterviewerService } from './interviewer.service';

export async function requireInterviewerRole(req: Request, res: Response, next: NextFunction) {
  try {
    const authUser = (req as any).user;
    if (!authUser?.userId) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const dbUser = await prisma.user.findUnique({
      where: { id: authUser.userId },
      select: {
        id: true,
        email: true,
        role: true,
        accountStatus: true,
        emailVerified: true,
      },
    });

    if (
      !dbUser ||
      isMainSuperAdminEmail(dbUser.email) ||
      dbUser.role !== 'INTERVIEWER' ||
      dbUser.accountStatus !== 'active' ||
      !dbUser.emailVerified
    ) {
      return res.status(403).json({ error: 'Interviewer access required.' });
    }

    return next();
  } catch (error) {
    console.error('[requireInterviewerRole] Authorization error:', error);
    return res.status(500).json({ error: 'Failed to verify interviewer authorization' });
  }
}

export class InterviewerController {
  static async requestLink(req: Request, res: Response) {
    try {
      const email = String(req.body?.email || '').trim();
      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'Please provide a valid email address.' });
      }

      const result = await InterviewerService.requestOneClickLink({
        email,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') || null,
      });

      return res.json(result);
    } catch (error: any) {
      return res.status(400).json({ error: error.message || 'Unable to process login link request.' });
    }
  }

  static async verifyLink(req: Request, res: Response) {
    try {
      const token = String(req.body?.token || '').trim();
      if (!token) {
        return res.status(400).json({ error: 'One-click login token is required.', code: 'MISSING_TOKEN' });
      }

      const result = await InterviewerService.verifyOneClickLink({
        token,
        ipAddress: req.ip,
        userAgent: req.get('user-agent') || null,
      });

      if (!result.ok) {
        return res.status(result.status).json({ error: result.message, code: result.code });
      }

      setAuthCookies(res, result.accessToken, result.refreshToken);
      recordLoginSecurityEvent(req, result.user as { id: string; email: string; name: string }).catch(console.error);
      emitRealtimeEvent({
        eventId: `interviewer_login_${result.user.id}_${Date.now()}`,
        type: 'user_login',
        userId: result.user.id,
        title: 'Interviewer Signed In',
        summary: `${result.user.email} signed in via one-click interviewer link`,
        data: { email: result.user.email, name: result.user.name, method: 'one_click_interviewer' },
      });

      return res.json({
        success: true,
        message: 'Interviewer login successful.',
        data: {
          user: result.user,
          accessToken: result.accessToken,
          refreshToken: result.refreshToken,
          redirectTo: '/interviewer',
        },
        user: result.user,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
        redirectTo: '/interviewer',
      });
    } catch (error: any) {
      console.error('[InterviewerController.verifyLink] Error:', error);
      return res.status(500).json({ error: 'Failed to verify one-click interviewer login.' });
    }
  }

  static async getDashboard(req: Request, res: Response) {
    try {
      const userId = (req as any).user?.userId;
      if (!userId) {
        return res.status(401).json({ error: 'Authentication required' });
      }

      const data = await InterviewerService.getDashboardData(userId);
      return res.json(data);
    } catch (error) {
      console.error('[InterviewerController.getDashboard] Error:', error);
      return res.status(500).json({ error: 'Failed to load interviewer dashboard.' });
    }
  }

  static async listInterviewers(_req: Request, res: Response) {
    try {
      const interviewers = await InterviewerService.listInterviewers();
      return res.json({ interviewers });
    } catch (error) {
      console.error('[InterviewerController.listInterviewers] Error:', error);
      return res.status(500).json({ error: 'Failed to list interviewers.' });
    }
  }

  static async inviteInterviewer(req: Request, res: Response) {
    try {
      const admin = (req as any).adminContext;
      const email = String(req.body?.email || '').trim();
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : undefined;

      if (!email || !email.includes('@')) {
        return res.status(400).json({ error: 'A valid interviewer email address is required.' });
      }

      const result = await InterviewerService.inviteInterviewer({
        email,
        name,
        actorId: admin.userId,
        actorEmail: admin.email,
        actorLevel: admin.adminLevel,
        ipAddress: req.ip,
      });

      return res.status(201).json(result);
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 400;
      return res.status(status).json({ error: error.message || 'Failed to invite interviewer.' });
    }
  }

  static async revokeInterviewer(req: Request, res: Response) {
    try {
      const admin = (req as any).adminContext;
      const targetUserId = String(req.params.userId || '').trim();
      if (!targetUserId) {
        return res.status(400).json({ error: 'Target user ID is required.' });
      }

      const result = await InterviewerService.revokeInterviewer({
        targetUserId,
        actorId: admin.userId,
        actorEmail: admin.email,
        actorLevel: admin.adminLevel,
        ipAddress: req.ip,
      });

      return res.json(result);
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 400;
      return res.status(status).json({ error: error.message || 'Failed to revoke interviewer access.' });
    }
  }
}
