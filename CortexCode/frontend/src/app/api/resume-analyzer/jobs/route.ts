import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

export const runtime = 'nodejs';

interface ProfileInput {
  targetRoles?: string[];
  experienceLevel?: string;
  skills?: string[];
  toolsAndFrameworks?: string[];
}

interface RawLiveJob {
  title: string;
  company: string;
  companyWebsite: string | null;
  location: string | null;
  employmentType: string | null;
  remote: boolean;
  salaryRange: string | null;
  description: string;
  tags: string[];
  applyUrl: string;
  sourceUrl: string;
  sourceName: string;
  postedAt: string | null;
  verifiedAt: string;
}

function stripHtml(html: string): string {
  return html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttpUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  try {
    const u = new URL(url.trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 6500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchRemotive(query: string): Promise<RawLiveJob[]> {
  const verifiedAt = new Date().toISOString();
  const data = await fetchJsonWithTimeout(
    `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(query)}&limit=15`
  );
  const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
  return jobs
    .map((j: Record<string, unknown>): RawLiveJob | null => {
      const applyUrl = safeHttpUrl(String(j.url || ''));
      if (!applyUrl || !j.title || !j.company_name) return null;
      return {
        title: String(j.title).trim(),
        company: String(j.company_name).trim(),
        companyWebsite: null,
        location: j.candidate_required_location ? String(j.candidate_required_location) : 'Remote',
        employmentType: j.job_type ? String(j.job_type) : null,
        remote: true,
        salaryRange: j.salary && String(j.salary).trim() ? String(j.salary).trim() : null,
        description: stripHtml(String(j.description || '')),
        tags: Array.isArray(j.tags) ? j.tags.map(String) : [],
        applyUrl,
        sourceUrl: 'https://remotive.com/api/remote-jobs',
        sourceName: 'Remotive Live API',
        postedAt: j.publication_date ? String(j.publication_date) : null,
        verifiedAt,
      };
    })
    .filter((x: RawLiveJob | null): x is RawLiveJob => x !== null);
}

async function fetchArbeitnow(): Promise<RawLiveJob[]> {
  const verifiedAt = new Date().toISOString();
  const endpoint = 'https://www.arbeitnow.com/api/job-board-api';
  const data = await fetchJsonWithTimeout(endpoint);
  const jobs = Array.isArray(data?.data) ? data.data : [];
  return jobs
    .slice(0, 25)
    .map((j: Record<string, unknown>): RawLiveJob | null => {
      const applyUrl = safeHttpUrl(String(j.url || ''));
      if (!applyUrl || !j.title || !j.company_name) return null;
      const jobTypes = Array.isArray(j.job_types) ? j.job_types.map(String).join(', ') : null;
      return {
        title: String(j.title).trim(),
        company: String(j.company_name).trim(),
        companyWebsite: null,
        location: j.location ? String(j.location) : null,
        employmentType: jobTypes || null,
        remote: Boolean(j.remote),
        salaryRange: null,
        description: stripHtml(String(j.description || '')),
        tags: Array.isArray(j.tags) ? j.tags.map(String) : [],
        applyUrl,
        sourceUrl: endpoint,
        sourceName: 'Arbeitnow Live API',
        postedAt:
          typeof j.created_at === 'number'
            ? new Date(j.created_at * 1000).toISOString()
            : null,
        verifiedAt,
      };
    })
    .filter((x: RawLiveJob | null): x is RawLiveJob => x !== null);
}

async function fetchTheMuse(experienceLevel: string): Promise<RawLiveJob[]> {
  const verifiedAt = new Date().toISOString();
  const museLevel =
    experienceLevel === 'internship'
      ? 'Internship'
      : experienceLevel === 'entry_level'
        ? 'Entry Level'
        : experienceLevel === 'senior' || experienceLevel === 'lead'
          ? 'Senior Level'
          : 'Mid Level';

  const data = await fetchJsonWithTimeout(
    `https://www.themuse.com/api/public/jobs?category=Software%20Engineering&level=${encodeURIComponent(museLevel)}&page=0`
  );
  const jobs = Array.isArray(data?.results) ? data.results : [];
  return jobs
    .slice(0, 15)
    .map((j: Record<string, unknown>): RawLiveJob | null => {
      const refs = (j.refs || {}) as Record<string, unknown>;
      const companyObj = (j.company || {}) as Record<string, unknown>;
      const applyUrl = safeHttpUrl(String(refs.landing_page || ''));
      const company = companyObj.name ? String(companyObj.name).trim() : '';
      if (!applyUrl || !j.name || !company) return null;
      const locations = Array.isArray(j.locations)
        ? j.locations.map((l: Record<string, unknown>) => String(l.name || '')).filter(Boolean)
        : [];
      const levels = Array.isArray(j.levels)
        ? j.levels.map((l: Record<string, unknown>) => String(l.name || '')).filter(Boolean)
        : [];
      return {
        title: String(j.name).trim(),
        company,
        companyWebsite: null,
        location: locations.join(', ') || null,
        employmentType: levels.join(', ') || null,
        remote: locations.some((l) => l.toLowerCase().includes('remote')),
        salaryRange: null,
        description: stripHtml(String(j.contents || '')),
        tags: levels,
        applyUrl,
        sourceUrl: 'https://www.themuse.com/api/public/jobs',
        sourceName: 'The Muse Live API',
        postedAt: j.publication_date ? String(j.publication_date) : null,
        verifiedAt,
      };
    })
    .filter((x: RawLiveJob | null): x is RawLiveJob => x !== null);
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as { parsedProfile?: ProfileInput };
    const profile = body.parsedProfile || {};
    const primaryQuery = profile.targetRoles?.[0] || profile.skills?.[0] || 'software developer';

    const [remotive, muse, arbeitnow] = await Promise.all([
      fetchRemotive(primaryQuery),
      fetchTheMuse(profile.experienceLevel || 'entry_level'),
      fetchArbeitnow(),
    ]);

    const combined = [...remotive, ...muse, ...arbeitnow];
    const seen = new Set<string>();
    const unique: RawLiveJob[] = [];
    for (const j of combined) {
      if (!seen.has(j.applyUrl)) {
        seen.add(j.applyUrl);
        unique.push(j);
      }
    }

    const candidateSkills = Array.from(
      new Set([...(profile.skills || []), ...(profile.toolsAndFrameworks || [])].map((s) => s.trim()).filter(Boolean))
    );

    const matched = unique
      .map((job) => {
        const hay = `${job.title} ${job.tags.join(' ')} ${job.description}`.toLowerCase();
        const matchedSkills = candidateSkills.filter(
          (s) => s.length >= 2 && hay.includes(s.toLowerCase())
        );
        const missingSkills = job.tags
          .filter((t) => t.trim().length >= 2 && !candidateSkills.some((s) => s.toLowerCase() === t.toLowerCase()))
          .slice(0, 6);
        const roleMatch = (profile.targetRoles || []).some((role) =>
          role
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length > 2)
            .some((w) => job.title.toLowerCase().includes(w))
        );
        const skillRatio =
          candidateSkills.length > 0 ? matchedSkills.length / Math.min(candidateSkills.length, 8) : 0.25;
        const matchPercentage = Math.max(25, Math.min(97, 38 + Math.round(skillRatio * 45) + (roleMatch ? 14 : 0)));

        return {
          id: `job-${crypto.createHash('sha256').update(job.applyUrl).digest('hex').slice(0, 16)}`,
          title: job.title,
          company: job.company,
          companyWebsite: job.companyWebsite,
          location: job.location,
          employmentType: job.employmentType,
          remote: job.remote,
          salaryRange: job.salaryRange,
          matchPercentage,
          matchedSkills: matchedSkills.slice(0, 8),
          missingSkills,
          matchReasoning:
            matchedSkills.length > 0
              ? `Matched ${matchedSkills.length} resume skill${matchedSkills.length > 1 ? 's' : ''} (${matchedSkills.slice(0, 4).join(', ')})${roleMatch ? ' and aligns with your target role' : ''}.`
              : roleMatch
                ? 'Job title aligns with your target role; review missing domain keywords before applying.'
                : 'Transferable engineering alignment based on live job requirements.',
          descriptionSnippet:
            job.description.slice(0, 260) + (job.description.length > 260 ? '...' : ''),
          applyUrl: job.applyUrl,
          sourceUrl: job.sourceUrl,
          sourceName: job.sourceName,
          postedAt: job.postedAt,
          verifiedAt: job.verifiedAt,
        };
      })
      .sort((a, b) => b.matchPercentage - a.matchPercentage)
      .slice(0, 12);

    return NextResponse.json({
      success: true,
      data: {
        jobMatches: matched,
        sourcesQueried: [
          { name: 'Remotive Live API', count: remotive.length },
          { name: 'The Muse Live API', count: muse.length },
          { name: 'Arbeitnow Live API', count: arbeitnow.length },
        ],
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to fetch live job opportunities.';
    return NextResponse.json({ success: false, error: { message } }, { status: 500 });
  }
}
