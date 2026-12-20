import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Request, Response } from 'express';
import prisma from '../../config/prisma';
import { verifyAccessToken } from '../../shared/utils/jwt';
import { resolveAdminContext } from '../admin/services/adminHierarchy';
import { SupportService } from './support.service';
import {
  inferSupportMimeFromFileName,
  isInlinePreviewableMime,
  verifySignedAttachmentToken,
} from './supportAttachment.service';

function sendSupportError(req: Request, res: Response, err: any, fallbackMessage: string) {
  const requestId = (req as any).requestId || undefined;
  const status = typeof err?.status === 'number' ? err.status : 500;
  const message =
    status >= 500 && process.env.NODE_ENV === 'production'
      ? fallbackMessage
      : err?.message || fallbackMessage;
  return res.status(status).json({
    success: false,
    error: {
      code: status === 400 ? 'VALIDATION_ERROR' : status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'SUPPORT_ERROR',
      message,
      ...(requestId ? { requestId } : {}),
    },
  });
}

export class SupportController {
  // === USER ENDPOINTS ===
  static async createTicket(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const files = (req.files as Express.Multer.File[]) || [];
      const ticket = await SupportService.createTicket(
        userId,
        {
          subject: String(req.body?.subject || ''),
          category: req.body?.category ? String(req.body.category) : undefined,
          customReason: req.body?.customReason ? String(req.body.customReason) : undefined,
          timezone: req.body?.timezone ? String(req.body.timezone) : undefined,
          priority: req.body?.priority ? String(req.body.priority) : undefined,
          message: String(req.body?.message || ''),
        },
        files
      );
      return res.status(201).json({ success: true, data: ticket });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to submit support ticket.');
    }
  }

  static async listUserTickets(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const data = await SupportService.listUserTickets(userId, {
        status: req.query.status ? String(req.query.status) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
      });
      return res.json({ success: true, data });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to load support tickets.');
    }
  }

  static async getUserTicket(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const ticket = await SupportService.getUserTicketDetail(userId, req.params.ticketId);
      if (!ticket) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Support ticket not found.' } });
      }
      return res.json({ success: true, data: ticket });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to load support ticket.');
    }
  }

  static async addUserMessage(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const files = (req.files as Express.Multer.File[]) || [];
      const ticket = await SupportService.addUserMessage(
        userId,
        req.params.ticketId,
        String(req.body?.message || req.body?.body || ''),
        files
      );
      return res.status(201).json({ success: true, data: ticket });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to send message.');
    }
  }

  static async updateUserStatus(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const status = String(req.body?.status || '').trim();
      if (status !== 'resolved' && status !== 'reopened') {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Users may only mark a ticket as resolved or reopened.' },
        });
      }
      const ticket = await SupportService.updateUserTicketStatus(
        userId,
        req.params.ticketId,
        status,
        req.body?.note ? String(req.body.note) : undefined
      );
      return res.json({ success: true, data: ticket });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to update ticket status.');
    }
  }

  // === SIGNED PRIVATE ATTACHMENT DOWNLOAD / PREVIEW ===
  static async serveAttachment(req: Request, res: Response) {
    try {
      const attachmentId = String(req.params.attachmentId || '').trim();
      const download = req.query.download === '1' || req.query.download === 'true';

      let viewerUserId: string | null = null;
      const uid = req.query.uid ? String(req.query.uid) : '';
      const exp = req.query.exp ? Number(req.query.exp) : NaN;
      const sig = req.query.sig ? String(req.query.sig) : '';

      if (uid && sig && Number.isFinite(exp)) {
        if (verifySignedAttachmentToken({ attachmentId, uid, exp, sig })) {
          viewerUserId = uid;
        }
      }

      if (!viewerUserId) {
        // Fallback to JWT Bearer or HttpOnly cookie (allows seamless preview/download even if signed URL expired)
        const authHeader = req.headers.authorization;
        const rawToken =
          (authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null) ||
          (req as any).cookies?.accessToken ||
          (req as any).cookies?.access_token ||
          null;
        if (rawToken) {
          try {
            const decoded = verifyAccessToken(rawToken);
            if (decoded?.userId) viewerUserId = decoded.userId;
          } catch {
            // Invalid/expired JWT falls through to 401/403 below
          }
        }
      }

      if (!viewerUserId && uid && sig && Number.isFinite(exp)) {
        return res.status(403).json({
          success: false,
          error: { code: 'INVALID_SIGNATURE', message: 'Attachment link is invalid or expired.' },
        });
      }

      if (!viewerUserId) {
        return res.status(401).json({
          success: false,
          error: { code: 'UNAUTHORIZED', message: 'Authentication or valid signed URL required.' },
        });
      }

      let attachment: {
        id: string;
        fileName: string;
        originalFileName?: string | null;
        mimeType: string;
        sizeBytes: number;
        storagePath: string;
        sha256: string;
        ticket: { userId: string | null };
      } | null = null;
      try {
        attachment = await prisma.supportTicketAttachment.findUnique({
          where: { id: attachmentId },
          select: {
            id: true,
            fileName: true,
            originalFileName: true,
            mimeType: true,
            sizeBytes: true,
            storagePath: true,
            sha256: true,
            ticket: { select: { userId: true } },
          },
        });
      } catch (err: any) {
        if (err?.code !== 'P2022') throw err;
        attachment = await prisma.supportTicketAttachment.findUnique({
          where: { id: attachmentId },
          select: {
            id: true,
            fileName: true,
            mimeType: true,
            sizeBytes: true,
            storagePath: true,
            sha256: true,
            ticket: { select: { userId: true } },
          },
        });
      }

      if (!attachment) {
        return res.status(404).json({
          success: false,
          error: { code: 'NOT_FOUND', message: 'Attachment not found.' },
        });
      }

      const isOwner = attachment.ticket.userId === viewerUserId;
      let isAdmin = false;
      if (!isOwner) {
        const adminCtx = await resolveAdminContext(viewerUserId);
        isAdmin = Boolean(adminCtx && !adminCtx.isLocked);
      }

      if (!isOwner && !isAdmin) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'You are not authorized to access this attachment.' },
        });
      }

      const displayFileName = attachment.originalFileName || attachment.fileName;
      const effectiveMime = inferSupportMimeFromFileName(displayFileName, attachment.mimeType);
      const disposition = !download && isInlinePreviewableMime(effectiveMime) ? 'inline' : 'attachment';
      const asciiName = displayFileName.replace(/["\\\r\n]/g, '');
      const utf8Name = encodeURIComponent(displayFileName);
      res.setHeader('Content-Type', effectiveMime);
      res.setHeader('Content-Disposition', `${disposition}; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`);
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');

      let binaryRow: { fileData: Buffer | Uint8Array | null } | null = null;
      try {
        binaryRow = await prisma.supportTicketAttachment.findUnique({
          where: { id: attachment.id },
          select: { fileData: true },
        });
      } catch (err: any) {
        if (err?.code !== 'P2022') throw err;
      }

      if (binaryRow?.fileData && binaryRow.fileData.length > 0) {
        const buf = Buffer.from(binaryRow.fileData);
        if (/^[a-f0-9]{64}$/i.test(attachment.sha256)) {
          const actualHash = crypto.createHash('sha256').update(buf).digest('hex');
          if (actualHash !== attachment.sha256) {
            return res.status(500).json({
              success: false,
              error: { code: 'INTEGRITY_ERROR', message: 'Attachment integrity check failed.' },
            });
          }
        }
        res.setHeader('Content-Length', String(buf.length));
        return res.send(buf);
      }

      let resolvedDiskPath = attachment.storagePath || '';
      if (resolvedDiskPath.startsWith('db://support/')) {
        const rel = resolvedDiskPath.slice('db://support/'.length);
        resolvedDiskPath = path.resolve(process.cwd(), 'uploads', 'support', rel);
      }

      if (!resolvedDiskPath) {
        return res.status(404).json({
          success: false,
          error: { code: 'FILE_MISSING', message: 'Attachment file is no longer available on storage.' },
        });
      }

      let diskBuffer: Buffer;
      try {
        diskBuffer = await fs.promises.readFile(resolvedDiskPath);
      } catch {
        return res.status(404).json({
          success: false,
          error: { code: 'FILE_MISSING', message: 'Attachment file is no longer available on storage.' },
        });
      }
      if (/^[a-f0-9]{64}$/i.test(attachment.sha256)) {
        const actualHash = crypto.createHash('sha256').update(diskBuffer).digest('hex');
        if (actualHash !== attachment.sha256) {
          return res.status(500).json({
            success: false,
            error: { code: 'INTEGRITY_ERROR', message: 'Attachment integrity check failed.' },
          });
        }
      }
      // Backfill durable DB storage if recovered from disk
      void prisma.supportTicketAttachment
        .update({
          where: { id: attachment.id },
          data: { fileData: diskBuffer },
        })
        .catch(() => {});

      res.setHeader('Content-Length', String(diskBuffer.length));
      return res.send(diskBuffer);
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to serve attachment.');
    }
  }

  // === ADMIN ENDPOINTS ===
  static async getAdminUnreadCount(req: Request, res: Response) {
    try {
      const unreadCount = await SupportService.getAdminUnreadCount();
      return res.json({ success: true, data: { unreadCount } });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to load support unread count.');
    }
  }

  static async listAdminTickets(req: Request, res: Response) {
    try {
      const data = await SupportService.listAdminTickets({
        search: req.query.search ? String(req.query.search) : undefined,
        status: req.query.status ? String(req.query.status) : undefined,
        priority: req.query.priority ? String(req.query.priority) : undefined,
        category: req.query.category ? String(req.query.category) : undefined,
        sortBy: req.query.sortBy as any,
        sortOrder: req.query.sortOrder as any,
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 20,
      });
      return res.json({ success: true, data });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to load support tickets.');
    }
  }

  static async getAdminTicket(req: Request, res: Response) {
    try {
      const ticket = await SupportService.getAdminTicketDetail(req.adminContext!.userId, req.params.ticketId);
      if (!ticket) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Support ticket not found.' } });
      }
      return res.json({ success: true, data: ticket });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to load ticket details.');
    }
  }

  static async addAdminReply(req: Request, res: Response) {
    try {
      const files = (req.files as Express.Multer.File[]) || [];
      const ticket = await SupportService.addAdminReply(
        req.adminContext!,
        req.params.ticketId,
        String(req.body?.message || req.body?.body || ''),
        files,
        req.body?.status ? String(req.body.status) : undefined,
        req.ip
      );
      return res.status(201).json({ success: true, data: ticket });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to send admin reply.');
    }
  }

  static async updateAdminTicket(req: Request, res: Response) {
    try {
      const ticket = await SupportService.updateAdminTicket(
        req.adminContext!,
        req.params.ticketId,
        {
          status: req.body?.status !== undefined ? String(req.body.status) : undefined,
          priority: req.body?.priority !== undefined ? String(req.body.priority) : undefined,
          assignedAdminId:
            req.body?.assignedAdminId !== undefined
              ? req.body.assignedAdminId
                ? String(req.body.assignedAdminId)
                : null
              : undefined,
          expectedResolutionAt:
            req.body?.expectedResolutionAt !== undefined
              ? req.body.expectedResolutionAt
                ? String(req.body.expectedResolutionAt)
                : null
              : undefined,
          internalNotes:
            req.body?.internalNotes !== undefined
              ? req.body.internalNotes !== null
                ? String(req.body.internalNotes)
                : null
              : undefined,
          note: req.body?.note ? String(req.body.note) : undefined,
        },
        req.ip
      );
      return res.json({ success: true, data: ticket });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to update ticket.');
    }
  }

  static async submitFeedback(req: Request, res: Response) {
    try {
      const feedback = await SupportService.submitFeedback(req.user!.userId, {
        category: req.body?.category ? String(req.body.category) : undefined,
        rating: req.body?.rating !== undefined && req.body?.rating !== null ? Number(req.body.rating) : null,
        content: String(req.body?.content || ''),
        ticketId: req.body?.ticketId ? String(req.body.ticketId) : null,
      });
      return res.status(201).json({ success: true, data: feedback });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to submit feedback.');
    }
  }

  static async listAdminFeedback(req: Request, res: Response) {
    try {
      const data = await SupportService.listAdminFeedback({
        status: req.query.status ? String(req.query.status) : undefined,
        category: req.query.category ? String(req.query.category) : undefined,
        search: req.query.search ? String(req.query.search) : undefined,
        sortOrder: req.query.sortOrder === 'asc' ? 'asc' : 'desc',
        page: req.query.page ? Number(req.query.page) : 1,
        limit: req.query.limit ? Number(req.query.limit) : 25,
      });
      return res.json({ success: true, data });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to load support feedback.');
    }
  }

  static async updateAdminFeedback(req: Request, res: Response) {
    try {
      const updated = await SupportService.updateAdminFeedback(
        req.adminContext!,
        req.params.feedbackId,
        {
          status: req.body?.status ? String(req.body.status) : undefined,
          adminNotes:
            req.body?.adminNotes !== undefined
              ? req.body.adminNotes !== null
                ? String(req.body.adminNotes)
                : null
              : undefined,
        },
        req.ip
      );
      return res.json({ success: true, data: updated });
    } catch (err: any) {
      return sendSupportError(req, res, err, 'Failed to update feedback.');
    }
  }
}
