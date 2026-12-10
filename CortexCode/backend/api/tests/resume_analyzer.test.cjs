const fs = require('node:fs');
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { validatePdfUpload, extractResumeTextFromPdf } = require(
  path.resolve(__dirname, '../dist/modules/resume-analyzer/services/pdfExtractor.js')
);
const { scoreJobAgainstResume } = require(
  path.resolve(__dirname, '../dist/modules/resume-analyzer/services/liveJobMatcher.js')
);

test('validatePdfUpload rejects empty, non-PDF, and invalid magic-byte files', () => {
  const emptyRes = validatePdfUpload('resume.pdf', 'application/pdf', Buffer.alloc(0));
  assert.equal(emptyRes.valid, false);

  const extRes = validatePdfUpload('resume.docx', 'application/pdf', Buffer.from('%PDF-1.4 test'));
  assert.equal(extRes.valid, false);

  const sigRes = validatePdfUpload('resume.pdf', 'application/pdf', Buffer.from('NOT_A_PDF'));
  assert.equal(sigRes.valid, false);

  const validRes = validatePdfUpload('resume.pdf', 'application/pdf', Buffer.from('%PDF-1.4 valid content'));
  assert.equal(validRes.valid, true);
  assert.equal(typeof validRes.fileHash, 'string');
  assert.equal(validRes.fileHash.length, 64);
});

test('extractResumeTextFromPdf extracts native text from a valid PDF buffer', async () => {
  const samplePdfPath = path.resolve(
    __dirname,
    '../../../node_modules/pdf-parse/test/data/01-valid.pdf'
  );
  const pdfBuffer = fs.readFileSync(samplePdfPath);

  const extracted = await extractResumeTextFromPdf(pdfBuffer);
  assert.equal(extracted.isScannedPdf, false);
  assert.equal(extracted.extractionMethod, 'pdf_text');
  assert.ok(extracted.pageCount >= 1);
  assert.ok(extracted.text.length > 80);
});

test('scoreJobAgainstResume computes accurate skill match, missing skills, and preserves source provenance', () => {
  const profile = {
    fullName: 'Aarav Sharma',
    email: 'aarav@example.com',
    phone: null,
    location: 'Bengaluru, India',
    linkedinUrl: null,
    githubUrl: null,
    portfolioUrl: null,
    targetRoles: ['Full Stack Developer', 'Frontend Engineer'],
    experienceLevel: 'entry_level',
    yearsOfExperience: 1,
    skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL'],
    toolsAndFrameworks: ['Next.js', 'Tailwind CSS'],
    education: [],
    experience: [],
    projects: [],
    certifications: [],
  };

  const liveJob = {
    title: 'Full Stack Developer (React / TypeScript)',
    company: 'Verified Tech Corp',
    companyWebsite: null,
    location: 'Remote',
    employmentType: 'full_time',
    remote: true,
    salaryRange: null,
    description: 'Looking for a Full Stack Developer skilled in TypeScript, React, Node.js, and GraphQL.',
    tags: ['TypeScript', 'React', 'GraphQL', 'Kubernetes'],
    applyUrl: 'https://remotive.com/remote-jobs/software-dev/full-stack-developer-123',
    sourceUrl: 'https://remotive.com/api/remote-jobs',
    sourceName: 'Remotive Live API',
    postedAt: '2026-12-09T10:00:00Z',
    verifiedAt: '2026-12-10T00:00:00Z',
  };

  const scored = scoreJobAgainstResume(liveJob, profile);
  assert.ok(scored.matchPercentage >= 60);
  assert.ok(scored.matchedSkills.includes('TypeScript'));
  assert.ok(scored.matchedSkills.includes('React'));
  assert.ok(scored.matchedSkills.includes('Node.js'));
  assert.ok(scored.missingSkills.includes('GraphQL'));
  assert.equal(scored.salaryRange, null);
  assert.equal(scored.applyUrl, liveJob.applyUrl);
  assert.equal(scored.sourceName, 'Remotive Live API');
});
