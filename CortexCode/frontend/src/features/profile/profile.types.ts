import type { AccentColor, InterfaceDensity, ThemeMode } from '@/providers/ThemeProvider';

export interface ProfileSkill {
  id: string;
  name: string;
  category: 'language' | 'framework' | 'tool' | 'other';
  level: 'beginner' | 'intermediate' | 'advanced' | 'expert';
}

export interface ProfilePreferences {
  theme: ThemeMode;
  accentColor: AccentColor;
  density: InterfaceDensity;
  reducedMotion: boolean;
  emailNotifications: boolean;
  securityAlerts: boolean;
  productUpdates: boolean;
  profileVisibility: 'private' | 'workspace' | 'public';
  defaultWorkspaceTab: 'chat' | 'goals' | 'agents' | 'security' | 'mock-interview' | 'resume-analyzer';
  preferredLanguage: string;
  aiTone: 'concise' | 'balanced' | 'detailed';
  aiModelPreference: string;
  fontSize?: 'sm' | 'md' | 'lg';
  aiResponseFormat?: 'markdown' | 'structured' | 'concise';
  aiCodeComments?: boolean;
  aiStreamResponses?: boolean;
  interfaceLanguage?: string;
  timezone?: string;
  keyboardShortcutsEnabled?: boolean;
  highContrast?: boolean;
  education?: string | null;
  college?: string | null;
  achievements?: string[];
  coverImageUrl?: string | null;
  publicFields?: Record<string, boolean>;
}

export interface StorageSummaryData {
  totalFiles: number;
  usedBytes: number;
  maxStorageBytes: number;
  maxFileSizeBytes: number;
  supportedTypes: string[];
  files: Array<{
    id: string;
    title: string;
    fileName: string;
    mimeType: string;
    size: number;
    status: string;
    chunkCount: number;
    createdAt: string;
  }>;
}

export interface ProfileUser {
  id: string;
  name: string;
  username?: string | null;
  email: string;
  emailVerified: boolean;
  hasPassword?: boolean;
  avatarUrl?: string | null;
  developerRole?: string | null;
  bio?: string | null;
  phone?: string | null;
  location?: string | null;
  yearsOfExperience?: string | null;
  websiteUrl?: string | null;
  portfolioUrl?: string | null;
  githubUrl?: string | null;
  linkedinUrl?: string | null;
  skills: ProfileSkill[];
  careerInterests: string[];
  preferences: ProfilePreferences;
  role: string;
  createdAt: string;
}

export interface ProfileStats {
  totalConversations: number;
  totalCodeReviews: number;
  totalMockInterviews: number;
  totalResumeAnalyses: number;
  totalActiveDays: number;
  currentStreak: number;
  longestStreak: number;
  totalActivities: number;
}

export interface HeatmapDay {
  date: string;
  count: number;
  level: 0 | 1 | 2 | 3 | 4;
  breakdown: Record<string, number>;
}

export interface ActivityTimelineItem {
  id: string;
  action: string;
  label?: string;
  createdAt: string;
}

export interface ActivityResponse {
  startDate: string;
  endDate: string;
  totalActiveDays: number;
  currentStreak: number;
  longestStreak: number;
  totalActivities: number;
  days: HeatmapDay[];
  recentTimeline: ActivityTimelineItem[];
}

export interface ProfileSessionItem {
  id: string;
  device?: string;
  browser?: string;
  location?: string;
  isCurrent?: boolean;
  createdAt: string;
  expiresAt?: string;
}

export interface ConnectedAccountsData {
  github: {
    connected: boolean;
    username?: string;
    avatarUrl?: string | null;
    connectedAt?: string;
  };
  google: {
    connected: boolean;
    email?: string | null;
  };
  emailPassword: {
    connected: boolean;
    email?: string | null;
  };
}

export interface ComprehensiveActivityData {
  repositories: Array<{ id: string; name: string; fullName: string; language?: string | null; updatedAt: string }>;
  documents: Array<{ id: string; title: string; status: string; createdAt: string }>;
  conversations: Array<{ id: string; title: string; updatedAt: string }>;
  assessments: Array<{
    id: string;
    status: string;
    startedAt?: string | null;
    assessment?: { title: string; difficulty: string };
    result?: { overallScore: number; obtainedMarks: number; totalMarks: number } | null;
  }>;
  mockInterviews: Array<{ id: string; role: string; interviewType: string; status: string; updatedAt: string }>;
  resumeAnalyses: Array<{
    id: string;
    fileName: string;
    overallScore?: number | null;
    atsScore?: number | null;
    status: string;
    createdAt: string;
  }>;
  usage: {
    totalRequests: number;
    totalTokens: number;
  };
}
