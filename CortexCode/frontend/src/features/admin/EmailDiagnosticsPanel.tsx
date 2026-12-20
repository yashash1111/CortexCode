'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, XCircle, RefreshCw, Send, Loader2, Mail, RotateCcw, AlertTriangle } from 'lucide-react';
import { apiClient } from '@/lib/apiClient';

interface EmailDiagResponse {
  config: {
    selectedProvider: string;
    senderDomain: string | null;
    senderDomainVerified: boolean | null;
    resendApiConfigured: boolean;
    resendSandboxSender: boolean;
    gmailSmtpConfigured: boolean;
    customSmtpConfigured: boolean;
    preferredTransport: string;
    webhookConfigured: boolean;
  };
  checks: Array<{
    name: string;
    ok: boolean;
    detail: string;
    latencyMs: number;
  }>;
  queueHealth?: {
    workerRunning: boolean;
    counts: Record<string, number>;
    workflows?: Record<string, { total: number; acceptedOrDelivered: number; failed: number; queued: number }>;
    lastSuccessfulDelivery?: {
      id: string;
      eventId: string;
      to: string;
      status: string;
      provider: string | null;
      providerMessageId: string | null;
      sentAt: string | null;
      deliveredAt: string | null;
    } | null;
    recentFailures?: Array<{
      id: string;
      eventId: string;
      to: string;
      status: string;
      provider: string | null;
      attempts: number;
      maxAttempts: number;
      lastError: string | null;
      updatedAt: string;
    }>;
  };
}

export function EmailDiagnosticsPanel({ defaultRecipient }: { defaultRecipient?: string }) {
  const [diag, setDiag] = useState<EmailDiagResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [testTo, setTestTo] = useState(defaultRecipient || '');
  const [sendingTest, setSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<{
    success: boolean;
    eventId?: string;
    provider?: string;
    providerMessageId?: string | null;
    deliveryStatus?: string;
    error?: string | null;
  } | null>(null);

  const [retryingId, setRetryingId] = useState<string | null>(null);

  const loadDiagnostics = useCallback(async () => {
    setLoading(true);
    setErrMsg(null);
    try {
      const res = await apiClient.get('/api/admin/control/email-diagnostics', { timeout: 25000 });
      if (res.data?.success && res.data?.data) {
        setDiag(res.data.data);
      }
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { error?: { message?: string } } }; message?: string };
      setErrMsg(apiErr?.response?.data?.error?.message || apiErr?.message || 'Failed to load email diagnostics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadDiagnostics();
    });
  }, [loadDiagnostics]);

  const handleSendTest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sendingTest) return;
    setSendingTest(true);
    setTestResult(null);
    try {
      const res = await apiClient.post(
        '/api/admin/control/email-diagnostics/send-test',
        { to: testTo.trim() || undefined },
        { timeout: 25000 }
      );
      setTestResult(res.data?.data || { success: Boolean(res.data?.success) });
      void loadDiagnostics();
    } catch (err: unknown) {
      const apiErr = err as {
        response?: {
          data?: {
            data?: {
              success: boolean;
              eventId?: string;
              provider?: string;
              providerMessageId?: string | null;
              deliveryStatus?: string;
              error?: string | null;
            };
            error?: { message?: string };
          };
        };
        message?: string;
      };
      if (apiErr?.response?.data?.data) {
        setTestResult(apiErr.response.data.data);
      } else {
        setTestResult({
          success: false,
          deliveryStatus: 'failed',
          error: apiErr?.response?.data?.error?.message || apiErr?.message || 'Test email request failed.',
        });
      }
      void loadDiagnostics();
    } finally {
      setSendingTest(false);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    if (retryingId) return;
    setRetryingId(jobId);
    try {
      await apiClient.post(`/api/admin/control/email-diagnostics/retry/${encodeURIComponent(jobId)}`, {}, { timeout: 25000 });
      void loadDiagnostics();
    } catch {
      void loadDiagnostics();
    } finally {
      setRetryingId(null);
    }
  };

  const qh = diag?.queueHealth;
  const counts = qh?.counts || {};

  return (
    <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-[#2563EB]/10 text-[#2563EB]">
            <Mail className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Main Super Admin · Production Email Diagnostics &amp; Outbox
            </h3>
            <p className="text-[11px] text-[var(--text-muted)]">
              Live provider checks, 6-workflow outbox metrics, real test send, and failed-job retry.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadDiagnostics()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] hover:border-[#2563EB]/40 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          {loading ? 'Checking...' : 'Run Live Diagnostics'}
        </button>
      </div>

      {errMsg && (
        <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errMsg}</span>
        </div>
      )}

      {diag && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
              <div className="text-[10px] text-[var(--text-muted)]">Selected Provider</div>
              <div className="font-bold text-[var(--text-primary)] mt-0.5 uppercase">{diag.config.selectedProvider}</div>
            </div>
            <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
              <div className="text-[10px] text-[var(--text-muted)]">Sender Domain</div>
              <div className="font-bold text-[var(--text-primary)] mt-0.5 truncate">
                {diag.config.senderDomain || 'Unset'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
              <div className="text-[10px] text-[var(--text-muted)]">Domain Verified</div>
              <div className="font-bold mt-0.5">
                {diag.config.senderDomainVerified === true ? (
                  <span className="text-emerald-500">VERIFIED</span>
                ) : diag.config.senderDomainVerified === false ? (
                  <span className="text-rose-500">UNVERIFIED</span>
                ) : (
                  <span className="text-[var(--text-secondary)]">SMTP / N/A</span>
                )}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
              <div className="text-[10px] text-[var(--text-muted)]">Outbox Worker</div>
              <div className={`font-bold mt-0.5 ${qh?.workerRunning ? 'text-emerald-500' : 'text-rose-500'}`}>
                {qh?.workerRunning ? 'RUNNING' : 'STOPPED'}
              </div>
            </div>
          </div>

          {diag.checks.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold text-[var(--text-secondary)] uppercase tracking-wider">
                Live Provider Connectivity Checks
              </div>
              <div className="space-y-1.5">
                {diag.checks.map((c) => (
                  <div
                    key={c.name}
                    className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {c.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-[var(--text-primary)]">{c.name}</div>
                        <div className="text-[11px] text-[var(--text-muted)] break-words">{c.detail}</div>
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-[var(--text-muted)] shrink-0">{c.latencyMs}ms</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {qh && (
            <div className="grid grid-cols-3 sm:grid-cols-7 gap-2 text-center text-xs">
              {['queued', 'processing', 'provider_accepted', 'delivered', 'bounced', 'failed', 'dead_letter'].map((st) => (
                <div key={st} className="p-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-[9px] uppercase text-[var(--text-muted)] truncate">{st.replace('_', ' ')}</div>
                  <div className="text-sm font-bold text-[var(--text-primary)]">{counts[st] || 0}</div>
                </div>
              ))}
            </div>
          )}

          {qh?.workflows && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
              {Object.entries(qh.workflows).map(([wf, stats]) => (
                <div key={wf} className="p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <div className="text-[10px] font-bold text-[var(--text-primary)] uppercase">{wf.replace('_', ' ')}</div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-1">
                    OK: <strong className="text-emerald-500">{stats.acceptedOrDelivered}</strong> · Fail:{' '}
                    <strong className="text-rose-500">{stats.failed}</strong> · Q: {stats.queued}
                  </div>
                </div>
              ))}
            </div>
          )}

          <form onSubmit={handleSendTest} className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2.5">
            <div className="text-xs font-bold text-[var(--text-primary)]">Send Real Diagnostic Test Email</div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="email"
                value={testTo}
                onChange={(e) => setTestTo(e.target.value)}
                placeholder="Registered user/admin email (e.g. dinounknown08@gmail.com)"
                className="flex-1 px-3 py-2 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] focus:outline-none focus:border-[#2563EB]"
              />
              <button
                type="submit"
                disabled={sendingTest}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {sendingTest ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                {sendingTest ? 'Sending...' : 'Send Test Email'}
              </button>
            </div>
            {testResult && (
              <div
                className={`p-2.5 rounded-lg text-[11px] font-mono break-all ${
                  testResult.success
                    ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400'
                    : 'bg-rose-500/10 border border-rose-500/30 text-rose-500'
                }`}
              >
                status={testResult.deliveryStatus} · provider={testResult.provider || 'unknown'} · messageId=
                {testResult.providerMessageId || 'none'}
                {testResult.error ? ` · error=${testResult.error}` : ''}
              </div>
            )}
          </form>

          {qh?.recentFailures && qh.recentFailures.length > 0 && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold text-rose-500 uppercase tracking-wider">
                Recent Outbox Failures ({qh.recentFailures.length})
              </div>
              <div className="space-y-1.5 max-h-64 overflow-y-auto">
                {qh.recentFailures.map((f) => (
                  <div
                    key={f.id}
                    className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-rose-500/20 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-mono text-[11px] font-bold text-[var(--text-primary)] truncate">
                        {f.eventId} → {f.to} ({f.status})
                      </div>
                      <div className="text-[11px] text-rose-500 break-words">{f.lastError || 'Unknown error'}</div>
                      <div className="text-[10px] text-[var(--text-muted)]">
                        Provider: {f.provider || 'n/a'} · Attempts: {f.attempts}/{f.maxAttempts} ·{' '}
                        {new Date(f.updatedAt).toLocaleString()}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={retryingId === f.id}
                      onClick={() => void handleRetryJob(f.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-primary)] hover:border-[#2563EB]/40 cursor-pointer shrink-0 disabled:opacity-50"
                    >
                      <RotateCcw className={`w-3 h-3 ${retryingId === f.id ? 'animate-spin' : ''}`} />
                      Retry
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
