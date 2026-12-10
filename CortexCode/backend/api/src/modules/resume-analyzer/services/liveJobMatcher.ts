import axios from 'axios';
import type { LiveJobOpportunity, ResumeParsedProfile } from '../types/resume.types';

interface RawExternalJob {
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

function normalizeUrl(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

async function fetchRemotiveJobs(searchQuery: string): Promise<RawExternalJob[]> {
  const verifiedAt = new Date().toISOString();
  try {
    const endpoint = `https://remotive.com/api/remote-jobs?search=${encodeURIComponent(searchQuery)}&limit=15`;
    const res = await axios.get(endpoint, { timeout: 6500 });
    const jobs = Array.isArray(res.data?.jobs) ? res.data.jobs : [];
    return jobs
      .map((j: Record<string, unknown>): RawExternalJob | null => {
        const applyUrl = normalizeUrl(String(j.url || ''));
        if (!applyUrl || !j.title || !j.company_name) return null;
        return {
          title: String(j.title).trim(),
          company: String(j.company_name).trim(),
          companyWebsite: normalizeUrl(j.company_logo ? null : null),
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
      .filter((item: RawExternalJob | null): item is RawExternalJob => item !== null);
  } catch {
    return [];
  }
}

async function fetchArbeitnowJobs(): Promise<RawExternalJob[]> {
  const verifiedAt = new Date().toISOString();
  try {
    const endpoint = 'https://www.arbeitnow.com/api/job-board-api';
    const res = await axios.get(endpoint, { timeout: 6500 });
    const jobs = Array.isArray(res.data?.data) ? res.data.data : [];
    return jobs
      .slice(0, 25)
      .map((j: Record<string, unknown>): RawExternalJob | null => {
        const applyUrl = normalizeUrl(String(j.url || ''));
        if (!applyUrl || !j.title || !j.company_name) return null;
        const jobTypes = Array.isArray(j.job_types) ? j.job_types.map(String).join(', ') : null;
        return {
          title: String(j.title).trim(),
          company: String(j.company_name).trim(),
          companyWebsite: null,
          location: j.location ? String(j.location) : null,
          employmentType: jobTypes || null,
          remote: Boolean(j.remote),
          salaryRange: null, // Arbeitnow does not provide structured salary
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
      .filter((item: RawExternalJob | null): item is RawExternalJob => item !== null);
  } catch {
    return [];
  }
}

async function fetchTheMuseJobs(level: string): Promise<RawExternalJob[]> {
  const verifiedAt = new Date().toISOString();
  try {
    const museLevel =
      level === 'internship'
        ? 'Internship'
        : level === 'entry_level'
          ? 'Entry Level'
          : level === 'senior' || level === 'lead'
            ? 'Senior Level'
            : 'Mid Level';
    const endpoint = `https://www.themuse.com/api/public/jobs?category=Software%20Engineering&level=${encodeURIComponent(museLevel)}&page=0`;
    const res = await axios.get(endpoint, { timeout: 6500 });
    const jobs = Array.isArray(res.data?.results) ? res.data.results : [];
    return jobs
      .slice(0, 15)
      .map((j: Record<string, unknown>): RawExternalJob | null => {
        const refs = (j.refs || {}) as Record<string, unknown>;
        const companyObj = (j.company || {}) as Record<string, unknown>;
        const applyUrl = normalizeUrl(String(refs.landing_page || ''));
        const companyName = companyObj.name ? String(companyObj.name).trim() : '';
        if (!applyUrl || !j.name || !companyName) return null;
        const locations = Array.isArray(j.locations)
          ? j.locations.map((l: Record<string, unknown>) => String(l.name || '')).filter(Boolean)
          : [];
        const levels = Array.isArray(j.levels)
          ? j.levels.map((l: Record<string, unknown>) => String(l.name || '')).filter(Boolean)
          : [];

        return {
          title: String(j.name).trim(),
          company: companyName,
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
      .filter((item: RawExternalJob | null): item is RawExternalJob => item !== null);
  } catch {
    return [];
  }
}

export function scoreJobAgainstResume(
  job: RawExternalJob,
  profile: ResumeParsedProfile
): LiveJobOpportunity {
  const candidateSkills = Array.from(
    new Set([...(profile.skills || []), ...(profile.toolsAndFrameworks || [])].map((s) => s.trim()).filter(Boolean))
  );
  const jobHaystack = `${job.title} ${job.tags.join(' ')} ${job.description}`.toLowerCase();

  const matchedSkills: string[] = [];
  for (const skill of candidateSkills) {
    const token = skill.toLowerCase();
    if (token.length >= 2 && jobHaystack.includes(token)) {
      matchedSkills.push(skill);
    }
  }

  const missingSkills = job.tags
    .filter((tag) => {
      const t = tag.trim().toLowerCase();
      return t.length >= 2 && !candidateSkills.some((s) => s.toLowerCase() === t);
    })
    .slice(0, 6);

  const roleMatch = (profile.targetRoles || []).some((role) => {
    const words = role.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
    return words.some((w) => job.title.toLowerCase().includes(w));
  });

  const skillRatio = candidateSkills.length > 0 ? matchedSkills.length / Math.min(candidateSkills.length, 8) : 0.25;
  const rawScore = 38 + Math.round(skillRatio * 45) + (roleMatch ? 14 : 0);
  const matchPercentage = Math.max(25, Math.min(97, rawScore));

  const matchReasoning =
    matchedSkills.length > 0
      ? `Matched ${matchedSkills.length} resume skill${matchedSkills.length > 1 ? 's' : ''} (${matchedSkills.slice(0, 4).join(', ')})${roleMatch ? ' and aligns with your target role' : ''}.`
      : roleMatch
        ? 'Job title aligns with your target role; review missing domain keywords before applying.'
        : 'Partial transferable alignment based on software engineering fundamentals.';

  return {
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
    matchReasoning,
    descriptionSnippet:
      job.description.slice(0, 260) + (job.description.length > 260 ? '...' : ''),
    applyUrl: job.applyUrl,
    sourceUrl: job.sourceUrl,
    sourceName: job.sourceName,
    postedAt: job.postedAt,
    verifiedAt: job.verifiedAt,
  };
}

export async function findLiveMatchingJobs(
  profile: ResumeParsedProfile,
  limit = 12
): Promise<{
  jobs: LiveJobOpportunity[];
  sourcesQueried: string[];
}> {
  const primaryQuery =
    profile.targetRoles?.[0] || profile.skills?.[0] || 'software developer';

  const [remotive, arbeitnow, muse] = await Promise.all([
    fetchRemotiveJobs(primaryQuery),
    fetchArbeitnowJobs(),
    fetchTheMuseJobs(profile.experienceLevel || 'entry_level'),
  ]);

  const combined = [...remotive, ...muse, ...arbeitnow];
  const seenUrls = new Set<string>();
  const uniqueJobs: RawExternalJob[] = [];

  for (const job of combined) {
    if (!seenUrls.has(job.applyUrl)) {
      seenUrls.add(job.applyUrl);
      uniqueJobs.push(job);
    }
  }

  const scored = uniqueJobs
    .map((job) => scoreJobAgainstResume(job, profile))
    .sort((a, b) => b.matchPercentage - a.matchPercentage)
    .slice(0, limit);

  return {
    jobs: scored,
    sourcesQueried: ['Remotive Live API', 'The Muse Live API', 'Arbeitnow Live API'],
  };
}
