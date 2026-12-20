import fs from 'fs';
import path from 'path';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import prisma from '../../../config/prisma';
import { verifyPassword } from '../../../shared/utils/password';
import { revokeUserSessions } from '../../users/services/securityService';
import { ActivityService } from './activity.service';
import { EntitlementService } from '../../billing/entitlement.service';
import { emitRealtimeEvent, disconnectUserSockets } from '../../realtime/socket.service';
import { isMainSuperAdminEmail } from '../../admin/services/adminHierarchy';
import { invalidateAuthSessionCache } from '../../../middleware/auth.middleware';
import { validateIndianLocation } from '../data/indiaLocations';

async function recordProfileActivity(params: {
  userId: string;
  email: string;
  name?: string | null;
  action: string;
  title: string;
  summary: string;
  metadata?: Record<string, unknown>;
}) {
  const eventId = `profile_${params.action}_${params.userId}_${Date.now()}`;
  try {
    await Promise.all([
      prisma.activityLog.create({
        data: {
          userId: params.userId,
          action: params.action,
          metadata: (params.metadata || {}) as Prisma.InputJsonValue,
        },
      }),
      prisma.securityEvent.create({
        data: {
          userId: params.userId,
          type: params.action.toUpperCase(),
          success: true,
        },
      }),
    ]);
  } catch (err) {
    console.warn('[ProfileService] Failed to persist profile activity:', err);
  }

  emitRealtimeEvent({
    eventId,
    type: 'activity',
    userId: params.userId,
    title: params.title,
    summary: params.summary,
    data: {
      action: params.action,
      email: params.email,
      name: params.name || params.email,
      ...(params.metadata || {}),
    },
  });
}

export const AVATAR_UPLOAD_DIR = path.resolve(__dirname, '../../../../uploads/avatars');
const LOCAL_AVATAR_PREFIX = '/api/profile/avatar/';

const optionalUrlSchema = z.preprocess(
  (raw) => {
    if (raw === null || raw === undefined) return raw;
    if (typeof raw !== 'string') return raw;
    const trimmed = raw.trim();
    if (!trimmed) return '';
    // Auto-prepend https:// for bare domains/handles (e.g. github.com/user) while leaving explicit schemes intact
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/i.test(trimmed)) {
      return `https://${trimmed}`;
    }
    return trimmed;
  },
  z
    .string()
    .max(1024, 'URL must contain at most 1024 character(s)')
    .refine(
      (val) => {
        if (val === '') return true;
        if (!/^https?:\/\/.+/i.test(val) || /\s/.test(val)) return false;
        try {
          const parsed = new URL(val);
          return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.');
        } catch {
          return false;
        }
      },
      { message: 'Please enter a valid URL (e.g. https://github.com/username)' }
    )
    .optional()
    .nullable()
);

export const updateProfileSchema = z.object({
  name: z.string().trim().min(1, 'Full name is required').max(100, 'Full name must be under 100 characters'),
  username: z
    .string()
    .trim()
    .refine((val) => val === '' || /^[a-zA-Z0-9_-]{3,30}$/.test(val), {
      message: 'Username must be 3-30 characters and contain only letters, numbers, underscores, or hyphens',
    })
    .optional()
    .nullable(),
  developerRole: z.string().trim().max(100, 'Developer role must be under 100 characters').optional().nullable(),
  bio: z.string().trim().max(500, 'Bio must be under 500 characters').optional().nullable(),
  phone: z.string().trim().max(30, 'Phone number must be under 30 characters').optional().nullable(),
  location: z.string().trim().max(100, 'Location must be under 100 characters').optional().nullable(),
  state: z.string().trim().max(80).optional().nullable(),
  city: z.string().trim().max(80).optional().nullable(),
  yearsOfExperience: z.string().trim().max(40).optional().nullable(),
  websiteUrl: optionalUrlSchema,
  portfolioUrl: optionalUrlSchema,
  githubUrl: optionalUrlSchema,
  linkedinUrl: optionalUrlSchema,
  careerInterests: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
});

export const updateEmailSchema = z.object({
  newEmail: z.string().trim().email('Please provide a valid email address.').max(255),
  currentPassword: z.string().min(1, 'Current password is required.').optional(),
});

const coverValueSchema = z
  .string()
  .trim()
  .max(600000, 'Cover image payload is too large (please use an image under 400 KB after compression).')
  .refine(
    (val) => {
      if (val === '') return true;
      if (/^https?:\/\/\S+$/i.test(val) && val.length <= 2048) {
        try {
          const parsed = new URL(val);
          return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.');
        } catch {
          return false;
        }
      }
      if (/^(linear|radial)-gradient\([^;<>]+\)$/i.test(val) && !/url\(|expression\(/i.test(val) && val.length <= 512) {
        return true;
      }
      if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
        return true;
      }
      return false;
    },
    { message: 'Invalid cover format. Use a preset gradient, an https:// image URL, or a PNG/JPG/WebP image.' }
  )
  .optional()
  .nullable();

export const preferencesSchema = z.object({
  theme: z.enum(['light', 'dark', 'system']).optional(),
  accentColor: z.enum(['purple', 'blue', 'emerald', 'rose', 'amber']).optional(),
  density: z.enum(['comfortable', 'compact']).optional(),
  reducedMotion: z.boolean().optional(),
  emailNotifications: z.boolean().optional(),
  securityAlerts: z.boolean().optional(),
  productUpdates: z.boolean().optional(),
  profileVisibility: z.enum(['private', 'workspace', 'public']).optional(),
  defaultWorkspaceTab: z
    .enum(['chat', 'goals', 'agents', 'security', 'mock-interview', 'resume-analyzer'])
    .optional(),
  preferredLanguage: z.string().trim().max(40).optional(),
  aiTone: z.enum(['concise', 'balanced', 'detailed']).optional(),
  aiModelPreference: z.string().trim().max(60).optional(),
  fontSize: z.enum(['sm', 'md', 'lg']).optional(),
  aiResponseFormat: z.enum(['markdown', 'structured', 'concise']).optional(),
  aiCodeComments: z.boolean().optional(),
  aiStreamResponses: z.boolean().optional(),
  interfaceLanguage: z.string().trim().max(40).optional(),
  timezone: z.string().trim().max(60).optional(),
  keyboardShortcutsEnabled: z.boolean().optional(),
  highContrast: z.boolean().optional(),
  education: z.string().trim().max(160).optional().nullable(),
  college: z.string().trim().max(160).optional().nullable(),
  achievements: z.array(z.string().trim().min(1).max(120)).max(20).optional(),
  coverImageUrl: coverValueSchema,
  publicFields: z.record(z.string(), z.boolean()).optional(),
});

export const skillItemSchema = z.object({
  id: z.string().trim().min(1).max(64),
  name: z.string().trim().min(1, 'Skill name is required').max(50, 'Skill name must be under 50 characters'),
  category: z.enum([
    'Language', 'Framework', 'Database', 'DevOps', 'Tool', 'Other',
    'language', 'framework', 'database', 'devops', 'tool', 'other',
  ]).default('Language'),
  level: z.enum([
    'Beginner', 'Intermediate', 'Advanced', 'Expert',
    'beginner', 'intermediate', 'advanced', 'expert',
  ]).default('Intermediate'),
});

export const updateSkillsSchema = z.object({
  skills: z.array(skillItemSchema).max(50, 'Maximum 50 skills allowed'),
});

export type UserPreferences = {
  theme: 'light' | 'dark' | 'system';
  accentColor: 'purple' | 'blue' | 'emerald' | 'rose' | 'amber';
  density: 'comfortable' | 'compact';
  reducedMotion: boolean;
  emailNotifications: boolean;
  securityAlerts: boolean;
  productUpdates: boolean;
  profileVisibility: 'private' | 'workspace' | 'public';
  defaultWorkspaceTab: 'chat' | 'goals' | 'agents' | 'security' | 'mock-interview' | 'resume-analyzer';
  preferredLanguage: string;
  aiTone: 'concise' | 'balanced' | 'detailed';
  aiModelPreference: string;
  fontSize: 'sm' | 'md' | 'lg';
  aiResponseFormat: 'markdown' | 'structured' | 'concise';
  aiCodeComments: boolean;
  aiStreamResponses: boolean;
  interfaceLanguage: string;
  timezone: string;
  keyboardShortcutsEnabled: boolean;
  highContrast: boolean;
  education: string | null;
  college: string | null;
  achievements: string[];
  coverImageUrl: string | null;
  publicFields: Record<string, boolean>;
};

const DEFAULT_PREFERENCES: UserPreferences = {
  theme: 'system',
  accentColor: 'blue',
  density: 'comfortable',
  reducedMotion: false,
  emailNotifications: true,
  securityAlerts: true,
  productUpdates: false,
  profileVisibility: 'workspace',
  defaultWorkspaceTab: 'chat',
  preferredLanguage: 'TypeScript',
  aiTone: 'balanced',
  aiModelPreference: 'gemini-3.5-flash-lite',
  fontSize: 'md',
  aiResponseFormat: 'markdown',
  aiCodeComments: true,
  aiStreamResponses: true,
  interfaceLanguage: 'en',
  timezone: 'UTC',
  keyboardShortcutsEnabled: true,
  highContrast: false,
  education: null,
  college: null,
  achievements: [],
  coverImageUrl: null,
  publicFields: {
    bio: true,
    skills: true,
    education: true,
    socialLinks: true,
    activity: true,
  },
};

function sanitizeNullableString(val?: string | null): string | null {
  if (!val) return null;
  const trimmed = val.trim();
  return trimmed === '' ? null : trimmed;
}

export function deleteLocalAvatarFile(avatarUrl?: string | null): void {
  if (!avatarUrl || !avatarUrl.startsWith(LOCAL_AVATAR_PREFIX)) return;
  const filename = path.basename(avatarUrl.slice(LOCAL_AVATAR_PREFIX.length));
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|gif)$/i.test(filename)) return;
  const filePath = path.join(AVATAR_UPLOAD_DIR, filename);
  void fs.promises.unlink(filePath).catch((err: NodeJS.ErrnoException) => {
    if (err?.code !== 'ENOENT') {
      console.warn('[ProfileService] Failed to delete old avatar file:', err instanceof Error ? err.message : err);
    }
  });
}

function formatSafeUser(user: {
  id: string;
  name: string;
  username: string | null;
  email: string;
  emailVerified: boolean;
  passwordHash: string | null;
  avatarUrl: string | null;
  developerRole: string | null;
  bio: string | null;
  phone: string | null;
  location: string | null;
  yearsOfExperience: string | null;
  websiteUrl: string | null;
  portfolioUrl: string | null;
  githubUrl: string | null;
  linkedinUrl: string | null;
  skills: Prisma.JsonValue | null;
  careerInterests: Prisma.JsonValue | null;
  preferences: Prisma.JsonValue | null;
  role: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  const rawPrefs = (user.preferences && typeof user.preferences === 'object' && !Array.isArray(user.preferences)
    ? user.preferences
    : {}) as Record<string, unknown>;

  const preferences: UserPreferences = {
    theme:
      rawPrefs.theme === 'light' || rawPrefs.theme === 'dark' || rawPrefs.theme === 'system'
        ? rawPrefs.theme
        : DEFAULT_PREFERENCES.theme,
    accentColor:
      rawPrefs.accentColor === 'purple' ||
      rawPrefs.accentColor === 'blue' ||
      rawPrefs.accentColor === 'emerald' ||
      rawPrefs.accentColor === 'rose' ||
      rawPrefs.accentColor === 'amber'
        ? rawPrefs.accentColor
        : DEFAULT_PREFERENCES.accentColor,
    density: rawPrefs.density === 'compact' || rawPrefs.density === 'comfortable'
      ? rawPrefs.density
      : DEFAULT_PREFERENCES.density,
    reducedMotion: typeof rawPrefs.reducedMotion === 'boolean' ? rawPrefs.reducedMotion : DEFAULT_PREFERENCES.reducedMotion,
    emailNotifications:
      typeof rawPrefs.emailNotifications === 'boolean'
        ? rawPrefs.emailNotifications
        : DEFAULT_PREFERENCES.emailNotifications,
    securityAlerts:
      typeof rawPrefs.securityAlerts === 'boolean'
        ? rawPrefs.securityAlerts
        : DEFAULT_PREFERENCES.securityAlerts,
    productUpdates:
      typeof rawPrefs.productUpdates === 'boolean'
        ? rawPrefs.productUpdates
        : DEFAULT_PREFERENCES.productUpdates,
    profileVisibility:
      rawPrefs.profileVisibility === 'private' ||
      rawPrefs.profileVisibility === 'workspace' ||
      rawPrefs.profileVisibility === 'public'
        ? rawPrefs.profileVisibility
        : DEFAULT_PREFERENCES.profileVisibility,
    defaultWorkspaceTab:
      rawPrefs.defaultWorkspaceTab === 'chat' ||
      rawPrefs.defaultWorkspaceTab === 'goals' ||
      rawPrefs.defaultWorkspaceTab === 'agents' ||
      rawPrefs.defaultWorkspaceTab === 'security' ||
      rawPrefs.defaultWorkspaceTab === 'mock-interview' ||
      rawPrefs.defaultWorkspaceTab === 'resume-analyzer'
        ? rawPrefs.defaultWorkspaceTab
        : DEFAULT_PREFERENCES.defaultWorkspaceTab,
    preferredLanguage:
      typeof rawPrefs.preferredLanguage === 'string' && rawPrefs.preferredLanguage.trim()
        ? rawPrefs.preferredLanguage
        : DEFAULT_PREFERENCES.preferredLanguage,
    aiTone:
      rawPrefs.aiTone === 'concise' ||
      rawPrefs.aiTone === 'balanced' ||
      rawPrefs.aiTone === 'detailed'
        ? rawPrefs.aiTone
        : DEFAULT_PREFERENCES.aiTone,
    aiModelPreference:
      typeof rawPrefs.aiModelPreference === 'string' && rawPrefs.aiModelPreference.trim()
        ? rawPrefs.aiModelPreference
        : DEFAULT_PREFERENCES.aiModelPreference,
    fontSize:
      rawPrefs.fontSize === 'sm' || rawPrefs.fontSize === 'md' || rawPrefs.fontSize === 'lg'
        ? rawPrefs.fontSize
        : DEFAULT_PREFERENCES.fontSize,
    aiResponseFormat:
      rawPrefs.aiResponseFormat === 'markdown' ||
      rawPrefs.aiResponseFormat === 'structured' ||
      rawPrefs.aiResponseFormat === 'concise'
        ? rawPrefs.aiResponseFormat
        : DEFAULT_PREFERENCES.aiResponseFormat,
    aiCodeComments:
      typeof rawPrefs.aiCodeComments === 'boolean' ? rawPrefs.aiCodeComments : DEFAULT_PREFERENCES.aiCodeComments,
    aiStreamResponses:
      typeof rawPrefs.aiStreamResponses === 'boolean'
        ? rawPrefs.aiStreamResponses
        : DEFAULT_PREFERENCES.aiStreamResponses,
    interfaceLanguage:
      typeof rawPrefs.interfaceLanguage === 'string' && rawPrefs.interfaceLanguage.trim()
        ? rawPrefs.interfaceLanguage
        : DEFAULT_PREFERENCES.interfaceLanguage,
    timezone:
      typeof rawPrefs.timezone === 'string' && rawPrefs.timezone.trim()
        ? rawPrefs.timezone
        : DEFAULT_PREFERENCES.timezone,
    keyboardShortcutsEnabled:
      typeof rawPrefs.keyboardShortcutsEnabled === 'boolean'
        ? rawPrefs.keyboardShortcutsEnabled
        : DEFAULT_PREFERENCES.keyboardShortcutsEnabled,
    highContrast:
      typeof rawPrefs.highContrast === 'boolean' ? rawPrefs.highContrast : DEFAULT_PREFERENCES.highContrast,
    education: typeof rawPrefs.education === 'string' ? rawPrefs.education : null,
    college: typeof rawPrefs.college === 'string' ? rawPrefs.college : null,
    achievements: Array.isArray(rawPrefs.achievements) ? rawPrefs.achievements.map(String) : [],
    coverImageUrl: typeof rawPrefs.coverImageUrl === 'string' ? rawPrefs.coverImageUrl : null,
    publicFields:
      rawPrefs.publicFields && typeof rawPrefs.publicFields === 'object' && !Array.isArray(rawPrefs.publicFields)
        ? { ...DEFAULT_PREFERENCES.publicFields, ...(rawPrefs.publicFields as Record<string, boolean>) }
        : DEFAULT_PREFERENCES.publicFields,
  };

  const skills = Array.isArray(user.skills) ? user.skills : [];
  const careerInterests = Array.isArray(user.careerInterests) ? user.careerInterests : [];

  return {
    id: user.id,
    name: user.name,
    username: user.username,
    email: user.email,
    emailVerified: user.emailVerified,
    hasPassword: Boolean(user.passwordHash),
    avatarUrl: user.avatarUrl,
    developerRole: user.developerRole,
    bio: user.bio,
    phone: user.phone,
    location: user.location,
    yearsOfExperience: user.yearsOfExperience,
    websiteUrl: user.websiteUrl,
    portfolioUrl: user.portfolioUrl,
    githubUrl: user.githubUrl,
    linkedinUrl: user.linkedinUrl,
    skills,
    careerInterests,
    preferences,
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export class ProfileService {
  static async recordActivity(
    userId: string,
    action: string,
    metadata?: Record<string, unknown>,
    repositoryId?: string
  ): Promise<void> {
    return ActivityService.recordUserActivity(userId, action, metadata, repositoryId);
  }

  static async getProfile(userId: string) {
    const [user, entitlement] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      EntitlementService.getUserEntitlement(userId),
    ]);
    if (!user) return null;
    return { ...formatSafeUser(user), entitlement };
  }

  static async getProfileStats(userId: string) {
    const [totalConversations, prReviewCount, chatReviewCount, totalMockInterviews, heatmap] = await Promise.all([
      prisma.conversation.count({ where: { userId } }),
      prisma.pullRequestReview.count({ where: { pullRequest: { repository: { userId } } } }),
      prisma.activityLog.count({ where: { userId, action: 'code_review' } }),
      prisma.mockInterviewSession.count({ where: { userId } }),
      ActivityService.getActivityHeatmap(userId, 365),
    ]);

    return {
      totalConversations,
      totalCodeReviews: prReviewCount + chatReviewCount,
      totalMockInterviews,
      totalActiveDays: heatmap.totalActiveDays,
      currentStreak: heatmap.currentStreak,
      longestStreak: heatmap.longestStreak,
      totalActivities: heatmap.totalActivities,
    };
  }

  static async updateProfile(userId: string, rawInput: unknown) {
    const data = updateProfileSchema.parse(rawInput);
    const normalizedUsername = sanitizeNullableString(data.username);

    if (normalizedUsername) {
      const existing = await prisma.user.findFirst({
        where: {
          username: normalizedUsername,
          NOT: { id: userId },
        },
        select: { id: true },
      });
      if (existing) {
        const err = new Error('This username is already taken.');
        (err as any).status = 409;
        throw err;
      }
    }

    let resolvedLocation = sanitizeNullableString(data.location);
    if (data.state && data.city) {
      const checked = validateIndianLocation(data.state, data.city);
      if (!checked.valid) {
        const err = new Error(checked.message);
        (err as any).status = 400;
        throw err;
      }
      resolvedLocation = checked.formatted;
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: {
        name: data.name,
        username: normalizedUsername,
        developerRole: sanitizeNullableString(data.developerRole),
        bio: sanitizeNullableString(data.bio),
        phone: sanitizeNullableString(data.phone),
        location: resolvedLocation,
        yearsOfExperience: sanitizeNullableString(data.yearsOfExperience),
        websiteUrl: sanitizeNullableString(data.websiteUrl),
        portfolioUrl: sanitizeNullableString(data.portfolioUrl),
        githubUrl: sanitizeNullableString(data.githubUrl),
        linkedinUrl: sanitizeNullableString(data.linkedinUrl),
        ...(data.careerInterests !== undefined
          ? { careerInterests: data.careerInterests as unknown as Prisma.InputJsonValue }
          : {}),
      },
    });

    void recordProfileActivity({
      userId,
      email: updated.email,
      name: updated.name,
      action: 'profile_updated',
      title: 'Profile Updated',
      summary: `${updated.email} updated their profile details`,
      metadata: {
        updatedFields: Object.keys(data).filter((k) => (data as Record<string, unknown>)[k] !== undefined),
      },
    });

    return formatSafeUser(updated);
  }

  static async updateAvatar(
    userId: string,
    newAvatarUrl: string | null,
    avatarBinary?: { fileName: string; mimeType: string; data: Buffer }
  ) {
    const existing = await prisma.user.findUnique({
      where: { id: userId },
      select: { avatarUrl: true },
    });

    if (existing?.avatarUrl && existing.avatarUrl !== newAvatarUrl) {
      deleteLocalAvatarFile(existing.avatarUrl);
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (newAvatarUrl && avatarBinary) {
        await tx.userAvatar.upsert({
          where: { userId },
          create: {
            userId,
            fileName: avatarBinary.fileName,
            mimeType: avatarBinary.mimeType,
            sizeBytes: avatarBinary.data.length,
            data: avatarBinary.data,
          },
          update: {
            fileName: avatarBinary.fileName,
            mimeType: avatarBinary.mimeType,
            sizeBytes: avatarBinary.data.length,
            data: avatarBinary.data,
          },
        });
      } else if (!newAvatarUrl) {
        await tx.userAvatar.deleteMany({ where: { userId } });
      }

      return tx.user.update({
        where: { id: userId },
        data: { avatarUrl: newAvatarUrl },
      });
    });

    const isRemoval = !newAvatarUrl;
    void recordProfileActivity({
      userId,
      email: updated.email,
      name: updated.name,
      action: isRemoval ? 'profile_photo_deleted' : 'profile_photo_updated',
      title: isRemoval ? 'Profile Photo Deleted' : 'Profile Photo Updated',
      summary: isRemoval
        ? `${updated.email} deleted their profile photo`
        : `${updated.email} uploaded a new profile photo`,
      metadata: { hasAvatar: Boolean(newAvatarUrl), avatarUrl: newAvatarUrl },
    });

    return formatSafeUser(updated);
  }

  static async updatePreferences(userId: string, rawInput: unknown) {
    const data = preferencesSchema.parse(rawInput);
    const current = await prisma.user.findUnique({
      where: { id: userId },
      select: { preferences: true },
    });

    const existingPrefs =
      current?.preferences && typeof current.preferences === 'object' && !Array.isArray(current.preferences)
        ? (current.preferences as Record<string, unknown>)
        : {};

    const merged: UserPreferences = {
      theme: data.theme ?? (existingPrefs.theme as UserPreferences['theme']) ?? DEFAULT_PREFERENCES.theme,
      accentColor:
        data.accentColor ?? (existingPrefs.accentColor as UserPreferences['accentColor']) ?? DEFAULT_PREFERENCES.accentColor,
      density: data.density ?? (existingPrefs.density as UserPreferences['density']) ?? DEFAULT_PREFERENCES.density,
      reducedMotion:
        typeof data.reducedMotion === 'boolean'
          ? data.reducedMotion
          : typeof existingPrefs.reducedMotion === 'boolean'
            ? existingPrefs.reducedMotion
            : DEFAULT_PREFERENCES.reducedMotion,
      emailNotifications:
        typeof data.emailNotifications === 'boolean'
          ? data.emailNotifications
          : typeof existingPrefs.emailNotifications === 'boolean'
            ? existingPrefs.emailNotifications
            : DEFAULT_PREFERENCES.emailNotifications,
      securityAlerts:
        typeof data.securityAlerts === 'boolean'
          ? data.securityAlerts
          : typeof existingPrefs.securityAlerts === 'boolean'
            ? existingPrefs.securityAlerts
            : DEFAULT_PREFERENCES.securityAlerts,
      productUpdates:
        typeof data.productUpdates === 'boolean'
          ? data.productUpdates
          : typeof existingPrefs.productUpdates === 'boolean'
            ? existingPrefs.productUpdates
            : DEFAULT_PREFERENCES.productUpdates,
      profileVisibility:
        data.profileVisibility ??
        (existingPrefs.profileVisibility as UserPreferences['profileVisibility']) ??
        DEFAULT_PREFERENCES.profileVisibility,
      defaultWorkspaceTab:
        data.defaultWorkspaceTab ??
        (existingPrefs.defaultWorkspaceTab as UserPreferences['defaultWorkspaceTab']) ??
        DEFAULT_PREFERENCES.defaultWorkspaceTab,
      preferredLanguage:
        data.preferredLanguage ??
        (typeof existingPrefs.preferredLanguage === 'string'
          ? existingPrefs.preferredLanguage
          : DEFAULT_PREFERENCES.preferredLanguage),
      aiTone:
        data.aiTone ??
        (existingPrefs.aiTone as UserPreferences['aiTone']) ??
        DEFAULT_PREFERENCES.aiTone,
      aiModelPreference:
        data.aiModelPreference ??
        (typeof existingPrefs.aiModelPreference === 'string'
          ? existingPrefs.aiModelPreference
          : DEFAULT_PREFERENCES.aiModelPreference),
      fontSize:
        data.fontSize ?? (existingPrefs.fontSize as UserPreferences['fontSize']) ?? DEFAULT_PREFERENCES.fontSize,
      aiResponseFormat:
        data.aiResponseFormat ??
        (existingPrefs.aiResponseFormat as UserPreferences['aiResponseFormat']) ??
        DEFAULT_PREFERENCES.aiResponseFormat,
      aiCodeComments:
        typeof data.aiCodeComments === 'boolean'
          ? data.aiCodeComments
          : typeof existingPrefs.aiCodeComments === 'boolean'
            ? existingPrefs.aiCodeComments
            : DEFAULT_PREFERENCES.aiCodeComments,
      aiStreamResponses:
        typeof data.aiStreamResponses === 'boolean'
          ? data.aiStreamResponses
          : typeof existingPrefs.aiStreamResponses === 'boolean'
            ? existingPrefs.aiStreamResponses
            : DEFAULT_PREFERENCES.aiStreamResponses,
      interfaceLanguage:
        data.interfaceLanguage ??
        (typeof existingPrefs.interfaceLanguage === 'string'
          ? existingPrefs.interfaceLanguage
          : DEFAULT_PREFERENCES.interfaceLanguage),
      timezone:
        data.timezone ??
        (typeof existingPrefs.timezone === 'string' ? existingPrefs.timezone : DEFAULT_PREFERENCES.timezone),
      keyboardShortcutsEnabled:
        typeof data.keyboardShortcutsEnabled === 'boolean'
          ? data.keyboardShortcutsEnabled
          : typeof existingPrefs.keyboardShortcutsEnabled === 'boolean'
            ? existingPrefs.keyboardShortcutsEnabled
            : DEFAULT_PREFERENCES.keyboardShortcutsEnabled,
      highContrast:
        typeof data.highContrast === 'boolean'
          ? data.highContrast
          : typeof existingPrefs.highContrast === 'boolean'
            ? existingPrefs.highContrast
            : DEFAULT_PREFERENCES.highContrast,
      education:
        data.education !== undefined
          ? sanitizeNullableString(data.education)
          : (existingPrefs.education as string | null) ?? null,
      college:
        data.college !== undefined
          ? sanitizeNullableString(data.college)
          : (existingPrefs.college as string | null) ?? null,
      achievements:
        data.achievements ??
        (Array.isArray(existingPrefs.achievements) ? (existingPrefs.achievements as string[]) : []),
      coverImageUrl:
        data.coverImageUrl !== undefined
          ? sanitizeNullableString(data.coverImageUrl)
          : (existingPrefs.coverImageUrl as string | null) ?? null,
      publicFields:
        data.publicFields
          ? {
              ...DEFAULT_PREFERENCES.publicFields,
              ...((existingPrefs.publicFields as Record<string, boolean>) || {}),
              ...data.publicFields,
            }
          : (existingPrefs.publicFields as Record<string, boolean>) || DEFAULT_PREFERENCES.publicFields,
    };

    const finalJson = { ...existingPrefs, ...merged };

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { preferences: finalJson as unknown as Prisma.InputJsonValue },
    });

    const isCoverUpdate = data.coverImageUrl !== undefined;
    void recordProfileActivity({
      userId,
      email: updated.email,
      name: updated.name,
      action: isCoverUpdate ? 'profile_cover_updated' : 'profile_preferences_updated',
      title: isCoverUpdate ? 'Profile Cover Updated' : 'Profile Preferences Updated',
      summary: isCoverUpdate
        ? `${updated.email} updated their profile cover`
        : `${updated.email} updated their profile preferences`,
      metadata: { updatedKeys: Object.keys(data) },
    });

    return formatSafeUser(updated);
  }

  static async updateSkills(userId: string, rawInput: unknown) {
    const { skills } = updateSkillsSchema.parse(rawInput);

    // Deduplicate case-insensitively by name
    const seen = new Set<string>();
    const deduped = skills.filter((s) => {
      const key = s.name.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { skills: deduped as unknown as Prisma.InputJsonValue },
    });

    void recordProfileActivity({
      userId,
      email: updated.email,
      name: updated.name,
      action: 'profile_skills_updated',
      title: 'Profile Skills Updated',
      summary: `${updated.email} updated their skills (${deduped.length} listed)`,
      metadata: { skillCount: deduped.length },
    });

    return formatSafeUser(updated);
  }

  static async deleteAccount(userId: string, currentPassword?: string, confirmation?: string) {
    if (confirmation !== 'DELETE') {
      const err = new Error('Please type DELETE to confirm account deletion.');
      (err as any).status = 400;
      throw err;
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      const err = new Error('User account not found.');
      (err as any).status = 404;
      throw err;
    }

    if (isMainSuperAdminEmail(user.email)) {
      const err = new Error('The Main Super Admin account cannot be deleted.');
      (err as any).status = 403;
      throw err;
    }

    if (user.passwordHash) {
      if (!currentPassword) {
        const err = new Error('Current password is required to delete your account.');
        (err as any).status = 400;
        throw err;
      }
      const valid = await verifyPassword(currentPassword, user.passwordHash);
      if (!valid) {
        const err = new Error('Current password is incorrect.');
        (err as any).status = 401;
        throw err;
      }
    }

    await prisma.$transaction(async (tx) => {
      const now = new Date();
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.adminSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: now },
      });
      await tx.auditLog.create({
        data: {
          actorId: null,
          action: 'account.deleted',
          targetType: 'user',
          targetId: userId,
          metadata: {
            retainedBillingAndSupport: true,
            deletedAt: now.toISOString(),
          },
        },
      });
      await tx.user.delete({ where: { id: userId } });
    });

    void revokeUserSessions(userId).catch(() => {});
    invalidateAuthSessionCache(userId);
    disconnectUserSockets(userId, 'account_deleted');
    deleteLocalAvatarFile(user.avatarUrl);
  }

  static async updateEmail(userId: string, rawInput: unknown) {
    const { newEmail, currentPassword } = updateEmailSchema.parse(rawInput);
    const normalizedEmail = newEmail.toLowerCase();

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      const err = new Error('User account not found.');
      (err as any).status = 404;
      throw err;
    }

    if (user.passwordHash) {
      if (!currentPassword) {
        const err = new Error('Current password is required to change your email.');
        (err as any).status = 400;
        throw err;
      }
      const valid = await verifyPassword(currentPassword, user.passwordHash);
      if (!valid) {
        const err = new Error('Current password is incorrect.');
        (err as any).status = 401;
        throw err;
      }
    }

    const existing = await prisma.user.findFirst({
      where: { email: normalizedEmail, NOT: { id: userId } },
      select: { id: true },
    });
    if (existing) {
      const err = new Error('An account with this email already exists.');
      (err as any).status = 409;
      throw err;
    }

    const updated = await prisma.user.update({
      where: { id: userId },
      data: { email: normalizedEmail, emailVerified: false },
    });

    return formatSafeUser(updated);
  }

  static async getSessions(userId: string) {
    const tokens = await prisma.refreshToken.findMany({
      where: {
        userId,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    return tokens;
  }

  static async revokeSession(userId: string, sessionId: string) {
    const existing = await prisma.refreshToken.findFirst({
      where: { id: sessionId, userId },
      select: { id: true },
    });
    if (!existing) {
      const err = new Error('Session not found.');
      (err as any).status = 404;
      throw err;
    }
    await prisma.refreshToken.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
  }

  static async getConnectedAccounts(userId: string) {
    const [user, github] = await Promise.all([
      prisma.user.findUnique({
        where: { id: userId },
        select: { email: true, passwordHash: true },
      }),
      prisma.gitHubAccount.findUnique({
        where: { userId },
        select: { username: true, avatarUrl: true, createdAt: true },
      }),
    ]);

    return {
      github: github
        ? { connected: true, username: github.username, avatarUrl: github.avatarUrl, connectedAt: github.createdAt }
        : { connected: false },
      emailPassword: {
        connected: Boolean(user?.passwordHash),
        email: user?.email || null,
      },
    };
  }

  static async getComprehensiveActivity(userId: string) {
    const [
      repositories,
      documents,
      conversations,
      assessments,
      mockInterviews,
      resumeAnalyses,
      usageAgg,
    ] = await Promise.all([
      prisma.repository.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { id: true, name: true, fullName: true, language: true, updatedAt: true },
      }),
      prisma.document.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, title: true, status: true, createdAt: true },
      }),
      prisma.conversation.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { id: true, title: true, updatedAt: true },
      }),
      prisma.assessmentSession.findMany({
        where: { userId },
        orderBy: { startedAt: 'desc' },
        take: 5,
        select: {
          id: true,
          status: true,
          startedAt: true,
          submittedAt: true,
          assessment: { select: { title: true, difficulty: true } },
          result: { select: { overallScore: true, obtainedMarks: true, totalMarks: true } },
        },
      }),
      prisma.mockInterviewSession.findMany({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        take: 5,
        select: { id: true, role: true, interviewType: true, status: true, updatedAt: true },
      }),
      prisma.resumeAnalysis.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
        select: { id: true, fileName: true, overallScore: true, atsScore: true, status: true, createdAt: true },
      }),
      prisma.usageLog.aggregate({
        where: { userId },
        _sum: { totalTokens: true },
        _count: { id: true },
      }),
    ]);

    return {
      repositories,
      documents,
      conversations,
      assessments,
      mockInterviews,
      resumeAnalyses,
      usage: {
        totalRequests: usageAgg._count.id || 0,
        totalTokens: usageAgg._sum.totalTokens || 0,
      },
    };
  }

  static async getStorageSummary(userId: string) {
    const [files, agg, entitlement] = await Promise.all([
      prisma.document.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 50,
        select: {
          id: true,
          title: true,
          fileName: true,
          mimeType: true,
          size: true,
          status: true,
          chunkCount: true,
          createdAt: true,
        },
      }),
      prisma.document.aggregate({
        where: { userId },
        _sum: { size: true },
        _count: { id: true },
      }),
      EntitlementService.getUserEntitlement(userId),
    ]);

    const isPro = Boolean(entitlement?.isPro);
    const maxStorageBytes = isPro ? 1024 * 1024 * 1024 : 100 * 1024 * 1024;
    const maxFileSizeBytes = isPro ? 50 * 1024 * 1024 : 10 * 1024 * 1024;

    return {
      totalFiles: agg._count.id || 0,
      usedBytes: agg._sum.size || 0,
      maxStorageBytes,
      maxFileSizeBytes,
      supportedTypes: ['PDF', 'TXT', 'MD', 'TS/JS', 'PY', 'JSON', 'PNG/JPG/WEBP'],
      files,
    };
  }

  static async deleteUserDocument(userId: string, documentId: string) {
    const res = await prisma.document.deleteMany({
      where: { id: documentId, userId },
    });
    if (res.count === 0) {
      throw Object.assign(new Error('File not found or access denied.'), { status: 404 });
    }
  }
}
