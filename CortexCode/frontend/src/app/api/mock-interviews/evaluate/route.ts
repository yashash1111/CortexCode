import { NextRequest, NextResponse } from 'next/server';
import { runIsolatedCodeValidation, type SandboxTestCase } from '@/lib/interviewCodeSandbox';

export const runtime = 'nodejs';

function extractCodeFromAnswer(answer: string, explicitCode?: string, explicitLang?: string) {
  if (explicitCode && explicitCode.trim()) {
    return { code: explicitCode.trim(), language: explicitLang || 'javascript' };
  }
  const match = answer.match(/```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/);
  if (match) {
    return { code: match[2].trim(), language: match[1] || explicitLang || 'javascript' };
  }
  return { code: '', language: explicitLang || 'javascript' };
}

function clamp5(val: unknown, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(5, Math.round(n * 2) / 2));
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      role,
      experienceLevel,
      difficulty,
      interviewType,
      questionText,
      rubric,
      referenceAnswer,
      testCases,
      answer = '',
      code: explicitCode,
      language: explicitLang,
      action = 'answer',
    } = body;

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: { message: 'GEMINI_API_KEY is not configured.' } },
        { status: 503 }
      );
    }

    // Handle clarification without grading or advancing question
    if (action === 'clarification') {
      const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: `You are interviewing a ${role} (${difficulty}). Question asked: "${questionText}". The candidate asked for clarification: "${answer}". Provide a concise, helpful clarification without giving away the answer or asking a new question.`,
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.3, maxOutputTokens: 600 },
        }),
      });
      const j = await res.json().catch(() => ({}));
      const text = (j?.candidates?.[0]?.content?.parts || []).map((p: { text?: string }) => p.text || '').join('').trim();
      return NextResponse.json({
        success: true,
        data: {
          type: 'clarification',
          clarificationText: text || 'Focus on the core constraints, edge cases, and optimal time/space complexity.',
        },
      });
    }

    const extracted = extractCodeFromAnswer(String(answer), explicitCode, explicitLang);
    const codeValidation = runIsolatedCodeValidation({
      code: extracted.code,
      language: extracted.language,
      testCases: Array.isArray(testCases) ? (testCases as SandboxTestCase[]) : [],
    });

    // Guard empty/trivial answers deterministically before calling AI
    const combinedText = `${String(answer).trim()} ${extracted.code}`.trim();
    if (combinedText.length < 3) {
      return NextResponse.json({
        success: true,
        data: {
          type: 'evaluation',
          evaluation: {
            scoreOutOf5: 0,
            breakdown: {
              technicalCorrectness: 0,
              implementation: 0,
              reasoning: 0,
              explanation: 0,
              efficiency: 0,
            },
            whatGotRight: [],
            whatIsWrong: ['No substantive answer or implementation was provided.'],
            whatIsMissing: ['Complete conceptual explanation and/or working implementation.'],
            whyMistakesAreIncorrect: 'An empty submission cannot demonstrate technical understanding.',
            correctExplanation: String(referenceAnswer || 'Please review the core concepts for this question.'),
            improvedImplementation: {
              language: extracted.language,
              code: '',
              idealAnswer: String(referenceAnswer || ''),
            },
            suggestionsToImprove: [
              'Break down the problem requirements first.',
              'State your approach, edge cases, and time/space complexity clearly.',
            ],
            codeExecution: codeValidation,
          },
        },
      });
    }

    const prompt = `You are a STRICT Principal Technical Interview Evaluator.
Grade the candidate's actual answer against the question, rubric, reference answer, and verified code execution results.

STRICT GRADING RULES:
1. Score strictly from 0 to 5 (in 0.5 increments).
2. NEVER award marks for formatting, politeness, or buzzwords. Grade ONLY actual technical accuracy, logic, edge cases, complexity, and correctness.
3. If the answer is wrong, irrelevant, or contains misconceptions, penalize heavily (0 to 2 out of 5) and explain WHY it is wrong.
4. NEVER give 5/5 if anything is wrong or missing.
5. NEVER generate the next interview question in this response.
6. NEVER claim code executed or passed tests unless Sandbox Execution below explicitly shows it passed.

INTERVIEW CONTEXT:
- Role: ${role} (${experienceLevel}, ${difficulty}, ${interviewType})
- Question: ${questionText}
- Evaluation Rubric: ${JSON.stringify(rubric || {})}
- Reference Answer: ${referenceAnswer || 'N/A'}

CANDIDATE SUBMISSION:
- Answer Text: ${String(answer).slice(0, 4000)}
${extracted.code ? `- Submitted Code (${extracted.language}):\n${extracted.code.slice(0, 4000)}` : ''}
- Automated Sandbox / Static Check: ${JSON.stringify(codeValidation)}

Return ONLY valid JSON matching this exact schema:
{
  "scoreOutOf5": number (0 to 5),
  "breakdown": {
    "technicalCorrectness": number (0 to 5),
    "implementation": number (0 to 5),
    "reasoning": number (0 to 5),
    "explanation": number (0 to 5),
    "efficiency": number (0 to 5)
  },
  "whatGotRight": ["specific point(s) the candidate got right, or empty array if none"],
  "whatIsWrong": ["specific technical errors or misconceptions, or empty array if none"],
  "whatIsMissing": ["missing edge cases, complexity analysis, or key concepts"],
  "whyMistakesAreIncorrect": "Clear explanation of why the candidate's errors fail or are inaccurate (or 'No technical errors found.' if 5/5)",
  "correctExplanation": "Clear, accurate technical explanation of the solution",
  "improvedImplementation": {
    "language": "${extracted.language}",
    "code": "Corrected or optimal code if applicable, otherwise empty string",
    "idealAnswer": "Concise ideal interview response"
  },
  "suggestionsToImprove": ["actionable suggestion 1", "actionable suggestion 2"],
  "complexityAssessment": "Time & space complexity evaluation of the candidate's solution"
}`;

    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.15,
          maxOutputTokens: 4096,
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

    const parsed = JSON.parse(rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim());
    const bd = parsed.breakdown || {};
    const whatIsWrong = Array.isArray(parsed.whatIsWrong) ? parsed.whatIsWrong.map(String).filter(Boolean) : [];
    const whatIsMissing = Array.isArray(parsed.whatIsMissing) ? parsed.whatIsMissing.map(String).filter(Boolean) : [];

    let scoreOutOf5 = clamp5(parsed.scoreOutOf5, 2.5);
    // Enforce consistency: never 5/5 if errors or missing items exist; never > 2 if syntax failed or all tests failed
    if (scoreOutOf5 === 5 && (whatIsWrong.length > 0 || whatIsMissing.length > 0)) {
      scoreOutOf5 = 4.5;
    }
    if (codeValidation.executed && !codeValidation.syntaxValid) {
      scoreOutOf5 = Math.min(scoreOutOf5, 1.5);
    }
    if (codeValidation.executed && codeValidation.totalCount > 0 && codeValidation.passedCount === 0) {
      scoreOutOf5 = Math.min(scoreOutOf5, 2);
    }

    return NextResponse.json({
      success: true,
      data: {
        type: 'evaluation',
        evaluation: {
          scoreOutOf5,
          breakdown: {
            technicalCorrectness: clamp5(bd.technicalCorrectness, scoreOutOf5),
            implementation: clamp5(bd.implementation, scoreOutOf5),
            reasoning: clamp5(bd.reasoning, scoreOutOf5),
            explanation: clamp5(bd.explanation, scoreOutOf5),
            efficiency: clamp5(bd.efficiency, scoreOutOf5),
          },
          whatGotRight: Array.isArray(parsed.whatGotRight) ? parsed.whatGotRight.map(String).filter(Boolean) : [],
          whatIsWrong,
          whatIsMissing,
          whyMistakesAreIncorrect: String(parsed.whyMistakesAreIncorrect || ''),
          correctExplanation: String(parsed.correctExplanation || ''),
          improvedImplementation: {
            language: String(parsed.improvedImplementation?.language || extracted.language),
            code: String(parsed.improvedImplementation?.code || ''),
            idealAnswer: String(parsed.improvedImplementation?.idealAnswer || ''),
          },
          suggestionsToImprove: Array.isArray(parsed.suggestionsToImprove)
            ? parsed.suggestionsToImprove.map(String).filter(Boolean)
            : [],
          complexityAssessment: String(parsed.complexityAssessment || ''),
          codeExecution: codeValidation,
        },
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to evaluate interview answer.';
    return NextResponse.json({ success: false, error: { message } }, { status: 500 });
  }
}
