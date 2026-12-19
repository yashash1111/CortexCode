'use client';

import React, { useMemo, useState } from 'react';
import { Building2, ExternalLink, MapPin, Search, ShieldCheck, Globe } from 'lucide-react';
import { INDIA_LOCATIONS } from '@/data/indiaLocations';
import type { ResumeJobMatchItem } from './resume.types';

const PAGE_SIZE = 10;

export function IndiaJobExplorer({ jobs }: { jobs: ResumeJobMatchItem[] }) {
  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [workMode, setWorkMode] = useState<'all' | 'onsite' | 'hybrid' | 'remote'>('all');
  const [expTrack, setExpTrack] = useState<'all' | 'fresher' | 'internship' | 'experienced'>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | 'india' | 'official' | 'live'>('all');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return jobs.filter((job) => {
      if (q) {
        const hay = `${job.title} ${job.company} ${job.location || ''} ${job.matchedSkills.join(' ')} ${job.missingSkills.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (stateFilter) {
        const locHay = `${job.state || ''} ${job.location || ''}`.toLowerCase();
        if (!locHay.includes(stateFilter.toLowerCase())) return false;
      }
      if (workMode !== 'all') {
        const derivedMode = job.workMode || (job.remote ? 'remote' : 'onsite');
        if (derivedMode !== workMode) return false;
      }
      if (expTrack !== 'all') {
        const text = `${job.title} ${job.employmentType || ''}`.toLowerCase();
        const derivedTrack =
          job.experienceTrack ||
          (text.includes('intern')
            ? 'internship'
            : text.includes('fresher') || text.includes('entry') || text.includes('junior')
              ? 'fresher'
              : 'experienced');
        if (derivedTrack !== expTrack) return false;
      }
      if (sourceFilter === 'india') {
        const isIndia =
          job.countryPriority === 'india' ||
          /\bindia\b|bengaluru|mumbai|pune|hyderabad|chennai|delhi|noida|gurugram|kolkata/i.test(
            job.location || ''
          );
        if (!isIndia) return false;
      } else if (sourceFilter === 'official' && !job.isOfficialCareerPortal) {
        return false;
      } else if (sourceFilter === 'live' && job.isOfficialCareerPortal) {
        return false;
      }
      return true;
    });
  }, [jobs, query, stateFilter, workMode, expTrack, sourceFilter]);

  const visibleJobs = filtered.slice(0, visibleCount);

  return (
    <div className="space-y-4">
      {/* Functional Filters */}
      <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        <div className="relative sm:col-span-2 lg:col-span-1">
          <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
            placeholder="Role, company, skill..."
            className="w-full pl-8 pr-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none focus:border-[#2563EB]"
          />
        </div>

        <select
          aria-label="Filter by Indian State"
          value={stateFilter}
          onChange={(e) => {
            setStateFilter(e.target.value);
            setVisibleCount(PAGE_SIZE);
          }}
          className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
        >
          <option value="">All States / Cities</option>
          {INDIA_LOCATIONS.map((r) => (
            <option key={r.name} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by Experience Track"
          value={expTrack}
          onChange={(e) => {
            setExpTrack(e.target.value as typeof expTrack);
            setVisibleCount(PAGE_SIZE);
          }}
          className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
        >
          <option value="all">All Experience Levels</option>
          <option value="fresher">Fresher / Entry-Level</option>
          <option value="internship">Internship</option>
          <option value="experienced">Experienced</option>
        </select>

        <select
          aria-label="Filter by Work Mode"
          value={workMode}
          onChange={(e) => {
            setWorkMode(e.target.value as typeof workMode);
            setVisibleCount(PAGE_SIZE);
          }}
          className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
        >
          <option value="all">All Work Modes</option>
          <option value="onsite">Work from Office</option>
          <option value="hybrid">Hybrid</option>
          <option value="remote">Remote</option>
        </select>

        <select
          aria-label="Filter by Source Type"
          value={sourceFilter}
          onChange={(e) => {
            setSourceFilter(e.target.value as typeof sourceFilter);
            setVisibleCount(PAGE_SIZE);
          }}
          className="px-3 py-2 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)] text-xs text-[var(--text-primary)]"
        >
          <option value="all">All Sources ({jobs.length})</option>
          <option value="india">India Priority Only</option>
          <option value="official">Official Career Portals</option>
          <option value="live">Live Job Boards</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="p-8 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] text-center text-xs text-[var(--text-muted)]">
          No matching opportunities for the selected filters. Try clearing one or more filters.
        </div>
      ) : (
        <>
          <div className="text-[11px] text-[var(--text-muted)]">
            Showing {visibleJobs.length} of {filtered.length} matched opportunities (India-first priority)
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {visibleJobs.map((job) => (
              <div
                key={job.id}
                className="p-5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] hover:border-[#2563EB]/50 transition-all flex flex-col justify-between gap-4"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        {job.isOfficialCareerPortal ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-500/25 text-sky-500 text-[10px] font-semibold">
                            <ShieldCheck className="w-3 h-3" /> Official Career Portal
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/25 text-emerald-500 text-[10px] font-semibold">
                            <Globe className="w-3 h-3" /> Live Job Listing
                          </span>
                        )}
                        {job.employmentType && (
                          <span className="px-2 py-0.5 rounded-full bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[var(--text-secondary)] text-[10px]">
                            {job.employmentType}
                          </span>
                        )}
                      </div>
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
                      {job.isOfficialCareerPortal
                        ? 'Official portal · Verify live openings on site'
                        : `${job.sourceName} · Verified ${new Date(job.verifiedAt).toLocaleTimeString()}`}
                    </div>
                  </div>

                  <a
                    href={job.applyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-[#2563EB] to-[#0EA5E9] hover:from-[#1D4ED8] hover:to-[#0284C7] text-white text-xs font-semibold shadow-sm"
                  >
                    <span>{job.isOfficialCareerPortal ? 'Visit Careers' : 'Apply Directly'}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            ))}
          </div>

          {visibleCount < filtered.length && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
                className="px-5 py-2.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer"
              >
                Load More Opportunities ({filtered.length - visibleCount} remaining)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
