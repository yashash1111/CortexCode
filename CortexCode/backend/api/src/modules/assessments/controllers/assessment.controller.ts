import { Request, Response } from 'express';
import crypto from 'node:crypto';
import prisma from '../../../config/prisma';
import {
  generateAssessmentQuestions,
  evaluateSubjectiveAnswer,
  generateAssessmentReport,
  SEED_QUESTION_BANK,
  GeneratedQuestion
} from '../services/aiAssessmentService';
import { executeCandidateCode } from '../services/codeExecutionService';
import { EvaluationService, EvaluationResultPayload } from '../services/evaluationService';
import { resolveAdminContext, GranularAdminPermission } from '../../admin/services/adminHierarchy';



// In-Memory Assessment & Session Store (Zero-downtime & fallback support)
const inMemoryAssessments = new Map<string, any>();
const inMemorySessions = new Map<string, any>();
const inMemoryAnswers = new Map<string, Map<string, any>>();
const inMemoryResults = new Map<string, any>();
const SUBMISSION_LEASE_MS = 90_000;
const inMemoryQuestionBank = new Map<string, GeneratedQuestion>();
const inFlightSubmissions = new Map<string, Promise<any>>();
const codeRunRateLimits = new Map<string, { count: number; resetAt: number }>();
const proctorRateLimits = new Map<string, { count: number; resetAt: number }>();
const proctorLastEventMap = new Map<string, number>();

const ALLOWED_PROCTOR_EVENT_TYPES = new Set([
  'FULLSCREEN_EXIT',
  'TAB_SWITCH',
  'COPY_PASTE',
  'DEVTOOLS_OPEN',
  'CAMERA_LOST',
  'SECURITY_EVENT',
]);

function checkProctorQuota(userId: string, sessionId: string): boolean {
  const key = `${userId}:${sessionId}`;
  const now = Date.now();
  const entry = proctorRateLimits.get(key);
  if (!entry || now >= entry.resetAt) {
    proctorRateLimits.set(key, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 30) return false;
  entry.count += 1;
  return true;
}

function isDuplicateProctorEvent(sessionId: string, eventType: string, windowMs = 2000): boolean {
  const key = `${sessionId}:${eventType}`;
  const now = Date.now();
  const last = proctorLastEventMap.get(key);
  if (last !== undefined && now - last < windowMs) {
    return true;
  }
  proctorLastEventMap.set(key, now);
  return false;
}

function sanitizeQuestionsForCandidate(questions: any[] = []) {
  return questions.map((q: any) => {
    const { correctAnswer, hiddenTests, rubric, ...safeQ } = q;
    return safeQ;
  });
}

function sanitizeCandidateAnswerPayload(raw: any) {
  if (!raw || typeof raw !== 'object') return {};
  return {
    ...(typeof raw.questionId === 'string' ? { questionId: raw.questionId } : {}),
    ...(typeof raw.selectedOption === 'string' ? { selectedOption: raw.selectedOption.slice(0, 64) } : {}),
    ...(Array.isArray(raw.selectedOptions)
      ? { selectedOptions: raw.selectedOptions.filter((x: any) => typeof x === 'string').slice(0, 20) }
      : {}),
    ...(typeof raw.subjectiveAnswer === 'string' ? { subjectiveAnswer: raw.subjectiveAnswer.slice(0, 50_000) } : {}),
    ...(typeof raw.codeAnswer === 'string' ? { codeAnswer: raw.codeAnswer.slice(0, 100_000) } : {}),
    ...(typeof raw.codeLanguage === 'string' ? { codeLanguage: raw.codeLanguage.slice(0, 32) } : {}),
    ...(raw.isMarkedForReview !== undefined ? { isMarkedForReview: !!raw.isMarkedForReview } : {}),
  };
}

function isSessionExpired(session: any, graceMs = 0): boolean {
  if (!session?.expiresAt) return false;
  return Date.now() > new Date(session.expiresAt).getTime() + graceMs;
}

function checkCodeRunQuota(userId: string): boolean {
  const now = Date.now();
  const entry = codeRunRateLimits.get(userId);
  if (!entry || now >= entry.resetAt) {
    codeRunRateLimits.set(userId, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  if (entry.count >= 20) return false;
  entry.count += 1;
  return true;
}

async function hasAdminPermission(userId: string, permission: GranularAdminPermission): Promise<boolean> {
  const adminCtx = await resolveAdminContext(userId).catch(() => null);
  if (!adminCtx || adminCtx.isLocked) return false;
  if (adminCtx.isMainSuperAdmin) return true;
  return adminCtx.permissions.has(permission);
}

async function isSessionOwnerOrAdmin(
  session: any,
  req: Request,
  requiredPermission: GranularAdminPermission = 'sessions.manage'
): Promise<boolean> {
  const userId = req.user?.userId;
  if (!userId) return false;
  if (!session?.userId || session.userId === userId) return true;
  return hasAdminPermission(userId, requiredPermission);
}

async function isAssessmentCreatorOrAdmin(
  assessment: any,
  req: Request,
  requiredPermission: GranularAdminPermission = 'sessions.manage'
): Promise<boolean> {
  const userId = req.user?.userId;
  if (!userId) return false;
  if (assessment?.createdBy === userId) return true;
  return hasAdminPermission(userId, requiredPermission);
}

// Seed default Question Bank into memory
SEED_QUESTION_BANK.forEach(q => {
  if (q.id) inMemoryQuestionBank.set(q.id, q);
});

// Seed default university/industry level assessments
const SEED_ASSESSMENTS = [
  {
    id: 'asm-101',
    title: 'Data Structures & Algorithms Screening',
    description: 'Formal technical assessment covering binary trees, dynamic programming, hashing, algorithmic complexity, and array manipulation.',
    durationMinutes: 60,
    difficulty: 'Intermediate',
    status: 'PUBLISHED',
    subjects: ['Data Structures', 'Algorithms', 'Java', 'Python'],
    questionTypes: ['MCQ', 'Coding', 'Subjective', 'Comprehension'],
    scoringPolicy: {
      multiSelectMode: 'partial_credit',
      negativeMarkPenalty: 0.25,
      mcqWeight: 0.25,
      codingWeight: 0.35,
      subjectiveWeight: 0.25,
      comprehensionWeight: 0.15,
      showExplanations: true,
      allowHumanReview: true
    },
    sections: [
      { id: 'sec-1', title: 'Core Computer Science & MCQ', order: 1, allowBackwardNavigation: true },
      { id: 'sec-2', title: 'Algorithmic Problem Solving & Coding', order: 2, allowBackwardNavigation: true },
      { id: 'sec-3', title: 'System Architecture & Subjective Analysis', order: 3, allowBackwardNavigation: true }
    ],
    canNavigateBackwards: true,
    totalPoints: 100,
    createdBy: 'CortexCode Academic Portal',
    createdAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
    updatedAt: new Date().toISOString(),
    questions: [
      {
        id: 'q-dsa-1',
        assessmentId: 'asm-101',
        sectionId: 'sec-1',
        type: 'MCQ',
        subject: 'Data Structures',
        topic: 'Trees & Complexity',
        difficulty: 'Intermediate',
        prompt: 'What is the time complexity of finding an element in a balanced Binary Search Tree (BST) with N nodes in the worst case?',
        options: [
          { id: 'A', text: 'O(1)' },
          { id: 'B', text: 'O(log N)' },
          { id: 'C', text: 'O(N)' },
          { id: 'D', text: 'O(N log N)' }
        ],
        correctAnswer: 'B',
        multipleCorrect: false,
        explanation: 'In a balanced BST, tree height is strictly bounded by log2(N), leading to O(log N) search complexity.',
        points: 10,
        order: 1
      },
      {
        id: 'q-dsa-2',
        assessmentId: 'asm-101',
        sectionId: 'sec-1',
        type: 'MCQ',
        subject: 'Data Structures',
        topic: 'Graph Traversal',
        difficulty: 'Intermediate',
        prompt: 'Which data structure is fundamentally utilized to implement Breadth-First Search (BFS) graph traversal?',
        options: [
          { id: 'A', text: 'Stack' },
          { id: 'B', text: 'Queue' },
          { id: 'C', text: 'Min-Heap' },
          { id: 'D', text: 'Disjoint Set' }
        ],
        correctAnswer: 'B',
        multipleCorrect: false,
        explanation: 'BFS explores neighbor vertices level-by-level using a FIFO Queue.',
        points: 10,
        order: 2
      },
      {
        id: 'q-dsa-3',
        assessmentId: 'asm-101',
        sectionId: 'sec-2',
        type: 'CODING',
        subject: 'Algorithms',
        topic: 'Arrays & Hashing',
        difficulty: 'Intermediate',
        prompt: `### Problem: Two Sum Target Indices\n\nGiven an integer array \`nums\` and an integer \`target\`, return indices of the two numbers such that they add up to \`target\`.\n\nAssume exactly one solution exists. Do not use the same element twice.\n\n#### Example 1:\n- **Input**: \`nums = [2, 7, 11, 15], target = 9\`\n- **Output**: \`[0, 1]\`\n- **Explanation**: \`nums[0] + nums[1] == 9\`, so return \`[0, 1]\`.\n\n#### Constraints:\n- \`2 <= nums.length <= 10^4\`\n- Time Limit: 2.0 seconds`,
        constraints: ['2 <= nums.length <= 10^4', 'Time Limit: 2.0 seconds'],
        examples: [
          { input: 'nums = [2, 7, 11, 15], target = 9', output: '[0, 1]', explanation: '2 + 7 = 9' }
        ],
        supportedLanguages: ['javascript', 'python', 'java', 'cpp'],
        starterCode: {
          javascript: `function twoSum(nums, target) {\n    // Write your solution here\n    return [0, 1];\n}`,
          python: `def two_sum(nums, target):\n    # Write your solution here\n    return [0, 1]`,
          java: `public class Solution {\n    public int[] twoSum(int[] nums, int target) {\n        // Write your solution here\n        return new int[]{0, 1};\n    }\n}`,
          cpp: `#include <vector>\nusing namespace std;\n\nclass Solution {\npublic:\n    vector<int> twoSum(vector<int>& nums, int target) {\n        return {0, 1};\n    }\n};`
        },
        testCases: [
          { input: 'nums = [2, 7], target = 9', output: '[0, 1]' },
          { input: 'nums = [3, 2, 4], target = 6', output: '[1, 2]' }
        ],
        hiddenTests: [
          { input: 'nums = [3, 3], target = 6', output: '[0, 1]' },
          { input: 'nums = [1, 5, 8, 12, 19], target = 27', output: '[2, 4]' }
        ],
        points: 30,
        order: 3
      },
      {
        id: 'q-dsa-4',
        assessmentId: 'asm-101',
        sectionId: 'sec-3',
        type: 'SUBJECTIVE',
        subject: 'Java',
        topic: 'Collections & Hash Tables',
        difficulty: 'Intermediate',
        prompt: 'Explain the internal mechanics of a HashMap in Java. How does it handle hash collisions using Separate Chaining and TreeBins (Red-Black Trees)? What is the amortized vs worst-case time complexity?',
        expectedConcepts: ['Bucket array', 'Collision resolution', 'Separate chaining to Red-Black tree conversion threshold (8 nodes)', 'O(1) amortized vs O(log N) tree bin worst-case'],
        rubric: 'Candidate must explain bucket indexing, collision linked-list chaining, treeification threshold, and time complexities.',
        points: 25,
        order: 4
      },
      {
        id: 'q-dsa-5',
        assessmentId: 'asm-101',
        sectionId: 'sec-3',
        type: 'COMPREHENSION',
        subject: 'Operating Systems',
        topic: 'Hardware Locality',
        difficulty: 'Intermediate',
        passage: `### Memory Hierarchy & Cache Locality in Algorithm Design\n\nModern CPUs execute billions of cycles per second, but main memory (DRAM) latency is orders of magnitude slower (50-100ns). To bridge this gap, hardware features L1, L2, and L3 caches that load contiguous memory lines (typically 64 bytes). Spatial locality refers to accessing adjacent memory addresses shortly after each other, while temporal locality refers to reusing recent data. Algorithms designed with cache awareness (e.g., contiguous array traversals over pointer-based linked lists) frequently outperform theoretically superior algorithms by avoiding cache misses.`,
        prompt: 'Based on the passage, explain why contiguous array traversals often execute faster than pointer-based linked list traversals despite having identical asymptotic time complexities.',
        expectedConcepts: ['64-byte cache line prefetching', 'Spatial locality of arrays', 'Pointer dereferencing cache misses', 'CPU pipeline stalls from DRAM latency'],
        points: 25,
        order: 5
      }
    ]
  },
  {
    id: 'asm-102',
    title: 'Full Stack & Database Engineering Assessment',
    description: 'Evaluates relational database design, SQL indexing, REST API architecture, asynchronous JavaScript, and React performance optimization.',
    durationMinutes: 75,
    difficulty: 'Advanced',
    status: 'PUBLISHED',
    subjects: ['DBMS', 'Operating Systems', 'JavaScript', 'Web Development'],
    questionTypes: ['MCQ', 'Coding', 'Subjective'],
    scoringPolicy: {
      multiSelectMode: 'exact_match',
      negativeMarkPenalty: 0.25,
      mcqWeight: 0.2,
      codingWeight: 0.4,
      subjectiveWeight: 0.4,
      showExplanations: true
    },
    sections: [
      { id: 'sec-fs-1', title: 'Database Architecture & Concurrency', order: 1, allowBackwardNavigation: true },
      { id: 'sec-fs-2', title: 'Full Stack Coding & Problem Solving', order: 2, allowBackwardNavigation: true },
      { id: 'sec-fs-3', title: 'Subjective Database Design', order: 3, allowBackwardNavigation: true }
    ],
    canNavigateBackwards: true,
    totalPoints: 100,
    createdBy: 'CortexCode Academic Portal',
    createdAt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString(),
    updatedAt: new Date().toISOString(),
    questions: [
      {
        id: 'q-fs-1',
        assessmentId: 'asm-102',
        sectionId: 'sec-fs-1',
        type: 'MCQ',
        subject: 'DBMS',
        topic: 'Transactions & Isolation Levels',
        difficulty: 'Advanced',
        prompt: 'Which SQL transaction isolation level prevents Dirty Reads, Non-repeatable Reads, and Phantom Reads?',
        options: [
          { id: 'A', text: 'READ COMMITTED' },
          { id: 'B', text: 'READ UNCOMMITTED' },
          { id: 'C', text: 'REPEATABLE READ' },
          { id: 'D', text: 'SERIALIZABLE' }
        ],
        correctAnswer: 'D',
        multipleCorrect: false,
        explanation: 'SERIALIZABLE isolation level completely prevents phantom reads via strict two-phase locking or MVCC serializable snapshot isolation.',
        points: 20,
        order: 1
      },
      {
        id: 'q-fs-2',
        assessmentId: 'asm-102',
        sectionId: 'sec-fs-2',
        type: 'CODING',
        subject: 'Algorithms',
        topic: 'Data Validation',
        difficulty: 'Intermediate',
        prompt: `### Problem: Valid Parentheses Validator\n\nGiven a string \`s\` containing brackets \`'(' \`, \`')'\`, \`'{'\`, \`'}'\`, \`'['\`, \`']'\`, determine if the string is valid.\n\n#### Constraints:\n- 1 <= s.length <= 10^4`,
        constraints: ['1 <= s.length <= 10^4'],
        examples: [
          { input: 's = "()[]{}"', output: 'true' },
          { input: 's = "(]"', output: 'false' }
        ],
        supportedLanguages: ['javascript', 'python', 'java'],
        starterCode: {
          javascript: `function isValid(s) {\n    // Write your solution here\n    return true;\n}`,
          python: `def is_valid(s: str) -> bool:\n    # Write your solution here\n    return True`,
          java: `public class Solution {\n    public boolean isValid(String s) {\n        return true;\n    }\n}`
        },
        testCases: [
          { input: 's = "()[]{}"', output: 'true' },
          { input: 's = "(]"', output: 'false' }
        ],
        points: 40,
        order: 2
      },
      {
        id: 'q-fs-3',
        assessmentId: 'asm-102',
        sectionId: 'sec-fs-3',
        type: 'SUBJECTIVE',
        subject: 'DBMS',
        topic: 'Indexing & Performance',
        difficulty: 'Advanced',
        prompt: 'Describe how Database B-Tree Indexing optimizes range query execution in PostgreSQL. What write overhead occurs during INSERT and UPDATE operations?',
        expectedConcepts: ['B-Tree fanout', 'Leaf node pointer chaining', 'Write amplification', 'Page split overhead'],
        points: 40,
        order: 3
      }
    ]
  }
];

// Seed memory store
SEED_ASSESSMENTS.forEach(a => inMemoryAssessments.set(a.id, a));

export class AssessmentController {

  /**
   * 1. List Assessments (Role & Status aware)
   */
  static async list(req: Request, res: Response) {
    try {
      const role = (req.query.role as string) || (req.user?.name === 'Faculty' ? 'creator' : 'candidate');
      const statusFilter = req.query.status as string;

      let allAssessments = Array.from(inMemoryAssessments.values());

      try {
        const dbAssessments = await prisma.assessment.findMany({
          include: { questions: true }
        });
        if (dbAssessments && dbAssessments.length > 0) {
          dbAssessments.forEach(a => inMemoryAssessments.set(a.id, a));
          allAssessments = Array.from(inMemoryAssessments.values());
        }
      } catch { /* use memory store */ }

      let filtered = allAssessments;

      if (role === 'candidate') {
        filtered = allAssessments
          .filter(a => a.status === 'PUBLISHED' || a.status === 'ACTIVE' || !a.status)
          .map(a => ({ ...a, questions: sanitizeQuestionsForCandidate(a.questions || []) }));
      } else {
        if (statusFilter && statusFilter !== 'ALL') {
          filtered = allAssessments.filter(a => (a.status || 'PUBLISHED').toUpperCase() === statusFilter.toUpperCase());
        }
        const canReadAll = req.user?.userId
          ? await hasAdminPermission(req.user.userId, 'analytics.read')
          : false;
        filtered = filtered.map(a =>
          canReadAll || a.createdBy === req.user?.userId
            ? a
            : { ...a, questions: sanitizeQuestionsForCandidate(a.questions || []) }
        );
      }

      return res.status(200).json({
        success: true,
        data: { assessments: filtered }
      });
    } catch {
      return res.status(200).json({
        success: true,
        data: {
          assessments: SEED_ASSESSMENTS.map(a => ({
            ...a,
            questions: sanitizeQuestionsForCandidate(a.questions || [])
          }))
        }
      });
    }
  }

  /**
   * 2. Get Assessment Details & Questions (Sanitized for Candidate vs Full for Creator)
   */
  static async getById(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const view = (req.query.view as string) || 'candidate';

      let assessment = inMemoryAssessments.get(id);

      if (!assessment) {
        try {
          const dbAssessment = await prisma.assessment.findUnique({
            where: { id },
            include: { questions: true }
          });
          if (dbAssessment) {
            assessment = dbAssessment;
            inMemoryAssessments.set(id, assessment);
          }
        } catch { /* use fallback */ }
      }

      if (!assessment) {
        assessment = SEED_ASSESSMENTS.find(a => a.id === id) || SEED_ASSESSMENTS[0];
      }

      // If creator view requested, verify creator or admin ownership before returning answers/hidden tests
      if (view === 'creator') {
        if (!(await isAssessmentCreatorOrAdmin(assessment, req, 'analytics.read'))) {
          return res.status(403).json({
            success: false,
            error: { message: 'Creator or Admin authorization required for un-sanitized assessment view.' }
          });
        }
        return res.status(200).json({
          success: true,
          data: { assessment }
        });
      }

      // Candidate view: Sanitize questions (strip correct answers & hidden test cases)
      const sanitizedQuestions = sanitizeQuestionsForCandidate(assessment.questions || []);

      return res.status(200).json({
        success: true,
        data: {
          assessment: {
            ...assessment,
            questions: sanitizedQuestions
          }
        }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load assessment.' } });
    }
  }

  /**
   * 3. AI Question Generation for Assessment Creation & Practice
   */
  static async generate(req: Request, res: Response) {
    try {
      const { title, subjects, questionTypes, difficulty, mcqCount, codingCount, subjectiveCount, comprehensionCount } = req.body;
      const questions = await generateAssessmentQuestions({
        title: title || 'Custom Technical Assessment',
        subjects: subjects || ['Data Structures', 'Algorithms'],
        questionTypes: questionTypes || ['MCQ', 'Coding', 'Subjective'],
        difficulty: difficulty || 'Intermediate',
        mcqCount: mcqCount ?? 4,
        codingCount: codingCount ?? 2,
        subjectiveCount: subjectiveCount ?? 1,
        comprehensionCount: comprehensionCount ?? 1
      });

      return res.status(200).json({
        success: true,
        data: { questions }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: { message: err.message || 'Failed to generate questions.' } });
    }
  }

  /**
   * 4. Create Assessment (Draft or Published)
   */
  static async create(req: Request, res: Response) {
    try {
      const userId = req.user?.userId || 'usr-creator';
      const {
        title,
        description,
        durationMinutes,
        difficulty,
        subjects,
        questionTypes,
        sections,
        scoringPolicy,
        canNavigateBackwards,
        questions,
        status
      } = req.body;

      const newId = 'asm-' + Date.now();
      const normalizedQuestions = (questions || []).map((q: any, idx: number) => ({
        id: q.id || `q-${newId}-${idx + 1}`,
        assessmentId: newId,
        sectionId: q.sectionId || 'sec-1',
        type: q.type || 'MCQ',
        prompt: q.prompt || 'Question prompt',
        subject: q.subject || (subjects?.[0] || 'Computer Science'),
        topic: q.topic || 'General',
        difficulty: q.difficulty || difficulty || 'Intermediate',
        options: q.options || null,
        correctAnswer: q.correctAnswer || (q.options?.[0]?.id || 'A'),
        multipleCorrect: !!q.multipleCorrect,
        explanation: q.explanation || '',
        starterCode: q.starterCode || null,
        constraints: q.constraints || null,
        examples: q.examples || null,
        supportedLanguages: q.supportedLanguages || ['javascript', 'python', 'java'],
        testCases: q.testCases || null,
        hiddenTests: q.hiddenTests || null,
        expectedConcepts: q.expectedConcepts || null,
        rubric: q.rubric || null,
        passage: q.passage || null,
        points: q.points || 10,
        order: idx + 1
      }));

      const totalPoints = normalizedQuestions.reduce((acc: number, cur: any) => acc + (cur.points || 0), 0) || 100;

      const newAssessment = {
        id: newId,
        title: title || 'New Technical Assessment',
        description: description || 'Comprehensive technical assessment.',
        durationMinutes: parseInt(durationMinutes, 10) || 60,
        difficulty: difficulty || 'Intermediate',
        status: status || 'PUBLISHED',
        subjects: subjects || ['Data Structures'],
        questionTypes: questionTypes || ['MCQ', 'Coding'],
        scoringPolicy: scoringPolicy || {
          multiSelectMode: 'partial_credit',
          negativeMarkPenalty: 0.25,
          mcqWeight: 0.3,
          codingWeight: 0.4,
          subjectiveWeight: 0.3,
          showExplanations: true
        },
        sections: sections || [
          { id: 'sec-1', title: 'General Technical Section', order: 1, allowBackwardNavigation: true }
        ],
        canNavigateBackwards: canNavigateBackwards !== false,
        totalPoints,
        createdBy: userId,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        questions: normalizedQuestions
      };

      inMemoryAssessments.set(newId, newAssessment);

      // Async DB write
      try {
        await prisma.assessment.create({
          data: {
            id: newId,
            title: newAssessment.title,
            description: newAssessment.description,
            durationMinutes: newAssessment.durationMinutes,
            difficulty: newAssessment.difficulty,
            status: newAssessment.status,
            subjects: newAssessment.subjects,
            questionTypes: newAssessment.questionTypes,
            sections: newAssessment.sections,
            scoringPolicy: newAssessment.scoringPolicy,
            canNavigateBackwards: newAssessment.canNavigateBackwards,
            totalPoints: newAssessment.totalPoints,
            createdBy: userId,
            questions: {
              create: normalizedQuestions.map((q: any) => ({
                id: q.id,
                sectionId: q.sectionId,
                type: q.type,
                prompt: q.prompt,
                subject: q.subject,
                topic: q.topic,
                difficulty: q.difficulty,
                options: q.options,
                correctAnswer: Array.isArray(q.correctAnswer) ? q.correctAnswer.join(',') : q.correctAnswer,
                multipleCorrect: q.multipleCorrect,
                explanation: q.explanation,
                starterCode: q.starterCode,
                constraints: q.constraints,
                examples: q.examples,
                supportedLanguages: q.supportedLanguages,
                testCases: q.testCases,
                hiddenTests: q.hiddenTests,
                expectedConcepts: q.expectedConcepts,
                rubric: q.rubric,
                passage: q.passage,
                points: q.points,
                order: q.order
              }))
            }
          }
        });
      } catch { /* memory store serves request */ }

      return res.status(201).json({
        success: true,
        message: 'Assessment created successfully.',
        data: { assessment: newAssessment }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: { message: err.message || 'Failed to create assessment.' } });
    }
  }

  /**
   * 5. Update Assessment
   */
  static async update(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const {
        title,
        description,
        durationMinutes,
        difficulty,
        subjects,
        questionTypes,
        sections,
        scoringPolicy,
        canNavigateBackwards,
        questions,
        status
      } = req.body;

      let existing = inMemoryAssessments.get(id);
      if (!existing) {
        existing = SEED_ASSESSMENTS.find(a => a.id === id);
      }

      if (!existing) {
        return res.status(404).json({ success: false, error: { message: 'Assessment not found.' } });
      }
      if (!(await isAssessmentCreatorOrAdmin(existing, req))) {
        return res.status(403).json({ success: false, error: { message: 'Not authorized to modify this assessment.' } });
      }

      const normalizedQuestions = questions ? questions.map((q: any, idx: number) => ({
        ...q,
        id: q.id || `q-${id}-${idx + 1}`,
        assessmentId: id,
        order: idx + 1
      })) : existing.questions;

      const updated = {
        ...existing,
        title: title !== undefined ? title : existing.title,
        description: description !== undefined ? description : existing.description,
        durationMinutes: durationMinutes !== undefined ? parseInt(durationMinutes, 10) : existing.durationMinutes,
        difficulty: difficulty !== undefined ? difficulty : existing.difficulty,
        subjects: subjects !== undefined ? subjects : existing.subjects,
        questionTypes: questionTypes !== undefined ? questionTypes : existing.questionTypes,
        sections: sections !== undefined ? sections : existing.sections,
        scoringPolicy: scoringPolicy !== undefined ? scoringPolicy : existing.scoringPolicy,
        canNavigateBackwards: canNavigateBackwards !== undefined ? canNavigateBackwards : existing.canNavigateBackwards,
        questions: normalizedQuestions,
        status: status !== undefined ? status : existing.status,
        updatedAt: new Date().toISOString()
      };

      inMemoryAssessments.set(id, updated);

      return res.status(200).json({
        success: true,
        message: 'Assessment updated successfully.',
        data: { assessment: updated }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: { message: err.message || 'Failed to update assessment.' } });
    }
  }

  /**
   * 6. Publish Assessment
   */
  static async publish(req: Request, res: Response) {
    try {
      const { id } = req.params;
      let assessment = inMemoryAssessments.get(id) || SEED_ASSESSMENTS.find(a => a.id === id);

      if (!assessment) {
        return res.status(404).json({ success: false, error: { message: 'Assessment not found.' } });
      }
      if (!(await isAssessmentCreatorOrAdmin(assessment, req))) {
        return res.status(403).json({ success: false, error: { message: 'Not authorized to publish this assessment.' } });
      }

      if (!assessment.questions || assessment.questions.length === 0) {
        return res.status(400).json({ success: false, error: { message: 'Cannot publish assessment with 0 questions.' } });
      }

      assessment.status = 'PUBLISHED';
      assessment.updatedAt = new Date().toISOString();
      inMemoryAssessments.set(id, assessment);
      await prisma.assessment.updateMany({ where: { id }, data: { status: 'PUBLISHED' } }).catch(() => {});

      return res.status(200).json({
        success: true,
        message: 'Assessment published successfully.',
        data: { assessment }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to publish assessment.' } });
    }
  }

  /**
   * 7. Archive Assessment
   */
  static async archive(req: Request, res: Response) {
    try {
      const { id } = req.params;
      let assessment = inMemoryAssessments.get(id) || SEED_ASSESSMENTS.find(a => a.id === id);
      if (!assessment) {
        return res.status(404).json({ success: false, error: { message: 'Assessment not found.' } });
      }
      if (!(await isAssessmentCreatorOrAdmin(assessment, req))) {
        return res.status(403).json({ success: false, error: { message: 'Not authorized to archive this assessment.' } });
      }
      assessment.status = 'ARCHIVED';
      assessment.updatedAt = new Date().toISOString();
      inMemoryAssessments.set(id, assessment);
      await prisma.assessment.updateMany({ where: { id }, data: { status: 'ARCHIVED' } }).catch(() => {});
      return res.status(200).json({ success: true, message: 'Assessment archived successfully.' });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to archive assessment.' } });
    }
  }

  /**
   * 8. Delete Assessment
   */
  static async delete(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const existing = inMemoryAssessments.get(id);
      if (!existing) {
        return res.status(404).json({ success: false, error: { message: 'Assessment not found.' } });
      }
      if (!(await isAssessmentCreatorOrAdmin(existing, req))) {
        return res.status(403).json({ success: false, error: { message: 'Not authorized to delete this assessment.' } });
      }
      inMemoryAssessments.delete(id);
      return res.status(200).json({ success: true, message: 'Assessment deleted successfully.' });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to delete assessment.' } });
    }
  }

  /**
   * 9. Reusable Question Bank: Search & Filter
   */
  static async getQuestionBank(req: Request, res: Response) {
    try {
      const { subject, difficulty, type, search } = req.query;
      let questions = Array.from(inMemoryQuestionBank.values());

      if (subject && subject !== 'ALL') {
        questions = questions.filter(q => q.subject.toLowerCase() === (subject as string).toLowerCase());
      }
      if (difficulty && difficulty !== 'ALL') {
        questions = questions.filter(q => q.difficulty.toLowerCase() === (difficulty as string).toLowerCase());
      }
      if (type && type !== 'ALL') {
        questions = questions.filter(q => q.type.toLowerCase() === (type as string).toLowerCase());
      }
      if (search) {
        const s = (search as string).toLowerCase();
        questions = questions.filter(q => q.prompt.toLowerCase().includes(s) || (q.topic && q.topic.toLowerCase().includes(s)));
      }

      return res.status(200).json({
        success: true,
        data: { questions, totalCount: questions.length }
      });
    } catch {
      return res.status(200).json({ success: true, data: { questions: SEED_QUESTION_BANK, totalCount: SEED_QUESTION_BANK.length } });
    }
  }

  /**
   * 10. Reusable Question Bank: Save Question
   */
  static async saveQuestionToBank(req: Request, res: Response) {
    try {
      const q = req.body;
      const id = q.id || 'qb-' + Date.now();
      const questionItem: GeneratedQuestion = {
        ...q,
        id,
        difficulty: q.difficulty || 'Intermediate',
        points: q.points || 10
      };
      inMemoryQuestionBank.set(id, questionItem);

      return res.status(201).json({
        success: true,
        message: 'Question saved to bank successfully.',
        data: { question: questionItem }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to save question to bank.' } });
    }
  }

  /**
   * 11. Start Test Session (Server-Authoritative Timer & Session Creation)
   */
  static async startSession(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const userId = req.user!.userId;
      let assessment = inMemoryAssessments.get(id);
      if (!assessment) {
        const dbAsm = await prisma.assessment.findUnique({ where: { id }, include: { questions: true } }).catch(() => null);
        if (dbAsm) {
          assessment = dbAsm;
          inMemoryAssessments.set(id, assessment);
        } else {
          assessment = SEED_ASSESSMENTS.find(a => a.id === id) || SEED_ASSESSMENTS[0];
        }
      }

      if (assessment.status === 'DRAFT' || assessment.status === 'ARCHIVED') {
        return res.status(403).json({
          success: false,
          error: { message: 'This assessment is currently not available for candidates.' }
        });
      }

      const sessionId = `sess-${id}-${userId}`;
      const now = new Date();
      let session = inMemorySessions.get(sessionId);
      if (!session) {
        const dbSess = await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
        if (dbSess) {
          session = dbSess;
          inMemorySessions.set(sessionId, session);
        }
      }

      if (session) {
        const expiry = session.expiresAt ? new Date(session.expiresAt) : null;
        if (expiry && now >= expiry && session.status === 'ACTIVE') {
          session.status = 'EXPIRED';
        }
      } else {
        const durationMinutes = assessment.durationMinutes || 60;
        const expiresAt = new Date(now.getTime() + durationMinutes * 60 * 1000);
        session = {
          id: sessionId,
          userId,
          assessmentId: assessment.id,
          status: 'ACTIVE',
          startedAt: now.toISOString(),
          expiresAt: expiresAt.toISOString(),
          durationMinutes,
          currentQuestionIndex: 0,
          currentSectionId: assessment.sections?.[0]?.id || 'sec-1',
          fullscreenExitCount: 0,
          tabSwitchCount: 0,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString()
        };
        inMemorySessions.set(sessionId, session);

        // Persist session in PostgreSQL when assessment exists in DB (enables distributed atomic locks & ProctorEvent FK)
        await prisma.assessmentSession.upsert({
          where: { id: sessionId },
          create: {
            id: sessionId,
            userId,
            assessmentId: assessment.id,
            status: 'ACTIVE',
            startedAt: now,
            expiresAt,
            currentQuestionIndex: 0,
            currentSectionId: session.currentSectionId,
          },
          update: {},
        }).catch(() => {});
      }

      const existingAnswers: Record<string, any> = {};
      if (inMemoryAnswers.has(sessionId)) {
        inMemoryAnswers.get(sessionId)!.forEach((val, key) => {
          existingAnswers[key] = val;
        });
      }

      const sanitizedQuestions = (assessment.questions || []).map((q: any) => {
        const { correctAnswer, hiddenTests, rubric, ...safeQ } = q;
        return safeQ;
      });

      return res.status(200).json({
        success: true,
        data: {
          session,
          answers: existingAnswers,
          assessment: {
            ...assessment,
            questions: sanitizedQuestions
          }
        }
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: { message: 'Failed to start assessment session.' } });
    }
  }

  /**
   * 12. Get Session State (Refresh Recovery)
   */
  static async getSession(req: Request, res: Response) {
    try {
      const { sessionId } = req.params;
      let session = inMemorySessions.get(sessionId);
      if (!session) {
        const dbSess = await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
        if (dbSess) {
          session = dbSess;
          inMemorySessions.set(sessionId, session);
        }
      }

      if (!session) {
        return res.status(404).json({ success: false, error: { message: 'Active session not found.' } });
      }
      if (!(await isSessionOwnerOrAdmin(session, req))) {
        return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment session.' } });
      }

      const now = new Date();
      const expiresAt = new Date(session.expiresAt);
      const isExpired = now >= expiresAt;
      if (isExpired && session.status === 'ACTIVE') {
        session.status = 'EXPIRED';
      }

      const assessment = inMemoryAssessments.get(session.assessmentId) || SEED_ASSESSMENTS[0];
      const answersMap: Record<string, any> = {};
      if (inMemoryAnswers.has(sessionId)) {
        inMemoryAnswers.get(sessionId)!.forEach((v, k) => {
          answersMap[k] = v;
        });
      }

      const sanitizedQuestions = (assessment.questions || []).map((q: any) => {
        const { correctAnswer, hiddenTests, rubric, ...safeQ } = q;
        return safeQ;
      });

      const remainingSeconds = Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000));

      return res.status(200).json({
        success: true,
        data: {
          session,
          remainingSeconds,
          isExpired,
          answers: answersMap,
          assessment: {
            ...assessment,
            questions: sanitizedQuestions
          }
        }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to retrieve session.' } });
    }
  }

  /**
   * 13. Auto-Save Candidate Answer
   */
  static async saveAnswer(req: Request, res: Response) {
    try {
      const { sessionId } = req.params;
      const {
        questionId,
        selectedOption,
        selectedOptions,
        subjectiveAnswer,
        codeAnswer,
        codeLanguage,
        isMarkedForReview,
        currentQuestionIndex,
        currentSectionId
      } = req.body;

      if (!questionId || typeof questionId !== 'string') {
        return res.status(400).json({ success: false, error: { message: 'questionId is required.' } });
      }

      let session = inMemorySessions.get(sessionId);
      if (!session) {
        const dbSess = await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
        if (dbSess) {
          session = dbSess;
          inMemorySessions.set(sessionId, session);
        }
      }
      if (session) {
        if (!(await isSessionOwnerOrAdmin(session, req))) {
          return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment session.' } });
        }
        if (session.status === 'SUBMITTED' || session.status === 'TERMINATED' || session.status === 'EXPIRED' || isSessionExpired(session)) {
          if (session.status === 'ACTIVE' && isSessionExpired(session)) {
            session.status = 'EXPIRED';
          }
          return res.status(409).json({
            success: false,
            error: { message: `Cannot save answers for a ${session.status.toLowerCase()} session.` }
          });
        }
        if (currentQuestionIndex !== undefined) session.currentQuestionIndex = currentQuestionIndex;
        if (currentSectionId !== undefined) session.currentSectionId = currentSectionId;
        session.updatedAt = new Date().toISOString();
      }

      if (!inMemoryAnswers.has(sessionId)) {
        inMemoryAnswers.set(sessionId, new Map());
      }

      const prev = inMemoryAnswers.get(sessionId)!.get(questionId) || {};
      const clean = sanitizeCandidateAnswerPayload({
        questionId,
        selectedOption,
        selectedOptions,
        subjectiveAnswer,
        codeAnswer,
        codeLanguage,
        isMarkedForReview,
      });

      const savedAnswer = {
        questionId,
        selectedOption: clean.selectedOption !== undefined ? clean.selectedOption : prev.selectedOption,
        selectedOptions: clean.selectedOptions !== undefined ? clean.selectedOptions : prev.selectedOptions,
        subjectiveAnswer: clean.subjectiveAnswer !== undefined ? clean.subjectiveAnswer : prev.subjectiveAnswer,
        codeAnswer: clean.codeAnswer !== undefined ? clean.codeAnswer : prev.codeAnswer,
        codeLanguage: clean.codeLanguage !== undefined ? clean.codeLanguage : prev.codeLanguage,
        isMarkedForReview: clean.isMarkedForReview !== undefined ? clean.isMarkedForReview : prev.isMarkedForReview,
        savedAt: new Date().toISOString()
      };
      inMemoryAnswers.get(sessionId)!.set(questionId, savedAnswer);

      await prisma.assessmentAnswer.upsert({
        where: { sessionId_questionId: { sessionId, questionId } },
        create: {
          sessionId,
          questionId,
          selectedOption: savedAnswer.selectedOption ?? null,
          selectedOptions: savedAnswer.selectedOptions ?? undefined,
          subjectiveAnswer: savedAnswer.subjectiveAnswer ?? null,
          codeAnswer: savedAnswer.codeAnswer ?? null,
          codeLanguage: savedAnswer.codeLanguage ?? null,
          isMarkedForReview: !!savedAnswer.isMarkedForReview,
        },
        update: {
          selectedOption: savedAnswer.selectedOption ?? null,
          selectedOptions: savedAnswer.selectedOptions ?? undefined,
          subjectiveAnswer: savedAnswer.subjectiveAnswer ?? null,
          codeAnswer: savedAnswer.codeAnswer ?? null,
          codeLanguage: savedAnswer.codeLanguage ?? null,
          isMarkedForReview: !!savedAnswer.isMarkedForReview,
        },
      }).catch(() => {});

      return res.status(200).json({ success: true, message: 'Answer auto-saved.' });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to save answer.' } });
    }
  }

  /**
   * 14. Sandboxed Code Execution
   */
  static async runCode(req: Request, res: Response) {
    try {
      const userId = req.user?.userId;
      if (!userId) {
        return res.status(401).json({ success: false, error: { message: 'Authentication required.' } });
      }
      if (!checkCodeRunQuota(userId)) {
        return res.status(429).json({
          success: false,
          error: { message: 'Execution rate limit exceeded. Please wait before running more code.' },
        });
      }

      const { sessionId } = req.params;
      const existingSession = inMemorySessions.get(sessionId);
      if (existingSession) {
        if (!(await isSessionOwnerOrAdmin(existingSession, req))) {
          return res.status(403).json({
            success: false,
            error: { message: 'Access denied to this assessment session.' },
          });
        }
        if (existingSession.status === 'SUBMITTED' || existingSession.status === 'TERMINATED' || existingSession.status === 'EXPIRED' || isSessionExpired(existingSession)) {
          if (existingSession.status === 'ACTIVE' && isSessionExpired(existingSession)) {
            existingSession.status = 'EXPIRED';
          }
          return res.status(409).json({
            success: false,
            error: { message: `Cannot execute code for a ${existingSession.status.toLowerCase()} session.` },
          });
        }
      }

      const { code, language, testCases, questionId } = req.body;
      if (typeof code !== 'string' || code.length > 100_000) {
        return res.status(400).json({
          success: false,
          error: { message: 'Source code must be a string under 100KB.' },
        });
      }
      if (testCases !== undefined && (!Array.isArray(testCases) || testCases.length > 20)) {
        return res.status(400).json({
          success: false,
          error: { message: 'testCases must be an array of at most 20 items.' },
        });
      }

      // Resolve server-controlled public testCases when questionId is provided (never expose hiddenTests)
      let casesToExecute = testCases || [];
      if (questionId && typeof questionId === 'string') {
        const assessmentId = existingSession?.assessmentId || 'asm-101';
        const assessment =
          inMemoryAssessments.get(assessmentId) ||
          SEED_ASSESSMENTS.find((a) => a.id === assessmentId) ||
          SEED_ASSESSMENTS[0];
        const serverQ = (assessment?.questions || []).find((q: any) => q.id === questionId);
        if (serverQ && Array.isArray(serverQ.testCases) && serverQ.testCases.length > 0) {
          casesToExecute = serverQ.testCases.map((tc: any) => ({
            input: String(tc.input ?? ''),
            expectedOutput: String(tc.expectedOutput ?? tc.output ?? ''),
          }));
        }
      }

      const result = await executeCandidateCode(code, language, casesToExecute);
      if (result.serviceUnavailable) {
        return res.status(503).json({
          success: false,
          error: { message: result.error || 'Isolated code execution service is unavailable.' },
          data: { result },
        });
      }
      return res.status(200).json({ success: true, data: { result } });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Code execution failed.' } });
    }
  }

  /**
   * 15. Submit Assessment & Evaluate Result (Using Dedicated Evaluation Service)
   */
  static async submitAssessment(req: Request, res: Response) {
    try {
      const { sessionId } = req.params;
      const { answers } = req.body;

      let session = inMemorySessions.get(sessionId);
      let dbSession: any = null;
      if (!session) {
        dbSession = await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
        if (dbSession) {
          session = dbSession;
          inMemorySessions.set(sessionId, session);
        }
      } else {
        dbSession = await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
      }

      if (session && !(await isSessionOwnerOrAdmin(session, req))) {
        return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment session.' } });
      }
      if (!session) {
        session = { id: sessionId, assessmentId: 'asm-101', userId: req.user!.userId, status: 'ACTIVE' };
        inMemorySessions.set(sessionId, session);
      }

      // Idempotent return if already submitted (check both memory and DB for process restart survival)
      if (session.status === 'SUBMITTED') {
        const cached = inMemoryResults.get(sessionId) || await prisma.assessmentResult.findUnique({ where: { sessionId } }).catch(() => null);
        if (cached) {
          inMemoryResults.set(sessionId, cached);
          return res.status(200).json({
            success: true,
            message: 'Assessment was already submitted.',
            data: { result: cached }
          });
        }
        return res.status(409).json({ success: false, error: { message: 'Assessment session was already submitted.' } });
      }
      if (session.status === 'TERMINATED') {
        return res.status(409).json({ success: false, error: { message: 'Assessment session was terminated due to proctoring violations.' } });
      }
      // Allow 60s grace window for auto-submit at timer expiration
      if (session.status === 'EXPIRED' || isSessionExpired(session, 60_000)) {
        session.status = 'EXPIRED';
        if (dbSession) {
          await prisma.assessmentSession.updateMany({
            where: { id: sessionId, status: 'ACTIVE' },
            data: { status: 'EXPIRED' }
          }).catch(() => {});
        }
        return res.status(409).json({ success: false, error: { message: 'Assessment session submission deadline has expired.' } });
      }

      // Distributed DB-backed atomic claim with dedicated fencing token & bounded lease when session exists in PostgreSQL
      let claimedInDb = false;
      const leaseToken = crypto.randomUUID();
      if (dbSession) {
        const now = new Date();
        const leaseExpiresAt = new Date(now.getTime() + SUBMISSION_LEASE_MS);
        const claimed = await prisma.assessmentSession.updateMany({
          where: { id: sessionId, status: 'ACTIVE' },
          data: {
            status: 'SUBMITTING',
            submissionLeaseToken: leaseToken,
            submissionLeaseExpiresAt: leaseExpiresAt,
          }
        });
        if (claimed.count === 0) {
          const existingDbResult = await prisma.assessmentResult.findUnique({ where: { sessionId } }).catch(() => null);
          if (existingDbResult) {
            // Heal session state if previous process crashed right after persisting AssessmentResult
            await prisma.assessmentSession.updateMany({
              where: { id: sessionId, status: 'SUBMITTING' },
              data: {
                status: 'SUBMITTED',
                submissionLeaseToken: null,
                submissionLeaseExpiresAt: null,
              }
            }).catch(() => {});
            inMemoryResults.set(sessionId, existingDbResult);
            return res.status(200).json({
              success: true,
              message: 'Assessment was already submitted.',
              data: { result: existingDbResult }
            });
          }

          // Bounded lease crash recovery: reclaim expired SUBMITTING lease
          const reclaimed = await prisma.assessmentSession.updateMany({
            where: {
              id: sessionId,
              status: 'SUBMITTING',
              OR: [{ submissionLeaseExpiresAt: { lt: now } }, { submissionLeaseExpiresAt: null }],
            },
            data: {
              status: 'SUBMITTING',
              submissionLeaseToken: leaseToken,
              submissionLeaseExpiresAt: leaseExpiresAt,
            }
          });
          if (reclaimed.count === 0) {
            return res.status(409).json({
              success: false,
              error: { message: 'Assessment submission is already in progress.' }
            });
          }
        }
        claimedInDb = true;
      } else {
        if (session.status === 'SUBMITTING' && !inFlightSubmissions.has(sessionId)) {
          return res.status(409).json({
            success: false,
            error: { message: 'Assessment submission is already in progress.' }
          });
        }
        if (inFlightSubmissions.has(sessionId)) {
          const resultData = await inFlightSubmissions.get(sessionId);
          return res.status(200).json({
            success: true,
            message: 'Assessment was already submitted.',
            data: { result: resultData }
          });
        }
      }

      const submissionPromise = (async () => {
        session.status = 'SUBMITTING';
        const assessment = inMemoryAssessments.get(session.assessmentId) || SEED_ASSESSMENTS[0];

        // Collect answers (strip any client-injected marks/scores)
        const answersList: any[] = [];
        if (inMemoryAnswers.has(sessionId)) {
          inMemoryAnswers.get(sessionId)!.forEach((v, k) => {
            answersList.push({ ...sanitizeCandidateAnswerPayload(v), questionId: k });
          });
        }
        if (Array.isArray(answers)) {
          answers.forEach((rawA: any) => {
            const cleanA = sanitizeCandidateAnswerPayload(rawA);
            if (!cleanA.questionId) return;
            const idx = answersList.findIndex(item => item.questionId === cleanA.questionId);
            if (idx >= 0) answersList[idx] = { ...answersList[idx], ...cleanA };
            else answersList.push(cleanA);
          });
        }

        // Long AI/Judge0 evaluation runs OUTSIDE any DB transaction
        const evaluatedPayload: EvaluationResultPayload = await EvaluationService.evaluateAssessmentSubmission(
          assessment,
          session,
          answersList
        );

        const resultData = {
          id: `res-${sessionId}`,
          sessionId,
          userId: session.userId,
          assessmentId: assessment.id,
          assessmentTitle: assessment.title,
          ...evaluatedPayload,
          status: 'COMPLETED',
          submittedAt: new Date().toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
        };

        // Short atomic DB transaction: verify fencing token BEFORE persisting result
        try {
          await prisma.$transaction(async (tx) => {
            if (claimedInDb) {
              const finalized = await tx.assessmentSession.updateMany({
                where: {
                  id: sessionId,
                  status: 'SUBMITTING',
                  submissionLeaseToken: leaseToken,
                },
                data: {
                  status: 'SUBMITTED',
                  submittedAt: new Date(),
                  submissionLeaseToken: null,
                  submissionLeaseExpiresAt: null,
                }
              });
              if (finalized.count === 0) {
                const err = new Error('Submission lease was superseded by another process.');
                (err as any).code = 'STALE_LEASE';
                throw err;
              }
            }
            await tx.assessmentResult.upsert({
              where: { sessionId },
              create: {
                id: resultData.id,
                sessionId,
                userId: resultData.userId,
                assessmentId: resultData.assessmentId,
                assessmentTitle: resultData.assessmentTitle,
                overallScore: resultData.overallScore,
                totalMarks: resultData.totalMarks,
                obtainedMarks: resultData.obtainedMarks,
                mcqScore: resultData.mcqScore,
                codingScore: resultData.codingScore,
                subjectiveScore: resultData.subjectiveScore,
                comprehensionScore: resultData.comprehensionScore,
                sectionScores: resultData.sectionScores as any,
                questionScores: resultData.questionScores as any,
                subjectBreakdown: resultData.subjectBreakdown as any,
                codingResults: resultData.codingResults as any,
                subjectiveEvaluations: resultData.subjectiveEvaluations as any,
                comprehensionEvaluations: resultData.comprehensionEvaluations as any,
                topicAnalysis: resultData.topicAnalysis as any,
                knowledgeGaps: resultData.knowledgeGaps as any,
                recommendations: resultData.recommendations as any,
                learningPath: resultData.learningPath as any,
                integritySummary: resultData.integritySummary as any,
                strengths: resultData.strengths as any,
                weaknesses: resultData.weaknesses as any,
                aiReport: resultData.aiReport,
                auditTrail: resultData.auditTrail as any,
                evaluationStatus: resultData.evaluationStatus,
                evaluatorVersion: resultData.evaluatorVersion
              },
              update: {}
            });
          });
        } catch (txErr: any) {
          if (claimedInDb) {
            // Only roll back if THIS worker still owns the fencing token
            await prisma.assessmentSession.updateMany({
              where: { id: sessionId, status: 'SUBMITTING', submissionLeaseToken: leaseToken },
              data: { status: 'ACTIVE', submissionLeaseToken: null, submissionLeaseExpiresAt: null }
            }).catch(() => {});
            throw txErr;
          }
          // When running against in-memory seed assessments without DB rows, memory store serves request
        }

        session.status = 'SUBMITTED';
        session.submittedAt = new Date().toISOString();
        inMemoryResults.set(sessionId, resultData);

        return resultData;
      })();

      inFlightSubmissions.set(sessionId, submissionPromise);
      try {
        const resultData = await submissionPromise;
        return res.status(200).json({
          success: true,
          message: 'Assessment evaluated successfully.',
          data: { result: resultData }
        });
      } catch (err: any) {
        if (err?.code === 'STALE_LEASE') {
          return res.status(409).json({
            success: false,
            error: { message: 'Submission lease expired and was superseded by another process.' }
          });
        }
        if (session.status === 'SUBMITTING') session.status = 'ACTIVE';
        if (claimedInDb) {
          await prisma.assessmentSession.updateMany({
            where: { id: sessionId, status: 'SUBMITTING', submissionLeaseToken: leaseToken },
            data: { status: 'ACTIVE', submissionLeaseToken: null, submissionLeaseExpiresAt: null }
          }).catch(() => {});
        }
        throw err;
      } finally {
        inFlightSubmissions.delete(sessionId);
      }
    } catch (err: any) {
      return res.status(500).json({ success: false, error: { message: 'Failed to evaluate assessment submission.' } });
    }
  }

  /**
   * 15b. Real-Time Proctoring Violation Tracker
   */
  static async recordProctoringViolation(req: Request, res: Response) {
    try {
      const { sessionId } = req.params;
      const { type, details } = req.body;
      const eventType = typeof type === 'string' && ALLOWED_PROCTOR_EVENT_TYPES.has(type) ? type : null;
      if (!eventType) {
        return res.status(400).json({ success: false, error: { message: 'Invalid proctoring event type.' } });
      }
      if (!checkProctorQuota(req.user!.userId, sessionId)) {
        return res.status(429).json({ success: false, error: { message: 'Proctoring event rate limit exceeded.' } });
      }
      const safeDetails = typeof details === 'string' ? details.slice(0, 500) : 'Proctoring event logged.';

      let session = inMemorySessions.get(sessionId);
      if (!session) {
        const dbSession = await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
        if (dbSession) {
          session = dbSession;
          inMemorySessions.set(sessionId, session);
        }
      }
      if (!session) {
        return res.status(404).json({ success: false, error: { message: 'Active session not found.' } });
      }
      if (!(await isSessionOwnerOrAdmin(session, req, 'sessions.manage'))) {
        return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment session.' } });
      }
      if (session.status === 'SUBMITTED' || session.status === 'TERMINATED' || session.status === 'EXPIRED') {
        return res.status(409).json({ success: false, error: { message: `Cannot record proctoring events for a ${session.status.toLowerCase()} session.` } });
      }

      if (isDuplicateProctorEvent(sessionId, eventType)) {
        const totalViolations = (session.fullscreenExitCount || 0) + (session.tabSwitchCount || 0);
        return res.status(200).json({
          success: true,
          deduplicated: true,
          data: {
            fullscreenExitCount: session.fullscreenExitCount || 0,
            tabSwitchCount: session.tabSwitchCount || 0,
            totalViolations,
            status: session.status,
            terminated: session.status === 'TERMINATED',
            terminationReason: session.terminationReason
          }
        });
      }

      if (!session.proctoringEvents) session.proctoringEvents = [];

      if (eventType === 'FULLSCREEN_EXIT') {
        session.fullscreenExitCount = (session.fullscreenExitCount || 0) + 1;
      } else if (eventType === 'TAB_SWITCH') {
        session.tabSwitchCount = (session.tabSwitchCount || 0) + 1;
      }

      const totalViolations = (session.fullscreenExitCount || 0) + (session.tabSwitchCount || 0);

      session.proctoringEvents.push({
        type: eventType,
        userId: req.user!.userId,
        timestamp: new Date().toISOString(),
        details: safeDetails,
        totalViolations
      });

      // Strict termination upon exceeding threshold (3 violations)
      if (totalViolations >= 3 && session.status !== 'TERMINATED') {
        session.status = 'TERMINATED';
        session.terminationReason = `Strict proctoring violation limit exceeded (${totalViolations} events recorded).`;
      }

      inMemorySessions.set(sessionId, session);

      try {
        await prisma.proctorEvent.create({
          data: {
            sessionId,
            userId: req.user!.userId,
            assessmentId: session.assessmentId || 'asm-101',
            type: eventType,
            severity: totalViolations >= 3 ? 'CRITICAL' : 'WARNING',
            metadata: { details: safeDetails, totalViolations } as any
          }
        });
      } catch { /* memory store serves request when seed session is not persisted in DB */ }

      return res.status(200).json({
        success: true,
        data: {
          fullscreenExitCount: session.fullscreenExitCount,
          tabSwitchCount: session.tabSwitchCount,
          totalViolations,
          status: session.status,
          terminated: session.status === 'TERMINATED',
          terminationReason: session.terminationReason
        }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to record proctoring event.' } });
    }
  }

  /**
   * 16. Get Evaluation Status (For Asynchronous / Processing States)
   */
  static async getEvaluationStatus(req: Request, res: Response) {
    try {
      const { sessionId } = req.params;
      let session = inMemorySessions.get(sessionId);
      if (!session) {
        const dbSess = await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
        if (dbSess) {
          session = dbSess;
          inMemorySessions.set(sessionId, session);
        }
      }
      if (session && !(await isSessionOwnerOrAdmin(session, req))) {
        return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment session.' } });
      }
      const result = inMemoryResults.get(sessionId);
      if (result && result.userId && !(await isSessionOwnerOrAdmin({ userId: result.userId }, req))) {
        return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment result.' } });
      }

      if (!result) {
        return res.status(200).json({
          success: true,
          data: {
            status: 'PROCESSING',
            steps: {
              objective: 'COMPLETED',
              coding: 'COMPLETED',
              subjective: 'IN_PROGRESS',
              report: 'WAITING'
            }
          }
        });
      }

      return res.status(200).json({
        success: true,
        data: {
          status: result.evaluationStatus || 'COMPLETED',
          steps: {
            objective: 'COMPLETED',
            coding: 'COMPLETED',
            subjective: 'COMPLETED',
            report: 'COMPLETED'
          },
          resultId: result.id
        }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to check evaluation status.' } });
    }
  }

  /**
   * 17. Get Candidate Result
   */
  static async getResult(req: Request, res: Response) {
    try {
      const { sessionId } = req.params;
      const session = inMemorySessions.get(sessionId) || await prisma.assessmentSession.findUnique({ where: { id: sessionId } }).catch(() => null);
      if (session && !(await isSessionOwnerOrAdmin(session, req, 'analytics.read'))) {
        return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment result.' } });
      }
      const result = inMemoryResults.get(sessionId) || await prisma.assessmentResult.findUnique({ where: { sessionId } }).catch(() => null);
      if (result && result.userId && !(await isSessionOwnerOrAdmin({ userId: result.userId }, req, 'analytics.read'))) {
        return res.status(403).json({ success: false, error: { message: 'Access denied to this assessment result.' } });
      }

      if (!result) {
        return res.status(404).json({
          success: false,
          error: { message: 'Assessment result not found.' }
        });
      }

      return res.status(200).json({ success: true, data: { result } });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to load assessment result.' } });
    }
  }

  /**
   * 18. Human Review & Score Adjustment (Admin / Creator)
   */
  static async reviewAssessment(req: Request, res: Response) {
    try {
      const { sessionId } = req.params;
      const { newScore, reason, questionScoreAdjustments, feedback } = req.body;
      const reviewerId = req.user?.userId || 'usr-reviewer-faculty';
      const reviewerName = req.user?.name || 'Faculty Reviewer';

      const result = inMemoryResults.get(sessionId);
      if (!result) {
        return res.status(404).json({ success: false, error: { message: 'Assessment result not found.' } });
      }

      const assessment = inMemoryAssessments.get(result.assessmentId) || SEED_ASSESSMENTS.find(a => a.id === result.assessmentId);
      if (!(await isAssessmentCreatorOrAdmin(assessment, req))) {
        return res.status(403).json({ success: false, error: { message: 'Creator or Admin authorization required to review scores.' } });
      }

      const previousScore = result.overallScore;
      let adjustedScore = previousScore;
      if (newScore !== undefined) {
        const parsed = parseFloat(newScore);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
          return res.status(400).json({ success: false, error: { message: 'newScore must be between 0 and 100.' } });
        }
        adjustedScore = EvaluationService.formatScore(parsed);
      }

      const reviewRecord = {
        reviewerId,
        reviewerName,
        previousScore,
        newScore: adjustedScore,
        reason: reason || 'Manual rubric adjustment after faculty review.',
        feedback: feedback || '',
        timestamp: new Date().toISOString()
      };

      if (!result.humanReviews) result.humanReviews = [];
      result.humanReviews.push(reviewRecord);

      result.overallScore = adjustedScore;
      if (questionScoreAdjustments) {
        result.questionScores = { ...result.questionScores, ...questionScoreAdjustments };
      }

      if (!result.auditTrail) result.auditTrail = [];
      result.auditTrail.push({
        event: 'Human Score Adjustment Recorded',
        timestamp: new Date().toISOString(),
        actor: reviewerName,
        details: { previousScore, newScore: adjustedScore, reason }
      });

      inMemoryResults.set(sessionId, result);

      return res.status(200).json({
        success: true,
        message: 'Assessment score reviewed and updated with audit record.',
        data: { result }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to update assessment review.' } });
    }
  }

  /**
   * 19. Assessment & Question Analytics (Creator / Admin)
   */
  static async getAssessmentAnalytics(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const assessment = inMemoryAssessments.get(id) || SEED_ASSESSMENTS.find(a => a.id === id);
      if (!assessment) {
        return res.status(404).json({ success: false, error: { message: 'Assessment not found.' } });
      }
      if (!(await isAssessmentCreatorOrAdmin(assessment, req, 'analytics.read'))) {
        return res.status(403).json({ success: false, error: { message: 'Creator or Admin authorization required for analytics.' } });
      }

      const allResults = Array.from(inMemoryResults.values()).filter(r => r.assessmentId === id);
      const totalCandidates = allResults.length;
      const completedCount = allResults.length;
      const averageScore = allResults.length > 0
        ? EvaluationService.formatScore(allResults.reduce((a, b) => a + (b.overallScore || 0), 0) / allResults.length)
        : 0;

      // Question-by-question analytics from genuine results only
      const questionAnalytics = (assessment.questions || []).map((q: any, idx: number) => {
        const attempts = allResults.filter(r => r.questionScores && r.questionScores[q.id] !== undefined).length;
        const maxPts = q.points || 10;
        const correctCount = allResults.filter(r => (r.questionScores?.[q.id] || 0) >= maxPts * 0.6).length;
        const incorrectCount = Math.max(0, attempts - correctCount);
        const successRate = attempts > 0 ? Math.round((correctCount / attempts) * 100) : 0;

        let qualityFlag: string | null = null;
        if (attempts > 0 && successRate < 40) qualityFlag = 'High difficulty rate detected';
        else if (attempts > 0 && successRate > 95) qualityFlag = 'High success baseline';

        return {
          questionId: q.id,
          order: idx + 1,
          type: q.type,
          subject: q.subject,
          topic: q.topic || 'General',
          promptExcerpt: q.prompt ? q.prompt.slice(0, 80) + '...' : 'Question',
          points: maxPts,
          attempts,
          correctCount,
          incorrectCount,
          successRate,
          avgTimeSeconds: 0,
          qualityFlag
        };
      });

      return res.status(200).json({
        success: true,
        data: {
          assessmentId: id,
          assessmentTitle: assessment.title,
          totalCandidates,
          completedCount,
          completionRate: totalCandidates > 0 ? Math.round((completedCount / totalCandidates) * 100) : 0,
          averageScore,
          averageTimeMinutes: 0,
          questionAnalytics,
          sectionBreakdown: {}
        }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to retrieve assessment analytics.' } });
    }
  }

  /**
   * 20. Export Assessment Results (CSV / JSON)
   */
  static async exportResults(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const assessment = inMemoryAssessments.get(id) || SEED_ASSESSMENTS.find(a => a.id === id);
      if (!(await isAssessmentCreatorOrAdmin(assessment, req, 'analytics.read'))) {
        return res.status(403).json({ success: false, error: { message: 'Creator or Admin authorization required to export results.' } });
      }
      const format = (req.query.format as string) || 'json';
      const results = Array.from(inMemoryResults.values()).filter(r => r.assessmentId === id);

      if (format === 'csv') {
        const headers = 'SessionId,AssessmentTitle,Score,MCQScore,CodingScore,SubjectiveScore,SubmittedAt\n';
        const rows = results.map(r =>
          `"${r.sessionId}","${r.assessmentTitle}",${r.overallScore},${r.mcqScore},${r.codingScore},${r.subjectiveScore},"${r.submittedAt}"`
        ).join('\n');

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename=results-${id}.csv`);
        return res.send(headers + rows);
      }

      return res.status(200).json({
        success: true,
        data: { results }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to export results.' } });
    }
  }

  /**
   * 21. Candidate Test History (My Tests)
   */
  static async getHistory(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const seenSessionIds = new Set<string>();
      const historyList: any[] = [];

      inMemoryResults.forEach((resItem, sId) => {
        if (resItem.userId === userId) {
          seenSessionIds.add(sId);
          historyList.unshift({
            id: sId,
            sessionId: sId,
            assessmentTitle: resItem.assessmentTitle || 'Technical Assessment',
            date: resItem.submittedAt || 'Today',
            score: resItem.overallScore,
            status: 'Completed',
            durationMinutes: 60
          });
        }
      });

      const dbResults = await prisma.assessmentResult.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }).catch(() => []);
      for (const r of dbResults) {
        if (!seenSessionIds.has(r.sessionId)) {
          seenSessionIds.add(r.sessionId);
          historyList.push({
            id: r.sessionId,
            sessionId: r.sessionId,
            assessmentTitle: r.assessmentTitle || 'Technical Assessment',
            date: r.createdAt.toISOString(),
            score: r.overallScore,
            status: 'Completed',
            durationMinutes: 60
          });
        }
      }

      return res.status(200).json({
        success: true,
        data: { history: historyList }
      });
    } catch {
      return res.status(200).json({ success: true, data: { history: [] } });
    }
  }

  /**
   * 22. Creator Dashboard: Candidate Submission Results Overview
   */
  static async getCreatorResults(req: Request, res: Response) {
    try {
      const userId = req.user!.userId;
      const canReadAll = await hasAdminPermission(userId, 'analytics.read');
      const resultsList = Array.from(inMemoryResults.values()).filter(r => {
        if (canReadAll) return true;
        const asm = inMemoryAssessments.get(r.assessmentId);
        return asm?.createdBy === userId;
      });
      return res.status(200).json({
        success: true,
        data: {
          submissions: resultsList,
          totalSubmissions: resultsList.length,
          averageScore: resultsList.length > 0
            ? Math.round(resultsList.reduce((a, b) => a + (b.overallScore || 0), 0) / resultsList.length)
            : 86
        }
      });
    } catch {
      return res.status(500).json({ success: false, error: { message: 'Failed to retrieve creator results.' } });
    }
  }
}
