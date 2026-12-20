import crypto from 'crypto';
import prisma from '../../../config/prisma';
import { AIGateway, GatewayMessage } from '../../ai/services/aiGateway';
import { AIService } from '../../ai/services/aiService';
import { normalizeChatMode } from '../../ai/services/modePrompts';
import { ProfileService } from '../../profile/services/profile.service';
import { MemoryService } from '../../ai/services/memory.service';
import {
  emitSharedConversationMessage,
  emitShareLinkRevoked,
} from '../../realtime/socket.service';

export interface MessageItemDTO {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  mode: string;
  provider?: string | null;
  model?: string | null;
  timestamp: string;
  createdAt: Date;
  attachments?: unknown;
  feedback?: string | null;
}

export interface ConversationItemDTO {
  id: string;
  userId: string;
  title: string;
  model: string;
  group: 'Today' | 'Yesterday' | 'Previous 7 Days' | 'Previous 30 Days' | 'Older';
  archived: boolean;
  messages: MessageItemDTO[];
  createdAt: Date;
  updatedAt: Date;
}

function computeDateGroup(date: Date): ConversationItemDTO['group'] {
  const diffDays = Math.floor((Date.now() - date.getTime()) / (1000 * 3600 * 24));
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  if (diffDays <= 7) return 'Previous 7 Days';
  if (diffDays <= 30) return 'Previous 30 Days';
  return 'Older';
}

const SAFE_MESSAGE_SELECT = {
  id: true,
  role: true,
  content: true,
  mode: true,
  provider: true,
  model: true,
  attachments: true,
  feedback: true,
  createdAt: true,
} as const;

function toMessageDTO(msg: {
  id: string;
  role: string;
  content: string;
  mode: string;
  provider: string | null;
  model: string | null;
  attachments: unknown;
  feedback: string | null;
  createdAt: Date;
}): MessageItemDTO {
  return {
    id: msg.id,
    role: (msg.role === 'assistant' || msg.role === 'system' ? msg.role : 'user'),
    content: msg.content,
    mode: msg.mode || 'chat',
    provider: msg.provider,
    model: msg.model,
    timestamp: msg.createdAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    createdAt: msg.createdAt,
    attachments: msg.attachments ?? undefined,
    feedback: msg.feedback,
  };
}

function toConversationDTO(conv: {
  id: string;
  userId: string;
  title: string;
  model: string;
  archived: boolean;
  createdAt: Date;
  updatedAt: Date;
  messages?: Array<{
    id: string;
    role: string;
    content: string;
    mode: string;
    provider: string | null;
    model: string | null;
    attachments: unknown;
    feedback: string | null;
    createdAt: Date;
  }>;
}): ConversationItemDTO {
  return {
    id: conv.id,
    userId: conv.userId,
    title: conv.title,
    model: conv.model,
    group: computeDateGroup(conv.updatedAt),
    archived: conv.archived,
    messages: (conv.messages || []).map(toMessageDTO),
    createdAt: conv.createdAt,
    updatedAt: conv.updatedAt,
  };
}

export function classifyMessageContentType(input: {
  mode?: string | null;
  moduleType?: string | null;
  content?: string | null;
  attachments?: unknown;
  sources?: unknown;
}): string {
  const mode = (input.mode || '').trim().toLowerCase();
  const moduleType = (input.moduleType || '').trim().toLowerCase();
  const hasAttachments = Array.isArray(input.attachments) && input.attachments.length > 0;
  const hasSources = Array.isArray(input.sources) && input.sources.length > 0;
  const content = input.content || '';

  if (mode === 'image' || hasAttachments) return 'Image Generation';
  if (mode === 'debug') return 'Debugging';
  if (mode === 'explain') return 'Code Explanation';
  if (mode === 'refactor') return 'Code Refactoring';
  if (mode === 'test') return 'Test Generation';
  if (mode === 'notes') return 'Study Notes';
  if (moduleType === 'doc' || hasSources) return 'Document / RAG Answer';
  if (moduleType === 'repo') return 'Repository Analysis';
  if (/```[\s\S]*?```/.test(content)) return 'Code & Technical Answer';
  return 'General AI Response';
}

export class ConversationService {
  static async listConversations(
    userId: string,
    search?: string
  ): Promise<Record<string, ConversationItemDTO[]>> {
    const trimmedSearch = search?.trim();
    const convs = await prisma.conversation.findMany({
      where: {
        userId,
        archived: false,
        moduleType: 'workspace',
        ...(trimmedSearch
          ? {
              OR: [
                { title: { contains: trimmedSearch, mode: 'insensitive' } },
                {
                  messages: {
                    some: { content: { contains: trimmedSearch, mode: 'insensitive' } },
                  },
                },
              ],
            }
          : {}),
      },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          take: 50,
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const grouped: Record<string, ConversationItemDTO[]> = {
      Today: [],
      Yesterday: [],
      'Previous 7 Days': [],
      'Previous 30 Days': [],
      Older: [],
    };

    for (const conv of convs) {
      const dto = toConversationDTO(conv);
      grouped[dto.group].push(dto);
    }

    return grouped;
  }

  static async createConversation(
    userId: string,
    title?: string,
    model?: string
  ): Promise<ConversationItemDTO> {
    const conv = await prisma.conversation.create({
      data: {
        userId,
        moduleType: 'workspace',
        title: (title || 'New Conversation').slice(0, 120),
        model: model || 'CortexCode AI (GPT-4o)',
        archived: false,
      },
      include: { messages: { select: SAFE_MESSAGE_SELECT } },
    });
    return toConversationDTO(conv);
  }

  static async getConversation(userId: string, id: string): Promise<ConversationItemDTO | null> {
    const conv = await prisma.conversation.findUnique({
      where: { id },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          select: SAFE_MESSAGE_SELECT,
        },
      },
    });
    if (!conv) return null;
    if (conv.userId !== userId) {
      const err = new Error('You do not have permission to access this conversation.') as Error & { status?: number };
      err.status = 403;
      throw err;
    }
    return toConversationDTO(conv);
  }

  static async updateConversation(
    userId: string,
    id: string,
    data: { title?: string; archived?: boolean; model?: string }
  ): Promise<ConversationItemDTO | null> {
    const existing = await prisma.conversation.findFirst({ where: { id, userId } });
    if (!existing) return null;

    const updated = await prisma.conversation.update({
      where: { id: existing.id },
      data: {
        ...(data.title !== undefined ? { title: data.title.trim().slice(0, 120) || existing.title } : {}),
        ...(data.archived !== undefined ? { archived: Boolean(data.archived) } : {}),
        ...(data.model !== undefined ? { model: data.model } : {}),
      },
      include: {
        messages: { orderBy: { createdAt: 'asc' }, select: SAFE_MESSAGE_SELECT },
      },
    });
    return toConversationDTO(updated);
  }

  static async deleteConversation(userId: string, id: string): Promise<boolean> {
    const res = await prisma.conversation.deleteMany({
      where: { id, userId },
    });
    return res.count > 0;
  }

  static async clearUserConversations(userId: string): Promise<number> {
    const res = await prisma.conversation.deleteMany({
      where: { userId, moduleType: 'workspace' },
    });
    return res.count;
  }

  static async saveUserMessageAndLoadContext(params: {
    userId: string;
    convId: string;
    content: string;
    mode: string;
    attachments?: unknown;
  }) {
    const activeMode = normalizeChatMode(params.mode);
    const trimmed = params.content.trim();

    const result = await prisma.$transaction(async (tx) => {
      let conv = await tx.conversation.findFirst({
        where: { id: params.convId, userId: params.userId },
        include: {
          messages: {
            orderBy: { createdAt: 'asc' },
            select: SAFE_MESSAGE_SELECT,
          },
        },
      });

      if (!conv) {
        const autoTitle = trimmed.split(/\s+/).slice(0, 6).join(' ').slice(0, 60) || 'New Conversation';
        conv = await tx.conversation.create({
          data: {
            userId: params.userId,
            moduleType: 'workspace',
            title: autoTitle,
            model: 'CortexCode AI (GPT-4o)',
          },
          include: { messages: { select: SAFE_MESSAGE_SELECT } },
        });
      } else if (conv.messages.length === 0 || conv.title === 'New Conversation' || conv.title === 'New Chat') {
        const autoTitle = trimmed.split(/\s+/).slice(0, 6).join(' ').slice(0, 60) || conv.title;
        await tx.conversation.update({
          where: { id: conv.id },
          data: { title: autoTitle },
        });
        conv.title = autoTitle;
      }

      const recentWindow = conv.messages.slice(-12);
      const olderMessages = conv.messages.length > 12 ? conv.messages.slice(0, -12) : [];
      const earlierSummary: GatewayMessage[] =
        olderMessages.length > 0
          ? [
              {
                role: 'system',
                content: `[EARLIER CONVERSATION SUMMARY — ${olderMessages.length} prior messages]\n${olderMessages
                  .slice(-10)
                  .map((m) => `- ${m.role}: ${m.content.replace(/\s+/g, ' ').slice(0, 180)}`)
                  .join('\n')}`,
              },
            ]
          : [];

      const priorHistory: GatewayMessage[] = [
        ...earlierSummary,
        ...recentWindow.map((m) => ({
          role: (m.role === 'assistant' ? 'assistant' : 'user') as 'assistant' | 'user',
          content: m.content,
        })),
      ];

      const userMsg = await tx.message.create({
        data: {
          conversationId: conv.id,
          role: 'user',
          content: trimmed,
          mode: activeMode,
          ...(params.attachments ? { attachments: params.attachments as any } : {}),
        },
        select: SAFE_MESSAGE_SELECT,
      });

      await tx.conversation.update({
        where: { id: conv.id },
        data: { updatedAt: new Date() },
      });

      return {
        conversation: conv,
        priorHistory,
        userMessage: toMessageDTO(userMsg),
        mode: activeMode,
      };
    });

    emitSharedConversationMessage(result.conversation.id, result.userMessage);
    return result;
  }

  static async saveAssistantMessage(params: {
    conversationId: string;
    userId?: string;
    content: string;
    mode: string;
    provider?: string;
    model?: string;
    attachments?: unknown;
  }): Promise<MessageItemDTO> {
    const activeMode = normalizeChatMode(params.mode);
    const msg = await prisma.$transaction(async (tx) => {
      const created = await tx.message.create({
        data: {
          conversationId: params.conversationId,
          role: 'assistant',
          content: params.content,
          mode: activeMode,
          provider: params.provider,
          model: params.model,
          ...(params.attachments ? { attachments: params.attachments as any } : {}),
        },
        select: SAFE_MESSAGE_SELECT,
      });
      await tx.conversation.update({
        where: { id: params.conversationId },
        data: { updatedAt: new Date() },
      });
      return created;
    });

    if (params.userId) {
      await ProfileService.recordActivity(params.userId, `ai_${activeMode}`, {
        messageId: msg.id,
        conversationId: params.conversationId,
        mode: activeMode,
      });
    }

    const dto = toMessageDTO(msg);
    emitSharedConversationMessage(params.conversationId, dto);
    return dto;
  }

  static async addMessage(
    userId: string,
    convId: string,
    role: 'user' | 'assistant' | 'system',
    content: string,
    attachments?: unknown,
    mode: string = 'chat'
  ): Promise<{ conversationId: string; message: MessageItemDTO; aiResponse?: MessageItemDTO }> {
    const activeMode = normalizeChatMode(mode);

    if (role !== 'user') {
      const existing = await prisma.conversation.findFirst({ where: { id: convId, userId } });
      if (!existing) {
        throw Object.assign(new Error('Conversation not found'), { status: 404 });
      }
      const saved = await prisma.message.create({
        data: {
          conversationId: existing.id,
          role,
          content,
          mode: activeMode,
          ...(attachments ? { attachments: attachments as any } : {}),
        },
      });
      return { conversationId: existing.id, message: toMessageDTO(saved) };
    }

    const ctx = await this.saveUserMessageAndLoadContext({
      userId,
      convId,
      content,
      mode: activeMode,
      attachments,
    });

    const [systemPromptBase, relevantMemories] = await Promise.all([
      Promise.resolve(AIService.buildSystemInstructions(activeMode, content)),
      MemoryService.retrieveRelevantMemories(userId, content, 5).catch(() => []),
    ]);
    const memoryContext =
      relevantMemories.length > 0
        ? `\n\n[RELEVANT USER MEMORY CONTEXT — use only where directly helpful]\n${relevantMemories
            .map((m) => `- (${m.category}) ${m.key}: ${m.value}`)
            .join('\n')}`
        : '';
    const systemPrompt = `${systemPromptBase}${memoryContext}`;
    const gatewayMessages: GatewayMessage[] = [
      { role: 'system', content: systemPrompt },
      ...ctx.priorHistory,
      { role: 'user', content: content.trim() },
    ];

    const result = await AIGateway.generate({
      messages: gatewayMessages,
      model: ctx.conversation.model,
      userId,
      requestType: activeMode,
    });

    const aiResponse = await this.saveAssistantMessage({
      conversationId: ctx.conversation.id,
      userId,
      content: result.content,
      mode: activeMode,
      provider: result.provider,
      model: result.model,
    });

    return {
      conversationId: ctx.conversation.id,
      message: ctx.userMessage,
      aiResponse,
    };
  }

  static async createShareLink(userId: string, conversationId: string, expiresInHours?: number) {
    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userId: true },
    });
    if (!conv) {
      const err = new Error('Conversation not found') as Error & { status?: number };
      err.status = 404;
      throw err;
    }
    if (conv.userId !== userId) {
      const err = new Error('You do not have permission to share this conversation.') as Error & { status?: number };
      err.status = 403;
      throw err;
    }

    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
    const expiresAt =
      typeof expiresInHours === 'number' && Number.isFinite(expiresInHours) && expiresInHours > 0
        ? new Date(Date.now() + Math.min(expiresInHours, 24 * 90) * 60 * 60 * 1000)
        : null;

    const existingActive = await prisma.conversationShare.findMany({
      where: { conversationId, ownerId: userId, revokedAt: null },
      select: { tokenHash: true },
    });

    await prisma.conversationShare.updateMany({
      where: { conversationId, ownerId: userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    for (const row of existingActive) {
      emitShareLinkRevoked(row.tokenHash);
    }

    const created = await prisma.conversationShare.create({
      data: {
        conversationId,
        ownerId: userId,
        tokenHash,
        permission: 'read_only',
        expiresAt,
      },
    });

    return {
      shareId: created.id,
      token: rawToken,
      permission: created.permission,
      expiresAt: created.expiresAt,
      createdAt: created.createdAt,
    };
  }

  static async revokeShareLink(userId: string, conversationId: string) {
    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { id: true, userId: true },
    });
    if (!conv) {
      const err = new Error('Conversation not found') as Error & { status?: number };
      err.status = 404;
      throw err;
    }
    if (conv.userId !== userId) {
      const err = new Error('You do not have permission to revoke sharing for this conversation.') as Error & { status?: number };
      err.status = 403;
      throw err;
    }

    const existingActive = await prisma.conversationShare.findMany({
      where: { conversationId, ownerId: userId, revokedAt: null },
      select: { tokenHash: true },
    });

    const result = await prisma.conversationShare.updateMany({
      where: { conversationId, ownerId: userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    for (const row of existingActive) {
      emitShareLinkRevoked(row.tokenHash);
    }

    return { revokedCount: result.count };
  }

  static async getSharedConversation(rawToken: string) {
    const trimmed = (rawToken || '').trim();
    if (!trimmed || trimmed.length < 16) {
      const err = new Error('Invalid share token.') as Error & { status?: number };
      err.status = 404;
      throw err;
    }

    const tokenHash = crypto.createHash('sha256').update(trimmed).digest('hex');
    const share = await prisma.conversationShare.findUnique({
      where: { tokenHash },
      include: {
        conversation: {
          include: {
            messages: {
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });

    if (!share || share.revokedAt || (share.expiresAt && share.expiresAt <= new Date())) {
      const err = new Error('Shared conversation link is invalid, expired, or has been revoked.') as Error & { status?: number };
      err.status = 404;
      throw err;
    }

    return {
      id: share.conversation.id,
      title: share.conversation.title,
      model: share.conversation.model,
      permission: share.permission,
      expiresAt: share.expiresAt,
      createdAt: share.conversation.createdAt,
      messages: share.conversation.messages.map((m) => ({
        id: m.id,
        role: m.role as 'user' | 'assistant' | 'system',
        content: m.content,
        mode: m.mode,
        model: m.model,
        timestamp: m.createdAt.toISOString(),
      })),
    };
  }

  static async submitMessageFeedback(
    userId: string,
    conversationId: string,
    messageId: string,
    feedback: 'like' | 'dislike' | null
  ) {
    const message = await prisma.message.findFirst({
      where: {
        id: messageId,
        conversationId,
        conversation: { userId },
      },
      include: {
        conversation: {
          select: { id: true, moduleType: true, title: true },
        },
      },
    });

    if (!message) {
      throw Object.assign(new Error('Message not found'), { status: 404 });
    }
    if (message.role !== 'assistant') {
      throw Object.assign(new Error('Feedback can only be recorded for AI assistant messages'), { status: 400 });
    }

    const contentType = feedback
      ? classifyMessageContentType({
          mode: message.mode,
          moduleType: message.conversation.moduleType,
          content: message.content,
          attachments: message.attachments,
          sources: message.sources,
        })
      : null;

    try {
      const updated = await prisma.message.update({
        where: { id: message.id },
        data: {
          feedback,
          feedbackContentType: contentType,
          feedbackUpdatedAt: feedback ? new Date() : null,
        },
        select: {
          id: true,
          conversationId: true,
          feedback: true,
          feedbackContentType: true,
          feedbackUpdatedAt: true,
        },
      });

      return updated;
    } catch (err: any) {
      if (err?.code === 'P2022') {
        const updated = await prisma.message.update({
          where: { id: message.id },
          data: { feedback },
          select: {
            id: true,
            conversationId: true,
            feedback: true,
          },
        });
        return {
          ...updated,
          feedbackContentType: contentType,
          feedbackUpdatedAt: feedback ? new Date() : null,
        };
      }
      throw err;
    }
  }
}
