import { apiClient } from '@/lib/apiClient';
import type {
  ActivityResponse,
  ComprehensiveActivityData,
  ConnectedAccountsData,
  HeatmapDay,
  ProfilePreferences,
  ProfileSessionItem,
  ProfileSkill,
  ProfileStats,
  ProfileUser,
  StorageSummaryData,
} from './profile.types';

const LOCAL_PROFILE_KEY = 'cortexcode_profile_state_v1';

const DEFAULT_PREFS: ProfilePreferences = {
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
};

function readLocalJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function getLocalBaseUser(): ProfileUser {
  const authUser = readLocalJson<Partial<ProfileUser> | null>('cortexcode_user', null);
  const savedProfile = readLocalJson<Partial<ProfileUser> | null>(LOCAL_PROFILE_KEY, null);
  const mergedPrefs = {
    ...DEFAULT_PREFS,
    ...(authUser?.preferences || {}),
    ...(savedProfile?.preferences || {}),
  };

  return {
    id: savedProfile?.id || authUser?.id || 'local-user',
    name: savedProfile?.name || authUser?.name || 'CortexCode Developer',
    username: savedProfile?.username ?? authUser?.username ?? null,
    email: savedProfile?.email || authUser?.email || 'developer@cortexcode.local',
    emailVerified: savedProfile?.emailVerified ?? authUser?.emailVerified ?? true,
    hasPassword: savedProfile?.hasPassword ?? true,
    avatarUrl: savedProfile?.avatarUrl ?? authUser?.avatarUrl ?? null,
    developerRole: savedProfile?.developerRole ?? null,
    bio: savedProfile?.bio ?? null,
    phone: savedProfile?.phone ?? null,
    location: savedProfile?.location ?? null,
    yearsOfExperience: savedProfile?.yearsOfExperience ?? null,
    websiteUrl: savedProfile?.websiteUrl ?? null,
    portfolioUrl: savedProfile?.portfolioUrl ?? null,
    githubUrl: savedProfile?.githubUrl ?? null,
    linkedinUrl: savedProfile?.linkedinUrl ?? null,
    skills: Array.isArray(savedProfile?.skills) ? savedProfile.skills : [],
    careerInterests: Array.isArray(savedProfile?.careerInterests) ? savedProfile.careerInterests : [],
    preferences: mergedPrefs,
    role: savedProfile?.role || authUser?.role || 'USER',
    createdAt: savedProfile?.createdAt || authUser?.createdAt || new Date().toISOString(),
  };
}

function saveLocalUser(user: ProfileUser): ProfileUser {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(LOCAL_PROFILE_KEY, JSON.stringify(user));
      const existingAuth = readLocalJson<Record<string, unknown>>('cortexcode_user', {});
      localStorage.setItem(
        'cortexcode_user',
        JSON.stringify({
          ...existingAuth,
          id: user.id,
          name: user.name,
          username: user.username,
          email: user.email,
          avatarUrl: user.avatarUrl,
          preferences: user.preferences,
        })
      );
    } catch {
      // ignore quota errors
    }
  }
  return user;
}

function buildLocalStatsAndActivity(): {
  stats: ProfileStats;
  activity: ActivityResponse;
  comprehensive: ComprehensiveActivityData;
} {
  const chats = readLocalJson<Array<{ id: string; title?: string; updatedAt?: string }>>('cortexcode_chats_v1', []);
  const interviews = readLocalJson<
    Array<{ id: string; role: string; interviewType: string; status: string; updatedAt: string }>
  >('cortexcode_mock_interviews_v1', []);
  const resumes = readLocalJson<
    Array<{
      id: string;
      fileName: string;
      overallScore?: number;
      atsScore?: number;
      status: string;
      createdAt: string;
    }>
  >('cortexcode_resume_analyses_v1', []);
  const secEvents = readLocalJson<Array<{ id: string; title?: string; timestamp?: string }>>(
    'cortexcode_security_events_v1',
    []
  );

  const dateCounts = new Map<string, number>();
  const addDate = (iso?: string) => {
    if (!iso) return;
    const d = iso.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      dateCounts.set(d, (dateCounts.get(d) || 0) + 1);
    }
  };

  chats.forEach((c) => addDate(c.updatedAt));
  interviews.forEach((i) => addDate(i.updatedAt));
  resumes.forEach((r) => addDate(r.createdAt));

  const end = new Date();
  const days: HeatmapDay[] = [];
  for (let i = 364; i >= 0; i--) {
    const dt = new Date(end);
    dt.setDate(end.getDate() - i);
    const key = dt.toISOString().slice(0, 10);
    const count = dateCounts.get(key) || 0;
    const level: 0 | 1 | 2 | 3 | 4 =
      count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : count <= 5 ? 3 : 4;
    days.push({ date: key, count, level, breakdown: count ? { workspace: count } : {} });
  }

  const totalActivities = chats.length + interviews.length + resumes.length;
  const totalActiveDays = Array.from(dateCounts.values()).filter((v) => v > 0).length;

  const recentTimeline = [
    ...resumes.slice(0, 5).map((r) => ({
      id: `res-${r.id}`,
      action: 'resume_analyzed',
      label: `Analyzed resume: ${r.fileName} (${r.overallScore ?? 0}%)`,
      createdAt: r.createdAt,
    })),
    ...interviews.slice(0, 5).map((i) => ({
      id: `mi-${i.id}`,
      action: 'mock_interview',
      label: `Mock Interview: ${i.role} (${i.status})`,
      createdAt: i.updatedAt,
    })),
    ...chats.slice(0, 5).map((c) => ({
      id: `chat-${c.id}`,
      action: 'ai_chat',
      label: `AI Chat: ${c.title || 'Conversation'}`,
      createdAt: c.updatedAt || new Date().toISOString(),
    })),
    ...secEvents.slice(0, 3).map((e) => ({
      id: `sec-${e.id}`,
      action: 'security_event',
      label: e.title || 'Security event',
      createdAt: e.timestamp || new Date().toISOString(),
    })),
  ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  return {
    stats: {
      totalConversations: chats.length,
      totalCodeReviews: 0,
      totalMockInterviews: interviews.length,
      totalResumeAnalyses: resumes.length,
      totalActiveDays,
      currentStreak: totalActiveDays > 0 ? 1 : 0,
      longestStreak: totalActiveDays > 0 ? 1 : 0,
      totalActivities,
    },
    activity: {
      startDate: days[0]?.date || '',
      endDate: days[days.length - 1]?.date || '',
      totalActiveDays,
      currentStreak: totalActiveDays > 0 ? 1 : 0,
      longestStreak: totalActiveDays > 0 ? 1 : 0,
      totalActivities,
      days,
      recentTimeline,
    },
    comprehensive: {
      repositories: [],
      documents: [],
      conversations: chats.slice(0, 5).map((c) => ({
        id: c.id,
        title: c.title || 'Workspace Chat',
        updatedAt: c.updatedAt || new Date().toISOString(),
      })),
      assessments: [],
      mockInterviews: interviews.slice(0, 5),
      resumeAnalyses: resumes.slice(0, 5),
      usage: {
        totalRequests: totalActivities,
        totalTokens: 0,
      },
    },
  };
}

export async function fetchProfile(): Promise<{ user: ProfileUser; stats: ProfileStats }> {
  try {
    const res = await apiClient.get('/api/profile', { timeout: 1800 });
    const user = res.data.data.user ?? res.data.data.profile;
    saveLocalUser(user);
    return {
      user,
      stats: res.data.data.stats,
    };
  } catch {
    const localUser = getLocalBaseUser();
    const { stats } = buildLocalStatsAndActivity();
    return { user: localUser, stats };
  }
}

export async function updateProfileDetails(payload: {
  name?: string;
  username?: string | null;
  developerRole?: string | null;
  bio?: string | null;
  phone?: string | null;
  location?: string | null;
  yearsOfExperience?: string | null;
  websiteUrl?: string | null;
  portfolioUrl?: string | null;
  githubUrl?: string | null;
  linkedinUrl?: string | null;
  careerInterests?: string[];
}): Promise<ProfileUser> {
  try {
    const res = await apiClient.patch('/api/profile', payload, { timeout: 2500 });
    return saveLocalUser(res.data.data.user ?? res.data.data.profile);
  } catch {
    const current = getLocalBaseUser();
    return saveLocalUser({ ...current, ...payload });
  }
}

export async function uploadProfileAvatar(file: File): Promise<ProfileUser> {
  if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(file.type)) {
    throw new Error('Only PNG, JPG, WEBP, and GIF images are allowed.');
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error('Avatar image must be smaller than 2 MB.');
  }

  try {
    const formData = new FormData();
    formData.append('avatar', file);
    const res = await apiClient.post('/api/profile/avatar', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 4000,
    });
    return saveLocalUser(res.data.data.user ?? res.data.data.profile);
  } catch {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });
    const current = getLocalBaseUser();
    return saveLocalUser({ ...current, avatarUrl: dataUrl });
  }
}

export async function removeProfileAvatar(): Promise<ProfileUser> {
  try {
    const res = await apiClient.delete('/api/profile/avatar', { timeout: 2000 });
    return saveLocalUser(res.data.data.user ?? res.data.data.profile);
  } catch {
    const current = getLocalBaseUser();
    return saveLocalUser({ ...current, avatarUrl: null });
  }
}

export async function saveProfileSkills(skills: ProfileSkill[]): Promise<ProfileUser> {
  try {
    const res = await apiClient.put('/api/profile/skills', { skills }, { timeout: 2500 });
    return saveLocalUser(res.data.data.user ?? res.data.data.profile);
  } catch {
    const current = getLocalBaseUser();
    return saveLocalUser({ ...current, skills });
  }
}

export async function saveProfilePreferences(preferences: Partial<ProfilePreferences>): Promise<ProfileUser> {
  try {
    const res = await apiClient.patch('/api/profile/preferences', preferences, { timeout: 2500 });
    return saveLocalUser(res.data.data.user ?? res.data.data.profile);
  } catch {
    const current = getLocalBaseUser();
    return saveLocalUser({
      ...current,
      preferences: { ...(current.preferences || {}), ...preferences } as ProfilePreferences,
    });
  }
}

export async function updateAccountEmail(payload: {
  newEmail: string;
  currentPassword?: string;
}): Promise<ProfileUser> {
  try {
    const res = await apiClient.patch('/api/profile/email', payload, { timeout: 2500 });
    return saveLocalUser(res.data.data.user ?? res.data.data.profile);
  } catch {
    const current = getLocalBaseUser();
    return saveLocalUser({ ...current, email: payload.newEmail.trim().toLowerCase(), emailVerified: false });
  }
}

export async function fetchProfileActivity(days: number = 365): Promise<ActivityResponse> {
  try {
    const [heatmapRes, recentRes] = await Promise.all([
      apiClient.get(`/api/profile/activity/heatmap?days=${days}`, { timeout: 1800 }),
      apiClient.get('/api/profile/activity/recent?limit=25', { timeout: 1800 }),
    ]);
    return {
      ...heatmapRes.data.data,
      recentTimeline: recentRes.data.data.activities || [],
    };
  } catch {
    return buildLocalStatsAndActivity().activity;
  }
}

export async function fetchComprehensiveActivity(): Promise<ComprehensiveActivityData> {
  try {
    const res = await apiClient.get('/api/profile/overview-activity', { timeout: 1800 });
    return res.data.data;
  } catch {
    return buildLocalStatsAndActivity().comprehensive;
  }
}

export async function fetchProfileSessions(): Promise<ProfileSessionItem[]> {
  try {
    const res = await apiClient.get('/api/profile/sessions', { timeout: 1800 });
    return res.data.data.sessions || [];
  } catch {
    const localSessions = readLocalJson<ProfileSessionItem[]>('cortexcode_security_sessions_v1', []);
    return localSessions.length > 0
      ? localSessions
      : [
          {
            id: 'sess-current',
            device: 'Current Browser',
            browser: 'Chrome / Web',
            isCurrent: true,
            createdAt: new Date().toISOString(),
          },
        ];
  }
}

export async function revokeSingleSession(sessionId: string): Promise<void> {
  try {
    await apiClient.delete(`/api/profile/sessions/${sessionId}`, { timeout: 1800 });
  } catch {
    const localSessions = readLocalJson<ProfileSessionItem[]>('cortexcode_security_sessions_v1', []);
    const next = localSessions.filter((s) => s.id !== sessionId);
    if (typeof window !== 'undefined') {
      localStorage.setItem('cortexcode_security_sessions_v1', JSON.stringify(next));
    }
  }
}

export async function revokeAllOtherSessions(): Promise<void> {
  try {
    await apiClient.post('/api/auth/revoke-sessions', {}, { timeout: 1800 });
  } catch {
    const localSessions = readLocalJson<ProfileSessionItem[]>('cortexcode_security_sessions_v1', []);
    const currentOnly = localSessions.filter((s) => s.isCurrent);
    if (typeof window !== 'undefined') {
      localStorage.setItem('cortexcode_security_sessions_v1', JSON.stringify(currentOnly));
    }
  }
}

export async function fetchConnectedAccounts(): Promise<ConnectedAccountsData> {
  try {
    const res = await apiClient.get('/api/profile/connected-accounts', { timeout: 1800 });
    const data = res.data.data;
    return {
      github: data.github || { connected: false },
      google: { connected: false },
      emailPassword: data.emailPassword || { connected: true },
    };
  } catch {
    const localUser = getLocalBaseUser();
    return {
      github: { connected: Boolean(localUser.githubUrl) },
      google: { connected: false, email: localUser.email },
      emailPassword: { connected: Boolean(localUser.hasPassword), email: localUser.email },
    };
  }
}

export async function changeAccountPassword(payload: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  await apiClient.post('/api/auth/change-password', payload, { timeout: 8000 });
}

export async function deleteUserAccount(currentPassword?: string): Promise<void> {
  await apiClient.delete('/api/profile/account', {
    data: { currentPassword, confirmation: 'DELETE' },
    timeout: 8000,
  });
  if (typeof window !== 'undefined') {
    localStorage.removeItem(LOCAL_PROFILE_KEY);
    localStorage.removeItem('cortexcode_user');
    localStorage.removeItem('cortexcode_security_sessions_v1');
  }
}

export async function fetchStorageSummary(): Promise<StorageSummaryData> {
  const res = await apiClient.get('/api/profile/storage', { timeout: 6000 });
  return res.data.data as StorageSummaryData;
}

export async function deleteUserFile(documentId: string): Promise<void> {
  await apiClient.delete(`/api/profile/files/${documentId}`, { timeout: 6000 });
}

export async function fetchSecurityEvents(): Promise<
  Array<{
    id: string;
    type: string;
    ipAddress?: string | null;
    device?: string | null;
    browser?: string | null;
    operatingSystem?: string | null;
    location?: string | null;
    success: boolean;
    timestamp: string;
  }>
> {
  const res = await apiClient.get('/api/auth/security-events', { timeout: 6000 });
  return res.data?.data?.events || [];
}
