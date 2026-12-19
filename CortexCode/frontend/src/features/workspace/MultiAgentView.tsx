'use client';

import { createElement, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Bot,
  Plus,
  Trash2,
  Check,
  X,
  Search,
  Send,
  Square,
  Cpu,
  BookOpen,
  ShieldCheck,
  Target,
  Copy,
  RotateCcw,
  Wrench,
  Paperclip,
  FolderOpen,
} from 'lucide-react';
import { useToast } from '@/providers/ToastProvider';
import { getApiUrl } from '@/lib/apiConfig';
import { getAuthHeaders } from '@/lib/apiClient';
import FileAttachments from '@/features/chat/FileAttachments';
import VoiceInput from '@/features/chat/VoiceInput';
import {
  detectFileType,
  readFileAsText,
  readFileAsDataURL,
  isTextReadable,
  generateFileId,
  IGNORED_FOLDERS,
  type AttachedFile,
  type FolderFile,
} from '@/features/chat/types';

const MAX_AGENT_FILES = 25;
const MAX_INLINE_TEXT_BYTES = 250 * 1024; // Read first 250KB of huge text/log/csv files safely
const MAX_INLINE_BASE64_BYTES = 2 * 1024 * 1024; // Only base64-encode images <= 2MB for multimodal AI
const MAX_SERVER_INGEST_BYTES = 4 * 1024 * 1024; // Stay under Vercel 4.5MB serverless body limit
const MAX_FOLDER_FILES = 500;
const MAX_FOLDER_TEXT_READS = 40;

/**
 * Capitalizes the first letter of the prompt and after sentence-ending punctuation (. ? !)
 * while preserving fenced/inline code, URLs, paths, and filenames.
 */
function smartCapitalizePrompt(input: string): string {
  if (!input) return input;
  const codeSegments = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return codeSegments
    .map((segment, idx) => {
      // Odd indices are code blocks/inline code -> leave untouched
      if (idx % 2 === 1) return segment;

      let out = segment;
      // Capitalize very first letter of prompt if it's a normal word (not URL/path/filename)
      if (idx === 0) {
        out = out.replace(/^(\s*)([a-z])(?![\w.-]*\/|[\w-]*\.[a-z0-9]{1,6}\b|:\/\/)/, (_, lead: string, ch: string) => {
          return `${lead}${ch.toUpperCase()}`;
        });
      }
      // Capitalize first letter after sentence-ending punctuation + whitespace
      out = out.replace(/([.!?]\s+)([a-z])(?![\w-]*\.[a-z0-9]{1,6}\b)/g, (_, sep: string, ch: string) => {
        return `${sep}${ch.toUpperCase()}`;
      });
      return out;
    })
    .join('');
}

export interface AgentItem {
  id: string;
  name: string;
  role: string;
  personality: string;
  instructions: string;
  tools: string[];
  isBuiltin?: boolean;
}

interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  attachments?: Array<{ name: string; type: string; size: number; isFolder?: boolean; fileCount?: number }>;
  isThinking?: boolean;
  isStreaming?: boolean;
}

type AgentFilter = 'all' | 'system' | 'custom';

const BUILTIN_AGENTS: AgentItem[] = [
  {
    id: 'agent-coding',
    name: 'Coding Agent',
    role: 'Software Architect & Debugger',
    personality: 'Precise, technical, production-ready',
    instructions:
      'Provide optimal, bug-free, type-safe code examples. Focus on exact root-cause debugging and performance.',
    tools: ['Memory', 'Code Analysis', 'Syntax Refactoring'],
    isBuiltin: true,
  },
  {
    id: 'agent-study',
    name: 'Study Agent',
    role: 'AI Tutor & Quiz Master',
    personality: 'Encouraging, structured, interactive',
    instructions:
      'Break down complex topics into simple concepts. Ask interactive practice questions and generate flashcards.',
    tools: ['Memory', 'Document Search', 'Quiz Generator'],
    isBuiltin: true,
  },
  {
    id: 'agent-research',
    name: 'Research Agent',
    role: 'Technical Fact Verifier & Researcher',
    personality: 'Objective, analytical, thorough',
    instructions:
      'Collect authoritative sources, verify claims, and present clear factual summaries with citations.',
    tools: ['Document Search', 'Fact Verification', 'Web Search'],
    isBuiltin: true,
  },
  {
    id: 'agent-planning',
    name: 'Planning Agent',
    role: 'Project Manager & Goal Strategist',
    personality: 'Structured, methodical, goal-oriented',
    instructions:
      'Break ambitious engineering goals into actionable daily milestones and monitor execution progress.',
    tools: ['Memory', 'Goal Roadmap Engine'],
    isBuiltin: true,
  },
  {
    id: 'agent-review',
    name: 'Review Agent',
    role: 'Code Quality & Security Auditor',
    personality: 'Strict, security-focused, comprehensive',
    instructions:
      'Audit code for OWASP security vulnerabilities, memory leaks, and performance bottlenecks.',
    tools: ['Code Analysis', 'Security Audit Engine'],
    isBuiltin: true,
  },
];

const AGENT_TEMPLATES = [
  {
    name: 'DSA Technical Interviewer',
    role: 'Senior Tech Lead Interviewer',
    personality: 'Strict but encouraging',
    instructions:
      'Ask one DSA coding problem at a time, give hints only when asked, and evaluate time/space complexity.',
    tools: ['Memory', 'Code Analysis'],
  },
  {
    name: 'React Performance Auditor',
    role: 'Frontend Optimization Specialist',
    personality: 'Data-driven & concise',
    instructions:
      'Identify unnecessary re-renders, bundle bloat, and suggest memoization or code-splitting fixes.',
    tools: ['Code Analysis', 'Fact Verification'],
  },
  {
    name: 'SQL & Prisma Expert',
    role: 'Database Architect',
    personality: 'Precise & security-first',
    instructions:
      'Write safe parameterized Prisma/SQL queries, design normalized schemas, and recommend indexes.',
    tools: ['Memory', 'Code Analysis', 'Document Search'],
  },
];

const AVAILABLE_TOOLS = [
  'Memory',
  'Code Analysis',
  'Document Search',
  'Goal Roadmap Engine',
  'Fact Verification',
  'Web Search',
];

function getAgentIcon(id: string) {
  if (id === 'agent-coding') return Cpu;
  if (id === 'agent-study') return BookOpen;
  if (id === 'agent-planning') return Target;
  if (id === 'agent-review') return ShieldCheck;
  return Bot;
}

function renderFormattedAgentText(text: string) {
  const parts = text.split(/(\*\*[^*]+?\*\*|`[^`]+?`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[var(--text-primary)]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 bg-[var(--code-header-bg)] border border-[var(--code-border)] rounded text-[#38BDF8] font-mono text-[11px]"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export default function MultiAgentView() {
  const toast = useToast();
  const [agents, setAgents] = useState<AgentItem[]>(BUILTIN_AGENTS);
  const [selectedAgentId, setSelectedAgentId] = useState<string>(BUILTIN_AGENTS[0].id);
  const [agentFilter, setAgentFilter] = useState<AgentFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showBuilderModal, setShowBuilderModal] = useState(false);

  // Builder form state
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [personality, setPersonality] = useState('Strict but helpful');
  const [instructions, setInstructions] = useState('');
  const [selectedTools, setSelectedTools] = useState<string[]>(['Memory', 'Code Analysis']);

  // Real-time Agent Runner state
  const [runsByAgent, setRunsByAgent] = useState<Record<string, AgentMessage[]>>({});
  const [promptInput, setPromptInput] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<AttachedFile[]>([]);
  const [isDragOver, setIsDragOver] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runnerEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const dragCounterRef = useRef(0);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = localStorage.getItem('cortexcode_custom_agents');
        if (saved) {
          const parsed = JSON.parse(saved) as AgentItem[];
          if (Array.isArray(parsed)) setAgents([...BUILTIN_AGENTS, ...parsed]);
        }
        const savedRuns = localStorage.getItem('cortexcode_agent_runs_v1');
        if (savedRuns) {
          const parsedRuns = JSON.parse(savedRuns) as Record<string, AgentMessage[]>;
          if (parsedRuns && typeof parsedRuns === 'object') setRunsByAgent(parsedRuns);
        }
      } catch {
        /* ignore */
      }
    });
  }, []);

  useEffect(() => {
    runnerEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [runsByAgent, selectedAgentId, isRunning]);

  const saveCustomAgents = (customList: AgentItem[]) => {
    setAgents([...BUILTIN_AGENTS, ...customList]);
    try {
      localStorage.setItem('cortexcode_custom_agents', JSON.stringify(customList));
    } catch {
      /* ignore */
    }
  };

  const persistRuns = (nextRuns: Record<string, AgentMessage[]>) => {
    setRunsByAgent(nextRuns);
    try {
      localStorage.setItem('cortexcode_agent_runs_v1', JSON.stringify(nextRuns));
    } catch {
      /* ignore */
    }
  };

  const selectedAgent = useMemo(
    () => agents.find((a) => a.id === selectedAgentId) || agents[0],
    [agents, selectedAgentId]
  );

  const filteredAgents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return agents.filter((a) => {
      if (agentFilter === 'system' && !a.isBuiltin) return false;
      if (agentFilter === 'custom' && a.isBuiltin) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.role.toLowerCase().includes(q) ||
        a.instructions.toLowerCase().includes(q)
      );
    });
  }, [agents, agentFilter, searchQuery]);

  const activeMessages = runsByAgent[selectedAgent?.id || ''] || [];

  const handleCreateAgent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !instructions.trim()) return;

    const newAgent: AgentItem = {
      id: `agent-custom-${Date.now()}`,
      name: name.trim(),
      role: role.trim() || 'Custom AI Agent',
      personality: personality.trim() || 'Helpful & focused',
      instructions: instructions.trim(),
      tools: selectedTools.length > 0 ? selectedTools : ['Memory'],
      isBuiltin: false,
    };

    const customOnly = agents.filter((a) => !a.isBuiltin);
    saveCustomAgents([newAgent, ...customOnly]);
    setSelectedAgentId(newAgent.id);
    setName('');
    setRole('');
    setInstructions('');
    setShowBuilderModal(false);
  };

  const handleDeleteCustomAgent = (id: string) => {
    const customOnly = agents.filter((a) => !a.isBuiltin && a.id !== id);
    saveCustomAgents(customOnly);
    if (selectedAgentId === id) {
      setSelectedAgentId(BUILTIN_AGENTS[0].id);
    }
  };

  const toggleTool = (tool: string) => {
    setSelectedTools((prev) =>
      prev.includes(tool) ? prev.filter((t) => t !== tool) : [...prev, tool]
    );
  };

  const handleStopRun = () => {
    abortRef.current?.abort();
    setIsRunning(false);
  };

  const handleClearAgentRun = () => {
    if (!selectedAgent) return;
    const next = { ...runsByAgent, [selectedAgent.id]: [] };
    persistRuns(next);
  };

  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 180)}px`;
    }
  }, [promptInput]);

  const processSingleFile = useCallback(async (file: File): Promise<AttachedFile | null> => {
    const type = detectFileType(file.name, file.type);
    const attached: AttachedFile = {
      id: generateFileId(),
      file,
      name: file.name,
      type,
      mimeType: file.type || 'application/octet-stream',
      size: file.size,
    };

    if (type === 'image') {
      if (file.size <= MAX_INLINE_BASE64_BYTES) {
        try {
          attached.preview = await readFileAsDataURL(file);
        } catch {
          attached.preview = URL.createObjectURL(file);
        }
      } else {
        // Large images use lightweight object URL so browser memory never spikes
        attached.preview = URL.createObjectURL(file);
      }
    } else if (type === 'audio' || file.type.startsWith('video/') || file.type === 'application/pdf') {
      attached.preview = URL.createObjectURL(file);
      if (file.type === 'application/pdf' && file.size <= MAX_SERVER_INGEST_BYTES) {
        try {
          const form = new FormData();
          form.append('file', file);
          const ingestRes = await fetch('/api/ingest', { method: 'POST', body: form });
          const ingestJson = await ingestRes.json().catch(() => ({}));
          if (ingestRes.ok && ingestJson?.success && ingestJson?.data?.extractedText) {
            attached.extractedText = String(ingestJson.data.extractedText).slice(0, 40000);
          }
        } catch { /* keep metadata + object URL preview */ }
      }
    } else if (isTextReadable(type) && !file.name.toLowerCase().endsWith('.zip')) {
      try {
        // Slice huge text/code/log/csv files so attaching 100MB+ logs is instant and never crashes the tab
        const slice = file.size > MAX_INLINE_TEXT_BYTES ? file.slice(0, MAX_INLINE_TEXT_BYTES) : file;
        const textChunk = await readFileAsText(slice as File);
        attached.extractedText =
          file.size > MAX_INLINE_TEXT_BYTES
            ? `${textChunk}\n\n[Truncated preview: showing first 250 KB of ${(file.size / (1024 * 1024)).toFixed(2)} MB file]`
            : textChunk;
      } catch { /* skip */ }
    } else if (file.size <= MAX_SERVER_INGEST_BYTES) {
      try {
        const form = new FormData();
        form.append('file', file);
        const ingestRes = await fetch('/api/ingest', { method: 'POST', body: form });
        const ingestJson = await ingestRes.json().catch(() => ({}));
        if (ingestRes.ok && ingestJson?.success && ingestJson?.data) {
          if (typeof ingestJson.data.extractedText === 'string') {
            attached.extractedText = ingestJson.data.extractedText.slice(0, 40000);
          }
          if (
            ingestJson.data.mediaPart?.data &&
            ingestJson.data.mediaPart?.mimeType &&
            String(ingestJson.data.mediaPart.data).length < MAX_INLINE_BASE64_BYTES * 1.4
          ) {
            attached.preview = `data:${ingestJson.data.mediaPart.mimeType};base64,${ingestJson.data.mediaPart.data}`;
          }
        }
      } catch { /* fall back to metadata */ }
    }

    return attached;
  }, []);

  const processFiles = useCallback(async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const remainingSlots = Math.max(0, MAX_AGENT_FILES - attachedFiles.length);
    if (remainingSlots === 0) {
      toast.showWarning('Attachment Limit', `Up to ${MAX_AGENT_FILES} attachments per run. Remove an item to add more.`);
      return;
    }

    const toProcess = incoming.slice(0, remainingSlots);
    if (incoming.length > remainingSlots) {
      toast.showInfo('Attachment Cap', `Attached the first ${remainingSlots} files (max ${MAX_AGENT_FILES} per run).`);
    }

    const processed: AttachedFile[] = [];
    for (const file of toProcess) {
      const item = await processSingleFile(file);
      if (item) processed.push(item);
    }
    if (processed.length > 0) {
      setAttachedFiles((prev) => [...prev, ...processed]);
      toast.showSuccess(
        processed.length === 1 ? 'File Attached' : `${processed.length} Files Attached`,
        processed.slice(0, 3).map((f) => f.name).join(', ') + (processed.length > 3 ? ` +${processed.length - 3} more` : '')
      );
      requestAnimationFrame(() => textareaRef.current?.focus());
    }
  }, [attachedFiles.length, processSingleFile, toast]);

  const processFolderFiles = useCallback(async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    const validFiles = files.filter((file) => {
      const parts = (file as File & { webkitRelativePath?: string }).webkitRelativePath?.split('/') || [];
      return !parts.some((p) => IGNORED_FOLDERS.has(p));
    });
    if (validFiles.length === 0) {
      toast.showInfo('Empty Folder', 'No files found in that folder (ignored build/node_modules directories).');
      return;
    }

    const cappedFiles = validFiles.slice(0, MAX_FOLDER_FILES);
    const folderName =
      (cappedFiles[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split('/')[0] || 'Folder';
    const folderContents: FolderFile[] = [];
    let textReadCount = 0;

    for (const file of cappedFiles) {
      const relativePath = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const type = detectFileType(file.name, file.type);
      const item: FolderFile = {
        path: relativePath,
        name: file.name,
        size: file.size,
        mimeType: file.type || 'application/octet-stream',
        type: type === 'folder' ? 'code' : (type as FolderFile['type']),
      };
      if (isTextReadable(type) && textReadCount < MAX_FOLDER_TEXT_READS) {
        try {
          const slice = file.size > 30 * 1024 ? file.slice(0, 30 * 1024) : file;
          item.extractedText = await readFileAsText(slice as File);
          textReadCount += 1;
        } catch { /* skip */ }
      }
      folderContents.push(item);
    }

    const totalSize = validFiles.reduce((sum, f) => sum + f.size, 0);
    const folderAttachment: AttachedFile = {
      id: generateFileId(),
      file: cappedFiles[0],
      name: folderName,
      type: 'folder',
      mimeType: 'inode/directory',
      size: totalSize,
      isFolder: true,
      folderName,
      folderContents,
      folderFileCount: validFiles.length,
    };
    setAttachedFiles((prev) => [...prev, folderAttachment]);
    toast.showSuccess(
      'Folder Attached',
      `${folderName} (${validFiles.length} file${validFiles.length === 1 ? '' : 's'})`
    );
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [toast]);

  // Prevent browser default navigation when dragging/dropping files or folders onto Multi-Agent
  useEffect(() => {
    const preventNav = (e: DragEvent) => {
      e.preventDefault();
    };
    const handleGlobalDrop = async (e: DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const dt = e.dataTransfer;
      if (!dt) return;

      // Support dropped folders via FileSystemEntry API when available
      const items = Array.from(dt.items || []);
      const entries = items
        .map((it) => it.webkitGetAsEntry?.() ?? null)
        .filter((entry): entry is FileSystemEntry => entry !== null);

      const hasDir = entries.some((entry) => entry.isDirectory);
      if (hasDir) {
        const collected: File[] = [];
        const walkEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
          if (collected.length >= MAX_FOLDER_FILES) return;
          if (entry.isFile) {
            await new Promise<void>((resolve) => {
              (entry as FileSystemFileEntry).file(
                (f: File) => {
                  const relPath = prefix ? `${prefix}/${f.name}` : f.name;
                  try {
                    Object.defineProperty(f, 'webkitRelativePath', { value: relPath, configurable: true });
                  } catch { /* ignore */ }
                  collected.push(f);
                  resolve();
                },
                () => resolve()
              );
            });
          } else if (entry.isDirectory) {
            if (IGNORED_FOLDERS.has(entry.name)) return;
            const reader = (entry as FileSystemDirectoryEntry).createReader();
            const readBatch = (): Promise<FileSystemEntry[]> =>
              new Promise((resolve) => reader.readEntries((res) => resolve(res || []), () => resolve([])));
            let batch = await readBatch();
            while (batch.length > 0 && collected.length < MAX_FOLDER_FILES) {
              for (const child of batch) {
                await walkEntry(child, prefix ? `${prefix}/${entry.name}` : entry.name);
              }
              batch = await readBatch();
            }
          }
        };

        for (const entry of entries) {
          await walkEntry(entry, '');
        }
        if (collected.length > 0) {
          await processFolderFiles(collected);
          return;
        }
      }

      if (dt.files && dt.files.length > 0) {
        await processFiles(dt.files);
      }
    };

    window.addEventListener('dragover', preventNav);
    window.addEventListener('drop', handleGlobalDrop);
    return () => {
      window.removeEventListener('dragover', preventNav);
      window.removeEventListener('drop', handleGlobalDrop);
    };
  }, [processFiles, processFolderFiles]);

  const handleRunAgent = async (customPrompt?: string) => {
    const rawText = (customPrompt ?? promptInput).trim();
    if ((!rawText && attachedFiles.length === 0) || !selectedAgent || isRunning) return;

    const text = smartCapitalizePrompt(rawText);
    const filesSnapshot = [...attachedFiles];

    const agentId = selectedAgent.id;
    const userMsg: AgentMessage = {
      id: `am-${Date.now()}`,
      role: 'user',
      content: text || (filesSnapshot.length > 0 ? `Analyze ${filesSnapshot.length} attachment(s)` : ''),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      attachments: filesSnapshot.map((f) => ({
        name: f.name,
        type: f.type,
        size: f.size,
        isFolder: f.isFolder,
        fileCount: f.folderContents?.length,
      })),
    };
    const aiMsgId = `am-ai-${Date.now()}`;
    const thinkingMsg: AgentMessage = {
      id: aiMsgId,
      role: 'assistant',
      content: '',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      isThinking: true,
      isStreaming: true,
    };

    const prevMsgs = runsByAgent[agentId] || [];
    const withPending = [...prevMsgs, userMsg, thinkingMsg];
    setRunsByAgent((prev) => ({ ...prev, [agentId]: withPending }));
    if (!customPrompt) setPromptInput('');
    setAttachedFiles([]);
    setIsRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

    const attachmentContextParts: string[] = [];
    const mediaParts: Array<{ mimeType: string; data: string }> = [];
    let totalMediaBase64Chars = 0;

    for (const f of filesSnapshot) {
      if (f.isFolder && f.folderContents) {
        const tree = f.folderContents
          .slice(0, 40)
          .map((fc) =>
            fc.extractedText
              ? `--- ${fc.path} (${fc.size} B) ---\n${fc.extractedText.slice(0, 6000)}`
              : `--- ${fc.path} (${fc.size} B, ${fc.mimeType}) ---`
          )
          .join('\n\n');
        attachmentContextParts.push(
          `[Attached Folder: ${f.folderName || f.name} | ${f.folderFileCount || f.folderContents.length} files | ${f.size} B]\n${tree}`
        );
      } else if (f.type === 'image' && f.preview?.startsWith('data:') && f.preview.includes(',')) {
        const [meta, base64] = f.preview.split(',');
        const mime = meta.match(/data:([^;]+)/)?.[1] || f.mimeType || 'image/png';
        if (base64 && totalMediaBase64Chars + base64.length <= 2_800_000) {
          mediaParts.push({ mimeType: mime, data: base64 });
          totalMediaBase64Chars += base64.length;
        }
        attachmentContextParts.push(`[Attached Image: ${f.name} (${f.size} B)]`);
      } else if (f.extractedText) {
        attachmentContextParts.push(
          `[Attached File: ${f.name} (${f.type}, ${f.size} B)]\n${f.extractedText.slice(0, 20000)}`
        );
      } else {
        attachmentContextParts.push(`[Attached File: ${f.name} (${f.mimeType}, ${f.size} B)]`);
      }
    }

    const joinedAttachments = attachmentContextParts.join('\n\n').slice(0, 80000);
    const combinedMessage =
      joinedAttachments.length > 0
        ? `${joinedAttachments}\n\nUser Prompt:\n${text || 'Analyze the attached files.'}`
        : text;

    const agentSystemContext =
      `Act strictly as "${selectedAgent.name}" (${selectedAgent.role}). ` +
      `Personality: ${selectedAgent.personality}. ` +
      `Instructions: ${selectedAgent.instructions}. ` +
      `Enabled tools: ${selectedAgent.tools.join(', ')}.`;

    const historyPayload = [
      { role: 'user', content: `System Persona Setup: ${agentSystemContext}` },
      { role: 'assistant', content: `Understood. I am ready as ${selectedAgent.name}.` },
      ...prevMsgs.slice(-12).map((m) => ({ role: m.role, content: m.content })),
    ];

    let streamedText = '';
    const maRequestId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `ma-${crypto.randomUUID()}`
        : `ma-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    try {
      const targetEndpoint = mediaParts.length > 0 ? '/api/chat' : `${getApiUrl()}/api/chat/stream`;
      const res = await fetch(targetEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        credentials: 'include',
        signal: controller.signal,
        body: JSON.stringify({
          message: combinedMessage,
          history: historyPayload,
          mediaParts: mediaParts.length > 0 ? mediaParts : undefined,
          mode: 'chat',
          feature: 'multi_agent',
          requestId: maRequestId,
          stream: true,
        }),
      });

      if (res.ok && res.body) {
        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let sseBuffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
          const lines = sseBuffer.split('\n');
          sseBuffer = lines.pop() || '';

          for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('data: ')) continue;
            const dataStr = trimmed.slice(6).trim();
            if (!dataStr || dataStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(dataStr);
              if (parsed?.content) {
                streamedText += parsed.content;
                const snapshot = streamedText;
                setRunsByAgent((prev) => ({
                  ...prev,
                  [agentId]: (prev[agentId] || []).map((m) =>
                    m.id === aiMsgId
                      ? { ...m, isThinking: false, isStreaming: true, content: snapshot }
                      : m
                  ),
                }));
              }
            } catch {
              /* ignore partial chunk */
            }
          }
        }
      }

      const finalContent =
        streamedText ||
        (controller.signal.aborted
          ? '*Execution stopped.*'
          : 'No response generated. Please try again.');

      setRunsByAgent((prev) => {
        const nextList = (prev[agentId] || []).map((m) =>
          m.id === aiMsgId
            ? { ...m, isThinking: false, isStreaming: false, content: finalContent }
            : m
        );
        const updated = { ...prev, [agentId]: nextList };
        try {
          localStorage.setItem('cortexcode_agent_runs_v1', JSON.stringify(updated));
        } catch {
          /* ignore */
        }
        return updated;
      });
    } catch {
      const fallback = controller.signal.aborted
        ? streamedText || '*Execution stopped.*'
        : '⚠️ Unable to reach agent runtime. Please try again.';
      setRunsByAgent((prev) => ({
        ...prev,
        [agentId]: (prev[agentId] || []).map((m) =>
          m.id === aiMsgId
            ? { ...m, isThinking: false, isStreaming: false, content: fallback }
            : m
        ),
      }));
    } finally {
      setIsRunning(false);
      abortRef.current = null;
    }
  };

  const handleCopy = (id: string, content: string) => {
    navigator.clipboard.writeText(content);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  if (!selectedAgent) return null;

  return (
    <div className="flex-1 flex flex-col h-full bg-transparent text-[var(--text-primary)] font-sans overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 sm:px-6 border-b border-[var(--border-default)] bg-[var(--header-bg)] backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#2563EB]/15 border border-[#38BDF8]/30 flex items-center justify-center text-[#38BDF8] shadow-sm">
            <Bot size={20} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] tracking-tight">
              Multi-Agent Studio
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Select a specialized AI agent or build your own custom agent and run tasks in real time.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowBuilderModal(true)}
          className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-[0_4px_16px_rgba(37,99,235,0.3)] cursor-pointer"
        >
          <Plus size={15} />
          <span>Build Custom Agent</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="px-5 sm:px-6 py-2.5 bg-[var(--bg-secondary)]/60 border-b border-[var(--border-default)] flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="relative">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search agents..."
              className="pl-8 pr-3 py-1.5 bg-[var(--input-bg)] border border-[var(--border-default)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none w-52 transition-colors"
            />
          </div>

          <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[var(--bg-card)] border border-[var(--border-default)]">
            {(['all', 'system', 'custom'] as AgentFilter[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setAgentFilter(f)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize transition-all cursor-pointer ${
                  agentFilter === f
                    ? 'bg-[#2563EB] text-white shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <span className="text-xs text-[var(--text-muted)] font-mono">
          {filteredAgents.length} Agent{filteredAgents.length !== 1 ? 's' : ''} Available
        </span>
      </div>

      {/* Split Workspace: Agent Cards Roster + Live Runner */}
      <div className="flex-1 overflow-hidden flex flex-col lg:flex-row">
        {/* Left: Agent Roster */}
        <div className="w-full lg:w-80 xl:w-96 border-b lg:border-b-0 lg:border-r border-[var(--border-default)] overflow-y-auto p-4 space-y-2.5 max-h-60 lg:max-h-none custom-scrollbar shrink-0">
          {filteredAgents.length === 0 ? (
            <div className="py-10 text-center text-xs text-[var(--text-muted)]">
              No agents match &quot;{searchQuery}&quot;.
            </div>
          ) : (
            filteredAgents.map((agent) => {
              const Icon = getAgentIcon(agent.id);
              const isActive = agent.id === selectedAgent.id;
              return (
                <div
                  key={agent.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedAgentId(agent.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedAgentId(agent.id);
                  }}
                  className={`group p-3.5 rounded-2xl border transition-all duration-150 cursor-pointer ${
                    isActive
                      ? 'bg-[#2563EB]/12 border-[#38BDF8]/45 shadow-md'
                      : 'bg-[var(--bg-card)] border-[var(--border-default)] hover:bg-[var(--bg-hover)] hover:border-[#38BDF8]/25'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-[#2563EB] border-[#38BDF8]/40 text-white shadow-sm'
                            : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[#38BDF8]'
                        }`}
                      >
                        <Icon size={16} />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[var(--text-primary)] truncate">
                          {agent.name}
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">
                          {agent.role}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          agent.isBuiltin
                            ? 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-muted)]'
                            : 'bg-[#2563EB]/15 border-[#38BDF8]/35 text-[#38BDF8]'
                        }`}
                      >
                        {agent.isBuiltin ? 'System' : 'Custom'}
                      </span>
                      {!agent.isBuiltin && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteCustomAgent(agent.id);
                          }}
                          aria-label={`Delete ${agent.name}`}
                          className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--status-error)] hover:bg-[var(--status-error-bg)] transition-colors cursor-pointer"
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  <p className="text-[11px] text-[var(--text-secondary)] line-clamp-2 mt-2 leading-relaxed">
                    {agent.instructions}
                  </p>

                  <div className="flex flex-wrap gap-1 mt-2.5">
                    {agent.tools.map((t) => (
                      <span
                        key={t}
                        className="px-1.5 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[10px] font-mono text-[var(--text-muted)]"
                      >
                        {t}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Right: Active Agent Live Runner */}
        <div
          className="flex-1 flex flex-col overflow-hidden bg-[var(--bg-main)]"
          onDragEnter={(e) => {
            e.preventDefault();
            dragCounterRef.current += 1;
            if (dragCounterRef.current === 1) setIsDragOver(true);
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            dragCounterRef.current -= 1;
            if (dragCounterRef.current <= 0) {
              dragCounterRef.current = 0;
              setIsDragOver(false);
            }
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            dragCounterRef.current = 0;
            setIsDragOver(false);
            if (e.dataTransfer.files?.length > 0) {
              void processFiles(e.dataTransfer.files);
            }
          }}
        >
          {/* Active Agent Profile Banner */}
          <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-card)]/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shrink-0 shadow-sm">
                {createElement(getAgentIcon(selectedAgent.id), { size: 17 })}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-sm font-bold text-[var(--text-primary)] truncate">
                    {selectedAgent.name}
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-400">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    Ready
                  </span>
                </div>
                <p className="text-[11px] text-[var(--text-muted)] truncate">
                  {selectedAgent.role} · {selectedAgent.personality}
                </p>
              </div>
            </div>

            {activeMessages.length > 0 && (
              <button
                type="button"
                onClick={handleClearAgentRun}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
              >
                <RotateCcw size={12} />
                <span>Clear Run</span>
              </button>
            )}
          </div>

          {/* Agent Output Feed */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 custom-scrollbar">
            {activeMessages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4">
                <h4 className="text-lg font-semibold text-[var(--text-primary)] tracking-tight">
                  {selectedAgent.name}
                </h4>
                <p className="text-xs text-[var(--text-muted)] mt-1 max-w-md">
                  {selectedAgent.role}
                </p>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-4">
                {activeMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} animate-fade-in-up`}
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-lg space-y-1.5">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap justify-end gap-1.5">
                            {msg.attachments.map((att, idx) => (
                              <span
                                key={`${att.name}-${idx}`}
                                className="px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] text-[11px] text-[var(--text-secondary)]"
                              >
                                {att.isFolder ? `${att.name} (${att.fileCount ?? 0} files)` : att.name}
                              </span>
                            ))}
                          </div>
                        )}
                        <div className="px-4 py-2.5 rounded-2xl rounded-tr-sm bg-[#2563EB] text-white text-xs font-medium shadow-md whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      </div>
                    ) : (
                      <div className="w-full rounded-2xl rounded-tl-sm bg-[var(--bg-card)] border border-[var(--border-default)] p-4 shadow-md space-y-2.5">
                        <div className="flex items-center justify-between text-[11px] border-b border-[var(--border-default)] pb-2">
                          <span className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                            {createElement(getAgentIcon(selectedAgent.id), { size: 13, className: 'text-[#38BDF8]' })}
                            {selectedAgent.name}
                          </span>
                          <span className="text-[var(--text-muted)] font-mono">{msg.timestamp}</span>
                        </div>

                        {msg.isThinking ? (
                          <div className="py-1 space-y-2.5">
                            <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#0F172A]/80 border border-[#38BDF8]/25 w-fit">
                              <div className="flex items-center gap-1.5">
                                <span className="w-2 h-2 rounded-full bg-[#38BDF8] animate-thinking-dot-1" />
                                <span className="w-2 h-2 rounded-full bg-[#3B82F6] animate-thinking-dot-2" />
                                <span className="w-2 h-2 rounded-full bg-[#2563EB] animate-thinking-dot-3" />
                              </div>
                              <span className="text-xs font-semibold text-[#E2E8F0]">
                                {selectedAgent.name} is thinking...
                              </span>
                            </div>
                            <div className="space-y-1.5 max-w-sm">
                              <div className="h-2.5 w-full rounded-full animate-shimmer-bar" />
                              <div className="h-2.5 w-3/4 rounded-full animate-shimmer-bar" />
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="text-xs text-[var(--text-secondary)] leading-relaxed whitespace-pre-wrap">
                              {renderFormattedAgentText(msg.content)}
                            </div>
                            {!msg.isStreaming && (
                              <div className="pt-1 flex justify-end">
                                <button
                                  type="button"
                                  onClick={() => handleCopy(msg.id, msg.content)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] text-[11px] text-[var(--text-secondary)] cursor-pointer"
                                >
                                  {copiedId === msg.id ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                                  <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                                </button>
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                ))}
                <div ref={runnerEndRef} />
              </div>
            )}
          </div>

          {/* Agent Prompt Bar */}
          <div className="px-4 pb-4 pt-2 shrink-0">
            <div
              className={`max-w-3xl mx-auto bg-[var(--bg-card)] rounded-3xl transition-all shadow-[0_4px_24px_rgba(0,0,0,0.12)] ${
                isDragOver
                  ? 'ring-2 ring-[var(--accent-primary)] bg-[var(--accent-soft)]/15'
                  : 'ring-1 ring-black/5 dark:ring-white/10 focus-within:ring-[var(--accent-primary)]/40'
              }`}
            >
              <FileAttachments
                files={attachedFiles}
                onRemove={(id) => setAttachedFiles((prev) => prev.filter((f) => f.id !== id))}
                onClearAll={() => setAttachedFiles([])}
              />

              <textarea
                ref={textareaRef}
                rows={1}
                value={promptInput}
                onChange={(e) => setPromptInput(smartCapitalizePrompt(e.target.value))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleRunAgent();
                  }
                }}
                onPaste={(e) => {
                  const files = e.clipboardData?.files;
                  if (files && files.length > 0) {
                    e.preventDefault();
                    void processFiles(files);
                  }
                }}
                placeholder="Ask CortexCode..."
                aria-label={`Prompt for ${selectedAgent.name}`}
                className="w-full px-4 pt-3.5 pb-1.5 bg-transparent border-0 text-sm text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none resize-none overflow-y-auto max-h-44 font-sans"
              />

              <div className="flex items-center justify-between px-3 pb-2.5 pt-1 gap-2 flex-wrap">
                <div className="flex items-center gap-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Attach files (images, PDF, DOC/DOCX, TXT, CSV, XLS/XLSX, PPT/PPTX, ZIP, code)"
                    aria-label="Attach files"
                    className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                  >
                    <Paperclip size={15} />
                  </button>
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    title="Attach folder"
                    aria-label="Attach folder"
                    className="p-2 rounded-xl text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                  >
                    <FolderOpen size={15} />
                  </button>
                  <VoiceInput
                    currentInput={promptInput}
                    onLiveTranscript={(val) => setPromptInput(smartCapitalizePrompt(val))}
                    onSubmitVoice={(val) => void handleRunAgent(smartCapitalizePrompt(val))}
                  />
                </div>

                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleStopRun}
                    aria-label="Stop agent"
                    title="Stop agent"
                    className="p-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white transition-colors cursor-pointer"
                  >
                    <Square size={14} className="fill-current" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleRunAgent()}
                    disabled={!promptInput.trim() && attachedFiles.length === 0}
                    aria-label="Run agent"
                    title="Run agent"
                    className="p-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-35 text-white transition-colors cursor-pointer"
                  >
                    <Send size={14} />
                  </button>
                )}
              </div>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              multiple
              onChange={(e) => {
                if (e.target.files?.length) {
                  void processFiles(e.target.files);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />
            <input
              ref={folderInputRef}
              type="file"
              multiple
              {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
              onChange={(e) => {
                if (e.target.files?.length) {
                  void processFolderFiles(e.target.files);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />
          </div>
        </div>
      </div>

      {/* Modal: Custom Agent Builder */}
      {showBuilderModal && (
        <div
          onClick={() => setShowBuilderModal(false)}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateAgent}
            className="w-full max-w-lg bg-[var(--modal-bg)] border border-[var(--modal-border)] rounded-2xl p-6 shadow-[var(--shadow-lg)] space-y-4 font-sans max-h-[90vh] overflow-y-auto custom-scrollbar animate-auth-card"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
              <div className="flex items-center gap-2">
                <Wrench size={16} className="text-[#38BDF8]" />
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Create Custom Agent</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBuilderModal(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            {/* Quick Agent Templates */}
            <div>
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                Quick Templates
              </span>
              <div className="flex flex-wrap gap-1.5">
                {AGENT_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.name}
                    type="button"
                    onClick={() => {
                      setName(tpl.name);
                      setRole(tpl.role);
                      setPersonality(tpl.personality);
                      setInstructions(tpl.instructions);
                      setSelectedTools(tpl.tools);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[#2563EB]/15 border border-[var(--border-default)] hover:border-[#38BDF8]/40 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    {tpl.name}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1 uppercase tracking-wider">
                  Agent Name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. DSA Technical Interviewer"
                  className="w-full px-3.5 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none placeholder-[var(--input-placeholder)]"
                  required
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1 uppercase tracking-wider">
                  Role Title
                </label>
                <input
                  type="text"
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  placeholder="e.g. Senior Tech Lead"
                  className="w-full px-3.5 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none placeholder-[var(--input-placeholder)]"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1 uppercase tracking-wider">
                Personality & Tone
              </label>
              <input
                type="text"
                value={personality}
                onChange={(e) => setPersonality(e.target.value)}
                placeholder="e.g. Strict but helpful"
                className="w-full px-3.5 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1 uppercase tracking-wider">
                System Instructions
              </label>
              <textarea
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={3}
                placeholder="Ask one LeetCode question at a time. Evaluate solutions step-by-step."
                className="w-full px-3.5 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none resize-none placeholder-[var(--input-placeholder)]"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-2 uppercase tracking-wider">
                Enabled Tools
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {AVAILABLE_TOOLS.map((tool) => {
                  const isChecked = selectedTools.includes(tool);
                  return (
                    <button
                      type="button"
                      key={tool}
                      onClick={() => toggleTool(tool)}
                      className={`p-2 rounded-xl text-xs transition border flex items-center justify-between cursor-pointer ${
                        isChecked
                          ? 'bg-[#2563EB]/15 border-[#38BDF8]/40 text-[#38BDF8] font-semibold'
                          : 'bg-[var(--bg-secondary)] border-[var(--border-default)] text-[var(--text-secondary)]'
                      }`}
                    >
                      <span>{tool}</span>
                      {isChecked && <Check size={13} className="text-[#38BDF8]" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-default)]">
              <button
                type="button"
                onClick={() => setShowBuilderModal(false)}
                className="px-3.5 py-2 bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-xl text-xs font-semibold border border-[var(--border-default)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-bold rounded-xl text-xs shadow-md cursor-pointer"
              >
                Deploy Agent
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
