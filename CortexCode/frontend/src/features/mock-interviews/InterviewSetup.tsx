'use client';

import React, { useState } from 'react';
import { Sparkles, Play, Loader2, Code2, Layers, Clock, HelpCircle } from 'lucide-react';
import type { CreateInterviewPayload } from './interview.types';

const ROLES = [
  'Frontend Developer',
  'Backend Developer',
  'Full Stack Developer',
  'Software Engineer',
  'AI/ML Engineer',
  'DevOps Engineer',
  'Data Analyst',
  'Custom',
];

const EXPERIENCE_LEVELS = ['Fresher', '0-1 years', '1-3 years', '3-5 years', '5+ years'];
const DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
const INTERVIEW_TYPES = [
  'Technical',
  'DSA and Problem Solving',
  'System Design',
  'Frontend',
  'Backend',
  'Full Stack',
  'HR and Behavioral',
  'Project Discussion',
];

const SUGGESTED_SKILLS = ['TypeScript', 'React', 'Node.js', 'Python', 'System Design', 'SQL', 'Docker', 'AWS'];

export function InterviewSetup({
  onStartInterview,
  isSubmitting,
  initialPreset,
}: {
  onStartInterview: (payload: CreateInterviewPayload) => Promise<void>;
  isSubmitting: boolean;
  initialPreset?: { role?: string; interviewType?: string; difficulty?: string };
}) {
  const [selectedRole, setSelectedRole] = useState(
    initialPreset?.role && ROLES.includes(initialPreset.role) ? initialPreset.role : 'Full Stack Developer'
  );
  const [customRole, setCustomRole] = useState('');
  const [experienceLevel, setExperienceLevel] = useState('1-3 years');
  const [difficulty, setDifficulty] = useState(initialPreset?.difficulty || 'Intermediate');
  const [interviewType, setInterviewType] = useState(initialPreset?.interviewType || 'Technical');
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [questionLimit, setQuestionLimit] = useState(5);

  const [skillsText, setSkillsText] = useState('TypeScript, React, Node.js');
  const [preferredLanguage, setPreferredLanguage] = useState('TypeScript');
  const [topicsText, setTopicsText] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [projectInfo, setProjectInfo] = useState('');
  const [error, setError] = useState('');

  const toggleSkill = (skill: string) => {
    const current = skillsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (current.includes(skill)) {
      setSkillsText(current.filter((s) => s !== skill).join(', '));
    } else {
      setSkillsText([...current, skill].join(', '));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const role = selectedRole === 'Custom' ? customRole.trim() : selectedRole;
    if (!role || role.length < 2) {
      setError('Please enter a valid target role.');
      return;
    }

    await onStartInterview({
      role,
      experienceLevel,
      difficulty,
      interviewType,
      preferredLanguage: preferredLanguage.trim() || undefined,
      durationMinutes,
      questionLimit,
      skills: skillsText.split(',').map((s) => s.trim()).filter(Boolean),
      topics: topicsText.split(',').map((t) => t.trim()).filter(Boolean),
      jobDescription: jobDescription.trim() || undefined,
      projectInfo: projectInfo.trim() || undefined,
    });
  };

  const activeSkills = skillsText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-4xl mx-auto animate-auth-card">
      <div className="p-5 sm:p-6 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-lg space-y-6">
        <div className="flex items-center gap-3 pb-4 border-b border-[var(--border-default)]">
          <div className="w-10 h-10 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/25 flex items-center justify-center text-[#38BDF8]">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-[var(--text-primary)]">Configure Your AI Mock Interview</h2>
            <p className="text-xs text-[var(--text-muted)]">
              Customize role, difficulty, and focus areas for your live Gemini AI interviewer
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-500">
            {error}
          </div>
        )}

        {/* Role & Interview Type */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text-primary)]">Target Role</label>
            <div className="flex flex-wrap gap-1.5">
              {ROLES.map((r) => (
                <button
                  key={r}
                  type="button"
                  onClick={() => setSelectedRole(r)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                    selectedRole === r
                      ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-sm'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-[#2563EB]/50'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            {selectedRole === 'Custom' && (
              <input
                type="text"
                value={customRole}
                onChange={(e) => setCustomRole(e.target.value)}
                placeholder="Enter custom role (e.g. Staff Security Engineer)"
                className="w-full mt-2 px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
              />
            )}
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#38BDF8]" />
              Interview Format
            </label>
            <div className="flex flex-wrap gap-1.5">
              {INTERVIEW_TYPES.map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setInterviewType(t)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                    interviewType === t
                      ? 'bg-[#2563EB] text-white border-[#2563EB] shadow-sm'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-[#2563EB]/50'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Experience & Difficulty */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text-primary)]">Experience Level</label>
            <div className="flex flex-wrap gap-1.5">
              {EXPERIENCE_LEVELS.map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setExperienceLevel(lvl)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                    experienceLevel === lvl
                      ? 'bg-[#0EA5E9]/15 text-[#38BDF8] border-[#38BDF8]/50'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-[#2563EB]/40'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text-primary)]">Difficulty Level</label>
            <div className="flex flex-wrap gap-1.5">
              {DIFFICULTIES.map((diff) => (
                <button
                  key={diff}
                  type="button"
                  onClick={() => setDifficulty(diff)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-all cursor-pointer ${
                    difficulty === diff
                      ? 'bg-[#0EA5E9]/15 text-[#38BDF8] border-[#38BDF8]/50'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)] hover:border-[#2563EB]/40'
                  }`}
                >
                  {diff}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Duration, Question Count, Language */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#38BDF8]" />
              Duration
            </label>
            <div className="flex gap-1.5">
              {[15, 30, 45, 60].map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => setDurationMinutes(mins)}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                    durationMinutes === mins
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)]'
                  }`}
                >
                  {mins}m
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <HelpCircle className="w-3.5 h-3.5 text-[#38BDF8]" />
              Questions
            </label>
            <div className="flex gap-1.5">
              {[3, 5, 8, 10].map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setQuestionLimit(cnt)}
                  className={`flex-1 py-2 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                    questionLimit === cnt
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border-default)]'
                  }`}
                >
                  {cnt} Qs
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-xs font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
              <Code2 className="w-3.5 h-3.5 text-[#38BDF8]" />
              Preferred Language
            </label>
            <select
              value={preferredLanguage}
              onChange={(e) => setPreferredLanguage(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] outline-none focus:border-[#2563EB]"
            >
              {['TypeScript', 'JavaScript', 'Python', 'Java', 'C++', 'Go', 'SQL'].map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Skills & Topics */}
        <div className="space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <label className="text-xs font-semibold text-[var(--text-primary)]">Key Skills</label>
            <div className="flex flex-wrap gap-1.5">
              {SUGGESTED_SKILLS.map((skill) => {
                const selected = activeSkills.includes(skill);
                return (
                  <button
                    key={skill}
                    type="button"
                    onClick={() => toggleSkill(skill)}
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                      selected
                        ? 'bg-[#2563EB]/15 text-[#38BDF8] border-[#2563EB]/40'
                        : 'bg-[var(--bg-secondary)] text-[var(--text-muted)] border-[var(--border-default)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    + {skill}
                  </button>
                );
              })}
            </div>
          </div>
          <input
            type="text"
            value={skillsText}
            onChange={(e) => setSkillsText(e.target.value)}
            placeholder="Comma-separated skills (e.g. React, TypeScript, GraphQL, Redis)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:border-[#2563EB]"
          />
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--text-primary)]">Focus Topics (Optional)</label>
            <input
              type="text"
              value={topicsText}
              onChange={(e) => setTopicsText(e.target.value)}
              placeholder="e.g. Caching, State Management, Concurrency"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:border-[#2563EB]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-[var(--text-primary)]">Project / Resume Context (Optional)</label>
            <input
              type="text"
              value={projectInfo}
              onChange={(e) => setProjectInfo(e.target.value)}
              placeholder="e.g. Built a real-time collaborative editor with WebSockets"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:border-[#2563EB]"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-[var(--text-primary)]">Job Description Snippet (Optional)</label>
          <textarea
            value={jobDescription}
            onChange={(e) => setJobDescription(e.target.value)}
            rows={2}
            placeholder="Paste key responsibilities or requirements from a target job posting..."
            className="w-full px-3.5 py-2.5 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:border-[#2563EB] resize-none"
          />
        </div>

        <div className="flex items-center justify-end pt-2 border-t border-[var(--border-default)]">
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] disabled:opacity-60 text-white text-xs font-semibold shadow-lg shadow-[#2563EB]/25 transition-all cursor-pointer"
          >
            {isSubmitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Preparing AI Interviewer...</span>
              </>
            ) : (
              <>
                <Play className="w-4 h-4 fill-current" />
                <span>Start AI Mock Interview</span>
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
