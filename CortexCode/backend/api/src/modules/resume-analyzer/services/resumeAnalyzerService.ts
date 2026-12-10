import { AIGateway } from '../../ai/services/aiGateway';
import type { ResumeAnalysisResult } from '../types/resume.types';

function clampScore(value: unknown, fallback = 65): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export async function analyzeResumeWithAI(params: {
  extractedText: string;
  userId?: string;
}): Promise<ResumeAnalysisResult> {
  const { extractedText, userId } = params;
  const trimmedText = extractedText.slice(0, 24000);

  const systemPrompt = `You are a Principal Technical Recruiter and ATS Optimization Specialist.
Analyze the candidate's actual resume text and return ONLY valid JSON matching the exact schema requested.
Rules:
- Base every finding strictly on the provided resume text. Never invent degrees, employers, certifications, or metrics that are not in the resume.
- If a section (e.g. certifications or summary) is missing from the resume, reflect that honestly in sectionScores and weaknesses.
- Provide concrete, high-impact rewritten bullet points based on the candidate's real entries.`;

  const userPrompt = `Analyze this resume and return ONLY valid JSON with this exact structure:
{
  "overallScore": number (0-100),
  "atsScore": number (0-100),
  "executiveSummary": "2-3 sentence honest evaluation of the resume",
  "sectionScores": {
    "contact": number (0-100),
    "summary": number (0-100),
    "experience": number (0-100),
    "projects": number (0-100),
    "skills": number (0-100),
    "education": number (0-100),
    "certifications": number (0-100),
    "formatting": number (0-100)
  },
  "parsedProfile": {
    "fullName": string | null,
    "email": string | null,
    "phone": string | null,
    "location": string | null,
    "linkedinUrl": string | null,
    "githubUrl": string | null,
    "portfolioUrl": string | null,
    "targetRoles": ["string"],
    "experienceLevel": "internship" | "entry_level" | "mid_level" | "senior" | "lead",
    "yearsOfExperience": number | null,
    "skills": ["string"],
    "toolsAndFrameworks": ["string"],
    "education": [{ "institution": "string", "degree": "string", "field": "string | null", "graduationYear": "string | null" }],
    "experience": [{ "company": "string", "role": "string", "duration": "string | null", "highlights": ["string"] }],
    "projects": [{ "name": "string", "techStack": ["string"], "description": "string" }],
    "certifications": ["string"]
  },
  "strengths": ["string"],
  "weaknesses": ["string"],
  "missingSkills": ["string"],
  "atsIssues": ["string"],
  "actionableImprovements": [
    { "section": "string", "priority": "high" | "medium" | "low", "issue": "string", "recommendation": "string" }
  ],
  "rewrittenDescriptions": [
    { "section": "string", "original": "string", "improved": "string", "impactReason": "string" }
  ],
  "careerRecommendations": [
    { "role": "string", "fitScore": number (0-100), "reason": "string", "nextSteps": ["string"] }
  ]
}

RESUME TEXT:
${trimmedText}`;

  const gatewayRes = await AIGateway.generate({
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ],
    userId,
    requestType: 'resume_analysis',
    responseFormat: 'json',
    temperature: 0.2,
    maxTokens: 4096,
  });

  let parsedJson: Partial<ResumeAnalysisResult> = gatewayRes.json || {};
  if (!gatewayRes.json && gatewayRes.content) {
    const cleaned = gatewayRes.content
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    parsedJson = JSON.parse(cleaned) as Partial<ResumeAnalysisResult>;
  }

  const raw = parsedJson;
  const sectionScores: Partial<ResumeAnalysisResult['sectionScores']> = raw.sectionScores || {};
  const profile: Partial<ResumeAnalysisResult['parsedProfile']> = raw.parsedProfile || {};

  return {
    overallScore: clampScore(raw.overallScore, 70),
    atsScore: clampScore(raw.atsScore, 68),
    executiveSummary:
      typeof raw.executiveSummary === 'string' && raw.executiveSummary.trim()
        ? raw.executiveSummary.trim()
        : 'Resume analysis completed.',
    sectionScores: {
      contact: clampScore(sectionScores.contact, 75),
      summary: clampScore(sectionScores.summary, 60),
      experience: clampScore(sectionScores.experience, 65),
      projects: clampScore(sectionScores.projects, 70),
      skills: clampScore(sectionScores.skills, 70),
      education: clampScore(sectionScores.education, 75),
      certifications: clampScore(sectionScores.certifications, 40),
      formatting: clampScore(sectionScores.formatting, 72),
    },
    parsedProfile: {
      fullName: profile.fullName || null,
      email: profile.email || null,
      phone: profile.phone || null,
      location: profile.location || null,
      linkedinUrl: profile.linkedinUrl || null,
      githubUrl: profile.githubUrl || null,
      portfolioUrl: profile.portfolioUrl || null,
      targetRoles: Array.isArray(profile.targetRoles) ? profile.targetRoles : [],
      experienceLevel: profile.experienceLevel || 'entry_level',
      yearsOfExperience:
        typeof profile.yearsOfExperience === 'number' ? profile.yearsOfExperience : null,
      skills: Array.isArray(profile.skills) ? profile.skills : [],
      toolsAndFrameworks: Array.isArray(profile.toolsAndFrameworks)
        ? profile.toolsAndFrameworks
        : [],
      education: Array.isArray(profile.education) ? profile.education : [],
      experience: Array.isArray(profile.experience) ? profile.experience : [],
      projects: Array.isArray(profile.projects) ? profile.projects : [],
      certifications: Array.isArray(profile.certifications) ? profile.certifications : [],
    },
    strengths: Array.isArray(raw.strengths) ? raw.strengths : [],
    weaknesses: Array.isArray(raw.weaknesses) ? raw.weaknesses : [],
    missingSkills: Array.isArray(raw.missingSkills) ? raw.missingSkills : [],
    atsIssues: Array.isArray(raw.atsIssues) ? raw.atsIssues : [],
    actionableImprovements: Array.isArray(raw.actionableImprovements)
      ? raw.actionableImprovements
      : [],
    rewrittenDescriptions: Array.isArray(raw.rewrittenDescriptions)
      ? raw.rewrittenDescriptions
      : [],
    careerRecommendations: Array.isArray(raw.careerRecommendations)
      ? raw.careerRecommendations
      : [],
  };
}
