export interface ResumeSectionScores {
  contact: number;
  summary: number;
  experience: number;
  projects: number;
  skills: number;
  education: number;
  certifications: number;
  formatting: number;
}

export interface ResumeParsedProfile {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  location: string | null;
  linkedinUrl: string | null;
  githubUrl: string | null;
  portfolioUrl: string | null;
  targetRoles: string[];
  experienceLevel: 'internship' | 'entry_level' | 'mid_level' | 'senior' | 'lead';
  yearsOfExperience: number | null;
  skills: string[];
  toolsAndFrameworks: string[];
  education: Array<{
    institution: string;
    degree: string;
    field?: string | null;
    graduationYear?: string | null;
  }>;
  experience: Array<{
    company: string;
    role: string;
    duration?: string | null;
    highlights: string[];
  }>;
  projects: Array<{
    name: string;
    techStack: string[];
    description: string;
  }>;
  certifications: string[];
}

export interface ResumeImprovementItem {
  section: string;
  priority: 'high' | 'medium' | 'low';
  issue: string;
  recommendation: string;
}

export interface ResumeRewrittenDescription {
  section: string;
  original: string;
  improved: string;
  impactReason: string;
}

export interface CareerRecommendationItem {
  role: string;
  fitScore: number;
  reason: string;
  nextSteps: string[];
}

export interface ResumeAnalysisResult {
  overallScore: number;
  atsScore: number;
  executiveSummary: string;
  sectionScores: ResumeSectionScores;
  parsedProfile: ResumeParsedProfile;
  strengths: string[];
  weaknesses: string[];
  missingSkills: string[];
  atsIssues: string[];
  actionableImprovements: ResumeImprovementItem[];
  rewrittenDescriptions: ResumeRewrittenDescription[];
  careerRecommendations: CareerRecommendationItem[];
}

export interface LiveJobOpportunity {
  title: string;
  company: string;
  companyWebsite: string | null;
  location: string | null;
  employmentType: string | null;
  remote: boolean;
  salaryRange: string | null;
  matchPercentage: number;
  matchedSkills: string[];
  missingSkills: string[];
  matchReasoning: string;
  descriptionSnippet: string;
  applyUrl: string;
  sourceUrl: string;
  sourceName: string;
  postedAt: string | null;
  verifiedAt: string;
  isOfficialCareerPortal?: boolean;
  availabilityStatus?: 'live_verified' | 'official_portal_unverified';
  countryPriority?: 'india' | 'global_remote' | 'international';
  workMode?: 'onsite' | 'hybrid' | 'remote';
  experienceTrack?: 'fresher' | 'internship' | 'experienced';
  state?: string | null;
  city?: string | null;
}

export interface PdfExtractionResult {
  text: string;
  pageCount: number;
  isScannedPdf: boolean;
  extractionMethod: 'pdf_text' | 'ocr_gemini_vision';
}
