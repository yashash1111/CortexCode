import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      role,
      experienceLevel,
      difficulty,
      interviewType,
      preferredLanguage,
      questionNumber,
      questionLimit,
      skills,
      topics,
      previousQuestions = [],
    } = body;

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        { success: false, error: { message: 'GEMINI_API_KEY is not configured.' } },
        { status: 503 }
      );
    }

    const topicPool = [...(topics || []), ...(skills || []), interviewType];
    const targetTopic = topicPool[(Math.max(1, Number(questionNumber || 1)) - 1) % Math.max(topicPool.length, 1)] || interviewType;

    const isCodingLikely =
      /dsa|algorithm|coding|frontend|backend|full stack|technical/i.test(String(interviewType || '')) &&
      !/hr|behavioral/i.test(String(interviewType || ''));

    const prompt = `You are a Principal Technical Interviewer.
Generate EXACTLY ONE interview question (Question ${questionNumber} of ${questionLimit}) for:
- Role: ${role} (${experienceLevel})
- Difficulty: ${difficulty}
- Interview Format: ${interviewType}
- Preferred Language: ${preferredLanguage || 'JavaScript'}
- Target Topic: ${targetTopic}
- Already Asked Questions (DO NOT REPEAT): ${JSON.stringify(previousQuestions.slice(-6))}

STRICT RULES:
1. Generate ONLY ONE focused question. NEVER generate multiple questions or a list of questions.
2. Include a concrete evaluation rubric and reference answer so the grading engine can score objectively out of 5.
3. If this is a coding/implementation question, include 3 deterministic testCases (1 visible, 2 edge cases) using valid JSON-serializable inputExpr for a ${preferredLanguage || 'JavaScript'} function, e.g. inputExpr: "[2,7,11,15], 9", expectedOutput: "[0,1]".

Return ONLY valid JSON:
{
  "questionText": "The single clear question text (no other questions)",
  "topic": "${targetTopic}",
  "isCodingQuestion": ${isCodingLikely},
  "expectedLanguage": "${(preferredLanguage || 'javascript').toLowerCase()}",
  "rubric": {
    "keyConcepts": ["concept 1", "concept 2", "concept 3"],
    "edgeCases": ["edge case 1", "edge case 2"],
    "expectedComplexity": "e.g. O(n) time, O(n) space (or N/A for non-coding)"
  },
  "referenceAnswer": "Concise, accurate model answer or algorithm explanation",
  "testCases": [
    { "name": "Basic case", "inputExpr": "...", "expectedOutput": "..." }
  ]
}`;

    const model = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 2048,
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

    return NextResponse.json({
      success: true,
      data: {
        questionText: String(parsed.questionText || '').trim(),
        topic: String(parsed.topic || targetTopic),
        isCodingQuestion: Boolean(parsed.isCodingQuestion),
        expectedLanguage: String(parsed.expectedLanguage || preferredLanguage || 'javascript').toLowerCase(),
        rubric: parsed.rubric || { keyConcepts: [], edgeCases: [], expectedComplexity: 'N/A' },
        referenceAnswer: String(parsed.referenceAnswer || ''),
        testCases: Array.isArray(parsed.testCases) ? parsed.testCases.slice(0, 4) : [],
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Failed to generate interview question.';
    return NextResponse.json({ success: false, error: { message } }, { status: 500 });
  }
}
