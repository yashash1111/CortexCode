import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';

export const MAX_SUPPORT_ATTACHMENTS = 5;
export const MAX_SUPPORT_FILE_BYTES = 10 * 1024 * 1024; // 10 MB per file

export const ALLOWED_SUPPORT_EXTENSIONS = new Set([
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'svg',
  'bmp',
  'ico',
  'avif',
  'doc',
  'docx',
  'rtf',
  'txt',
  'csv',
  'md',
  'json',
  'log',
  'zip',
  'tar',
  'gz',
  'tgz',
  '7z',
  'rar',
  'xls',
  'xlsx',
  'ppt',
  'pptx',
  'mp3',
  'wav',
  'ogg',
  'm4a',
  'aac',
  'flac',
  'mp4',
  'webm',
  'mov',
  'avi',
  'mkv',
  'ts',
  'tsx',
  'js',
  'jsx',
  'py',
  'yml',
  'yaml',
  'xml',
  'html',
  'css',
  'sql',
  'sh',
]);

export const ALLOWED_SUPPORT_MIMES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/svg+xml',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/avif',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/rtf',
  'text/rtf',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain',
  'text/csv',
  'text/markdown',
  'text/html',
  'text/css',
  'text/xml',
  'text/yaml',
  'application/xml',
  'application/x-yaml',
  'application/json',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-tar',
  'application/gzip',
  'application/x-7z-compressed',
  'application/vnd.rar',
  'audio/mpeg',
  'audio/wav',
  'audio/ogg',
  'audio/mp4',
  'audio/aac',
  'audio/flac',
  'audio/webm',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/x-msvideo',
  'video/x-matroska',
  'application/octet-stream', // allowed only when extension is strictly in ALLOWED_SUPPORT_EXTENSIONS
]);

const SUPPORT_UPLOADS_ROOT = path.resolve(process.cwd(), 'uploads', 'support');

function getSigningSecret(): string {
  const secret = (
    process.env.SUPPORT_ATTACHMENT_SECRET ||
    process.env.JWT_SECRET ||
    process.env.ENCRYPTION_KEY ||
    ''
  ).trim();
  if (secret) return secret;
  if (process.env.NODE_ENV === 'production') {
    const err: any = new Error('Support attachment signing secret is not configured in production.');
    err.status = 503;
    throw err;
  }
  return 'dev-only-support-attachment-secret-do-not-use-in-prod';
}

export function sanitizeFileName(originalName: string): string {
  const base = path.basename(originalName || 'attachment');
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'attachment';
}

export function validateSupportFiles(files: Express.Multer.File[]): { valid: true } | { valid: false; reason: string } {
  if (!Array.isArray(files) || files.length === 0) {
    return { valid: true };
  }
  if (files.length > MAX_SUPPORT_ATTACHMENTS) {
    return {
      valid: false,
      reason: `A maximum of ${MAX_SUPPORT_ATTACHMENTS} attachments per message is allowed.`,
    };
  }
  for (const file of files) {
    if (file.size > MAX_SUPPORT_FILE_BYTES) {
      return {
        valid: false,
        reason: `File "${file.originalname}" exceeds the 10 MB limit.`,
      };
    }
    const ext = file.originalname.split('.').pop()?.toLowerCase() || '';
    if (!ALLOWED_SUPPORT_EXTENSIONS.has(ext)) {
      return {
        valid: false,
        reason: `File type ".${ext || 'unknown'}" is not permitted for security reasons.`,
      };
    }
    const mimeOk = ALLOWED_SUPPORT_MIMES.has(file.mimetype) || file.mimetype.startsWith('text/');
    if (!mimeOk) {
      return {
        valid: false,
        reason: `Unsupported MIME type "${file.mimetype}" for "${file.originalname}".`,
      };
    }
    if (ext === 'pdf' && file.buffer && file.buffer.length >= 5) {
      if (file.buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return {
          valid: false,
          reason: `File "${file.originalname}" has an invalid PDF header.`,
        };
      }
    }
  }
  return { valid: true };
}

export async function savePrivateSupportFile(
  ticketId: string,
  file: Express.Multer.File
): Promise<{
  storagePath: string;
  sha256: string;
  safeFileName: string;
  originalFileName: string;
  fileData: Buffer;
}> {
  const safeFileName = sanitizeFileName(file.originalname);
  const originalFileName = path.basename(file.originalname || safeFileName).slice(0, 255) || safeFileName;
  const storedName = `${uuidv4()}_${safeFileName}`;
  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const storagePath = `db://support/${ticketId}/${storedName}`;

  // Best-effort local cache; PostgreSQL SupportTicketAttachment.fileData is the durable source of truth
  try {
    const dir = path.join(SUPPORT_UPLOADS_ROOT, ticketId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, storedName), file.buffer);
  } catch {
    // Non-fatal on ephemeral/read-only container filesystems
  }

  return { storagePath, sha256, safeFileName, originalFileName, fileData: file.buffer };
}

// Default 10-year TTL so original support attachments never expire for authorized users/admins
export const PERMANENT_ATTACHMENT_TTL_SEC = 60 * 60 * 24 * 365 * 10;

export function buildSignedAttachmentUrl(
  attachmentId: string,
  viewerUserId: string,
  expiresInSec = PERMANENT_ATTACHMENT_TTL_SEC
): { previewUrl: string; downloadUrl: string; expiresAt: number } {
  const exp = Math.floor(Date.now() / 1000) + expiresInSec;
  const payload = `${attachmentId}:${viewerUserId}:${exp}`;
  const sig = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
  const qs = `uid=${encodeURIComponent(viewerUserId)}&exp=${exp}&sig=${sig}`;
  return {
    previewUrl: `/api/support/attachments/${attachmentId}?${qs}`,
    downloadUrl: `/api/support/attachments/${attachmentId}?${qs}&download=1`,
    expiresAt: exp,
  };
}

export function verifySignedAttachmentToken(params: {
  attachmentId: string;
  uid: string;
  exp: number;
  sig: string;
}): boolean {
  if (!params.attachmentId || !params.uid || !params.sig || !Number.isFinite(params.exp)) {
    return false;
  }
  if (Math.floor(Date.now() / 1000) > params.exp) {
    return false;
  }
  const payload = `${params.attachmentId}:${params.uid}:${params.exp}`;
  const expected = crypto.createHmac('sha256', getSigningSecret()).update(payload).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(params.sig, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

export function inferSupportMimeFromFileName(fileName: string, currentMime?: string | null): string {
  const mime = (currentMime || '').trim().toLowerCase();
  if (mime && mime !== 'application/octet-stream') return mime;
  const ext = path.extname(fileName || '').replace(/^\./, '').toLowerCase();
  const map: Record<string, string> = {
    pdf: 'application/pdf',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    svg: 'image/svg+xml',
    bmp: 'image/bmp',
    ico: 'image/x-icon',
    avif: 'image/avif',
    txt: 'text/plain',
    log: 'text/plain',
    md: 'text/markdown',
    csv: 'text/csv',
    json: 'application/json',
    xml: 'application/xml',
    yml: 'text/yaml',
    yaml: 'text/yaml',
    rtf: 'application/rtf',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    flac: 'audio/flac',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo',
    mkv: 'video/x-matroska',
    html: 'text/html',
    css: 'text/css',
    ts: 'text/plain',
    tsx: 'text/plain',
    js: 'text/plain',
    jsx: 'text/plain',
    py: 'text/plain',
    sql: 'text/plain',
    sh: 'text/plain',
  };
  return map[ext] || mime || 'application/octet-stream';
}

export function isInlinePreviewableMime(mimeType: string): boolean {
  return (
    mimeType.startsWith('image/') ||
    mimeType === 'application/pdf' ||
    mimeType.startsWith('text/') ||
    mimeType.startsWith('audio/') ||
    mimeType.startsWith('video/') ||
    mimeType === 'application/json' ||
    mimeType === 'application/xml'
  );
}
