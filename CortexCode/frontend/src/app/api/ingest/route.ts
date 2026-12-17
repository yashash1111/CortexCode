import { NextRequest, NextResponse } from 'next/server';
import zlib from 'node:zlib';

export const runtime = 'nodejs';

const MAX_FILE_BYTES = (Number(process.env.MAX_INGEST_FILE_MB) || 25) * 1024 * 1024;
const MAX_ZIP_ENTRIES = 60;
const MAX_EXTRACTED_TEXT_CHARS = 24000;

interface ZipEntry {
  name: string;
  compressionMethod: number;
  compressedData: Buffer;
}

function parseZipLocalEntries(buf: Buffer): ZipEntry[] {
  const entries: ZipEntry[] = [];
  let offset = 0;

  while (offset + 30 <= buf.length && entries.length < MAX_ZIP_ENTRIES) {
    if (buf.readUInt32LE(offset) !== 0x04034b50) break;

    const flags = buf.readUInt16LE(offset + 6);
    const compressionMethod = buf.readUInt16LE(offset + 8);
    const compressedSize = buf.readUInt32LE(offset + 18);
    const fileNameLen = buf.readUInt16LE(offset + 26);
    const extraLen = buf.readUInt16LE(offset + 28);

    const nameStart = offset + 30;
    const dataStart = nameStart + fileNameLen + extraLen;
    if (dataStart > buf.length) break;

    const rawName = buf.subarray(nameStart, nameStart + fileNameLen).toString('utf8');
    // Path traversal & unsafe entry guard
    const safeName = rawName.replace(/^\/+/, '');
    if (!safeName || safeName.includes('..') || safeName.endsWith('/')) {
      if ((flags & 0x08) !== 0) break;
      offset = dataStart + compressedSize;
      continue;
    }

    if ((flags & 0x08) !== 0 && compressedSize === 0) {
      // Data descriptor mode — stop cleanly rather than guessing bounds
      break;
    }

    const dataEnd = Math.min(buf.length, dataStart + compressedSize);
    entries.push({
      name: safeName,
      compressionMethod,
      compressedData: buf.subarray(dataStart, dataEnd),
    });

    offset = dataEnd;
  }

  return entries;
}

function inflateZipEntry(entry: ZipEntry): Buffer | null {
  try {
    if (entry.compressionMethod === 0) return entry.compressedData;
    if (entry.compressionMethod === 8) return zlib.inflateRawSync(entry.compressedData);
    return null;
  } catch {
    return null;
  }
}

function stripXmlTags(xml: string): string {
  return xml
    .replace(/<\/(w:p|a:p|p|tr|row|si|t)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function POST(req: NextRequest) {
  try {
    const formData = await req.formData();
    const file = formData.get('file');
    if (!file || !(file instanceof File)) {
      return NextResponse.json(
        { success: false, error: { message: 'No file provided in form-data.' } },
        { status: 400 }
      );
    }

    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json(
        {
          success: false,
          error: {
            message: `File "${file.name}" exceeds the ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB limit.`,
          },
        },
        { status: 413 }
      );
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const lowerName = file.name.toLowerCase();
    const mimeType = file.type || 'application/octet-stream';

    // 1. PDF extraction (+ multimodal inlineData fallback if scanned)
    if (lowerName.endsWith('.pdf') || mimeType === 'application/pdf') {
      let extractedText = '';
      try {
        const pdfParse = (await import('pdf-parse')).default;
        const parsed = await pdfParse(buffer);
        extractedText = (parsed?.text || '').trim().slice(0, MAX_EXTRACTED_TEXT_CHARS);
      } catch {
        extractedText = '';
      }

      const needsMultimodalFallback = extractedText.length < 40 && buffer.length <= 10 * 1024 * 1024;
      return NextResponse.json({
        success: true,
        data: {
          name: file.name,
          mimeType: 'application/pdf',
          kind: 'pdf',
          extractedText: extractedText || '[Scanned or image-based PDF attached for multimodal inspection]',
          mediaPart: needsMultimodalFallback
            ? { mimeType: 'application/pdf', data: buffer.toString('base64'), name: file.name }
            : undefined,
        },
      });
    }

    // 2. Office documents (DOCX, PPTX, XLSX) & ZIP archives
    if (
      lowerName.endsWith('.docx') ||
      lowerName.endsWith('.pptx') ||
      lowerName.endsWith('.xlsx') ||
      lowerName.endsWith('.zip')
    ) {
      const entries = parseZipLocalEntries(buffer);
      if (lowerName.endsWith('.docx') || lowerName.endsWith('.pptx') || lowerName.endsWith('.xlsx')) {
        const textChunks: string[] = [];
        for (const e of entries) {
          if (
            (lowerName.endsWith('.docx') && e.name === 'word/document.xml') ||
            (lowerName.endsWith('.pptx') && /^ppt\/slides\/slide\d+\.xml$/i.test(e.name)) ||
            (lowerName.endsWith('.xlsx') && /xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/i.test(e.name))
          ) {
            const raw = inflateZipEntry(e);
            if (raw) textChunks.push(stripXmlTags(raw.toString('utf8')));
          }
        }
        const combined = textChunks.join('\n\n').slice(0, MAX_EXTRACTED_TEXT_CHARS);
        return NextResponse.json({
          success: true,
          data: {
            name: file.name,
            mimeType,
            kind: 'document',
            extractedText: combined || `[Document ${file.name} uploaded — no readable XML text found]`,
          },
        });
      }

      // Generic ZIP repository archive
      const codeParts: string[] = [];
      const fileList = entries.map((e) => e.name);
      codeParts.push(`Archive "${file.name}" (${fileList.length} files):\n${fileList.join('\n')}`);
      for (const e of entries) {
        if (/\.(ts|tsx|js|jsx|py|java|go|rs|cpp|c|cs|md|json|sql|yaml|yml|txt|css|html)$/i.test(e.name)) {
          const raw = inflateZipEntry(e);
          if (raw && raw.length > 0 && raw.length < 100_000) {
            codeParts.push(`\n--- ${e.name} ---\n${raw.toString('utf8').slice(0, 3000)}`);
          }
        }
        if (codeParts.join('\n').length >= MAX_EXTRACTED_TEXT_CHARS) break;
      }
      return NextResponse.json({
        success: true,
        data: {
          name: file.name,
          mimeType,
          kind: 'archive',
          extractedText: codeParts.join('\n').slice(0, MAX_EXTRACTED_TEXT_CHARS),
        },
      });
    }

    // 3. Images, Audio, and Video — return base64 mediaPart for Gemini multimodal analysis
    if (mimeType.startsWith('image/') || mimeType.startsWith('audio/') || mimeType.startsWith('video/')) {
      const canInline = buffer.length <= 18 * 1024 * 1024;
      return NextResponse.json({
        success: true,
        data: {
          name: file.name,
          mimeType,
          kind: mimeType.startsWith('image/') ? 'image' : mimeType.startsWith('audio/') ? 'audio' : 'video',
          extractedText: `[${mimeType.split('/')[0].toUpperCase()} attached: ${file.name} (${Math.round(buffer.length / 1024)} KB)]`,
          mediaPart: canInline
            ? { mimeType, data: buffer.toString('base64'), name: file.name }
            : undefined,
        },
      });
    }

    // 4. Plain text / CSV / Source code
    const text = buffer.toString('utf8').slice(0, MAX_EXTRACTED_TEXT_CHARS);
    return NextResponse.json({
      success: true,
      data: {
        name: file.name,
        mimeType,
        kind: 'text',
        extractedText: text,
      },
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { success: false, error: { message: err instanceof Error ? err.message : 'File ingestion failed.' } },
      { status: 500 }
    );
  }
}
