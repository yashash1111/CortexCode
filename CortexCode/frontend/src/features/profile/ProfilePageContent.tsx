'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  User as UserIcon,
  Briefcase,
  ShieldCheck,
  Link2,
  Activity,
  Sliders,
  AlertTriangle,
  Camera,
  Trash2,
  Save,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Plus,
  X,
  Mail,
  Phone,
  MapPin,
  Globe,
  Code2,
  Lock,
  Eye,
  EyeOff,
  LogOut,
  Monitor,
  MessageSquare,
  FileText,
  Award,
  FolderGit2,
  BookOpen,
  Sparkles,
  ExternalLink,
} from 'lucide-react';
import { useAuth } from '@/providers/AuthProvider';
import { useTheme } from '@/providers/ThemeProvider';
import { ActivityHeatmap } from './ActivityHeatmap';
import {
  changeAccountPassword,
  deleteUserAccount,
  fetchComprehensiveActivity,
  fetchConnectedAccounts,
  fetchProfile,
  fetchProfileActivity,
  fetchProfileSessions,
  removeProfileAvatar,
  revokeAllOtherSessions,
  revokeSingleSession,
  saveProfilePreferences,
  saveProfileSkills,
  updateAccountEmail,
  updateProfileDetails,
  uploadProfileAvatar,
} from './profile.api';
import type {
  ActivityResponse,
  ComprehensiveActivityData,
  ConnectedAccountsData,
  ProfilePreferences,
  ProfileSessionItem,
  ProfileSkill,
  ProfileStats,
  ProfileUser,
} from './profile.types';

type ProfileSection =
  | 'overview'
  | 'personal'
  | 'professional'
  | 'security'
  | 'connected'
  | 'activity'
  | 'preferences'
  | 'danger';

const SECTION_TABS: Array<{
  id: ProfileSection;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'overview', label: 'Overview', icon: UserIcon },
  { id: 'personal', label: 'Personal Info', icon: Mail },
  { id: 'professional', label: 'Professional', icon: Briefcase },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'connected', label: 'Connected Accounts', icon: Link2 },
  { id: 'activity', label: 'Activity', icon: Activity },
  { id: 'preferences', label: 'Preferences', icon: Sliders },
  { id: 'danger', label: 'Danger Zone', icon: AlertTriangle },
];

export function ProfilePageContent() {
  const router = useRouter();
  const { setUserProfile, logout } = useAuth();
  const { setTheme, setAccentColor, setDensity, setReducedMotion } = useTheme();

  const [section, setSection] = useState<ProfileSection>('overview');
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [stats, setStats] = useState<ProfileStats | null>(null);
  const [activity, setActivity] = useState<ActivityResponse | null>(null);
  const [comprehensive, setComprehensive] = useState<ComprehensiveActivityData | null>(null);
  const [sessions, setSessions] = useState<ProfileSessionItem[]>([]);
  const [connected, setConnected] = useState<ConnectedAccountsData | null>(null);

  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);

  // Personal form
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [bio, setBio] = useState('');

  // Professional form
  const [developerRole, setDeveloperRole] = useState('');
  const [yearsOfExperience, setYearsOfExperience] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [githubUrl, setGithubUrl] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [skills, setSkills] = useState<ProfileSkill[]>([]);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillCategory, setNewSkillCategory] = useState<ProfileSkill['category']>('language');
  const [newSkillLevel, setNewSkillLevel] = useState<ProfileSkill['level']>('intermediate');
  const [careerInterests, setCareerInterests] = useState<string[]>([]);
  const [newInterest, setNewInterest] = useState('');

  // Email & Password
  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);

  // Preferences
  const [prefs, setPrefs] = useState<ProfilePreferences>({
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
  });

  // Danger zone
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [deleting, setDeleting] = useState(false);

  const hydrateFromUser = (u: ProfileUser) => {
    setUser(u);
    setName(u.name || '');
    setUsername(u.username || '');
    setPhone(u.phone || '');
    setLocation(u.location || '');
    setBio(u.bio || '');
    setDeveloperRole(u.developerRole || '');
    setYearsOfExperience(u.yearsOfExperience || '');
    setPortfolioUrl(u.portfolioUrl || '');
    setWebsiteUrl(u.websiteUrl || '');
    setGithubUrl(u.githubUrl || '');
    setLinkedinUrl(u.linkedinUrl || '');
    setSkills(Array.isArray(u.skills) ? u.skills : []);
    setCareerInterests(Array.isArray(u.careerInterests) ? u.careerInterests : []);
    setNewEmail(u.email || '');
    if (u.preferences) {
      setPrefs((prev) => ({ ...prev, ...u.preferences }));
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const sec = new URLSearchParams(window.location.search).get('section') as ProfileSection | null;
      if (sec && SECTION_TABS.some((t) => t.id === sec)) {
        setSection(sec);
      }
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    Promise.all([
      fetchProfile(),
      fetchProfileActivity(365),
      fetchComprehensiveActivity(),
      fetchProfileSessions(),
      fetchConnectedAccounts(),
    ])
      .then(([prof, act, comp, sess, conn]) => {
        if (!mounted) return;
        hydrateFromUser(prof.user);
        setStats(prof.stats);
        setActivity(act);
        setComprehensive(comp);
        setSessions(sess);
        setConnected(conn);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  const showSuccess = (text: string) => setStatusBanner({ type: 'success', text });
  const showError = (text: string) => setStatusBanner({ type: 'error', text });

  const handleSavePersonal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      showError('Full name is required.');
      return;
    }
    setSaving(true);
    setStatusBanner(null);
    try {
      const updated = await updateProfileDetails({
        name: name.trim(),
        username: username.trim() || null,
        phone: phone.trim() || null,
        location: location.trim() || null,
        bio: bio.trim() || null,
      });
      hydrateFromUser(updated);
      setUserProfile({ name: updated.name, username: updated.username, avatarUrl: updated.avatarUrl });
      showSuccess('Personal information saved and synchronized across your workspace.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to save personal information.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveProfessional = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusBanner(null);
    try {
      const updated = await updateProfileDetails({
        name: name.trim() || user?.name || 'Developer',
        developerRole: developerRole.trim() || null,
        yearsOfExperience: yearsOfExperience.trim() || null,
        portfolioUrl: portfolioUrl.trim() || null,
        websiteUrl: websiteUrl.trim() || null,
        githubUrl: githubUrl.trim() || null,
        linkedinUrl: linkedinUrl.trim() || null,
        careerInterests,
      });
      await saveProfileSkills(skills);
      hydrateFromUser({ ...updated, skills });
      showSuccess('Professional profile, skills, and links updated.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to save professional profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleAvatarUpload = async (file: File) => {
    setAvatarBusy(true);
    setStatusBanner(null);
    try {
      const updated = await uploadProfileAvatar(file);
      hydrateFromUser(updated);
      setUserProfile({ avatarUrl: updated.avatarUrl });
      showSuccess('Profile avatar updated.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Avatar upload failed.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarBusy(true);
    setStatusBanner(null);
    try {
      const updated = await removeProfileAvatar();
      hydrateFromUser(updated);
      setUserProfile({ avatarUrl: null });
      showSuccess('Profile avatar removed.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Could not remove avatar.');
    } finally {
      setAvatarBusy(false);
    }
  };

  const handleAddSkill = () => {
    const trimmed = newSkillName.trim();
    if (!trimmed) return;
    if (skills.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      showError('Skill already added.');
      return;
    }
    setSkills((prev) => [
      ...prev,
      { id: `sk-${Date.now()}`, name: trimmed, category: newSkillCategory, level: newSkillLevel },
    ]);
    setNewSkillName('');
  };

  const handleAddInterest = () => {
    const trimmed = newInterest.trim();
    if (!trimmed) return;
    if (!careerInterests.includes(trimmed)) {
      setCareerInterests((prev) => [...prev, trimmed]);
    }
    setNewInterest('');
  };

  const handleUpdateEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newEmail.trim()) return;
    setSaving(true);
    setStatusBanner(null);
    try {
      const updated = await updateAccountEmail({
        newEmail: newEmail.trim(),
        currentPassword: emailPassword || undefined,
      });
      hydrateFromUser(updated);
      setUserProfile({ email: updated.email, emailVerified: updated.emailVerified });
      setEmailPassword('');
      showSuccess('Account email updated. Please verify your new address when prompted.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Failed to update email.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      showError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      showError('New passwords do not match.');
      return;
    }
    setSaving(true);
    setStatusBanner(null);
    try {
      await changeAccountPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      showSuccess('Password updated successfully.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Password change failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    await revokeSingleSession(sessionId);
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    showSuccess('Session revoked.');
  };

  const handleRevokeAllOthers = async () => {
    await revokeAllOtherSessions();
    setSessions((prev) => prev.filter((s) => s.isCurrent));
    showSuccess('All other active sessions have been signed out.');
  };

  const handleSavePreferences = async (nextPrefs: ProfilePreferences) => {
    setPrefs(nextPrefs);
    setTheme(nextPrefs.theme);
    setAccentColor(nextPrefs.accentColor);
    setDensity(nextPrefs.density);
    setReducedMotion(nextPrefs.reducedMotion);
    try {
      const updated = await saveProfilePreferences(nextPrefs);
      hydrateFromUser(updated);
      setUserProfile({ preferences: updated.preferences });
      showSuccess('Workspace preferences saved.');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Could not save preferences.');
    }
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (deleteConfirmText !== 'DELETE') {
      showError('Type DELETE in all caps to confirm account deletion.');
      return;
    }
    setDeleting(true);
    setStatusBanner(null);
    try {
      await deleteUserAccount(deletePassword || undefined);
      await logout().catch(() => {});
      router.replace('/login');
    } catch (err: unknown) {
      showError(err instanceof Error ? err.message : 'Account deletion failed.');
      setDeleting(false);
    }
  };

  if (loading || !user) {
    return (
      <div className="flex items-center justify-center py-20 text-xs text-[var(--text-muted)] gap-2">
        <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
        <span>Loading Account &amp; Workspace Center...</span>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-12 animate-auth-card">
      {/* Profile Hero Header */}
      <div className="relative overflow-hidden p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg">
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-[#2563EB]/10 blur-3xl pointer-events-none" />
        <div className="relative flex flex-col md:flex-row md:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <div className="relative shrink-0">
              {user.avatarUrl ? (
                <img
                  src={user.avatarUrl}
                  alt={user.name}
                  className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border-2 border-[#2563EB]/40 shadow-md"
                />
              ) : (
                <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white text-2xl font-bold shadow-lg shadow-[#2563EB]/25">
                  {user.name.charAt(0).toUpperCase()}
                </div>
              )}
              <input
                ref={avatarInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleAvatarUpload(f);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={avatarBusy}
                onClick={() => avatarInputRef.current?.click()}
                title="Upload avatar"
                className="absolute -bottom-1.5 -right-1.5 w-7 h-7 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white flex items-center justify-center shadow-md cursor-pointer"
              >
                {avatarBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
              </button>
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-xl font-bold text-[var(--text-primary)] truncate">{user.name}</h1>
                {user.username && (
                  <span className="text-xs font-mono text-[#38BDF8]">@{user.username}</span>
                )}
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[10px] font-semibold">
                  {user.emailVerified ? 'Verified Account' : 'Verification Pending'}
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] mt-0.5">
                {user.developerRole || 'Software Developer'}
                {user.location ? ` · ${user.location}` : ''}
              </p>
              <p className="text-[11px] text-[var(--text-muted)] mt-1">
                {user.email} · Member since {new Date(user.createdAt).toLocaleDateString()}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            <Link
              href="/workspace"
              className="px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] text-white text-xs font-semibold shadow-sm"
            >
              Open Workspace
            </Link>
            {user.avatarUrl && (
              <button
                type="button"
                onClick={handleRemoveAvatar}
                disabled={avatarBusy}
                className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-rose-500/10 border border-[var(--border-default)] hover:border-rose-500/30 text-xs font-medium text-[var(--text-muted)] hover:text-rose-500 cursor-pointer"
              >
                Remove Avatar
              </button>
            )}
          </div>
        </div>
      </div>

      {statusBanner && (
        <div
          className={`flex items-center gap-2.5 p-3.5 rounded-xl border text-xs ${
            statusBanner.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
              : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
          }`}
        >
          {statusBanner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusBanner.text}</span>
        </div>
      )}

      {/* Section Navigation */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-default)] overflow-x-auto">
        {SECTION_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSection(tab.id);
                setStatusBanner(null);
              }}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                active
                  ? tab.id === 'danger'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SECTION 1: OVERVIEW */}
      {section === 'overview' && (
        <div className="space-y-6 animate-auth-card">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[
              { label: 'AI Conversations', val: stats?.totalConversations ?? 0, icon: MessageSquare },
              { label: 'Mock Interviews', val: stats?.totalMockInterviews ?? 0, icon: Briefcase },
              { label: 'Resume Analyses', val: stats?.totalResumeAnalyses ?? 0, icon: FileText },
              { label: 'Active Days (365d)', val: stats?.totalActiveDays ?? 0, icon: Activity },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-[11px] font-medium text-[var(--text-muted)]">{item.label}</span>
                    <Icon className="w-4 h-4 text-[#38BDF8]" />
                  </div>
                  <div className="text-2xl font-bold text-[var(--text-primary)]">{item.val}</div>
                </div>
              );
            })}
          </div>

          {activity && (
            <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
              <ActivityHeatmap activity={activity} />
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Profile Summary</h3>
              <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                {user.bio || 'No bio added yet. Head to Personal Info to tell teams about your engineering focus.'}
              </p>
              <div className="flex flex-wrap gap-2 pt-1 text-xs">
                {user.githubUrl && (
                  <a
                    href={user.githubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                  >
                    <Code2 className="w-3.5 h-3.5" /> GitHub
                  </a>
                )}
                {user.linkedinUrl && (
                  <a
                    href={user.linkedinUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                  >
                    <Briefcase className="w-3.5 h-3.5" /> LinkedIn
                  </a>
                )}
                {(user.portfolioUrl || user.websiteUrl) && (
                  <a
                    href={user.portfolioUrl || user.websiteUrl || '#'}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                  >
                    <Globe className="w-3.5 h-3.5" /> Portfolio
                  </a>
                )}
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Quick Actions</h3>
              <div className="grid grid-cols-2 gap-2.5">
                {[
                  { label: 'Edit Personal Info', target: 'personal' as ProfileSection },
                  { label: 'Update Skills', target: 'professional' as ProfileSection },
                  { label: 'Manage Sessions', target: 'security' as ProfileSection },
                  { label: 'Workspace Prefs', target: 'preferences' as ProfileSection },
                ].map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    onClick={() => setSection(act.target)}
                    className="p-3 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-left text-xs font-semibold text-[var(--text-primary)] cursor-pointer transition-colors"
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: PERSONAL INFO */}
      {section === 'personal' && (
        <form onSubmit={handleSavePersonal} className="p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5 animate-auth-card">
          <h2 className="text-base font-bold text-[var(--text-primary)]">Personal Information</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-primary)]">Full Name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-primary)]">Username</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="e.g. yashash_dev"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-[#38BDF8]" /> Phone Number
              </label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+1 (555) 000-0000"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#38BDF8]" /> Location
              </label>
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="City, Country"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--text-primary)]">Bio</label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Write a brief summary about your background, engineering interests, and goals..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB] resize-none"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>Save Personal Info</span>
            </button>
          </div>
        </form>
      )}

      {/* SECTION 3: PROFESSIONAL */}
      {section === 'professional' && (
        <form onSubmit={handleSaveProfessional} className="space-y-5 animate-auth-card">
          <div className="p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
            <h2 className="text-base font-bold text-[var(--text-primary)]">Professional Profile &amp; Links</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)]">Professional Title</label>
                <input
                  type="text"
                  value={developerRole}
                  onChange={(e) => setDeveloperRole(e.target.value)}
                  placeholder="e.g. Full Stack Software Engineer"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)]">Experience</label>
                <input
                  type="text"
                  value={yearsOfExperience}
                  onChange={(e) => setYearsOfExperience(e.target.value)}
                  placeholder="e.g. 2 years / Entry Level"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)]">Portfolio URL</label>
                <input
                  type="url"
                  value={portfolioUrl}
                  onChange={(e) => setPortfolioUrl(e.target.value)}
                  placeholder="https://yourportfolio.dev"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)]">Website URL</label>
                <input
                  type="url"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)]">GitHub URL</label>
                <input
                  type="url"
                  value={githubUrl}
                  onChange={(e) => setGithubUrl(e.target.value)}
                  placeholder="https://github.com/username"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)]">LinkedIn URL</label>
                <input
                  type="url"
                  value={linkedinUrl}
                  onChange={(e) => setLinkedinUrl(e.target.value)}
                  placeholder="https://linkedin.com/in/username"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                />
              </div>
            </div>
          </div>

          <div className="p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
            <h3 className="text-sm font-bold text-[var(--text-primary)]">Skills &amp; Career Interests</h3>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newSkillName}
                onChange={(e) => setNewSkillName(e.target.value)}
                placeholder="Add skill (e.g. TypeScript)"
                className="flex-1 min-w-[160px] px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none"
              />
              <select
                value={newSkillCategory}
                onChange={(e) => setNewSkillCategory(e.target.value as ProfileSkill['category'])}
                className="px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
              >
                <option value="language">Language</option>
                <option value="framework">Framework</option>
                <option value="tool">Tool</option>
                <option value="other">Other</option>
              </select>
              <select
                value={newSkillLevel}
                onChange={(e) => setNewSkillLevel(e.target.value as ProfileSkill['level'])}
                className="px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
              >
                <option value="beginner">Beginner</option>
                <option value="intermediate">Intermediate</option>
                <option value="advanced">Advanced</option>
                <option value="expert">Expert</option>
              </select>
              <button
                type="button"
                onClick={handleAddSkill}
                className="inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {skills.map((sk) => (
                <span
                  key={sk.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#2563EB]/10 border border-[#2563EB]/25 text-xs text-[#38BDF8]"
                >
                  <span>{sk.name}</span>
                  <span className="text-[10px] opacity-75">({sk.level})</span>
                  <button
                    type="button"
                    onClick={() => setSkills((prev) => prev.filter((item) => item.id !== sk.id))}
                    className="hover:text-rose-500 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>

            <div className="pt-2 border-t border-[var(--border-default)] space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newInterest}
                  onChange={(e) => setNewInterest(e.target.value)}
                  placeholder="Add career interest (e.g. AI Infrastructure, Distributed Systems)"
                  className="flex-1 px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddInterest}
                  className="px-3.5 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
                >
                  Add Interest
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {careerInterests.map((ci) => (
                  <span
                    key={ci}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[11px]"
                  >
                    {ci}
                    <button
                      type="button"
                      onClick={() => setCareerInterests((prev) => prev.filter((x) => x !== ci))}
                      className="hover:text-rose-500 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>Save Professional Profile</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* SECTION 4: SECURITY */}
      {section === 'security' && (
        <div className="space-y-5 animate-auth-card">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <form onSubmit={handleUpdateEmail} className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#38BDF8]" /> Email Address
              </h3>
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
              />
              {user.hasPassword && (
                <input
                  type="password"
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                  placeholder="Current password for verification"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                />
              )}
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                Update Email
              </button>
            </form>

            <form onSubmit={handleChangePassword} className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Lock className="w-4 h-4 text-[#38BDF8]" /> Change Password
                </h3>
                <button
                  type="button"
                  onClick={() => setShowPasswords((v) => !v)}
                  className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {showPasswords ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <input
                type={showPasswords ? 'text' : 'password'}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none"
              />
              <input
                type={showPasswords ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min 8 chars)"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none"
              />
              <input
                type={showPasswords ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="w-full px-3.5 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none"
              />
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold cursor-pointer"
              >
                Update Password
              </button>
            </form>
          </div>

          <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <Monitor className="w-4 h-4 text-[#38BDF8]" /> Active Sessions ({sessions.length})
              </h3>
              {sessions.length > 1 && (
                <button
                  type="button"
                  onClick={handleRevokeAllOthers}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 text-xs font-semibold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" /> Logout All Other Devices
                </button>
              )}
            </div>
            <div className="space-y-2">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-[var(--text-primary)]">
                      {s.device || 'Web Session'} {s.browser ? `· ${s.browser}` : ''}
                      {s.isCurrent && (
                        <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 text-[10px]">
                          Current
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      {s.createdAt && !Number.isNaN(Date.parse(s.createdAt))
                        ? `Started ${new Date(s.createdAt).toLocaleString()}`
                        : 'Active current session'}
                    </div>
                  </div>
                  {!s.isCurrent && (
                    <button
                      type="button"
                      onClick={() => handleRevokeSession(s.id)}
                      className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[11px] text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 5: CONNECTED ACCOUNTS */}
      {section === 'connected' && (
        <div className="p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4 animate-auth-card">
          <h2 className="text-base font-bold text-[var(--text-primary)]">Connected Accounts</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
                  <Code2 className="w-4 h-4" /> GitHub
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    connected?.github.connected
                      ? 'bg-emerald-500/10 text-emerald-500'
                      : 'bg-[var(--bg-card)] text-[var(--text-muted)]'
                  }`}
                >
                  {connected?.github.connected ? 'Connected' : 'Not Connected'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                {connected?.github.username
                  ? `Linked as @${connected.github.username}`
                  : 'Connect GitHub in the GitHub Intelligence tab for PR & repo analysis.'}
              </p>
              <Link href="/github" className="inline-flex items-center gap-1 text-[11px] text-[#38BDF8] font-semibold">
                Manage GitHub <ExternalLink className="w-3 h-3" />
              </Link>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--text-primary)]">Google OAuth</span>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[var(--bg-card)] text-[var(--text-muted)]">
                  {connected?.google.connected ? 'Connected' : 'Available'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)]">
                Sign in seamlessly with Google from the authentication portal.
              </p>
            </div>

            <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-[var(--text-primary)]">Email &amp; Password</span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                    connected?.emailPassword.connected
                      ? 'bg-emerald-500/10 text-emerald-500'
                      : 'bg-[var(--bg-card)] text-[var(--text-muted)]'
                  }`}
                >
                  {connected?.emailPassword.connected ? 'Active' : 'Not Set'}
                </span>
              </div>
              <p className="text-[11px] text-[var(--text-muted)] truncate">{user.email}</p>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 6: LIVE APPLICATION ACTIVITY */}
      {section === 'activity' && (
        <div className="space-y-4 animate-auth-card">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              {
                title: 'GitHub Repositories',
                icon: FolderGit2,
                items: (comprehensive?.repositories || []).map((r) => `${r.fullName} (${r.language || 'Code'})`),
                empty: 'No connected repositories indexed yet.',
              },
              {
                title: 'Docs & RAG Uploads',
                icon: BookOpen,
                items: (comprehensive?.documents || []).map((d) => `${d.title} · ${d.status}`),
                empty: 'No documentation files uploaded yet.',
              },
              {
                title: 'AI Chat History',
                icon: MessageSquare,
                items: (comprehensive?.conversations || []).map((c) => c.title),
                empty: 'No saved conversations yet.',
              },
              {
                title: 'Assessments & Scores',
                icon: Award,
                items: (comprehensive?.assessments || []).map(
                  (a) =>
                    `${a.assessment?.title || 'Assessment'} · ${
                      a.result ? `${Math.round(a.result.overallScore)}%` : a.status
                    }`
                ),
                empty: 'No assessment attempts recorded yet.',
              },
              {
                title: 'Mock Interviews',
                icon: Briefcase,
                items: (comprehensive?.mockInterviews || []).map(
                  (m) => `${m.role} (${m.interviewType}) · ${m.status}`
                ),
                empty: 'No mock interviews started yet.',
              },
              {
                title: 'Resume Analyses',
                icon: FileText,
                items: (comprehensive?.resumeAnalyses || []).map(
                  (r) => `${r.fileName} · Score ${r.overallScore ?? '—'}%`
                ),
                empty: 'No resumes analyzed yet.',
              },
            ].map((mod) => {
              const Icon = mod.icon;
              return (
                <div
                  key={mod.title}
                  className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2.5"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold text-[var(--text-primary)] flex items-center gap-2">
                      <Icon className="w-4 h-4 text-[#38BDF8]" />
                      {mod.title}
                    </h3>
                    <span className="text-[11px] font-mono text-[var(--text-muted)]">{mod.items.length}</span>
                  </div>
                  {mod.items.length === 0 ? (
                    <p className="text-[11px] text-[var(--text-muted)]">{mod.empty}</p>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
                      {mod.items.map((txt, idx) => (
                        <li key={idx} className="truncate">
                          • {txt}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>

          <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] flex items-center justify-between text-xs">
            <span className="text-[var(--text-muted)] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#38BDF8]" />
              Workspace Usage Summary
            </span>
            <span className="font-semibold text-[var(--text-primary)]">
              {comprehensive?.usage.totalRequests ?? 0} total actions ·{' '}
              {(comprehensive?.usage.totalTokens ?? 0).toLocaleString()} tokens logged
            </span>
          </div>
        </div>
      )}

      {/* SECTION 7: PREFERENCES */}
      {section === 'preferences' && (
        <div className="p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5 animate-auth-card">
          <h2 className="text-base font-bold text-[var(--text-primary)]">Workspace &amp; AI Preferences</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div className="space-y-1.5">
              <label className="font-semibold text-[var(--text-primary)]">Theme Mode</label>
              <select
                value={prefs.theme}
                onChange={(e) =>
                  handleSavePreferences({ ...prefs, theme: e.target.value as ProfilePreferences['theme'] })
                }
                className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              >
                <option value="system">System</option>
                <option value="dark">Dark</option>
                <option value="light">Light</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-[var(--text-primary)]">Default Workspace View</label>
              <select
                value={prefs.defaultWorkspaceTab}
                onChange={(e) =>
                  handleSavePreferences({
                    ...prefs,
                    defaultWorkspaceTab: e.target.value as ProfilePreferences['defaultWorkspaceTab'],
                  })
                }
                className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              >
                <option value="chat">AI Chat</option>
                <option value="goals">Goal Roadmap</option>
                <option value="agents">Multi-Agent</option>
                <option value="mock-interview">AI Mock Interview</option>
                <option value="resume-analyzer">AI Resume Analyzer</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-[var(--text-primary)]">Preferred Language</label>
              <select
                value={prefs.preferredLanguage}
                onChange={(e) => handleSavePreferences({ ...prefs, preferredLanguage: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              >
                {['TypeScript', 'JavaScript', 'Python', 'Java', 'Go', 'C++'].map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-[var(--text-primary)]">AI Response Style</label>
              <select
                value={prefs.aiTone}
                onChange={(e) =>
                  handleSavePreferences({ ...prefs, aiTone: e.target.value as ProfilePreferences['aiTone'] })
                }
                className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              >
                <option value="concise">Concise</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-[var(--text-primary)]">Profile Visibility</label>
              <select
                value={prefs.profileVisibility}
                onChange={(e) =>
                  handleSavePreferences({
                    ...prefs,
                    profileVisibility: e.target.value as ProfilePreferences['profileVisibility'],
                  })
                }
                className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              >
                <option value="private">Private</option>
                <option value="workspace">Workspace Members</option>
                <option value="public">Public Developer Profile</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="font-semibold text-[var(--text-primary)]">Interface Density</label>
              <select
                value={prefs.density}
                onChange={(e) =>
                  handleSavePreferences({ ...prefs, density: e.target.value as ProfilePreferences['density'] })
                }
                className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-[var(--text-primary)]"
              >
                <option value="comfortable">Comfortable</option>
                <option value="compact">Compact</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--border-default)] text-xs">
            {[
              { key: 'emailNotifications' as const, label: 'Email Notifications' },
              { key: 'securityAlerts' as const, label: 'Security Alerts' },
              { key: 'reducedMotion' as const, label: 'Reduced Motion' },
            ].map((toggle) => (
              <label
                key={toggle.key}
                className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] cursor-pointer"
              >
                <span className="font-medium text-[var(--text-primary)]">{toggle.label}</span>
                <input
                  type="checkbox"
                  checked={prefs[toggle.key]}
                  onChange={(e) => handleSavePreferences({ ...prefs, [toggle.key]: e.target.checked })}
                  className="accent-[#2563EB] w-4 h-4"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {/* SECTION 8: DANGER ZONE */}
      {section === 'danger' && (
        <form
          onSubmit={handleDeleteAccount}
          className="p-5 sm:p-6 rounded-2xl bg-rose-500/5 border border-rose-500/30 space-y-4 animate-auth-card"
        >
          <div className="flex items-center gap-2.5 text-rose-500">
            <AlertTriangle className="w-5 h-5" />
            <h2 className="text-base font-bold">Danger Zone — Permanent Account Deletion</h2>
          </div>
          <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
            Deleting your account permanently removes your profile, uploaded avatars, conversations, mock interviews,
            resume analyses, and revokes all active sessions. This action cannot be undone.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-[var(--text-primary)]">
                Type <code>DELETE</code> to confirm
              </label>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-rose-500/30 text-xs text-[var(--text-primary)] outline-none"
              />
            </div>
            {user.hasPassword && (
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-primary)]">Current Password</label>
                <input
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Enter current password"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-rose-500/30 text-xs text-[var(--text-primary)] outline-none"
                />
              </div>
            )}
          </div>
          <button
            type="submit"
            disabled={deleting || deleteConfirmText !== 'DELETE'}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
          >
            {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            <span>Permanently Delete Account</span>
          </button>
        </form>
      )}
    </div>
  );
}
