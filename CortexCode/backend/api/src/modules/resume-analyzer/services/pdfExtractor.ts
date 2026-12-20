import axios from 'axios';
import crypto from 'crypto';
// Use internal parser entry to avoid pdf-parse's index.js self-test side effect
// eslint-disable-next-line @typescript-eslint/no-var-requires
const pdfParse = require('pdf-parse/lib/pdf-parse') as (
  dataBuffer: Buffer
) => Promise<{ text: string; numpages: number }>;
import type { PdfExtractionResult } from '../types/resume.types';

export const MAX_RESUME_PDF_BYTES = 10 * 1024 * 1024; // 10 MB
const MIN_NATIVE_TEXT_CHARS = 80;

export function validatePdfUpload(
  originalName: string,
  mimeType: string,
  buffer: Buffer
): { valid: true; fileHash: string } | { valid: false; reason: string } {
  if (!buffer || buffer.length === 0) {
    return { valid: false, reason: 'Uploaded file is empty.' };
  }
  if (buffer.length > MAX_RESUME_PDF_BYTES) {
    return { valid: false, reason: 'Resume PDF exceeds the 10 MB maximum file size.' };
  }
  const lowerName = (originalName || '').toLowerCase();
  if (!lowerName.endsWith('.pdf')) {
    return { valid: false, reason: 'Only .pdf resume files are supported.' };
  }
  if (mimeType && mimeType !== 'application/pdf' && mimeType !== 'application/octet-stream') {
    return { valid: false, reason: `Unsupported MIME type "${mimeType}". Expected application/pdf.` };
  }
  // Verify PDF magic bytes (%PDF-)
  const header = buffer.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    return { valid: false, reason: 'Invalid PDF file signature. File content is not a valid PDF.' };
  }

  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  return { valid: true, fileHash };
}

async function runGeminiPdfOcr(buffer: Buffer): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      'This PDF appears to be scanned/image-based and requires OCR, but GEMINI_API_KEY is not configured.'
    );
  }

  const base64Pdf = buffer.toString('base64');
  const model = process.env.GEMINI_OCR_MODEL || process.env.GEMINI_MODEL || 'gemini-3-flash-preview';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

  const response = await axios.post(
    endpoint,
    {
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
                data: base64Pdf,
              },
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 8192,
      },
    },
    {
      timeout: 45000,
      headers: {
        'x-goog-api-key': apiKey,
      },
    }
  );

  const parts = response.data?.candidates?.[0]?.content?.parts || [];
  const extracted = parts
    .map((p: { text?: string }) => p.text || '')
    .join('\n')
    .trim();

  if (!extracted || extracted.replace(/\s+/g, '').length < 20) {
    throw new Error('OCR could not extract readable text from the scanned PDF.');
  }

  return extracted;
}

export async function extractResumeTextFromPdf(buffer: Buffer): Promise<PdfExtractionResult> {
  let nativeText = '';
  let pageCount = 1;

  try {
    const parsed = await pdfParse(buffer);
    nativeText = (parsed.text || '').trim();
    pageCount = parsed.numpages || 1;
  } catch (err: unknown) {
    console.warn('[pdfExtractor] Native PDF parse fallback to OCR:', err instanceof Error ? err.message : String(err));
    nativeText = '';
  }

  const meaningfulLength = nativeText.replace(/\s+/g, '').length;
  if (meaningfulLength >= MIN_NATIVE_TEXT_CHARS) {
    return {
      text: nativeText,
      pageCount,
      isScannedPdf: false,
      extractionMethod: 'pdf_text',
    };
  }

  // Fallback to Gemini Multimodal Vision OCR for scanned/image-only PDFs
  const ocrText = await runGeminiPdfOcr(buffer);
  return {
    text: ocrText,
    pageCount,
    isScannedPdf: true,
    extractionMethod: 'ocr_gemini_vision',
  };
}
