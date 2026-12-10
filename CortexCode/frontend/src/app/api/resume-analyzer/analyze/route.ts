import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';

export const runtime = 'nodejs';

const MAX_RESUME_PDF_BYTES = 10 * 1024 * 1024;
const MIN_NATIVE_TEXT_CHARS = 80;

async function extractPdfTextWithOcrFallback(buffer: Buffer, apiKey: string) {
  let nativeText = '';
  let pageCount = 1;

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const pdfParse = require('pdf-parse/lib/pdf-parse') as (
      dataBuffer: Buffer
    ) => Promise<{ text: string; numpages: number }>;
    const parsed = await pdfParse(buffer);
    nativeText = (parsed.text || '').trim();
    pageCount = parsed.numpages || 1;
  } catch {
    nativeText = '';
  }

  if (nativeText.replace(/\s+/g, '').length >= MIN_NATIVE_TEXT_CHARS) {
    return {
      text: nativeText,
      pageCount,
      isScannedPdf: false,
      extractionMethod: 'pdf_text' as const,
    };
  }

  if (!apiKey) {
    throw new Error(
      'This PDF appears to be scanned/image-based and requires OCR, but GEMINI_API_KEY is not configured.'
    );
  }

  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const ocrRes = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: 'Extract all text verbatim from this resume PDF document. Preserve section headings, bullet points, dates, links, emails, projects, education, certifications, and skills accurately. Return plain readable text only.',
            },
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: buffer.toString('base64'),
              },
            },
          ],
        },
      ],
      generationConfig: { temperature: 0.1, maxOutputTokens: 8192 },
    }),
  });

  const ocrJson = await ocrRes.json().catch(() => ({}));
  const parts = ocrJson?.candidates?.[0]?.content?.parts || [];
  const extracted = parts.map((p: { text?: string }) => p.text || '').join('\n').trim();

  if (!ocrRes.ok || extracted.replace(/\s+/g, '').length < 20) {
    throw new Error(
      ocrJson?.error?.message || 'OCR could not extract readable text from the scanned PDF.'
    );
  }

  return {
    text: extracted,
    pageCount,
    isScannedPdf: true,
    extractionMethod: 'ocr_gemini_vision' as const,
  };
}

function clampScore(value: unknown, fallback = 65): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

async function analyzeResumeWithGemini(extractedText: string, apiKey: string) {
  const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const prompt = `You are a Principal Technical Recruiter and ATS Optimization Specialist.
Analyze the candidate's actual resume text and return ONLY valid JSON (no markdown fences) matching this exact structure:
{
  "overallScore": number (0-100),
  "atsScore": number (0-100),
  "executiveSummary": "2-3 sentence honest evaluation",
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

Rules:
- Base every finding strictly on the provided resume text. Never invent degrees, employers, certifications, or metrics.
- Provide concrete rewritten bullet points based on the candidate's real entries.

RESUME TEXT:
${extractedText.slice(0, 24000)}`;

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.2,
        maxOutputTokens: 8192,
        responseMimeType: 'application/json',
      },
    }),
  });

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error?.message || `Gemini API error (HTTP ${res.status})`);
  }

  const rawText = (json?.candidates?.[0]?.content?.parts || [])
    .map((p: { text?: string }) => p.text || '')
    .join('')
    .trim();

  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```$/i, '')
    .trim();

  const parsed = JSON.parse(cleaned);
  const ss = parsed.sectionScores || {};
  const prof = parsed.parsedProfile || {};

  return {
    overallScore: clampScore(parsed.overallScore, 70),
    atsScore: clampScore(parsed.atsScore, 68),
    executiveSummary:
      typeof parsed.executiveSummary === 'string' && parsed.executiveSummary.trim()
        ? parsed.executiveSummary.trim()
        : 'Comprehensive resume analysis completed.',
    sectionScores: {
      contact: clampScore(ss.contact, 75),
      summary: clampScore(ss.summary, 60),
      experience: clampScore(ss.experience, 65),
      projects: clampScore(ss.projects, 70),
      skills: clampScore(ss.skills, 70),
      education: clampScore(ss.education, 75),
      certifications: clampScore(ss.certifications, 40),
      formatting: clampScore(ss.formatting, 72),
    },
    parsedProfile: {
      fullName: prof.fullName || null,
      email: prof.email || null,
      phone: prof.phone || null,
      location: prof.location || null,
      linkedinUrl: prof.linkedinUrl || null,
      githubUrl: prof.githubUrl || null,
      portfolioUrl: prof.portfolioUrl || null,
      targetRoles: Array.isArray(prof.targetRoles) ? prof.targetRoles : [],
      experienceLevel: prof.experienceLevel || 'entry_level',
      yearsOfExperience: typeof prof.yearsOfExperience === 'number' ? prof.yearsOfExperience : null,
      skills: Array.isArray(prof.skills) ? prof.skills : [],
      toolsAndFrameworks: Array.isArray(prof.toolsAndFrameworks) ? prof.toolsAndFrameworks : [],
      education: Array.isArray(prof.education) ? prof.education : [],
      experience: Array.isArray(prof.experience) ? prof.experience : [],
      projects: Array.isArray(prof.projects) ? prof.projects : [],
      certifications: Array.isArray(prof.certifications) ? prof.certifications : [],
    },
    strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
    weaknesses: Array.isArray(parsed.weaknesses) ? parsed.weaknesses : [],
    missingSkills: Array.isArray(parsed.missingSkills) ? parsed.missingSkills : [],
    atsIssues: Array.isArray(parsed.atsIssues) ? parsed.atsIssues : [],
    actionableImprovements: Array.isArray(parsed.actionableImprovements)
      ? parsed.actionableImprovements
      : [],
    rewrittenDescriptions: Array.isArray(parsed.rewrittenDescriptions)
      ? parsed.rewrittenDescriptions
      : [],
    careerRecommendations: Array.isArray(parsed.careerRecommendations)
      ? parsed.careerRecommendations
      : [],
  };
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('resume');

    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: { message: 'Please upload a PDF resume file.' } },
        { status: 400 }
      );
    }

    if (!file.name.toLowerCase().endsWith('.pdf')) {
      return NextResponse.json(
        { success: false, error: { message: 'Only .pdf resume files are supported.' } },
        { status: 400 }
      );
    }

    if (file.size === 0 || file.size > MAX_RESUME_PDF_BYTES) {
      return NextResponse.json(
        { success: false, error: { message: 'Resume PDF must be between 1 byte and 10 MB.' } },
        { status: 400 }
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return NextResponse.json(
        { success: false, error: { message: 'Invalid PDF signature. File is not a valid PDF.' } },
        { status: 400 }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: { message: 'GEMINI_API_KEY is required for AI resume analysis.' } },
        { status: 503 }
      );
    }

    const extraction = await extractPdfTextWithOcrFallback(buffer, apiKey);
    const analysis = await analyzeResumeWithGemini(extraction.text, apiKey);

    const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');

    return NextResponse.json({
      success: true,
      data: {
        id: `ra-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        fileName: file.name,
        fileSize: file.size,
        fileHash,
        status: 'completed',
        progress: 100,
        extractionMethod: extraction.extractionMethod,
        isScannedPdf: extraction.isScannedPdf,
        pageCount: extraction.pageCount,
        extractedText: extraction.text,
        overallScore: analysis.overallScore,
        atsScore: analysis.atsScore,
        sectionScores: analysis.sectionScores,
        parsedProfile: analysis.parsedProfile,
        analysisResult: analysis,
        createdAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to analyze resume PDF.';
    return NextResponse.json({ success: false, error: { message } }, { status: 500 });
  }
}
