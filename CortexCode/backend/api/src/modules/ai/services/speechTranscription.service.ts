import axios from 'axios';

function cleanSecret(val: string | undefined): string | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export interface TranscriptionResult {
  text: string;
  provider: 'groq' | 'gemini';
  model: string;
}

const GEMINI_AUDIO_MODELS = ['gemini-2.5-flash', 'gemini-2.0-flash'];

const ALLOWED_AUDIO_MIME_PREFIXES = [
  'audio/webm',
  'audio/ogg',
  'audio/mp4',
  'audio/mpeg',
  'audio/mp3',
  'audio/wav',
  'audio/x-wav',
  'audio/aac',
  'audio/m4a',
  'audio/x-m4a',
  'video/webm', // some browsers label MediaRecorder audio/webm as video/webm
];

export function isSupportedAudioMime(mimeType: string): boolean {
  const base = (mimeType || '').split(';')[0].trim().toLowerCase();
  return ALLOWED_AUDIO_MIME_PREFIXES.includes(base);
}

export function normalizeAudioMime(mimeType: string): string {
  const base = (mimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'audio/x-wav') return 'audio/wav';
  if (base === 'audio/mp3') return 'audio/mpeg';
  return base || 'audio/webm';
}

export class SpeechTranscriptionService {
  static getAvailability(): { available: boolean; groq: boolean; gemini: boolean } {
    const groqKey = cleanSecret(process.env.GROQ_API_KEY);
    const geminiKey = cleanSecret(process.env.GEMINI_API_KEY) || cleanSecret(process.env.GOOGLE_API_KEY);
    const groq = Boolean(groqKey && groqKey !== 'dummy');
    const gemini = Boolean(geminiKey && geminiKey !== 'dummy');
    return { available: groq || gemini, groq, gemini };
  }

  static async transcribeAudio(params: {
    buffer: Buffer;
    mimeType: string;
    language?: string;
    filename?: string;
  }): Promise<TranscriptionResult> {
    if (!params.buffer || params.buffer.length === 0) {
      const err: any = new Error('Audio recording is empty.');
      err.status = 400;
      throw err;
    }

    const { groq, gemini } = this.getAvailability();
    if (!groq && !gemini) {
      const err: any = new Error('Speech-to-text fallback is not configured on the server.');
      err.status = 503;
      throw err;
    }

    const normalizedMime = normalizeAudioMime(params.mimeType);
    const langCode = (params.language || 'en-IN').trim();
    const shortLang = langCode.split('-')[0].toLowerCase();

    // 1. Prefer Groq Whisper when configured (very fast & accurate)
    if (groq) {
      const groqKey = cleanSecret(process.env.GROQ_API_KEY)!;
      try {
        const form = new FormData();
        const ext = normalizedMime.includes('mp4') ? 'm4a' : normalizedMime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob([new Uint8Array(params.buffer)], { type: normalizedMime });
        form.append('file', blob, params.filename || `voice.${ext}`);
        form.append('model', 'whisper-large-v3-turbo');
        if (shortLang && /^[a-z]{2}$/.test(shortLang)) {
          form.append('language', shortLang);
        }
        form.append('response_format', 'json');

        const resp = await axios.post('https://api.groq.com/openai/v1/audio/transcriptions', form, {
          headers: {
            Authorization: `Bearer ${groqKey}`,
          },
          timeout: 20000,
        });
        const text = typeof resp.data?.text === 'string' ? resp.data.text.trim() : '';
        return { text, provider: 'groq', model: 'whisper-large-v3-turbo' };
      } catch (err) {
        if (!gemini) {
          throw err;
        }
        console.warn('[SpeechTranscription] Groq failed, falling back to Gemini:', (err as Error).message);
      }
    }

    // 2. Gemini native multimodal audio transcription
    const geminiKey = (cleanSecret(process.env.GEMINI_API_KEY) || cleanSecret(process.env.GOOGLE_API_KEY))!;
    const base64Audio = params.buffer.toString('base64');
    const prompt = `Transcribe the spoken audio accurately. Expected language locale: ${langCode}. Return ONLY the transcribed words as plain text with natural punctuation. Do not add commentary or timestamps. If there is only silence or background noise with no speech, return an empty string.`;

    let lastErr: unknown = null;
    for (const model of GEMINI_AUDIO_MODELS) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`;
        const resp = await axios.post(
          url,
          {
            contents: [
              {
                role: 'user',
                parts: [
                  { text: prompt },
                  {
                    inlineData: {
                      mimeType: normalizedMime,
                      data: base64Audio,
                    },
                  },
                ],
              },
            ],
            generationConfig: {
              temperature: 0.1,
              maxOutputTokens: 1024,
            },
          },
          { timeout: 25000 }
        );

        const rawText = resp.data?.candidates?.[0]?.content?.parts?.[0]?.text;
        const cleaned = typeof rawText === 'string' ? rawText.trim() : '';
        return { text: cleaned, provider: 'gemini', model };
      } catch (err) {
        lastErr = err;
      }
    }

    throw lastErr instanceof Error ? lastErr : new Error('Audio transcription failed across all providers.');
  }
}
