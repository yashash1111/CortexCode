'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  FileText,
  UploadCloud,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  Briefcase,
  ExternalLink,
  RefreshCw,
  Trash2,
  Copy,
  Check,
  ShieldCheck,
  Award,
  TrendingUp,
  Layers,
  Clock,
  Loader2,
  AlertCircle,
  ScanText,
  Compass,
  MapPin,
  Building2,
} from 'lucide-react';
import {
  deleteSavedResumeAnalysis,
  fetchLiveJobsForProfile,
  listSavedResumeAnalyses,
  saveResumeAnalysis,
  uploadAndAnalyzeResume,
} from './resume.api';
import type { ResumeAnalysisRecord } from './resume.types';

type ResultTab = 'overview' | 'improvements' | 'jobs' | 'profile';

export default function ResumeAnalyzerView() {
  const [analyses, setAnalyses] = useState<ResumeAnalysisRecord[]>([]);
  const [active, setActive] = useState<ResumeAnalysisRecord | null>(null);
  const [activeTab, setActiveTab] = useState<ResultTab>('overview');
  const [isDragging, setIsDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageLabel, setStageLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isRefreshingJobs, setIsRefreshingJobs] = useState(false);
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const saved = listSavedResumeAnalyses();
    setAnalyses(saved);
    if (saved.length > 0) {
      setActive(saved[0]);
    }
  }, []);

  const handleFile = async (file: File) => {
    setError(null);
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setError('Please upload a valid .pdf resume file.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Resume PDF must be 10 MB or smaller.');
      return;
    }

    setIsProcessing(true);
    setProgress(8);
    setStageLabel('Uploading PDF resume...');

    try {
      const record = await uploadAndAnalyzeResume(file, (s) => {
        setProgress(s.progress);
        setStageLabel(s.label);
      });
      const updatedList = listSavedResumeAnalyses();
      setAnalyses(updatedList);
      setActive(record);
      setActiveTab('overview');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to analyze resume PDF.');
    } finally {
      setIsProcessing(false);
      setProgress(0);
      setStageLabel('');
    }
  };

  const handleRefreshJobs = async () => {
    if (!active || isRefreshingJobs) return;
    setIsRefreshingJobs(true);
    setError(null);
    try {
      const res = await fetchLiveJobsForProfile(active.parsedProfile);
      const updated: ResumeAnalysisRecord = {
        ...active,
        jobMatches: res.jobMatches,
        sourcesQueried: res.sourcesQueried,
      };
      const nextList = saveResumeAnalysis(updated);
      setAnalyses(nextList);
      setActive(updated);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Could not refresh live job opportunities.');
    } finally {
      setIsRefreshingJobs(false);
    }
  };

  const handleDelete = (id: string) => {
    const next = deleteSavedResumeAnalysis(id);
    setAnalyses(next);
    if (active?.id === id) {
      setActive(next[0] || null);
    }
  };

  const handleCopy = (text: string, idx: number) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedIdx(idx);
    setTimeout(() => setCopiedIdx(null), 1500);
  };

  const sectionEntries = active
    ? [
        { key: 'contact', label: 'Contact & Links', score: active.sectionScores.contact },
        { key: 'summary', label: 'Professional Summary', score: active.sectionScores.summary },
        { key: 'experience', label: 'Work Experience', score: active.sectionScores.experience },
        { key: 'projects', label: 'Projects & Impact', score: active.sectionScores.projects },
        { key: 'skills', label: 'Technical Skills', score: active.sectionScores.skills },
        { key: 'education', label: 'Education', score: active.sectionScores.education },
        { key: 'certifications', label: 'Certifications', score: active.sectionScores.certifications },
        { key: 'formatting', label: 'ATS Formatting', score: active.sectionScores.formatting },
      ]
    : [];

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar">
      <div className="max-w-6xl mx-auto space-y-6 animate-auth-card">
        {/* Hero Header */}
        <div className="relative overflow-hidden flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg">
          <div className="absolute -top-20 -right-20 w-64 h-64 rounded-full bg-[#2563EB]/10 blur-3xl pointer-events-none" />
          <div className="relative flex items-center gap-4">
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shadow-lg shadow-[#2563EB]/25 shrink-0">
              <FileText className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2.5 flex-wrap">
                <h1 className="text-lg sm:text-xl font-bold text-[var(--text-primary)] tracking-tight">
                  AI Resume Analyzer & Live Job Matcher
                </h1>
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[11px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  OCR + ATS + Live Jobs
                </span>
              </div>
              <p className="text-xs sm:text-sm text-[var(--text-muted)] mt-0.5">
                Upload PDF or scanned resumes for section-by-section AI scoring, bullet rewrites, and verified live job matches
              </p>
            </div>
          </div>

          <div className="relative flex items-center gap-2.5 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFile(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] disabled:opacity-60 text-white text-xs font-semibold shadow-md shadow-[#2563EB]/20 transition-all cursor-pointer"
            >
              {isProcessing ? <Loader2 className="w-4 h-4 animate-spin" /> : <UploadCloud className="w-4 h-4" />}
              <span>{isProcessing ? 'Analyzing...' : 'Upload PDF Resume'}</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="flex items-center gap-2.5 p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Upload Dropzone / Processing Progress */}
        {(!active || isProcessing) && (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) handleFile(f);
            }}
            onClick={() => !isProcessing && fileInputRef.current?.click()}
            className={`p-8 sm:p-10 rounded-2xl border-2 border-dashed transition-all text-center cursor-pointer ${
              isDragging
                ? 'border-[#38BDF8] bg-[#2563EB]/10'
                : 'border-[var(--border-default)] bg-[var(--bg-card)] hover:border-[#2563EB]/60'
            }`}
          >
            {isProcessing ? (
              <div className="max-w-md mx-auto space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-[#2563EB]/15 border border-[#2563EB]/30 flex items-center justify-center text-[#38BDF8] mx-auto">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Processing Your Resume</h3>
                  <p className="text-xs text-[var(--text-muted)] mt-1">{stageLabel}</p>
                </div>
                <div className="w-full h-2 rounded-full bg-[var(--bg-secondary)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#2563EB] to-[#38BDF8] transition-all duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="text-[11px] font-mono text-[#38BDF8]">{progress}% complete</div>
              </div>
            ) : (
              <div className="max-w-lg mx-auto space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-[#2563EB]/10 border border-[#2563EB]/25 flex items-center justify-center text-[#38BDF8] mx-auto">
                  <UploadCloud className="w-6 h-6" />
                </div>
                <h3 className="text-base font-bold text-[var(--text-primary)]">
                  Drop your PDF resume here, or click to browse
                </h3>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                  Supports both native text PDFs and scanned image PDFs (automatic Gemini Vision OCR fallback). Max 10 MB.
                </p>
              </div>
            )}
          </div>
        )}

        {/* Active Analysis Dashboard */}
        {active && !isProcessing && (
          <div className="space-y-5">
            {/* Active File Banner */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 flex items-center justify-center text-[#38BDF8] shrink-0">
                  {active.isScannedPdf ? <ScanText className="w-4 h-4" /> : <FileText className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-[var(--text-primary)] truncate">{active.fileName}</span>
                    <span className="px-2 py-0.5 rounded-full bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#38BDF8] text-[10px] font-semibold">
                      {active.isScannedPdf ? 'Scanned PDF · OCR Extracted' : 'Native PDF Text'}
                    </span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {active.pageCount} page{active.pageCount > 1 ? 's' : ''} · {Math.round(active.fileSize / 1024)} KB
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5 line-clamp-1">
                    {active.analysisResult.executiveSummary}
                  </p>
                </div>
              </div>

              {analyses.length > 1 && (
                <select
                  value={active.id}
                  onChange={(e) => {
                    const found = analyses.find((a) => a.id === e.target.value);
                    if (found) setActive(found);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
                >
                  {analyses.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.fileName} ({item.overallScore}%)
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* 4 KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
              {[
                {
                  label: 'Overall Resume Score',
                  value: `${active.overallScore}/100`,
                  sub: active.overallScore >= 80 ? 'Strong interview readiness' : 'Actionable gains available',
                  icon: Award,
                  color: 'text-[#38BDF8] bg-[#38BDF8]/10 border-[#38BDF8]/20',
                },
                {
                  label: 'ATS Compatibility',
                  value: `${active.atsScore}/100`,
                  sub: `${active.analysisResult.atsIssues.length} ATS check item(s)`,
                  icon: ShieldCheck,
                  color: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20',
                },
                {
                  label: 'Extracted Skills',
                  value: String(active.parsedProfile.skills.length),
                  sub: `${active.analysisResult.missingSkills.length} recommended additions`,
                  icon: Layers,
                  color: 'text-[#2563EB] bg-[#2563EB]/10 border-[#2563EB]/20',
                },
                {
                  label: 'Live Job Matches',
                  value: String(active.jobMatches.length),
                  sub: 'Verified from live APIs',
                  icon: Briefcase,
                  color: 'text-amber-500 bg-amber-500/10 border-amber-500/20',
                },
              ].map((stat) => {
                const Icon = stat.icon;
                return (
                  <div
                    key={stat.label}
                    className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]"
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-medium text-[var(--text-muted)]">{stat.label}</span>
                      <div className={`w-7 h-7 rounded-lg border flex items-center justify-center ${stat.color}`}>
                        <Icon className="w-3.5 h-3.5" />
                      </div>
                    </div>
                    <div className="text-2xl font-bold text-[var(--text-primary)]">{stat.value}</div>
                    <div className="text-[11px] text-[var(--text-muted)] mt-0.5">{stat.sub}</div>
                  </div>
                );
              })}
            </div>

            {/* Sub-Navigation Tabs */}
            <div className="flex items-center gap-1.5 p-1 rounded-2xl bg-[var(--bg-secondary)] border border-[var(--border-default)] overflow-x-auto">
              {[
                { id: 'overview' as ResultTab, label: 'Overview & Section Scores', icon: TrendingUp },
                { id: 'improvements' as ResultTab, label: 'Improvements & Rewrites', icon: Sparkles },
                { id: 'jobs' as ResultTab, label: `Live Job Matches (${active.jobMatches.length})`, icon: Briefcase },
                { id: 'profile' as ResultTab, label: `Extracted Profile & History (${analyses.length})`, icon: Clock },
              ].map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#2563EB] text-white shadow-sm'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* TAB 1: OVERVIEW */}
            {activeTab === 'overview' && (
              <div className="space-y-5 animate-auth-card">
                <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Executive Evaluation</h3>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                    {active.analysisResult.executiveSummary}
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                    {sectionEntries.map((sec) => (
                      <div
                        key={sec.key}
                        className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-1.5"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[var(--text-muted)]">{sec.label}</span>
                          <span className="font-bold text-[var(--text-primary)]">{sec.score}%</span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-[var(--bg-card)] overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              sec.score >= 75
                                ? 'bg-emerald-500'
                                : sec.score >= 55
                                  ? 'bg-[#38BDF8]'
                                  : 'bg-amber-500'
                            }`}
                            style={{ width: `${sec.score}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
                    <h3 className="text-sm font-bold text-[var(--text-primary)] mb-3 flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500" />
                      Resume Strengths
                    </h3>
                    <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
                      {active.analysisResult.strengths.map((s, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="text-emerald-500 font-bold">•</span>
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
                    <h3 className="text-sm font-bold text-[var(--text-primary)] mb-3 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-500" />
                      Weaknesses & Gaps
                    </h3>
                    <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
                      {active.analysisResult.weaknesses.map((w, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="text-amber-500 font-bold">•</span>
                          <span>{w}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">Missing High-Value Skills</h3>
                    <div className="flex flex-wrap gap-1.5">
                      {active.analysisResult.missingSkills.map((skill) => (
                        <span
                          key={skill}
                          className="px-2.5 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-500 text-[11px] font-medium"
                        >
                          + {skill}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-2">
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">ATS Compatibility Checks</h3>
                    <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
                      {active.analysisResult.atsIssues.length === 0 ? (
                        <li className="text-emerald-500">No major ATS parsing blockers detected.</li>
                      ) : (
                        active.analysisResult.atsIssues.map((issue, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="text-[#38BDF8] font-bold">→</span>
                            <span>{issue}</span>
                          </li>
                        ))
                      )}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: IMPROVEMENTS & REWRITES */}
            {activeTab === 'improvements' && (
              <div className="space-y-5 animate-auth-card">
                <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Prioritized Actionable Improvements</h3>
                  <div className="space-y-2.5">
                    {active.analysisResult.actionableImprovements.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">{item.section}</span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                              item.priority === 'high'
                                ? 'bg-rose-500/15 text-rose-500'
                                : item.priority === 'medium'
                                  ? 'bg-amber-500/15 text-amber-500'
                                  : 'bg-[#2563EB]/15 text-[#38BDF8]'
                            }`}
                          >
                            {item.priority} priority
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-muted)]">{item.issue}</p>
                        <p className="text-xs text-[var(--text-primary)] font-medium">{item.recommendation}</p>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">AI-Rewritten Descriptions</h3>
                  <div className="space-y-3">
                    {active.analysisResult.rewrittenDescriptions.map((rw, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[#38BDF8]">{rw.section}</span>
                          <button
                            type="button"
                            onClick={() => handleCopy(rw.improved, idx)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-card)] border border-[var(--border-default)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                          >
                            {copiedIdx === idx ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                            <span>{copiedIdx === idx ? 'Copied' : 'Copy Improved'}</span>
                          </button>
                        </div>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                          <div className="p-3 rounded-lg bg-rose-500/5 border border-rose-500/20">
                            <div className="text-[10px] font-semibold uppercase text-rose-500 mb-1">Original</div>
                            <p className="text-[var(--text-muted)]">{rw.original}</p>
                          </div>
                          <div className="p-3 rounded-lg bg-emerald-500/5 border border-emerald-500/20">
                            <div className="text-[10px] font-semibold uppercase text-emerald-500 mb-1">Improved</div>
                            <p className="text-[var(--text-primary)]">{rw.improved}</p>
                          </div>
                        </div>
                        <p className="text-[11px] text-[var(--text-muted)]">Why it works: {rw.impactReason}</p>
                      </div>
                    ))}
                  </div>
                </div>

                {active.analysisResult.careerRecommendations.length > 0 && (
                  <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
                    <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                      <Compass className="w-4 h-4 text-[#38BDF8]" />
                      Personalized Career Recommendations
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {active.analysisResult.careerRecommendations.map((rec, i) => (
                        <div
                          key={i}
                          className="p-4 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] space-y-2"
                        >
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-bold text-[var(--text-primary)]">{rec.role}</span>
                            <span className="px-2 py-0.5 rounded-full bg-[#2563EB]/15 text-[#38BDF8] text-xs font-bold">
                              {rec.fitScore}% fit
                            </span>
                          </div>
                          <p className="text-xs text-[var(--text-muted)]">{rec.reason}</p>
                          <ul className="space-y-1 text-[11px] text-[var(--text-secondary)]">
                            {rec.nextSteps.map((st, j) => (
                              <li key={j}>• {st}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: LIVE JOB MATCHES */}
            {activeTab === 'jobs' && (
              <div className="space-y-4 animate-auth-card">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)]">
                  <div>
                    <h3 className="text-sm font-bold text-[var(--text-primary)]">
                      Verified Live Opportunities Matched to Your Resume
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Fetched directly from Remotive, The Muse, and Arbeitnow APIs. Direct application links open official postings.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleRefreshJobs}
                    disabled={isRefreshingJobs}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] shrink-0 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-[#38BDF8] ${isRefreshingJobs ? 'animate-spin' : ''}`} />
                    <span>{isRefreshingJobs ? 'Refreshing...' : 'Refresh Live Jobs'}</span>
                  </button>
                </div>

                {active.jobMatches.length === 0 ? (
                  <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-center text-xs text-[var(--text-muted)]">
                    No live job matches returned right now. Click Refresh Live Jobs to query external job boards again.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {active.jobMatches.map((job) => (
                      <div
                        key={job.id}
                        className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] hover:border-[#2563EB]/50 transition-all flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <div>
                              <h4 className="text-sm font-bold text-[var(--text-primary)]">{job.title}</h4>
                              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)] mt-0.5 flex-wrap">
                                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                                  <Building2 className="w-3.5 h-3.5 text-[#38BDF8]" />
                                  {job.company}
                                </span>
                                {job.location && (
                                  <span className="inline-flex items-center gap-1">
                                    <MapPin className="w-3 h-3" />
                                    {job.location}
                                  </span>
                                )}
                              </div>
                            </div>

                            <span
                              className={`px-2.5 py-1 rounded-xl text-xs font-bold shrink-0 border ${
                                job.matchPercentage >= 75
                                  ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/25'
                                  : 'bg-[#2563EB]/10 text-[#38BDF8] border-[#2563EB]/25'
                              }`}
                            >
                              {job.matchPercentage}% match
                            </span>
                          </div>

                          <p className="text-xs text-[var(--text-secondary)]">{job.matchReasoning}</p>
                          <p className="text-[11px] text-[var(--text-muted)] line-clamp-2">{job.descriptionSnippet}</p>

                          <div className="flex flex-wrap gap-1.5">
                            {job.matchedSkills.map((sk) => (
                              <span
                                key={sk}
                                className="px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[10px] font-medium"
                              >
                                ✓ {sk}
                              </span>
                            ))}
                            {job.missingSkills.map((ms) => (
                              <span
                                key={ms}
                                className="px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-500 text-[10px] font-medium"
                              >
                                Missing: {ms}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="pt-3 border-t border-[var(--border-default)] flex items-center justify-between gap-2 flex-wrap text-[11px]">
                          <div className="text-[var(--text-muted)] space-y-0.5">
                            <div>
                              Salary: <strong className="text-[var(--text-secondary)]">{job.salaryRange || 'Not disclosed by source'}</strong>
                            </div>
                            <div>
                              Source: {job.sourceName} · Verified {new Date(job.verifiedAt).toLocaleTimeString()}
                            </div>
                          </div>

                          <a
                            href={job.applyUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] text-white text-xs font-semibold shadow-sm"
                          >
                            <span>Apply Directly</span>
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 4: EXTRACTED PROFILE & HISTORY */}
            {activeTab === 'profile' && (
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 animate-auth-card">
                <div className="lg:col-span-2 p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-4">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Parsed Candidate Profile</h3>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                      <div className="text-[var(--text-muted)]">Candidate</div>
                      <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                        {active.parsedProfile.fullName || 'Not detected'}
                      </div>
                      <div className="text-[var(--text-muted)] mt-0.5">
                        {active.parsedProfile.email || 'Email unavailable'} · {active.parsedProfile.location || 'Location unavailable'}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                      <div className="text-[var(--text-muted)]">Target Roles & Level</div>
                      <div className="font-semibold text-[var(--text-primary)] mt-0.5">
                        {active.parsedProfile.targetRoles.join(', ') || 'Software Engineering'}
                      </div>
                      <div className="text-[var(--text-muted)] mt-0.5 capitalize">
                        {active.parsedProfile.experienceLevel.replace('_', ' ')}
                      </div>
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-[var(--text-primary)] mb-2">Detected Skills</div>
                    <div className="flex flex-wrap gap-1.5">
                      {active.parsedProfile.skills.map((sk) => (
                        <span
                          key={sk}
                          className="px-2.5 py-1 rounded-full bg-[#2563EB]/10 border border-[#2563EB]/25 text-[#38BDF8] text-[11px]"
                        >
                          {sk}
                        </span>
                      ))}
                    </div>
                  </div>

                  {active.parsedProfile.experience.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-semibold text-[var(--text-primary)]">Experience</div>
                      {active.parsedProfile.experience.map((exp, i) => (
                        <div key={i} className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs">
                          <div className="font-bold text-[var(--text-primary)]">
                            {exp.role} · {exp.company}
                          </div>
                          {exp.duration && <div className="text-[11px] text-[var(--text-muted)]">{exp.duration}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] space-y-3">
                  <h3 className="text-sm font-bold text-[var(--text-primary)]">Analysis History</h3>
                  <div className="space-y-2">
                    {analyses.map((item) => (
                      <div
                        key={item.id}
                        className={`p-3 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                          item.id === active.id
                            ? 'bg-[#2563EB]/10 border-[#2563EB]/40'
                            : 'bg-[var(--bg-secondary)] border-[var(--border-default)]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setActive(item)}
                          className="text-left min-w-0 flex-1 cursor-pointer"
                        >
                          <div className="text-xs font-semibold text-[var(--text-primary)] truncate">
                            {item.fileName}
                          </div>
                          <div className="text-[11px] text-[var(--text-muted)]">
                            Score {item.overallScore}% · ATS {item.atsScore}%
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(item.id)}
                          title="Delete analysis"
                          className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
