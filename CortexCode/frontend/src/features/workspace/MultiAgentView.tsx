'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import {
  Bot,
  Plus,
  Trash2,
  Check,
  X,
  Search,
  Send,
  Square,
  Sparkles,
  Cpu,
  BookOpen,
  ShieldCheck,
  Target,
  Copy,
  RotateCcw,
  Wrench,
} from 'lucide-react';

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
  const [isRunning, setIsRunning] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const runnerEndRef = useRef<HTMLDivElement>(null);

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

  const handleRunAgent = async (customPrompt?: string) => {
    const text = (customPrompt ?? promptInput).trim();
    if (!text || !selectedAgent || isRunning) return;

    const agentId = selectedAgent.id;
    const userMsg: AgentMessage = {
      id: `am-${Date.now()}`,
      role: 'user',
      content: text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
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
    setIsRunning(true);

    const controller = new AbortController();
    abortRef.current = controller;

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
    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: text,
          history: historyPayload,
          mode: 'chat',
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
  const SelectedIcon = getAgentIcon(selectedAgent.id);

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
        <div className="flex-1 flex flex-col overflow-hidden bg-[var(--bg-main)]/30">
          {/* Active Agent Profile Banner */}
          <div className="px-5 py-3.5 border-b border-[var(--border-default)] bg-[var(--bg-card)]/70 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2563EB] to-[#38BDF8] flex items-center justify-center text-white shrink-0 shadow-sm">
                <SelectedIcon size={17} />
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
              <div className="max-w-xl mx-auto my-8 text-center space-y-4 animate-auth-card">
                <div className="w-12 h-12 rounded-2xl bg-[#2563EB]/15 border border-[#38BDF8]/30 flex items-center justify-center mx-auto text-[#38BDF8]">
                  <Sparkles size={22} />
                </div>
                <div>
                  <h4 className="text-base font-bold text-[var(--text-primary)]">
                    Run {selectedAgent.name}
                  </h4>
                  <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed">
                    {selectedAgent.instructions}
                  </p>
                </div>

                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  {[
                    `Give me a quick 3-step plan as ${selectedAgent.name}`,
                    'Audit a TypeScript async API handler for common bugs',
                    'Explain clean architecture in 3 bullet points',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => handleRunAgent(sample)}
                      className="px-3 py-1.5 rounded-xl bg-[var(--bg-card)] hover:bg-[var(--bg-hover)] border border-[var(--border-default)] hover:border-[#38BDF8]/40 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-all cursor-pointer"
                    >
                      &quot;{sample}&quot;
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-4">
                {activeMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} animate-fade-in-up`}
                  >
                    {msg.role === 'user' ? (
                      <div className="max-w-lg px-4 py-2.5 rounded-2xl rounded-tr-sm bg-[#2563EB] text-white text-xs font-medium shadow-md">
                        {msg.content}
                      </div>
                    ) : (
                      <div className="w-full rounded-2xl rounded-tl-sm bg-[var(--bg-card)] border border-[var(--border-default)] p-4 shadow-md space-y-2.5">
                        <div className="flex items-center justify-between text-[11px] border-b border-[var(--border-default)] pb-2">
                          <span className="font-bold text-[var(--text-primary)] flex items-center gap-1.5">
                            <SelectedIcon size={13} className="text-[#38BDF8]" />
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
          <div className="p-4 border-t border-[var(--border-default)] bg-[var(--bg-card)]/70 shrink-0">
            <div className="max-w-3xl mx-auto flex items-center gap-2 bg-[var(--input-bg)] border border-[var(--border-default)] focus-within:border-[#38BDF8] rounded-2xl px-3.5 py-2 transition-colors">
              <input
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleRunAgent();
                  }
                }}
                placeholder={`Ask ${selectedAgent.name} to execute a task...`}
                className="flex-1 bg-transparent text-xs sm:text-sm text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none"
              />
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
                  onClick={() => handleRunAgent()}
                  disabled={!promptInput.trim()}
                  aria-label="Run agent"
                  title="Run agent"
                  className="p-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-35 text-white transition-colors cursor-pointer"
                >
                  <Send size={14} />
                </button>
              )}
            </div>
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
