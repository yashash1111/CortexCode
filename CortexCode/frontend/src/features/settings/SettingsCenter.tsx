'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { GitHubLogo } from '@/components/GitHubLogo';
import {
  User,
  Palette,
  Sparkles,
  Shield,
  Bell,
  HardDrive,
  CreditCard,
  Plug,
  Accessibility,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  LogOut,
  Download,
  ExternalLink,
  BadgeCheck,
  Clock,
  Smartphone,
  Monitor,
  Sun,
  Moon,
} from 'lucide-react';
import { apiClient } from '@/lib/apiClient';
import { getRealtimeSocket, type RealtimeAdminEvent } from '@/lib/socketClient';
import { useTheme, type AccentColor, type DensityMode, type ThemeMode } from '@/providers/ThemeProvider';
import { useToast } from '@/providers/ToastProvider';
import { requestFcmPushToken, signInWithGitHubFirebase } from '@/lib/firebase';
import {
  changeAccountPassword,
  deleteUserAccount,
  deleteUserFile,
  fetchConnectedAccounts,
  fetchProfile,
  fetchProfileSessions,
  fetchSecurityEvents,
  fetchStorageSummary,
  getLocalBaseUser,
  revokeAllOtherSessions,
  revokeSingleSession,
  saveProfilePreferences,
  updateProfileDetails,
} from '@/features/profile/profile.api';
import type {
  ConnectedAccountsData,
  ProfilePreferences,
  ProfileSessionItem,
  ProfileUser,
  StorageSummaryData,
} from '@/features/profile/profile.types';

type SettingsSectionId =
  | 'account'
  | 'appearance'
  | 'ai'
  | 'security'
  | 'notifications'
  | 'storage'
  | 'billing'
  | 'integrations'
  | 'accessibility';

const NAV_SECTIONS: Array<{ id: SettingsSectionId; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'account', label: 'Account', icon: User },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'ai', label: 'AI Preferences', icon: Sparkles },
  { id: 'security', label: 'Privacy & Security', icon: Shield },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'storage', label: 'Files & Storage', icon: HardDrive },
  { id: 'billing', label: 'Subscription & Billing', icon: CreditCard },
  { id: 'integrations', label: 'Integrations', icon: Plug },
  { id: 'accessibility', label: 'Accessibility', icon: Accessibility },
];

function formatBytes(bytes: number) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function SettingsCenter() {
  const { theme: activeTheme, setTheme, setAccentColor, setDensity, setReducedMotion, applyPreferences } = useTheme();
  const toast = useToast();
  const [section, setSection] = useState<SettingsSectionId>('account');
  const [githubConnecting, setGithubConnecting] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [user, setUser] = useState<ProfileUser | null>(null);
  const [prefs, setPrefs] = useState<ProfilePreferences | null>(null);
  const [sessions, setSessions] = useState<ProfileSessionItem[]>([]);
interface SettingsSecurityEvent {
  id: string;
  type: string;
  ipAddress?: string | null;
  device?: string | null;
  browser?: string | null;
  operatingSystem?: string | null;
  location?: string | null;
  success: boolean;
  timestamp: string;
}

interface SettingsBillingData {
  entitlement?: {
    planName?: string;
    planCode?: string | null;
    tier?: string;
    status?: string;
    isPro?: boolean;
    activeUntil?: string | null;
  };
  subscription?: {
    status?: string | null;
    currentPeriodEnd?: string | null;
  } | null;
  payments?: Array<{
    id: string;
    amount: number;
    status: string;
    createdAt: string;
  }>;
}

function getSettingsErr(err: unknown, fallback: string): string {
  const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
  return apiErr?.response?.data?.error?.message || apiErr?.message || fallback;
}

  const [secEvents, setSecEvents] = useState<SettingsSecurityEvent[]>([]);
  const [connected, setConnected] = useState<ConnectedAccountsData | null>(null);
  const [storage, setStorage] = useState<StorageSummaryData | null>(null);
  const [billing, setBilling] = useState<SettingsBillingData | null>(null);
  const [notifPrefs, setNotifPrefs] = useState<Record<string, boolean> | null>(null);

  // Account form state
  const [name, setName] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');

  // Password form state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');

  const activeThemeRef = useRef(activeTheme);
  useEffect(() => {
    activeThemeRef.current = activeTheme;
  }, [activeTheme]);

  const loadedSectionsRef = useRef<Set<string>>(new Set());

  const loadSectionData = useCallback(async (targetSection: SettingsSectionId, force = false) => {
    if (!force && loadedSectionsRef.current.has(targetSection)) return;
    loadedSectionsRef.current.add(targetSection);
    try {
      if (targetSection === 'security') {
        const [sessRes, secRes] = await Promise.all([
          fetchProfileSessions().catch(() => []),
          fetchSecurityEvents().catch(() => []),
        ]);
        setSessions(sessRes);
        setSecEvents(secRes);
      } else if (targetSection === 'integrations') {
        const connRes = await fetchConnectedAccounts().catch(() => null);
        setConnected(connRes);
      } else if (targetSection === 'storage') {
        const storageRes = await fetchStorageSummary().catch(() => null);
        setStorage(storageRes);
      } else if (targetSection === 'billing') {
        const billingRes = await apiClient.get('/api/billing/status').then((r) => r.data?.data).catch(() => null);
        setBilling(billingRes);
      } else if (targetSection === 'notifications') {
        const notifRes = await apiClient.get('/api/notifications/preferences').then((r) => r.data?.data).catch(() => null);
        setNotifPrefs(notifRes);
      }
    } catch {
      loadedSectionsRef.current.delete(targetSection);
    }
  }, []);

  const loadAll = useCallback(async () => {
    const cached = getLocalBaseUser();
    if (cached?.email && cached.id !== 'local-user') {
      setUser(cached);
      setPrefs({
        ...cached.preferences,
        theme: activeThemeRef.current || cached.preferences.theme,
      });
      setName(cached.name || '');
      setUsername(cached.username || '');
      setPhone(cached.phone || '');
      setLocation(cached.location || '');
      setLoading(false);
    } else {
      setLoading(true);
    }
    try {
      const profileRes = await fetchProfile();
      const loadedUser = profileRes.user;
      setUser(loadedUser);
      setPrefs({
        ...loadedUser.preferences,
        theme: activeThemeRef.current || loadedUser.preferences.theme,
      });
      setName(loadedUser.name || '');
      setUsername(loadedUser.username || '');
      setPhone(loadedUser.phone || '');
      setLocation(loadedUser.location || '');

      // Do not overwrite the user's active theme on mount; only sync non-theme display preferences
      applyPreferences({
        accentColor: loadedUser.preferences.accentColor,
        density: loadedUser.preferences.density,
        reducedMotion: loadedUser.preferences.reducedMotion,
      });
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: getSettingsErr(err, 'Failed to load settings.') });
    } finally {
      setLoading(false);
    }
  }, [applyPreferences]);

  // Keep Appearance radio state in sync if the user switches theme from the top navbar
  useEffect(() => {
    queueMicrotask(() => {
      setPrefs((prev) => (prev ? { ...prev, theme: activeTheme } : prev));
    });
  }, [activeTheme]);

  useEffect(() => {
    queueMicrotask(() => {
      if (typeof window !== 'undefined') {
        const hash = window.location.hash.replace('#', '') as SettingsSectionId;
        if (NAV_SECTIONS.some((s) => s.id === hash)) {
          setSection(hash);
          void loadSectionData(hash);
        }
      }
      void loadAll();
    });
  }, [loadAll, loadSectionData]);

  useEffect(() => {
    queueMicrotask(() => {
      void loadSectionData(section);
    });
  }, [section, loadSectionData]);

  useEffect(() => {
    const socket = getRealtimeSocket();
    if (!socket) return;
    const onRealtime = (evt: RealtimeAdminEvent) => {
      const ghFlag = evt?.data?.githubConnected;
      if (typeof ghFlag === 'boolean') {
        setConnected((prev) =>
          prev
            ? {
                ...prev,
                github: {
                  connected: ghFlag,
                  username: ghFlag ? String(evt.data?.username || prev.github?.username || '') : undefined,
                },
              }
            : prev
        );
      }
    };
    socket.on('realtime:event', onRealtime);
    return () => {
      socket.off('realtime:event', onRealtime);
    };
  }, []);

  const savePreferencePatch = async (patch: Partial<ProfilePreferences>, successText = 'Preferences saved.') => {
    setSaving(true);
    setStatusMsg(null);
    try {
      const updated = await saveProfilePreferences(patch);
      setUser(updated);
      setPrefs(updated.preferences);
      if (patch.theme) setTheme(patch.theme as ThemeMode);
      if (patch.accentColor) setAccentColor(patch.accentColor as AccentColor);
      if (patch.density) setDensity(patch.density as DensityMode);
      if (typeof patch.reducedMotion === 'boolean') setReducedMotion(patch.reducedMotion);
      if (patch.fontSize && typeof document !== 'undefined') {
        document.documentElement.setAttribute('data-font-size', patch.fontSize);
      }
      setStatusMsg({ type: 'success', text: successText });
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: getSettingsErr(err, 'Failed to save preferences.') });
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const updated = await updateProfileDetails({
        name: name.trim(),
        username: username.trim() || null,
        phone: phone.trim() || null,
        location: location.trim() || null,
      });
      setUser(updated);
      setStatusMsg({ type: 'success', text: 'Account details updated.' });
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: getSettingsErr(err, 'Update failed.') });
    } finally {
      setSaving(false);
    }
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      await changeAccountPassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setStatusMsg({ type: 'success', text: 'Password updated. Active sessions have been refreshed.' });
    } catch (err: unknown) {
      setStatusMsg({
        type: 'error',
        text: getSettingsErr(err, 'Failed to update password.'),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleNotifPref = async (key: string) => {
    if (!notifPrefs) return;
    const nextVal = !notifPrefs[key];
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await apiClient.put('/api/notifications/preferences', { [key]: nextVal });
      if (res.data?.success) setNotifPrefs(res.data.data);

      if (key === 'pushNotifications' && nextVal) {
        const token = await requestFcmPushToken();
        if (token) {
          await apiClient.post('/api/notifications/fcm-token', {
            token,
            platform: 'web',
            deviceLabel: typeof navigator !== 'undefined' ? navigator.userAgent.slice(0, 80) : 'Web Browser',
          });
          setStatusMsg({ type: 'success', text: 'Browser push notifications enabled for this device.' });
          return;
        }
      }
      setStatusMsg({ type: 'success', text: 'Notification preference updated.' });
    } catch (err: unknown) {
      setStatusMsg({ type: 'error', text: getSettingsErr(err, 'Failed to update preference.') });
    } finally {
      setSaving(false);
    }
  };

  if (loading || !user || !prefs) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-pulse">
        <div className="lg:col-span-3 h-96 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
        <div className="lg:col-span-9 h-96 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]" />
      </div>
    );
  }

  const storagePct = storage
    ? Math.min(100, Math.round((storage.usedBytes / Math.max(1, storage.maxStorageBytes)) * 100))
    : 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Left Navigation */}
      <aside className="lg:col-span-3 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-2.5 lg:sticky lg:top-20 space-y-1">
        <div className="px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
          Settings Center
        </div>
        {NAV_SECTIONS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setStatusMsg(null);
                if (typeof window !== 'undefined') window.history.replaceState(null, '', `#${item.id}`);
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-medium transition-all cursor-pointer ${
                active
                  ? 'bg-[#2563EB] text-white shadow-sm'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </aside>

      {/* Main Content */}
      <div className="lg:col-span-9 space-y-5">
        {statusMsg && (
          <div
            className={`px-4 py-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
              statusMsg.type === 'success'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-500'
            }`}
          >
            <span className="flex items-center gap-2">
              {statusMsg.type === 'success' ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
              {statusMsg.text}
            </span>
            <button type="button" onClick={() => setStatusMsg(null)} className="text-[11px] underline cursor-pointer">
              Dismiss
            </button>
          </div>
        )}

        {/* 1. ACCOUNT */}
        {section === 'account' && (
          <div className="space-y-5">
            <form onSubmit={handleSaveAccount} className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
              <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
                <div>
                  <h2 className="text-base font-bold text-[var(--text-primary)]">Account Information</h2>
                  <p className="text-xs text-[var(--text-muted)]">Manage your identity and contact details.</p>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border ${
                    user.emailVerified
                      ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                      : 'bg-amber-500/10 text-amber-500 border-amber-500/25'
                  }`}
                >
                  {user.emailVerified ? <BadgeCheck className="w-3.5 h-3.5" /> : <Clock className="w-3.5 h-3.5" />}
                  {user.emailVerified ? 'Verified Account' : 'Unverified Email'}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="space-y-1">
                  <label className="font-semibold text-[var(--text-secondary)]">Full Name</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-[var(--text-secondary)]">Username</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="username"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-[var(--text-secondary)]">Email Address</label>
                  <input
                    type="email"
                    disabled
                    value={user.email}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-default)] text-[var(--text-muted)]"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-semibold text-[var(--text-secondary)]">Phone Number</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+91 ..."
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <label className="font-semibold text-[var(--text-secondary)]">Location</label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="City, Country"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-primary)]"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Account Changes'}
                </button>
              </div>
            </form>

            {user.hasPassword && (
              <form onSubmit={handlePasswordChange} className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Change Password</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <input
                    type="password"
                    required
                    placeholder="Current password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                  />
                  <input
                    type="password"
                    required
                    minLength={6}
                    placeholder="New password (min 6 chars)"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="px-3.5 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] hover:border-[#2563EB] text-xs font-semibold cursor-pointer"
                >
                  Update Password
                </button>
              </form>
            )}

            <div className="p-6 rounded-2xl bg-rose-500/5 border border-rose-500/25 flex items-center justify-between gap-4 flex-wrap">
              <div>
                <h3 className="text-sm font-bold text-rose-500">Danger Zone · Delete Account</h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Permanently delete your CortexCode account and all associated data.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(true)}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer"
              >
                Delete Account
              </button>
            </div>
          </div>
        )}

        {/* 2. APPEARANCE */}
        {section === 'appearance' && (
          <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-6">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">Appearance &amp; Theme</h2>
              <p className="text-xs text-[var(--text-muted)]">Changes apply instantly and persist across devices.</p>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--text-secondary)]">Theme Mode</div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  { id: 'light' as ThemeMode, label: 'Light', icon: Sun },
                  { id: 'dark' as ThemeMode, label: 'Dark', icon: Moon },
                  { id: 'system' as ThemeMode, label: 'System', icon: Monitor },
                ].map(({ id, label, icon: Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => void savePreferencePatch({ theme: id }, `Theme set to ${label}.`)}
                    className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-all ${
                      prefs.theme === id
                        ? 'bg-[#2563EB]/10 border-[#2563EB] text-[#2563EB]'
                        : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-secondary)]'
                    }`}
                  >
                    <Icon className="w-4 h-4" /> {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold text-[var(--text-secondary)]">Accent Color</div>
              <div className="flex flex-wrap gap-2.5">
                {(['blue', 'purple', 'emerald', 'rose', 'amber'] as AccentColor[]).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => void savePreferencePatch({ accentColor: c }, `Accent color set to ${c}.`)}
                    className={`px-3.5 py-2 rounded-xl border text-xs font-semibold capitalize cursor-pointer ${
                      prefs.accentColor === c
                        ? 'border-[#2563EB] bg-[#2563EB]/10 text-[#2563EB]'
                        : 'border-[var(--border-default)] bg-[var(--bg-secondary)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">Font Size</label>
                <select
                  value={prefs.fontSize || 'md'}
                  onChange={(e) => void savePreferencePatch({ fontSize: e.target.value as 'sm' | 'md' | 'lg' })}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
                >
                  <option value="sm">Small (Compact)</option>
                  <option value="md">Medium (Default)</option>
                  <option value="lg">Large (Readable)</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[var(--text-secondary)]">Interface Density</label>
                <select
                  value={prefs.density}
                  onChange={(e) => void savePreferencePatch({ density: e.target.value as DensityMode })}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
                >
                  <option value="comfortable">Comfortable</option>
                  <option value="compact">Compact</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* 3. AI PREFERENCES */}
        {section === 'ai' && (
          <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">AI Preferences</h2>
              <p className="text-xs text-[var(--text-muted)]">Configure default models, modes, and generation behavior.</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Default AI Model</label>
                <select
                  value={prefs.aiModelPreference}
                  onChange={(e) => void savePreferencePatch({ aiModelPreference: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                >
                  <option value="gemini-3.5-flash-lite">Gemini 3.5 Flash Lite</option>
                  <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
                  <option value="gemini-2.5-pro">Gemini 2.5 Pro</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Default Workspace Mode</label>
                <select
                  value={prefs.defaultWorkspaceTab}
                  onChange={(e) =>
                    void savePreferencePatch({ defaultWorkspaceTab: e.target.value as ProfilePreferences['defaultWorkspaceTab'] })
                  }
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                >
                  <option value="chat">AI Chat</option>
                  <option value="goals">Goal Roadmap</option>
                  <option value="agents">Multi-Agent</option>
                  <option value="security">Security Audit</option>
                  <option value="mock-interview">Mock Interview</option>
                  <option value="resume-analyzer">Resume Analyzer</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Response Style</label>
                <select
                  value={prefs.aiTone}
                  onChange={(e) => void savePreferencePatch({ aiTone: e.target.value as ProfilePreferences['aiTone'] })}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                >
                  <option value="concise">Concise</option>
                  <option value="balanced">Balanced</option>
                  <option value="detailed">Detailed</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Preferred Coding Language</label>
                <input
                  type="text"
                  value={prefs.preferredLanguage}
                  onChange={(e) => setPrefs({ ...prefs, preferredLanguage: e.target.value })}
                  onBlur={() => void savePreferencePatch({ preferredLanguage: prefs.preferredLanguage })}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                />
              </div>
            </div>

            <div className="space-y-2.5 pt-2">
              {[
                { key: 'aiStreamResponses' as const, label: 'Stream AI responses token-by-token' },
                { key: 'aiCodeComments' as const, label: 'Include inline explanations in generated code' },
              ].map((opt) => (
                <div key={opt.key} className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs">
                  <span className="font-medium text-[var(--text-primary)]">{opt.label}</span>
                  <button
                    type="button"
                    onClick={() => void savePreferencePatch({ [opt.key]: !prefs[opt.key] })}
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                      prefs[opt.key] ? 'bg-[#2563EB]' : 'bg-zinc-500/40'
                    }`}
                  >
                    <span className={`block w-4 h-4 rounded-full bg-white transition-transform ${prefs[opt.key] ? 'translate-x-4' : ''}`} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 4. PRIVACY & SECURITY */}
        {section === 'security' && (
          <div className="space-y-5">
            <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
              <h2 className="text-base font-bold text-[var(--text-primary)]">Privacy &amp; Visibility</h2>
              <div className="grid grid-cols-3 gap-3 text-xs">
                {(['private', 'workspace', 'public'] as const).map((vis) => (
                  <button
                    key={vis}
                    type="button"
                    onClick={() => void savePreferencePatch({ profileVisibility: vis }, `Profile visibility set to ${vis}.`)}
                    className={`p-3 rounded-xl border font-semibold capitalize cursor-pointer ${
                      prefs.profileVisibility === vis
                        ? 'bg-[#2563EB]/10 border-[#2563EB] text-[#2563EB]'
                        : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-secondary)]'
                    }`}
                  >
                    {vis}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Active Sessions ({sessions.length})</h3>
                <button
                  type="button"
                  onClick={async () => {
                    await revokeAllOtherSessions();
                    setSessions(await fetchProfileSessions().catch(() => []));
                    setStatusMsg({ type: 'success', text: 'All sessions revoked.' });
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-500/10 text-rose-500 text-xs font-semibold cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" /> Sign Out All Devices
                </button>
              </div>
              <div className="space-y-2 text-xs">
                {sessions.length === 0 ? (
                  <p className="text-[var(--text-muted)]">No active refresh sessions.</p>
                ) : (
                  sessions.map((s) => (
                    <div key={s.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">
                          {s.device || 'Web Session'} {s.isCurrent ? '(Current)' : ''}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          Created {new Date(s.createdAt).toLocaleString()}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          await revokeSingleSession(s.id);
                          setSessions((prev) => prev.filter((x) => x.id !== s.id));
                        }}
                        className="px-2.5 py-1 rounded-lg border border-[var(--border-default)] text-[11px] hover:text-rose-500 cursor-pointer"
                      >
                        Revoke
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
              <h3 className="text-sm font-bold text-[var(--text-primary)]">Recent Login &amp; Security History</h3>
              {secEvents.length === 0 ? (
                <p className="text-xs text-[var(--text-muted)]">No security events recorded.</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {secEvents.slice(0, 10).map((ev) => (
                    <div key={ev.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] flex items-center justify-between gap-2">
                      <div>
                        <div className="font-semibold text-[var(--text-primary)]">{ev.type.replace(/_/g, ' ')}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">
                          {ev.browser || 'Browser'} · {ev.ipAddress || 'IP unavailable'}
                        </div>
                      </div>
                      <span className="text-[11px] text-[var(--text-muted)]">{new Date(ev.timestamp).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 5. NOTIFICATIONS */}
        {section === 'notifications' && (
          <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">Notification Preferences</h2>
              <p className="text-xs text-[var(--text-muted)]">Control email, browser push (FCM), and in-app delivery channels.</p>
            </div>
            {!notifPrefs ? (
              <p className="text-xs text-[var(--text-muted)]">Unable to load notification preferences.</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {[
                  { key: 'emailNotifications', label: 'Transactional Emails (Resend)' },
                  { key: 'pushNotifications', label: 'Browser Push Notifications (Firebase FCM)' },
                  { key: 'inAppNotifications', label: 'In-App Notification Bell Inbox' },
                  { key: 'securityAlerts', label: 'Login & Password Security Alerts' },
                  { key: 'billingAlerts', label: 'Subscription, Invoices & Payment Alerts' },
                  { key: 'aiTaskAlerts', label: 'AI, Resume & Mock Interview Completion Alerts' },
                ].map((item) => (
                  <div key={item.key} className="flex items-center justify-between p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                    <span className="font-medium text-[var(--text-primary)]">{item.label}</span>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleToggleNotifPref(item.key)}
                      className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                        notifPrefs[item.key] ? 'bg-[#2563EB]' : 'bg-zinc-500/40'
                      }`}
                    >
                      <span className={`block w-4 h-4 rounded-full bg-white transition-transform ${notifPrefs[item.key] ? 'translate-x-4' : ''}`} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 6. FILES & STORAGE */}
        {section === 'storage' && (
          <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5">
            <div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">Files &amp; Storage</h2>
              <p className="text-xs text-[var(--text-muted)]">Manage uploaded workspace documents and storage quota.</p>
            </div>

            {storage && (
              <>
                <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {formatBytes(storage.usedBytes)} of {formatBytes(storage.maxStorageBytes)} used
                    </span>
                    <span className="text-[var(--text-muted)]">Max file size: {formatBytes(storage.maxFileSizeBytes)}</span>
                  </div>
                  <div className="h-2 rounded-full bg-[var(--bg-card)] overflow-hidden">
                    <div className="h-full bg-[#2563EB] transition-all" style={{ width: `${storagePct}%` }} />
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Supported formats: {storage.supportedTypes.join(', ')}
                  </div>
                </div>

                <div className="space-y-2 text-xs">
                  {storage.files.length === 0 ? (
                    <p className="text-[var(--text-muted)] py-4 text-center">No uploaded documents yet.</p>
                  ) : (
                    storage.files.map((f) => (
                      <div key={f.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-[var(--text-primary)] truncate">{f.fileName}</div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            {formatBytes(f.size)} · {f.status} · {new Date(f.createdAt).toLocaleDateString()}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await deleteUserFile(f.id);
                            setStorage(await fetchStorageSummary().catch(() => null));
                            setStatusMsg({ type: 'success', text: 'File removed.' });
                          }}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          title="Delete file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* 7. SUBSCRIPTION & BILLING */}
        {section === 'billing' && (
          <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5">
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-base font-bold text-[var(--text-primary)]">Subscription &amp; Billing</h2>
                <p className="text-xs text-[var(--text-muted)]">Current plan, verified payments, and downloadable invoices.</p>
              </div>
              <Link
                href="/billing"
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-bold"
              >
                Manage Plan <ExternalLink className="w-3.5 h-3.5" />
              </Link>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                <div className="text-[var(--text-muted)]">Current Tier</div>
                <div className="text-base font-bold text-[var(--text-primary)] mt-0.5 capitalize">
                  {billing?.entitlement?.isPro ? billing?.entitlement?.planCode?.replace('_', ' ') : 'Free'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                <div className="text-[var(--text-muted)]">Status</div>
                <div className="text-base font-bold text-[var(--text-primary)] mt-0.5 capitalize">
                  {billing?.subscription?.status || 'Active (Free)'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                <div className="text-[var(--text-muted)]">Renewal / Expiry</div>
                <div className="text-sm font-semibold text-[var(--text-primary)] mt-1">
                  {billing?.entitlement?.activeUntil
                    ? new Date(billing.entitlement.activeUntil).toLocaleDateString()
                    : 'N/A'}
                </div>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <h3 className="font-bold text-[var(--text-primary)]">Payment History</h3>
              {!billing?.payments || billing.payments.length === 0 ? (
                <p className="text-[var(--text-muted)]">No payments recorded.</p>
              ) : (
                billing.payments.map((p) => (
                  <div key={p.id} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[var(--text-primary)]">
                        ₹{(p.amount / 100).toFixed(2)} · {p.status}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">
                        {new Date(p.createdAt).toLocaleString()}
                      </div>
                    </div>
                    {p.status === 'captured' && (
                      <a
                        href={`/api/billing/invoices/${p.id}/pdf`}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[11px] font-semibold"
                      >
                        <Download className="w-3 h-3" /> Receipt PDF
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* 8. INTEGRATIONS */}
        {section === 'integrations' && (
          <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
            <h2 className="text-base font-bold text-[var(--text-primary)]">Connected Integrations</h2>
            <div className="space-y-3 text-xs">
              <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-[#24292F] text-white border border-[var(--border-default)] flex items-center justify-center shrink-0">
                    <GitHubLogo className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-bold text-[var(--text-primary)]">GitHub</div>
                    <div className="text-[var(--text-muted)]">
                      {connected?.github?.connected
                        ? `Connected as @${connected.github.username}`
                        : 'Connect GitHub to import and analyze repositories.'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {!connected?.github?.connected && (
                    <button
                      type="button"
                      disabled={githubConnecting}
                      onClick={async () => {
                        setGithubConnecting(true);
                        try {
                          const oauthRes = await signInWithGitHubFirebase({ includeRepoScope: true });
                          if (!oauthRes?.githubAccessToken) {
                            throw new Error('GitHub sign-in was cancelled or did not return a token.');
                          }
                          const tokenRes = await apiClient.post(
                            '/api/github/connect-token',
                            { token: oauthRes.githubAccessToken },
                            { timeout: 20000 }
                          );
                          const acc = tokenRes.data?.data;
                          if (tokenRes.data?.success && acc) {
                            setConnected((prev) => ({
                              ...(prev || {
                                emailPassword: { connected: true, email: null },
                                google: { connected: false, email: null },
                                github: { connected: false, username: null, avatarUrl: null, connectedAt: null },
                              }),
                              github: {
                                connected: true,
                                username: acc.username,
                                avatarUrl: acc.avatarUrl || null,
                                connectedAt: acc.updatedAt || new Date().toISOString(),
                              },
                            }));
                            toast.showSuccess('GitHub Connected', `Connected as @${acc.username}. AI Chat can now access your repositories.`);
                          }
                        } catch (err: unknown) {
                          const msg = getSettingsErr(err, 'Could not connect GitHub. Try Manage to use a Personal Access Token.');
                          toast.showError('GitHub Connection Failed', msg);
                        } finally {
                          setGithubConnecting(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#24292F] hover:bg-[#1b1f23] text-white font-semibold cursor-pointer disabled:opacity-60 transition"
                    >
                      {githubConnecting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <GitHubLogo className="w-3.5 h-3.5" />
                      )}
                      {githubConnecting ? 'Connecting...' : 'Connect GitHub'}
                    </button>
                  )}
                  <Link
                    href="/settings/github"
                    className="px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] font-semibold hover:bg-[var(--bg-hover)] transition"
                  >
                    {connected?.github?.connected ? 'Manage' : 'Options'}
                  </Link>
                </div>
              </div>

              <div className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-[var(--text-primary)]">Browser Web Push (Firebase FCM)</div>
                  <div className="text-[var(--text-muted)]">Receive real-time desktop/mobile browser alerts.</div>
                </div>
                <button
                  type="button"
                  onClick={() => setSection('notifications')}
                  className="px-3 py-1.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] font-semibold cursor-pointer"
                >
                  Configure
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 9. ACCESSIBILITY & REGIONAL */}
        {section === 'accessibility' && (
          <div className="p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5">
            <h2 className="text-base font-bold text-[var(--text-primary)]">Accessibility &amp; Regional Preferences</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Interface Language</label>
                <select
                  value={prefs.interfaceLanguage || 'en'}
                  onChange={(e) => void savePreferencePatch({ interfaceLanguage: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                >
                  <option value="en">English (US)</option>
                  <option value="en-IN">English (India)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="font-semibold text-[var(--text-secondary)]">Time Zone</label>
                <select
                  value={prefs.timezone || 'UTC'}
                  onChange={(e) => void savePreferencePatch({ timezone: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]"
                >
                  <option value="UTC">UTC</option>
                  <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                  <option value="America/Los_Angeles">America/Los_Angeles (PST)</option>
                  <option value="America/New_York">America/New_York (EST)</option>
                  <option value="Europe/London">Europe/London (GMT)</option>
                </select>
              </div>
            </div>

            <div className="space-y-2.5 text-xs">
              {[
                { key: 'reducedMotion' as const, label: 'Reduce UI motion and animations' },
                { key: 'highContrast' as const, label: 'High-contrast borders and focus rings' },
                { key: 'keyboardShortcutsEnabled' as const, label: 'Enable global keyboard shortcuts (⌘K)' },
              ].map((opt) => (
                <div key={opt.key} className="flex items-center justify-between p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <span className="font-medium text-[var(--text-primary)]">{opt.label}</span>
                  <button
                    type="button"
                    onClick={() => void savePreferencePatch({ [opt.key]: !prefs[opt.key] })}
                    className={`w-9 h-5 rounded-full p-0.5 transition-colors cursor-pointer ${
                      prefs[opt.key] ? 'bg-[#2563EB]' : 'bg-zinc-500/40'
                    }`}
                  >
                    <span className={`block w-4 h-4 rounded-full bg-white transition-transform ${prefs[opt.key] ? 'translate-x-4' : ''}`} />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Delete Account Confirmation Modal */}
      {confirmDeleteOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-6 space-y-4 shadow-2xl">
            <h3 className="text-sm font-bold text-rose-500">Confirm Permanent Account Deletion</h3>
            <p className="text-xs text-[var(--text-secondary)]">
              This action is irreversible. Enter your password to permanently delete your account.
            </p>
            {user.hasPassword && (
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Enter current password"
                className="w-full px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteOpen(false)}
                className="px-3.5 py-2 rounded-xl border border-[var(--border-default)] text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await deleteUserAccount(deletePassword || undefined);
                    window.location.href = '/login';
                  } catch (err: unknown) {
                    setStatusMsg({ type: 'error', text: getSettingsErr(err, 'Account deletion failed.') });
                    setConfirmDeleteOpen(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                Delete Forever
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
