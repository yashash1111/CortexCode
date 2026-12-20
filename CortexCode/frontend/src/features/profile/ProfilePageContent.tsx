'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Award,
  BookOpen,
  Briefcase,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Code2,
  CreditCard,
  Edit3,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderGit2,
  GitBranch,
  Globe,
  GraduationCap,
  Link2,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  User as UserIcon,
  X,
} from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { IndiaLocationSelector } from '@/components/IndiaLocationSelector';
import { useToast } from '@/providers/ToastProvider';
import { useAuth } from '@/providers/AuthProvider';
import { UserAvatar, resolveAvatarUrl } from '@/components/UserAvatar';
import { GitHubLogo } from '@/components/GitHubLogo';
import { ActivityHeatmap } from './ActivityHeatmap';
import {
  fetchComprehensiveActivity,
  fetchConnectedAccounts,
  fetchProfile,
  fetchProfileActivity,
  getLocalBaseUser,
  removeProfileAvatar,
  saveProfilePreferences,
  saveProfileSkills,
  updateProfileDetails,
  uploadProfileAvatar,
} from './profile.api';
import type {
  ActivityResponse,
  ComprehensiveActivityData,
  ConnectedAccountsData,
  ProfilePreferences,
  ProfileSkill,
  ProfileStats,
  ProfileUser,
} from './profile.types';

const COVER_PRESETS = [
  {
    id: 'indigo',
    label: 'Indigo Horizon',
    value: 'linear-gradient(135deg, #3730a3 0%, #4f46e5 50%, #0284c7 100%)',
  },
  {
    id: 'carbon',
    label: 'Midnight Carbon',
    value: 'linear-gradient(135deg, #09090b 0%, #18181b 50%, #27272a 100%)',
  },
  {
    id: 'emerald',
    label: 'Emerald Pine',
    value: 'linear-gradient(135deg, #064e3b 0%, #059669 50%, #0d9488 100%)',
  },
  {
    id: 'ocean',
    label: 'Ocean Cobalt',
    value: 'linear-gradient(135deg, #1e3a8a 0%, #2563eb 50%, #06b6d4 100%)',
  },
  {
    id: 'amber',
    label: 'Warm Amber',
    value: 'linear-gradient(135deg, #78350f 0%, #d97706 50%, #f59e0b 100%)',
  },
  {
    id: 'rose',
    label: 'Rose Velvet',
    value: 'linear-gradient(135deg, #881337 0%, #e11d48 50%, #fb7185 100%)',
  },
  {
    id: 'slate',
    label: 'Graphite Slate',
    value: 'linear-gradient(135deg, #1f2937 0%, #374151 50%, #4b5563 100%)',
  },
  {
    id: 'violet',
    label: 'Violet Dusk',
    value: 'linear-gradient(135deg, #4c1d95 0%, #7c3aed 50%, #a855f7 100%)',
  },
];

const SKILL_CATEGORIES: ProfileSkill['category'][] = [
  'language',
  'framework',
  'tool',
  'other',
];

const SKILL_LEVELS: ProfileSkill['level'][] = [
  'beginner',
  'intermediate',
  'advanced',
  'expert',
];

function getApiErrMsg(err: unknown, fallback: string): string {
  const apiErr = err as { response?: { data?: { error?: { message?: string }; message?: string } }; message?: string };
  return (
    apiErr?.response?.data?.error?.message ||
    apiErr?.response?.data?.message ||
    apiErr?.message ||
    fallback
  );
}

export function ProfilePageContent() {
  const globalToast = useToast();
  const { setUserProfile } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const coverFileInputRef = useRef<HTMLInputElement | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [profile, setProfile] = useState<ProfileUser | null>(null);
  const [stats, setStats] = useState<ProfileStats | null>(null);
  const [activity, setActivity] = useState<ActivityResponse | null>(null);
  const [comprehensive, setComprehensive] = useState<ComprehensiveActivityData | null>(null);
  const [connected, setConnected] = useState<ConnectedAccountsData | null>(null);
  const [billing, setBilling] = useState<{
    entitlement?: { isPro?: boolean; planCode?: string; activeUntil?: string | null };
    subscription?: { status?: string; activeUntil?: string | null } | null;
  } | null>(null);

  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [showAvatarViewer, setShowAvatarViewer] = useState(false);
  const [avatarViewerBroken, setAvatarViewerBroken] = useState(false);
  const [showCoverPicker, setShowCoverPicker] = useState(false);
  const [customCoverUrl, setCustomCoverUrl] = useState('');

  // Inline section edit modes
  const [editingPersonal, setEditingPersonal] = useState(false);
  const [editingAcademic, setEditingAcademic] = useState(false);
  const [editingSocials, setEditingSocials] = useState(false);
  const [savingSection, setSavingSection] = useState<string | null>(null);

  // Personal form state
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [bio, setBio] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');

  // Academic & Professional form state
  const [developerRole, setDeveloperRole] = useState('');
  const [yearsOfExperience, setYearsOfExperience] = useState<string>('');
  const [education, setEducation] = useState('');
  const [college, setCollege] = useState('');
  const [achievements, setAchievements] = useState<string[]>([]);
  const [newAchievement, setNewAchievement] = useState('');

  // Social links form state
  const [githubUrl, setGithubUrl] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');

  // Skills state
  const [skills, setSkills] = useState<ProfileSkill[]>([]);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillCategory, setNewSkillCategory] = useState<ProfileSkill['category']>('language');
  const [newSkillLevel, setNewSkillLevel] = useState<ProfileSkill['level']>('intermediate');

  // Privacy & Visibility state
  const [visibility, setVisibility] = useState<'private' | 'workspace' | 'public'>('private');
  const [publicFields, setPublicFields] = useState<Record<string, boolean>>({});

  const showNotice = useCallback((type: 'success' | 'error', text: string) => {
    if (type === 'success') {
      globalToast.showSuccess('Profile Updated', text);
    } else {
      globalToast.showError('Profile Error', text);
    }
  }, [globalToast]);

  const compressCoverImage = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const objectUrl = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const maxWidth = 1440;
          const scale = img.width > maxWidth ? maxWidth / img.width : 1;
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('Canvas context unavailable'));
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/webp', 0.82);
          URL.revokeObjectURL(objectUrl);
          resolve(dataUrl);
        } catch (err) {
          URL.revokeObjectURL(objectUrl);
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('Could not decode selected image.'));
      };
      img.src = objectUrl;
    });

  const handleCoverFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      showNotice('error', 'Please upload a PNG, JPG, or WebP cover image.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      showNotice('error', 'Cover image must be 5 MB or smaller.');
      return;
    }
    setSavingSection('cover');
    try {
      const compressedDataUrl = await compressCoverImage(file);
      await handleSaveCover(compressedDataUrl);
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to process cover image.'));
      setSavingSection(null);
    }
  };

  const hydrateFromUser = useCallback((u: ProfileUser) => {
    setProfile(u);
    setName(u.name || '');
    setUsername(u.username || '');
    setBio(u.bio || '');
    setPhone(u.phone || '');
    setLocation(u.location || '');
    setDeveloperRole(u.developerRole || '');
    setYearsOfExperience(u.yearsOfExperience ? String(u.yearsOfExperience) : '');
    setGithubUrl(u.githubUrl || '');
    setWebsiteUrl(u.websiteUrl || '');
    setLinkedinUrl(u.linkedinUrl || '');
    setSkills(Array.isArray(u.skills) ? u.skills : []);

    const prefs = (u.preferences || {}) as ProfilePreferences & {
      education?: string;
      college?: string;
      achievements?: string[];
      coverImageUrl?: string;
      publicFields?: Record<string, boolean>;
    };
    setEducation(prefs.education || '');
    setCollege(prefs.college || '');
    setAchievements(Array.isArray(prefs.achievements) ? prefs.achievements : []);
    setCustomCoverUrl(prefs.coverImageUrl || '');
    setVisibility((prefs.profileVisibility as 'private' | 'workspace' | 'public') || 'private');
    setPublicFields(prefs.publicFields || {});
  }, []);

  const loadAll = useCallback(async () => {
    setError(null);
    // Hydrate immediately from cached user so the page renders without blocking on slow network
    const cached = getLocalBaseUser();
    if (cached?.email && cached.id !== 'local-user') {
      hydrateFromUser(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }

    // Load core profile first, and secondary widgets progressively in background
    const secondaryPromise = Promise.allSettled([
      fetchProfileActivity(180).then((res) => setActivity(res)).catch(() => {}),
      fetchComprehensiveActivity().then((res) => setComprehensive(res)).catch(() => {}),
      fetchConnectedAccounts().then((res) => setConnected(res)).catch(() => {}),
      apiClient.get('/api/billing/status', { timeout: 8000 }).then((r) => setBilling(r.data?.data ?? null)).catch(() => {}),
    ]);

    try {
      const userRes = await fetchProfile();
      hydrateFromUser(userRes.user);
      setStats(userRes.stats);
    } catch (err: unknown) {
      if (!profile) {
        setError(getApiErrMsg(err, 'Failed to load profile.'));
      }
    } finally {
      setLoading(false);
    }

    void secondaryPromise;
  }, [hydrateFromUser]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadAll();
    });
  }, [loadAll]);

  const completion = useMemo(() => {
    if (!profile) return { percent: 0, missing: [] as string[] };
    const checks = [
      { label: 'Profile photo', ok: Boolean(profile.avatarUrl) },
      { label: 'Display name', ok: Boolean(profile.name?.trim()) },
      { label: 'Bio', ok: Boolean(profile.bio?.trim()) },
      { label: 'Developer role', ok: Boolean(profile.developerRole?.trim()) },
      { label: 'Education or college', ok: Boolean(education.trim() || college.trim()) },
      { label: 'Skills (at least 1)', ok: skills.length > 0 },
      { label: 'GitHub or portfolio link', ok: Boolean(githubUrl.trim() || websiteUrl.trim()) },
      { label: 'Location', ok: Boolean(location.trim()) },
    ];
    const doneCount = checks.filter((c) => c.ok).length;
    return {
      percent: Math.round((doneCount / checks.length) * 100),
      missing: checks.filter((c) => !c.ok).map((c) => c.label),
    };
  }, [profile, education, college, skills.length, githubUrl, websiteUrl, location]);

  const coverStyle = useMemo(() => {
    const raw =
      (profile?.preferences as { coverImageUrl?: string } | undefined)?.coverImageUrl ||
      customCoverUrl ||
      COVER_PRESETS[0].value;
    if (raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('/') || raw.startsWith('data:image/')) {
      return {
        backgroundImage: `linear-gradient(to bottom, rgba(0,0,0,0.12), rgba(0,0,0,0.45)), url(${raw})`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      };
    }
    return { backgroundImage: raw };
  }, [profile, customCoverUrl]);

  const handleAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showNotice('error', 'Avatar must be 2 MB or smaller.');
      return;
    }
    setUploadingAvatar(true);
    try {
      const updated = await uploadProfileAvatar(file);
      hydrateFromUser(updated);
      setUserProfile({ avatarUrl: updated.avatarUrl ?? null });
      setAvatarViewerBroken(false);
      showNotice('success', 'Profile photo updated.');
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to upload avatar.'));
    } finally {
      setUploadingAvatar(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleAvatarRemove = async () => {
    setUploadingAvatar(true);
    try {
      const updated = await removeProfileAvatar();
      hydrateFromUser(updated);
      setUserProfile({ avatarUrl: null });
      setShowAvatarViewer(false);
      showNotice('success', 'Profile photo removed.');
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to remove avatar.'));
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveCover = async (coverValue: string) => {
    const previousCover =
      (profile?.preferences as { coverImageUrl?: string | null } | undefined)?.coverImageUrl ?? customCoverUrl;
    setSavingSection('cover');
    setCustomCoverUrl(coverValue);
    try {
      const updated = await saveProfilePreferences({ coverImageUrl: coverValue } as Partial<ProfilePreferences>);
      hydrateFromUser(updated);
      setShowCoverPicker(false);
      showNotice('success', coverValue ? 'Cover theme saved.' : 'Cover reset to default.');
    } catch (err: unknown) {
      setCustomCoverUrl(previousCover || '');
      showNotice('error', getApiErrMsg(err, 'Failed to save cover.'));
    } finally {
      setSavingSection(null);
    }
  };

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showNotice('error', 'Full name cannot be empty.');
      return;
    }
    setSavingSection('personal');
    try {
      const updated = await updateProfileDetails({
        name: name.trim(),
        username: username.trim() || undefined,
        bio: bio.trim(),
        phone: phone.trim(),
        location: location.trim(),
      });
      hydrateFromUser(updated);
      setEditingPersonal(false);
      showNotice('success', 'Personal details saved.');
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to update personal info.'));
    } finally {
      setSavingSection(null);
    }
  };

  const handleSaveAcademic = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSection('academic');
    try {
      await updateProfileDetails({
        developerRole: developerRole.trim(),
        yearsOfExperience: yearsOfExperience.trim() || null,
      });
      const updated = await saveProfilePreferences({
        education: education.trim(),
        college: college.trim(),
        achievements,
      } as Partial<ProfilePreferences>);
      hydrateFromUser(updated);
      setEditingAcademic(false);
      showNotice('success', 'Academic & professional info saved.');
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to save academic & professional info.'));
    } finally {
      setSavingSection(null);
    }
  };

  const handleSaveSocials = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSection('socials');
    try {
      const updated = await updateProfileDetails({
        githubUrl: githubUrl.trim(),
        websiteUrl: websiteUrl.trim(),
        linkedinUrl: linkedinUrl.trim(),
      });
      hydrateFromUser(updated);
      setEditingSocials(false);
      showNotice('success', 'Links updated.');
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to update links (check URL format).'));
    } finally {
      setSavingSection(null);
    }
  };

  const handleAddSkill = async () => {
    const trimmed = newSkillName.trim();
    if (!trimmed) return;
    if (skills.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      showNotice('error', 'That skill is already listed.');
      return;
    }
    const next: ProfileSkill[] = [
      ...skills,
      {
        id: `skill-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name: trimmed,
        category: newSkillCategory,
        level: newSkillLevel,
      },
    ];
    setSavingSection('skills');
    try {
      const updated = await saveProfileSkills(next);
      hydrateFromUser(updated);
      setNewSkillName('');
      showNotice('success', `Added ${trimmed}.`);
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to save skill.'));
    } finally {
      setSavingSection(null);
    }
  };

  const handleRemoveSkill = async (skillName: string) => {
    const next = skills.filter((s) => s.name !== skillName);
    setSavingSection('skills');
    try {
      const updated = await saveProfileSkills(next);
      hydrateFromUser(updated);
      showNotice('success', `Removed ${skillName}.`);
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to remove skill.'));
    } finally {
      setSavingSection(null);
    }
  };

  const handleVisibilityChange = async (nextVis: 'private' | 'workspace' | 'public') => {
    setVisibility(nextVis);
    setSavingSection('visibility');
    try {
      const updated = await saveProfilePreferences({ profileVisibility: nextVis });
      hydrateFromUser(updated);
      showNotice('success', `Profile visibility set to ${nextVis}.`);
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to update visibility.'));
    } finally {
      setSavingSection(null);
    }
  };

  const handleTogglePublicField = async (field: string) => {
    const nextMap = { ...publicFields, [field]: !(publicFields[field] ?? true) };
    setPublicFields(nextMap);
    setSavingSection('visibility');
    try {
      const updated = await saveProfilePreferences({ publicFields: nextMap } as Partial<ProfilePreferences>);
      hydrateFromUser(updated);
      showNotice('success', 'Field visibility saved.');
    } catch (err: unknown) {
      showNotice('error', getApiErrMsg(err, 'Failed to save field visibility.'));
    } finally {
      setSavingSection(null);
    }
  };

  // Build real timeline items from comprehensive activity
  const timelineItems = useMemo(() => {
    if (!comprehensive) return [];
    const items: Array<{ id: string; title: string; subtitle: string; timestamp: string; kind: string }> = [];
    for (const c of comprehensive.conversations || []) {
      items.push({
        id: `conv-${c.id}`,
        title: c.title || 'AI Chat Session',
        subtitle: 'AI conversation',
        timestamp: c.updatedAt,
        kind: 'AI Chat',
      });
    }
    for (const r of comprehensive.resumeAnalyses || []) {
      items.push({
        id: `res-${r.id}`,
        title: r.fileName || 'Resume Analysis',
        subtitle: r.atsScore != null ? `ATS Score: ${r.atsScore}%` : r.status || 'Resume analyzed',
        timestamp: r.createdAt,
        kind: 'Resume',
      });
    }
    for (const m of comprehensive.mockInterviews || []) {
      items.push({
        id: `int-${m.id}`,
        title: m.role || 'Mock Interview',
        subtitle: `${m.interviewType} • ${m.status}`,
        timestamp: m.updatedAt,
        kind: 'Interview',
      });
    }
    for (const d of comprehensive.documents || []) {
      items.push({
        id: `doc-${d.id}`,
        title: d.title || 'Uploaded File',
        subtitle: d.status || 'Document',
        timestamp: d.createdAt,
        kind: 'File',
      });
    }
    return items
      .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
      .slice(0, 8);
  }, [comprehensive]);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-6 animate-pulse">
        <div className="h-56 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)]" />
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-xl border border-[var(--border-default)] bg-[var(--bg-card)]" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <div className="h-80 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] lg:col-span-2" />
          <div className="h-80 rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)]" />
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="mx-auto max-w-2xl rounded-2xl border border-rose-500/30 bg-rose-500/5 p-8 text-center">
        <p className="text-sm font-medium text-rose-600 dark:text-rose-400">{error || 'Unable to load your profile.'}</p>
        <button
          onClick={loadAll}
          className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-medium text-white hover:opacity-90"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </button>
      </div>
    );
  }

  const planLabel = billing?.entitlement?.isPro
    ? String(billing.entitlement.planCode || 'Pro').replace('_', ' ').toUpperCase()
    : 'FREE PLAN';

  const firstLetter = (profile.name || profile.email || 'U').trim().charAt(0).toUpperCase();

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* Full-Size Avatar Lightbox Viewer */}
      {showAvatarViewer && profile.avatarUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Profile photo preview"
          onClick={() => setShowAvatarViewer(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--border-default)] bg-[var(--modal-bg)] p-4 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Profile Photo</h3>
              <button
                type="button"
                onClick={() => setShowAvatarViewer(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Close photo preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)]">
              {avatarViewerBroken || !resolveAvatarUrl(profile.avatarUrl) ? (
                <div className="flex h-48 items-center justify-center text-xs text-[var(--text-muted)]">
                  Unable to load profile photo preview.
                </div>
              ) : (
                <img
                  src={resolveAvatarUrl(profile.avatarUrl) || ''}
                  alt=""
                  aria-label={profile.name || 'Profile photo'}
                  onError={() => setAvatarViewerBroken(true)}
                  className="max-h-[60vh] w-full object-contain"
                />
              )}
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAvatarViewer(false);
                  fileInputRef.current?.click();
                }}
                disabled={uploadingAvatar}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] px-3.5 py-2 text-xs font-semibold text-[var(--btn-primary-text)] cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5" />
                Edit Photo
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowAvatarViewer(false);
                  void handleAvatarRemove();
                }}
                disabled={uploadingAvatar}
                className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-600 dark:text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 cursor-pointer"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Photo
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Cover Customizer Modal (never clipped by header overflow) */}
      {showCoverPicker && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Customize profile cover"
          onClick={() => setShowCoverPicker(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-[var(--border-default)] bg-[var(--modal-bg)] p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">Customize Profile Cover</h3>
              <button
                type="button"
                onClick={() => setShowCoverPicker(false)}
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] cursor-pointer"
                aria-label="Close cover customizer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div>
              <p className="mb-2 text-xs font-medium text-[var(--text-secondary)]">Color &amp; Gradient Presets</p>
              <div className="grid grid-cols-2 gap-2.5">
                {COVER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => void handleSaveCover(preset.value)}
                    disabled={savingSection === 'cover'}
                    className="group relative h-12 overflow-hidden rounded-xl border border-white/15 text-left transition hover:scale-[1.01] cursor-pointer"
                    style={{ backgroundImage: preset.value }}
                  >
                    <span className="absolute inset-x-0 bottom-0 px-2 py-0.5 text-[11px] font-medium text-white" style={{ backgroundColor: 'rgba(0, 0, 0, 0.58)' }}>
                      {preset.label}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 border-t border-[var(--border-default)] pt-3">
              <p className="text-xs font-medium text-[var(--text-secondary)]">Upload Custom Background Image</p>
              <button
                type="button"
                onClick={() => coverFileInputRef.current?.click()}
                disabled={savingSection === 'cover'}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-secondary)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
              >
                <Camera className="h-3.5 w-3.5" />
                Upload Image (PNG, JPG, WebP — max 3 MB)
              </button>
              <input
                ref={coverFileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleCoverFileUpload}
                className="hidden"
              />
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-[var(--text-secondary)]">Or Paste Image URL</p>
              <div className="flex gap-2">
                <input
                  type="url"
                  value={customCoverUrl}
                  onChange={(e) => setCustomCoverUrl(e.target.value)}
                  placeholder="https://example.com/banner.jpg"
                  className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--input-bg)] px-3 py-2 text-xs text-[var(--text-primary)] outline-none focus:border-[var(--accent-primary)]"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveCover(customCoverUrl.trim())}
                  disabled={!customCoverUrl.trim() || savingSection === 'cover'}
                  className="rounded-xl bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
                >
                  Apply
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[var(--border-default)] pt-3">
              <button
                type="button"
                onClick={() => void handleSaveCover('')}
                disabled={savingSection === 'cover'}
                className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] disabled:opacity-50 cursor-pointer"
              >
                Reset to Default
              </button>
              <button
                type="button"
                onClick={() => setShowCoverPicker(false)}
                className="rounded-xl border border-[var(--border-default)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Profile Header Card with Cover & Avatar */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] shadow-[var(--shadow-sm)]">
        <div className="relative h-40 w-full sm:h-48" style={coverStyle}>
          <div className="absolute right-4 top-4 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCoverPicker(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--bg-card)]/92 hover:bg-[var(--bg-card)] border border-[var(--border-default)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] shadow-sm backdrop-blur-md transition cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Customize Cover
            </button>
            <Link
              href="/settings"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--bg-card)]/92 hover:bg-[var(--bg-card)] border border-[var(--border-default)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] shadow-sm backdrop-blur-md transition"
            >
              <Settings className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Settings
            </Link>
          </div>
        </div>

        <div className="px-6 pb-6 pt-0">
          {/* Row 1: Avatar overlapping cover edge on left, action buttons cleanly on card surface on right */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            {/* Avatar (only this overlaps the cover edge) */}
            <div className="-mt-12 relative z-10 h-24 w-24 shrink-0 overflow-hidden rounded-2xl border-4 border-[var(--bg-card)] bg-[var(--bg-secondary)] shadow-md">
              <UserAvatar
                avatarUrl={profile.avatarUrl}
                name={profile.name}
                email={profile.email}
                onClick={() => (profile.avatarUrl ? setShowAvatarViewer(true) : fileInputRef.current?.click())}
                className="h-full w-full rounded-none"
                textClassName="text-3xl"
              />
              <button
                type="button"
                onClick={() => (profile.avatarUrl ? setShowAvatarViewer(true) : fileInputRef.current?.click())}
                disabled={uploadingAvatar}
                title={profile.avatarUrl ? 'View profile photo' : 'Upload profile photo'}
                className="absolute inset-0 flex items-center justify-center bg-black/45 text-white opacity-0 transition hover:opacity-100 cursor-pointer"
              >
                {uploadingAvatar ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : profile.avatarUrl ? (
                  <Eye className="h-5 w-5" />
                ) : (
                  <Camera className="h-5 w-5" />
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={handleAvatarUpload}
                className="hidden"
              />
            </div>

            {/* Action Buttons (100% below the cover banner on card surface) */}
            <div className="flex flex-wrap items-center gap-2 pt-2 sm:pt-3">
              {profile.avatarUrl && (
                <button
                  type="button"
                  onClick={() => setShowAvatarViewer(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition cursor-pointer"
                >
                  <Eye className="h-3.5 w-3.5" />
                  View Photo
                </button>
              )}
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingAvatar}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-secondary)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition cursor-pointer disabled:opacity-50"
              >
                {uploadingAvatar ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Camera className="h-3.5 w-3.5" />}
                {profile.avatarUrl ? 'Edit Photo' : 'Upload Photo'}
              </button>
              {profile.avatarUrl && (
                <button
                  type="button"
                  onClick={() => void handleAvatarRemove()}
                  disabled={uploadingAvatar}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/20 transition cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete Photo
                </button>
              )}
              <button
                type="button"
                onClick={() => setEditingPersonal((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] hover:bg-[var(--btn-primary-hover)] px-3.5 py-1.5 text-xs font-semibold text-[var(--btn-primary-text)] transition cursor-pointer"
              >
                <Edit3 className="h-3.5 w-3.5" />
                {editingPersonal ? 'Close Edit' : 'Edit Profile'}
              </button>
            </div>
          </div>

          {/* Row 2: Identity, Badges, Role & Metadata (100% below cover banner) */}
          <div className="mt-4 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold text-[var(--text-primary)] sm:text-2xl">
                {profile.name || 'CortexCode Developer'}
              </h1>
              {profile.emailVerified && (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" />
                  Verified
                </span>
              )}
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent-soft)] border border-[var(--accent-border)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent-primary)]">
                {planLabel}
              </span>
            </div>

            <p className="text-sm font-medium text-[var(--text-secondary)]">
              {profile.developerRole || 'Software Developer'}
              {profile.username ? ` · @${profile.username}` : ''}
            </p>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5 text-xs text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1.5">
                <Mail className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>{profile.email}</span>
              </span>
              {location && (
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                  <span>{location}</span>
                </span>
              )}
              <span className="inline-flex items-center gap-1.5">
                <Calendar className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" />
                <span>Joined {new Date(profile.createdAt).toLocaleDateString()}</span>
              </span>
            </div>
          </div>

          {profile.bio && !editingPersonal && (
            <p className="mt-4 max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)]">
              {profile.bio}
            </p>
          )}

          {/* Profile Completion Bar */}
          <div className="mt-5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/50 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[var(--text-primary)]">
                Profile Completion — {completion.percent}%
              </span>
              {completion.missing.length > 0 ? (
                <span className="text-[var(--text-muted)]">
                  Next: {completion.missing.slice(0, 3).join(', ')}
                </span>
              ) : (
                <span className="text-emerald-700 dark:text-emerald-400">All key profile sections complete</span>
              )}
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-default)]">
              <div
                className="h-full rounded-full bg-[var(--btn-primary-bg)] transition-all duration-300"
                style={{ width: `${completion.percent}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Real Activity Overview KPIs */}
      <section className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          icon={MessageSquare}
          label="AI Conversations"
          value={comprehensive?.conversations?.length ?? stats?.totalConversations ?? 0}
          sub={`${comprehensive?.usage?.totalRequests ?? 0} AI requests`}
        />
        <StatCard
          icon={FolderGit2}
          label="Repositories"
          value={comprehensive?.repositories?.length ?? 0}
          sub={`${comprehensive?.documents?.length ?? 0} uploaded files`}
        />
        <StatCard
          icon={FileText}
          label="Resumes & Interviews"
          value={(comprehensive?.resumeAnalyses?.length ?? 0) + (comprehensive?.mockInterviews?.length ?? 0)}
          sub={`${comprehensive?.resumeAnalyses?.length ?? 0} resumes • ${comprehensive?.mockInterviews?.length ?? 0} interviews`}
        />
        <StatCard
          icon={Award}
          label="Assessments & Streak"
          value={comprehensive?.assessments?.length ?? 0}
          sub={`${activity?.currentStreak ?? 0}d current streak`}
        />
      </section>

      {/* Main Two-Column Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left 2 Columns */}
        <div className="space-y-6 lg:col-span-2">
          {/* Personal Details Form / Card */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <UserIcon className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Personal Information</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingPersonal((v) => !v)}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                {editingPersonal ? 'Cancel' : 'Edit'}
              </button>
            </div>

            {editingPersonal ? (
              <form onSubmit={handleSavePersonal} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FieldInput label="Full Name" value={name} onChange={setName} required />
                  <FieldInput label="Username" value={username} onChange={setUsername} placeholder="e.g. yashash_dev" />
                  <FieldInput label="Phone" value={phone} onChange={setPhone} placeholder="+1 555 000 0000" />
                  <IndiaLocationSelector value={location} onChange={(val) => setLocation(val)} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">Bio</label>
                  <textarea
                    rows={3}
                    value={bio}
                    onChange={(e) => setBio(e.target.value)}
                    maxLength={500}
                    placeholder="Tell others what you build, learn, and explore..."
                    className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPersonal(false)}
                    className="rounded-lg border border-[var(--border-default)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingSection === 'personal'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-medium text-white disabled:opacity-60"
                  >
                    {savingSection === 'personal' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Save Personal Info
                  </button>
                </div>
              </form>
            ) : (
              <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                <InfoItem label="Full Name" value={profile.name || 'Not set'} />
                <InfoItem label="Username" value={profile.username ? `@${profile.username}` : 'Not set'} />
                <InfoItem label="Email" value={profile.email} />
                <InfoItem label="Phone" value={phone || 'Not provided'} />
                <InfoItem label="Location" value={location || 'Not provided'} />
                <InfoItem label="Member Since" value={new Date(profile.createdAt).toLocaleDateString()} />
              </dl>
            )}
          </section>

          {/* Academic & Professional Info */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GraduationCap className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Academic & Professional</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingAcademic((v) => !v)}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                {editingAcademic ? 'Cancel' : 'Edit'}
              </button>
            </div>

            {editingAcademic ? (
              <form onSubmit={handleSaveAcademic} className="space-y-4">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <FieldInput
                    label="Developer Role / Title"
                    value={developerRole}
                    onChange={setDeveloperRole}
                    placeholder="Full-Stack Engineer"
                  />
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                      Years of Experience
                    </label>
                    <input
                      type="text"
                      value={yearsOfExperience}
                      onChange={(e) => setYearsOfExperience(e.target.value)}
                      placeholder="e.g. 3 years"
                      className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                    />
                  </div>
                  <FieldInput
                    label="Education / Degree"
                    value={education}
                    onChange={setEducation}
                    placeholder="B.Tech in Computer Science"
                  />
                  <FieldInput
                    label="College / University"
                    value={college}
                    onChange={setCollege}
                    placeholder="Your institution"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                    Achievements & Certifications
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newAchievement}
                      onChange={(e) => setNewAchievement(e.target.value)}
                      placeholder="Add an achievement..."
                      className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!newAchievement.trim()) return;
                        setAchievements((prev) => [...prev, newAchievement.trim()]);
                        setNewAchievement('');
                      }}
                      className="rounded-xl border border-[var(--border-default)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      Add
                    </button>
                  </div>
                  {achievements.length > 0 && (
                    <ul className="mt-2 space-y-1.5">
                      {achievements.map((ach, idx) => (
                        <li
                          key={`${ach}-${idx}`}
                          className="flex items-center justify-between rounded-lg border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <span>{ach}</span>
                          <button
                            type="button"
                            onClick={() => setAchievements((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-[var(--text-muted)] hover:text-rose-600 dark:text-rose-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingAcademic(false)}
                    className="rounded-lg border border-[var(--border-default)] px-3.5 py-2 text-xs font-medium text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingSection === 'academic'}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-medium text-white disabled:opacity-60"
                  >
                    {savingSection === 'academic' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                    Save Details
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4">
                <dl className="grid grid-cols-1 gap-4 text-sm sm:grid-cols-2">
                  <InfoItem label="Role / Title" value={developerRole || 'Not specified'} />
                  <InfoItem
                    label="Experience"
                    value={yearsOfExperience || 'Not specified'}
                  />
                  <InfoItem label="Education" value={education || 'Not provided'} />
                  <InfoItem label="College / University" value={college || 'Not provided'} />
                </dl>
                <div>
                  <p className="mb-2 text-xs font-medium text-[var(--text-muted)]">Achievements</p>
                  {achievements.length === 0 ? (
                    <p className="text-xs text-[var(--text-muted)]">No achievements added yet.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {achievements.map((ach, idx) => (
                        <span
                          key={`${ach}-${idx}`}
                          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-1 text-xs text-[var(--text-primary)]"
                        >
                          <Award className="h-3 w-3 text-amber-600 dark:text-amber-400" />
                          {ach}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* Skills & Technologies */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-4 flex items-center gap-2">
              <Code2 className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Skills & Technologies</h2>
            </div>

            <div className="mb-4 flex flex-wrap gap-2">
              <input
                type="text"
                value={newSkillName}
                onChange={(e) => setNewSkillName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddSkill())}
                placeholder="Add skill (e.g. TypeScript, PostgreSQL)..."
                className="min-w-[180px] flex-1 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
              />
              <select
                value={newSkillCategory}
                onChange={(e) => setNewSkillCategory(e.target.value as ProfileSkill['category'])}
                className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                {SKILL_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={newSkillLevel}
                onChange={(e) => setNewSkillLevel(e.target.value as ProfileSkill['level'])}
                className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
              >
                {SKILL_LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={handleAddSkill}
                disabled={savingSection === 'skills' || !newSkillName.trim()}
                className="inline-flex items-center gap-1 rounded-xl bg-[var(--btn-primary-bg)] px-3.5 py-2 text-xs font-medium text-white disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            {skills.length === 0 ? (
              <p className="rounded-xl border border-dashed border-[var(--border-default)] p-6 text-center text-xs text-[var(--text-muted)]">
                Add your primary languages, frameworks, and tools to personalize your profile.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {skills.map((skill) => (
                  <span
                    key={skill.name}
                    className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs"
                  >
                    <span className="font-medium text-[var(--text-primary)]">{skill.name}</span>
                    <span className="rounded bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] capitalize text-[var(--text-muted)]">
                      {skill.level}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSkill(skill.name)}
                      className="text-[var(--text-muted)] hover:text-rose-600 dark:text-rose-400"
                      aria-label={`Remove ${skill.name}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </section>

          {/* Coding & Workspace Activity Heatmap */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookOpen className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Activity Heatmap</h2>
              </div>
              {activity && (
                <span className="text-xs text-[var(--text-muted)]">
                  Longest streak: {activity.longestStreak}d
                </span>
              )}
            </div>
            {activity ? (
              <ActivityHeatmap activity={activity} />
            ) : (
              <p className="text-xs text-[var(--text-muted)]">Activity heatmap will appear once you start using CortexCode.</p>
            )}
          </section>
        </div>

        {/* Right Column */}
        <div className="space-y-6">
          {/* Subscription Summary */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CreditCard className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Subscription</h2>
              </div>
              <Link href="/billing" className="text-xs font-medium text-[var(--accent)] hover:underline">
                Manage
              </Link>
            </div>
            <div className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)]/60 p-4">
              <p className="text-xs text-[var(--text-muted)]">Current Plan</p>
              <p className="mt-0.5 text-lg font-bold text-[var(--text-primary)]">{planLabel}</p>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Status: {billing?.subscription?.status || 'Active'}
              </p>
              {billing?.entitlement?.activeUntil && (
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Renews / Expires: {new Date(billing.entitlement.activeUntil).toLocaleDateString()}
                </p>
              )}
            </div>
          </section>

          {/* Social & Connected Links */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[var(--accent)]" />
                <h2 className="text-base font-semibold text-[var(--text-primary)]">Links & Integrations</h2>
              </div>
              <button
                type="button"
                onClick={() => setEditingSocials((v) => !v)}
                className="text-xs font-medium text-[var(--accent)] hover:underline"
              >
                {editingSocials ? 'Cancel' : 'Edit'}
              </button>
            </div>

            {editingSocials ? (
              <form onSubmit={handleSaveSocials} className="space-y-3">
                <FieldInput label="GitHub URL" value={githubUrl} onChange={setGithubUrl} placeholder="https://github.com/username" />
                <FieldInput label="Website / Portfolio" value={websiteUrl} onChange={setWebsiteUrl} placeholder="https://yoursite.dev" />
                <FieldInput label="LinkedIn URL" value={linkedinUrl} onChange={setLinkedinUrl} placeholder="https://linkedin.com/in/username" />
                <button
                  type="submit"
                  disabled={savingSection === 'socials'}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-[var(--btn-primary-bg)] px-4 py-2 text-xs font-medium text-white disabled:opacity-60"
                >
                  {savingSection === 'socials' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save Links
                </button>
              </form>
            ) : (
              <div className="space-y-2.5 text-xs">
                <SocialRow icon={GitHubLogo} label="GitHub" url={githubUrl} />
                <SocialRow icon={Globe} label="Website" url={websiteUrl} />
                <SocialRow icon={Link2} label="LinkedIn" url={linkedinUrl} />
                {connected?.github?.connected && (
                  <div className="mt-2 inline-flex w-full items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-emerald-700 dark:text-emerald-400">
                    <GitHubLogo className="w-3.5 h-3.5" />
                    <span>GitHub OAuth Connected ({connected.github.username || 'Linked'})</span>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Profile Visibility Controls */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-3 flex items-center gap-2">
              <Shield className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Profile Visibility</h2>
            </div>
            <p className="mb-3 text-xs text-[var(--text-muted)]">
              Control who can view your profile and which sections are visible.
            </p>
            <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] p-1">
              {(['private', 'workspace', 'public'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => handleVisibilityChange(mode)}
                  className={`rounded-lg px-2 py-1.5 text-xs font-medium capitalize transition ${
                    visibility === mode
                      ? 'bg-[var(--btn-primary-bg)] text-white shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {mode}
                </button>
              ))}
            </div>

            <div className="mt-4 space-y-2">
              {[
                { key: 'email', label: 'Show email address' },
                { key: 'location', label: 'Show location' },
                { key: 'education', label: 'Show education & college' },
                { key: 'skills', label: 'Show skills' },
                { key: 'activity', label: 'Show activity stats' },
              ].map((item) => {
                const enabled = publicFields[item.key] ?? true;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => handleTogglePublicField(item.key)}
                    className="flex w-full items-center justify-between rounded-lg border border-[var(--border-default)] px-3 py-2 text-xs hover:bg-[var(--bg-subtle)]"
                  >
                    <span className="text-[var(--text-secondary)]">{item.label}</span>
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
                      {enabled ? (
                        <>
                          <Eye className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400" /> Visible
                        </>
                      ) : (
                        <>
                          <EyeOff className="h-3.5 w-3.5 text-[var(--text-muted)]" /> Hidden
                        </>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Recent Activity Timeline */}
          <section className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-6">
            <div className="mb-4 flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-[var(--accent)]" />
              <h2 className="text-base font-semibold text-[var(--text-primary)]">Recent Activity</h2>
            </div>
            {timelineItems.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No recent workspace activity recorded yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {timelineItems.map((item) => (
                  <li
                    key={item.id}
                    className="flex items-start justify-between gap-3 border-b border-[var(--border-default)] pb-2.5 last:border-0 last:pb-0"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[var(--text-primary)]">{item.title}</p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">{item.subtitle}</p>
                    </div>
                    <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                      {item.kind}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: number;
  sub: string;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border-default)] bg-[var(--bg-card)] p-4 transition hover:border-[var(--accent)]/40">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--text-muted)]">{label}</span>
        <Icon className="h-4 w-4 text-[var(--accent)]" />
      </div>
      <p className="mt-2 text-2xl font-bold text-[var(--text-primary)]">{value.toLocaleString()}</p>
      <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{sub}</p>
    </div>
  );
}

function InfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-medium text-[var(--text-muted)]">{label}</dt>
      <dd className="mt-0.5 text-sm text-[var(--text-primary)]">{value}</dd>
    </div>
  );
}

function FieldInput({
  label,
  value,
  onChange,
  placeholder,
  required,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">{label}</label>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        required={required}
        className="w-full rounded-xl border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-sm text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
      />
    </div>
  );
}

function SocialRow({
  icon: Icon,
  label,
  url,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  url: string;
}) {
  if (!url) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-[var(--border-default)] px-3 py-2 text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-2">
          <Icon className="h-3.5 w-3.5" />
          {label}
        </span>
        <span>Not linked</span>
      </div>
    );
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center justify-between rounded-lg border border-[var(--border-default)] px-3 py-2 text-[var(--text-primary)] transition hover:border-[var(--accent)]/50 hover:bg-[var(--bg-subtle)]"
    >
      <span className="inline-flex items-center gap-2 truncate">
        <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
        <span className="truncate">{label}</span>
      </span>
      <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
    </a>
  );
}
