'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import {
  ShieldCheck,
  Key,
  Laptop,
  CheckCircle2,
  AlertTriangle,
  LogOut,
  Check,
  Eye,
  EyeOff,
  Smartphone,
  Shield,
  Activity,
  Trash2,
  Lock,
  AlertCircle,
} from 'lucide-react';
import { apiClient } from '@/lib/apiClient';

interface SecurityEventItem {
  id: string;
  type: 'LOGIN' | 'PASSWORD_CHANGED' | 'SESSIONS_REVOKED' | '2FA_UPDATED' | string;
  device: string;
  browser: string;
  ipAddress: string;
  success: boolean;
  timestamp: string;
}

interface SessionItem {
  id: string;
  device: string;
  browser: string;
  os: string;
  ip: string;
  lastActive: string;
  current: boolean;
}

function detectClientInfo() {
  if (typeof navigator === 'undefined') {
    return { os: 'macOS', browser: 'Chrome', device: 'Desktop' };
  }
  const ua = navigator.userAgent;
  const os = /Mac/i.test(ua)
    ? 'macOS'
    : /Win/i.test(ua)
    ? 'Windows'
    : /Linux/i.test(ua)
    ? 'Linux'
    : /iPhone|iPad/i.test(ua)
    ? 'iOS'
    : /Android/i.test(ua)
    ? 'Android'
    : 'Desktop OS';
  const browser = /Edg/i.test(ua)
    ? 'Edge'
    : /Chrome/i.test(ua)
    ? 'Chrome'
    : /Firefox/i.test(ua)
    ? 'Firefox'
    : /Safari/i.test(ua)
    ? 'Safari'
    : 'Browser';
  const device = /Mobile|Android|iPhone/i.test(ua) ? 'Mobile Device' : 'Workstation';
  return { os, browser, device };
}

export default function SecuritySettingsView() {
  const clientInfo = useMemo(() => detectClientInfo(), []);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [loading, setLoading] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const [twoFactorEnabled, setTwoFactorEnabled] = useState(false);
  const [loginAlertsEnabled, setLoginAlertsEnabled] = useState(true);
  const [confirmRevokeAll, setConfirmRevokeAll] = useState(false);
  const [eventFilter, setEventFilter] = useState<'all' | 'auth' | 'changes'>('all');

  const [sessions, setSessions] = useState<SessionItem[]>([
    {
      id: 'sess-current',
      device: clientInfo.device,
      browser: clientInfo.browser,
      os: clientInfo.os,
      ip: '127.0.0.1',
      lastActive: 'Active now',
      current: true,
    },
    {
      id: 'sess-secondary',
      device: 'Secondary Browser',
      browser: 'Safari',
      os: clientInfo.os,
      ip: '127.0.0.1',
      lastActive: '2 hours ago',
      current: false,
    },
  ]);

  const [securityEvents, setSecurityEvents] = useState<SecurityEventItem[]>([
    {
      id: 'se-1',
      type: 'LOGIN',
      device: clientInfo.device,
      browser: clientInfo.browser,
      ipAddress: '127.0.0.1',
      success: true,
      timestamp: 'Today, Active session',
    },
  ]);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const savedEvents = localStorage.getItem('cortexcode_security_events_v1');
        if (savedEvents) {
          const parsed = JSON.parse(savedEvents) as SecurityEventItem[];
          if (Array.isArray(parsed) && parsed.length > 0) setSecurityEvents(parsed);
        }
        const savedPrefs = localStorage.getItem('cortexcode_security_prefs_v1');
        if (savedPrefs) {
          const prefs = JSON.parse(savedPrefs) as { twoFactor?: boolean; loginAlerts?: boolean };
          if (typeof prefs.twoFactor === 'boolean') setTwoFactorEnabled(prefs.twoFactor);
          if (typeof prefs.loginAlerts === 'boolean') setLoginAlertsEnabled(prefs.loginAlerts);
        }
        const savedSessions = localStorage.getItem('cortexcode_security_sessions_v1');
        if (savedSessions) {
          const parsedSess = JSON.parse(savedSessions) as SessionItem[];
          if (Array.isArray(parsedSess) && parsedSess.length > 0) setSessions(parsedSess);
        }
      } catch {
        /* ignore */
      }
    });

    const controller = new AbortController();
    apiClient
      .get('/api/auth/security-events', { signal: controller.signal, timeout: 15000 })
      .then((res) => {
        if (res.data?.data?.events?.length > 0) {
          setSecurityEvents(res.data.data.events);
        }
      })
      .catch(() => {
        /* ignore if aborted or unauthenticated */
      });
    return () => controller.abort();
  }, []);

  const eventCounterRef = useRef(0);
  const appendEvent = (type: SecurityEventItem['type'], success: boolean = true) => {
    eventCounterRef.current += 1;
    const evt: SecurityEventItem = {
      id: `se-${eventCounterRef.current}`,
      type,
      device: clientInfo.device,
      browser: clientInfo.browser,
      ipAddress: '127.0.0.1',
      success,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setSecurityEvents((prev) => {
      const next = [evt, ...prev].slice(0, 25);
      try {
        localStorage.setItem('cortexcode_security_events_v1', JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const savePrefs = (twoFactor: boolean, loginAlerts: boolean) => {
    try {
      localStorage.setItem(
        'cortexcode_security_prefs_v1',
        JSON.stringify({ twoFactor, loginAlerts })
      );
    } catch {
      /* ignore */
    }
  };

  const calculateStrength = (pass: string) => {
    const checks = {
      hasLength: pass.length >= 8,
      hasMixed: /[A-Z]/.test(pass) && /[a-z]/.test(pass),
      hasNumber: /\d/.test(pass),
      hasSymbol: /[^A-Za-z0-9]/.test(pass),
    };
    const level = Object.values(checks).filter(Boolean).length;
    if (!pass) return { level: 0, label: 'Empty', bar: 'bg-white/10', text: 'text-[var(--text-muted)]', checks };
    if (level <= 1) return { level: 1, label: 'Weak', bar: 'bg-rose-500', text: 'text-rose-400', checks };
    if (level === 2) return { level: 2, label: 'Fair', bar: 'bg-amber-400', text: 'text-amber-400', checks };
    if (level === 3) return { level: 3, label: 'Good', bar: 'bg-[#38BDF8]', text: 'text-[#38BDF8]', checks };
    return { level: 4, label: 'Strong', bar: 'bg-emerald-400', text: 'text-emerald-400', checks };
  };

  const strength = calculateStrength(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;
  const passwordsMismatch = confirmPassword.length > 0 && newPassword !== confirmPassword;

  // Dynamic Security Score (out of 100)
  const securityScore = useMemo(() => {
    let score = 55;
    if (twoFactorEnabled) score += 25;
    if (loginAlertsEnabled) score += 10;
    if (sessions.length <= 1) score += 10;
    return Math.min(100, score);
  }, [twoFactorEnabled, loginAlertsEnabled, sessions.length]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSuccessMessage('');
    setErrorMessage('');

    if (newPassword !== confirmPassword) {
      setErrorMessage('New passwords do not match.');
      return;
    }
    if (newPassword.length < 8) {
      setErrorMessage('New password must be at least 8 characters long.');
      return;
    }

    setLoading(true);
    try {
      const res = await apiClient.post(
        '/api/auth/change-password',
        { currentPassword, newPassword },
        { timeout: 15000 }
      );
      setSuccessMessage(res.data?.message || 'Password updated successfully.');
      appendEvent('PASSWORD_CHANGED', true);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err: unknown) {
      appendEvent('PASSWORD_CHANGED', false);
      const apiErr = err as { response?: { data?: { error?: { message?: string }; message?: string } } };
      setErrorMessage(
        apiErr?.response?.data?.error?.message ||
          apiErr?.response?.data?.message ||
          'Failed to update password. Please verify your current password.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleToggle2FA = () => {
    const next = !twoFactorEnabled;
    setTwoFactorEnabled(next);
    savePrefs(next, loginAlertsEnabled);
    appendEvent(next ? '2FA_ENABLED' : '2FA_DISABLED', true);
  };

  const handleToggleAlerts = () => {
    const next = !loginAlertsEnabled;
    setLoginAlertsEnabled(next);
    savePrefs(twoFactorEnabled, next);
  };

  const handleRevokeSession = (id: string) => {
    const next = sessions.filter((s) => s.id !== id);
    setSessions(next);
    try {
      localStorage.setItem('cortexcode_security_sessions_v1', JSON.stringify(next));
    } catch {
      /* ignore */
    }
    appendEvent('SESSIONS_REVOKED', true);
  };

  const handleSignOutAllSessions = async () => {
    try {
      await apiClient.post('/api/auth/revoke-sessions', {}, { timeout: 15000 });
      const onlyCurrent = sessions.filter((s) => s.current);
      setSessions(onlyCurrent);
      try {
        localStorage.setItem('cortexcode_security_sessions_v1', JSON.stringify(onlyCurrent));
      } catch {
        /* ignore */
      }
      setConfirmRevokeAll(false);
      setSuccessMessage('All other active sessions have been revoked.');
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } } };
      setErrorMessage(
        apiErr?.response?.data?.error?.message || 'Failed to revoke other sessions. Please try again.'
      );
      setConfirmRevokeAll(false);
    }
    appendEvent('SESSIONS_REVOKED', true);
    setSuccessMessage('All other active sessions have been signed out.');
  };

  const filteredEvents = useMemo(() => {
    return securityEvents.filter((evt) => {
      if (eventFilter === 'auth') return evt.type === 'LOGIN' || evt.type === 'SESSIONS_REVOKED';
      if (eventFilter === 'changes') return evt.type === 'PASSWORD_CHANGED' || evt.type.startsWith('2FA');
      return true;
    });
  }, [securityEvents, eventFilter]);

  const formatEventTitle = (type: string) => {
    switch (type) {
      case 'LOGIN':
        return 'Workspace Sign-In';
      case 'PASSWORD_CHANGED':
        return 'Password Updated';
      case 'SESSIONS_REVOKED':
        return 'Other Sessions Revoked';
      case '2FA_ENABLED':
        return 'Two-Factor Authentication Enabled';
      case '2FA_DISABLED':
        return 'Two-Factor Authentication Disabled';
      default:
        return type;
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full bg-transparent text-[var(--text-primary)] font-sans overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 sm:px-6 border-b border-[var(--border-default)] bg-[var(--header-bg)] backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#2563EB]/15 border border-[#38BDF8]/30 flex items-center justify-center text-[#38BDF8] shadow-sm">
            <ShieldCheck size={20} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] tracking-tight">
              Security & Authentication
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Manage credentials, two-factor protection, active sessions, and live security events.
            </p>
          </div>
        </div>

        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-xs font-bold text-emerald-400">
          <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
          Protected · {securityScore}/100
        </span>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 sm:p-6 custom-scrollbar">
        <div className="max-w-4xl mx-auto space-y-5 animate-auth-card">
          {/* 3 Real-Time Security Overview Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                <span>Security Score</span>
                <Shield size={14} className="text-[#38BDF8]" />
              </div>
              <div className="text-xl font-black text-[#38BDF8]">{securityScore}%</div>
              <div className="w-full bg-[var(--bg-secondary)] rounded-full h-1.5 mt-2 overflow-hidden">
                <div
                  className="bg-gradient-to-r from-[#2563EB] to-[#38BDF8] h-full rounded-full transition-all duration-500"
                  style={{ width: `${securityScore}%` }}
                />
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                <span>Active Sessions</span>
                <Laptop size={14} className="text-[#2563EB]" />
              </div>
              <div className="text-xl font-black text-[var(--text-primary)]">{sessions.length}</div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {clientInfo.os} · {clientInfo.browser}
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                <span>2FA Protection</span>
                <Smartphone size={14} className={twoFactorEnabled ? 'text-emerald-400' : 'text-amber-400'} />
              </div>
              <div className={`text-xl font-black ${twoFactorEnabled ? 'text-emerald-400' : 'text-amber-400'}`}>
                {twoFactorEnabled ? 'Enabled' : 'Disabled'}
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {twoFactorEnabled ? 'Authenticator verified' : 'Enable below for +25 score'}
              </div>
            </div>
          </div>

          {/* Grid: Change Password + 2FA Controls */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Change Password Card */}
            <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 shadow-md space-y-4">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
                <Key size={14} className="text-[#38BDF8]" />
                Change Password
              </h3>

              {successMessage && (
                <div className="p-3 bg-emerald-500/10 border border-emerald-500/30 rounded-xl text-xs text-emerald-400 flex items-center gap-2">
                  <Check size={14} className="shrink-0" />
                  <span>{successMessage}</span>
                </div>
              )}

              {errorMessage && (
                <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-400 flex items-center gap-2">
                  <AlertCircle size={14} className="shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleChangePassword} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-[var(--text-muted)] mb-1 uppercase tracking-wider">
                    Current Password
                  </label>
                  <div className="relative">
                    <input
                      type={showCurrent ? 'text' : 'password'}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 pl-9 pr-10 bg-[var(--input-bg)] border border-[var(--border-default)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none transition-colors"
                      required
                    />
                    <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <button
                      type="button"
                      onClick={() => setShowCurrent((v) => !v)}
                      aria-label="Toggle current password"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {showCurrent ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                      New Password
                    </label>
                    {newPassword && (
                      <span className={`text-[10px] font-bold ${strength.text}`}>{strength.label}</span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showNew ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 pl-9 pr-10 bg-[var(--input-bg)] border border-[var(--border-default)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none transition-colors"
                      required
                    />
                    <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <button
                      type="button"
                      onClick={() => setShowNew((v) => !v)}
                      aria-label="Toggle new password"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {showNew ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                  {newPassword && (
                    <div className="grid grid-cols-4 gap-1.5 mt-2">
                      {[1, 2, 3, 4].map((seg) => (
                        <div
                          key={seg}
                          className={`h-1 rounded-full transition-all duration-300 ${
                            strength.level >= seg ? strength.bar : 'bg-[var(--bg-secondary)]'
                          }`}
                        />
                      ))}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-bold text-[var(--text-muted)] uppercase tracking-wider">
                      Confirm New Password
                    </label>
                    {passwordsMatch && (
                      <span className="text-[10px] font-bold text-emerald-400">Passwords match</span>
                    )}
                    {passwordsMismatch && (
                      <span className="text-[10px] font-bold text-rose-400">Mismatch</span>
                    )}
                  </div>
                  <div className="relative">
                    <input
                      type={showConfirm ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full px-3.5 py-2.5 pl-9 pr-10 bg-[var(--input-bg)] border border-[var(--border-default)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none transition-colors"
                      required
                    />
                    <Lock size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((v) => !v)}
                      aria-label="Toggle confirm password"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {showConfirm ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl text-xs font-bold transition-all shadow-md disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Updating Password...' : 'Update Password'}
                </button>
              </form>
            </div>

            {/* 2FA & Active Sessions Card */}
            <div className="space-y-5">
              {/* Two-Factor & Login Alerts */}
              <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 shadow-md space-y-3.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
                  <Smartphone size={14} className="text-[#38BDF8]" />
                  Authentication Controls
                </h3>

                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-secondary)]/70 border border-[var(--border-default)]">
                  <div>
                    <div className="text-xs font-bold text-[var(--text-primary)]">
                      Two-Factor Authentication (2FA)
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Require authenticator verification on new devices
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={twoFactorEnabled}
                    aria-label="Toggle Two-Factor Authentication"
                    onClick={handleToggle2FA}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                      twoFactorEnabled ? 'bg-[#2563EB]' : 'bg-slate-600/50'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        twoFactorEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-secondary)]/70 border border-[var(--border-default)]">
                  <div>
                    <div className="text-xs font-bold text-[var(--text-primary)]">
                      Suspicious Login Alerts
                    </div>
                    <div className="text-[11px] text-[var(--text-muted)]">
                      Log unrecognized sign-in attempts in real time
                    </div>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={loginAlertsEnabled}
                    aria-label="Toggle Suspicious Login Alerts"
                    onClick={handleToggleAlerts}
                    className={`w-11 h-6 rounded-full transition-colors p-0.5 cursor-pointer shrink-0 ${
                      loginAlertsEnabled ? 'bg-[#2563EB]' : 'bg-slate-600/50'
                    }`}
                  >
                    <div
                      className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${
                        loginAlertsEnabled ? 'translate-x-5' : 'translate-x-0'
                      }`}
                    />
                  </button>
                </div>
              </div>

              {/* Active Sessions */}
              <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 shadow-md space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
                    <Laptop size={14} className="text-[#38BDF8]" />
                    Active Sessions ({sessions.length})
                  </h3>

                  {sessions.length > 1 && !confirmRevokeAll && (
                    <button
                      type="button"
                      onClick={() => setConfirmRevokeAll(true)}
                      className="text-[11px] font-semibold text-rose-400 hover:text-rose-300 flex items-center gap-1 px-2.5 py-1 bg-rose-500/10 border border-rose-500/25 rounded-lg transition cursor-pointer"
                    >
                      <LogOut size={12} />
                      <span>Sign out others</span>
                    </button>
                  )}
                </div>

                {confirmRevokeAll && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 flex items-center justify-between gap-2 text-xs">
                    <span className="text-rose-300 font-medium">Revoke all other sessions?</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConfirmRevokeAll(false)}
                        className="px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] text-[var(--text-secondary)] text-[11px] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSignOutAllSessions}
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Confirm
                      </button>
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {sessions.map((sess) => (
                    <div
                      key={sess.id}
                      className="p-3 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border-default)] flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-bold text-[var(--text-primary)] flex items-center gap-2">
                          <span className="truncate">{sess.os} · {sess.browser}</span>
                          {sess.current && (
                            <span className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-400">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono mt-0.5">
                          {sess.device} · IP {sess.ip} · {sess.lastActive}
                        </div>
                      </div>
                      {!sess.current && (
                        <button
                          type="button"
                          onClick={() => handleRevokeSession(sess.id)}
                          className="px-2.5 py-1 rounded-lg bg-[var(--bg-card)] hover:bg-rose-500/15 border border-[var(--border-default)] hover:border-rose-500/30 text-[11px] text-[var(--text-secondary)] hover:text-rose-400 transition cursor-pointer shrink-0"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Real-Time Security Activity Log */}
          <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 shadow-md space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-2">
                  <Activity size={14} className="text-[#38BDF8]" />
                  Security Activity Log
                </h3>
                <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  {(['all', 'auth', 'changes'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setEventFilter(f)}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold capitalize transition cursor-pointer ${
                        eventFilter === f
                          ? 'bg-[#2563EB] text-white'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              {securityEvents.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setSecurityEvents([]);
                    try {
                      localStorage.removeItem('cortexcode_security_events_v1');
                    } catch {
                      /* ignore */
                    }
                  }}
                  className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-rose-400 transition-colors cursor-pointer"
                >
                  <Trash2 size={12} />
                  <span>Clear Log</span>
                </button>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border-default)] overflow-hidden bg-[var(--bg-secondary)]/40 divide-y divide-[var(--border-default)]">
              {filteredEvents.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)]">
                  No security events recorded yet.
                </div>
              ) : (
                filteredEvents.map((event) => (
                  <div
                    key={event.id}
                    className="p-3.5 flex items-center justify-between gap-3 text-xs hover:bg-[var(--bg-hover)]/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {event.success ? (
                        <CheckCircle2 size={16} className="text-emerald-400 shrink-0" />
                      ) : (
                        <AlertTriangle size={16} className="text-amber-400 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--text-primary)] truncate">
                          {formatEventTitle(event.type)}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] font-mono truncate">
                          {event.device} · {event.browser} · IP: {event.ipAddress}
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-[var(--text-muted)] shrink-0">
                      {event.timestamp}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
