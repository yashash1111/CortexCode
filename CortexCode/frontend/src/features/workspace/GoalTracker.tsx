'use client';

import { useState, useEffect, useMemo } from 'react';
import { apiClient } from '@/lib/apiClient';
import {
  Target,
  Plus,
  CheckCircle2,
  Trophy,
  X,
  Sparkles,
  Trash2,
  Flame,
  Calendar,
  ListChecks,
  ChevronRight,
  ChevronLeft,
  Loader2,
  Check,
  Clock,
} from 'lucide-react';

export interface GoalTaskItem {
  id: string;
  dayNumber: number;
  taskText: string;
  completed: boolean;
}

export interface GoalItem {
  id: string;
  title: string;
  category: string;
  targetDays: number;
  currentDay: number;
  status: 'On track' | 'At Risk' | 'Completed';
  tasks: GoalTaskItem[];
  updatedAt: string;
}

type TaskFilter = 'all' | 'pending' | 'completed';

const DEFAULT_GOALS: GoalItem[] = [
  {
    id: 'g1',
    title: 'Master DSA in 60 Days',
    category: 'Data Structures & Algorithms',
    targetDays: 60,
    currentDay: 32,
    status: 'On track',
    tasks: [
      { id: 'gt1', dayNumber: 32, taskText: 'Arrays & Two Pointers technique', completed: true },
      { id: 'gt2', dayNumber: 32, taskText: 'Solve 3 LeetCode Medium problems', completed: true },
      { id: 'gt3', dayNumber: 32, taskText: 'Review Recursion & Backtracking patterns', completed: false },
      { id: 'gt4', dayNumber: 33, taskText: 'Binary Search Trees & Traversal', completed: false },
      { id: 'gt5', dayNumber: 34, taskText: 'Graph BFS & DFS algorithms', completed: false },
    ],
    updatedAt: 'Today',
  },
  {
    id: 'g2',
    title: 'Build Full-Stack AI App in 30 Days',
    category: 'Full-Stack Web Dev',
    targetDays: 30,
    currentDay: 18,
    status: 'On track',
    tasks: [
      { id: 'gt6', dayNumber: 18, taskText: 'Design Prisma PostgreSQL schema', completed: true },
      { id: 'gt7', dayNumber: 18, taskText: 'Integrate real-time streaming SSE API', completed: true },
      { id: 'gt8', dayNumber: 19, taskText: 'Deploy frontend and backend with CI/CD checks', completed: false },
    ],
    updatedAt: 'Yesterday',
  },
];

const GOAL_TEMPLATES = [
  { title: 'Master System Design in 30 Days', category: 'System Design', days: 30 },
  { title: 'TypeScript & Next.js Mastery', category: 'Full-Stack Web Dev', days: 21 },
  { title: 'Cracking Coding Interviews', category: 'Data Structures & Algorithms', days: 45 },
];

export default function GoalTracker() {
  const [goals, setGoals] = useState<GoalItem[]>(DEFAULT_GOALS);
  const [activeGoalId, setActiveGoalId] = useState<string>(DEFAULT_GOALS[0].id);
  const [taskFilter, setTaskFilter] = useState<TaskFilter>('all');
  const [showCreateModal, setShowCreateModal] = useState(false);

  // Create modal state
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState('Full-Stack Web Dev');
  const [newDays, setNewDays] = useState(30);

  // Inline add task state
  const [newTaskText, setNewTaskText] = useState('');
  const [newTaskDay, setNewTaskDay] = useState<number>(1);
  const [isGeneratingTasks, setIsGeneratingTasks] = useState(false);

  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = localStorage.getItem('cortexcode_goals');
        if (saved) {
          const parsed = JSON.parse(saved) as GoalItem[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            setGoals(parsed);
            setActiveGoalId(parsed[0].id);
          }
        }
      } catch {
        /* ignore */
      }
    });
  }, []);

  const saveGoals = (updated: GoalItem[]) => {
    setGoals(updated);
    try {
      localStorage.setItem('cortexcode_goals', JSON.stringify(updated));
    } catch {
      /* ignore */
    }
  };

  const activeGoal = useMemo(
    () => goals.find((g) => g.id === activeGoalId) || goals[0],
    [goals, activeGoalId]
  );

  useEffect(() => {
    if (activeGoal) {
      const day = activeGoal.currentDay;
      queueMicrotask(() => setNewTaskDay(day));
    }
  }, [activeGoal?.id, activeGoal?.currentDay]);

  // Global stats across all goals
  const totalTasksAll = goals.reduce((acc, g) => acc + g.tasks.length, 0);
  const completedTasksAll = goals.reduce(
    (acc, g) => acc + g.tasks.filter((t) => t.completed).length,
    0
  );
  const completedGoalsCount = goals.filter(
    (g) => g.status === 'Completed' || (g.tasks.length > 0 && g.tasks.every((t) => t.completed))
  ).length;

  // Active goal metrics
  const completedCount = activeGoal ? activeGoal.tasks.filter((t) => t.completed).length : 0;
  const progressPercent =
    activeGoal && activeGoal.tasks.length > 0
      ? Math.round((completedCount / activeGoal.tasks.length) * 100)
      : 0;
  const dayProgressPercent = activeGoal
    ? Math.min(100, Math.round((activeGoal.currentDay / Math.max(1, activeGoal.targetDays)) * 100))
    : 0;

  const filteredTasks = useMemo(() => {
    if (!activeGoal) return [];
    return activeGoal.tasks.filter((t) => {
      if (taskFilter === 'pending') return !t.completed;
      if (taskFilter === 'completed') return t.completed;
      return true;
    });
  }, [activeGoal, taskFilter]);

  const handleToggleTask = (taskId: string) => {
    if (!activeGoal) return;
    const updated = goals.map((g) => {
      if (g.id !== activeGoal.id) return g;
      const nextTasks = g.tasks.map((t) =>
        t.id === taskId ? { ...t, completed: !t.completed } : t
      );
      const allDone = nextTasks.length > 0 && nextTasks.every((t) => t.completed);
      return {
        ...g,
        tasks: nextTasks,
        status: allDone ? ('Completed' as const) : g.status === 'Completed' ? ('On track' as const) : g.status,
        updatedAt: 'Just now',
      };
    });
    saveGoals(updated);
  };

  const handleAddTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeGoal || !newTaskText.trim()) return;
    const task: GoalTaskItem = {
      id: `gt-${Date.now()}`,
      dayNumber: Math.max(1, Math.min(activeGoal.targetDays, newTaskDay || activeGoal.currentDay)),
      taskText: newTaskText.trim(),
      completed: false,
    };
    const updated = goals.map((g) =>
      g.id === activeGoal.id
        ? {
            ...g,
            tasks: [...g.tasks, task],
            status: g.status === 'Completed' ? ('On track' as const) : g.status,
            updatedAt: 'Just now',
          }
        : g
    );
    saveGoals(updated);
    setNewTaskText('');
  };

  const handleDeleteTask = (taskId: string) => {
    if (!activeGoal) return;
    const updated = goals.map((g) =>
      g.id === activeGoal.id
        ? { ...g, tasks: g.tasks.filter((t) => t.id !== taskId), updatedAt: 'Just now' }
        : g
    );
    saveGoals(updated);
  };

  const handleChangeDay = (delta: number) => {
    if (!activeGoal) return;
    const nextDay = Math.max(1, Math.min(activeGoal.targetDays, activeGoal.currentDay + delta));
    const updated = goals.map((g) =>
      g.id === activeGoal.id ? { ...g, currentDay: nextDay, updatedAt: 'Just now' } : g
    );
    saveGoals(updated);
  };

  const handleStatusChange = (status: GoalItem['status']) => {
    if (!activeGoal) return;
    const updated = goals.map((g) =>
      g.id === activeGoal.id ? { ...g, status, updatedAt: 'Just now' } : g
    );
    saveGoals(updated);
  };

  const handleDeleteGoal = (goalId: string) => {
    if (goals.length <= 1) return;
    const remaining = goals.filter((g) => g.id !== goalId);
    saveGoals(remaining);
    if (activeGoalId === goalId) {
      setActiveGoalId(remaining[0].id);
    }
  };

  const handleCreateGoal = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    const now = Date.now();
    const newG: GoalItem = {
      id: `g-${now}`,
      title: newTitle.trim(),
      category: newCategory.trim() || 'General',
      targetDays: Math.max(7, Math.min(365, newDays || 30)),
      currentDay: 1,
      status: 'On track',
      tasks: [
        { id: `gt-${now}-1`, dayNumber: 1, taskText: 'Define milestones and core syllabus', completed: false },
        { id: `gt-${now}-2`, dayNumber: 1, taskText: 'Complete Day 1 hands-on practice session', completed: false },
        { id: `gt-${now}-3`, dayNumber: 2, taskText: 'Build a small checkpoint project or notes', completed: false },
      ],
      updatedAt: 'Just now',
    };

    const updated = [newG, ...goals];
    saveGoals(updated);
    setActiveGoalId(newG.id);
    setNewTitle('');
    setShowCreateModal(false);
  };

  const handleGenerateAiTasks = async () => {
    if (!activeGoal || isGeneratingTasks) return;
    setIsGeneratingTasks(true);
    try {
      const prompt = `Generate 3 concise, actionable daily study/coding tasks for the goal "${activeGoal.title}" (Category: ${activeGoal.category}, Day ${activeGoal.currentDay} of ${activeGoal.targetDays}). Return ONLY a plain numbered list of 3 short tasks, one per line, no extra intro or outro.`;
      const gtRequestId =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `gt-${crypto.randomUUID()}`
          : `gt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await apiClient.post('/api/chat', {
        message: prompt,
        mode: 'notes',
        feature: 'goal_tracker',
        requestId: gtRequestId,
      });
      const rawText = String(res.data?.data?.content || '');
      const lines = rawText
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !l.startsWith('#') && !l.startsWith('>') && !/^here\s+is/i.test(l))
        .map((l) => l.replace(/^\s*[-*\d.)]+\s*/, '').replace(/\*\*/g, '').trim())
        .filter((l) => l.length >= 6 && l.length <= 140)
        .slice(0, 3);

      const generatedTasks: GoalTaskItem[] = (
        lines.length > 0
          ? lines
          : [
              `Deep-dive practice for ${activeGoal.category} (Day ${activeGoal.currentDay})`,
              `Implement 2 practical exercises for ${activeGoal.title}`,
              `Summarize key learnings & edge cases in notes`,
            ]
      ).map((text, idx) => ({
        id: `gt-ai-${Date.now()}-${idx}`,
        dayNumber: activeGoal.currentDay,
        taskText: text,
        completed: false,
      }));

      const updated = goals.map((g) =>
        g.id === activeGoal.id
          ? { ...g, tasks: [...g.tasks, ...generatedTasks], updatedAt: 'Just now' }
          : g
      );
      saveGoals(updated);
    } catch {
      /* ignore */
    } finally {
      setIsGeneratingTasks(false);
    }
  };

  if (!activeGoal) return null;

  return (
    <div className="flex-1 flex flex-col h-full bg-transparent text-[var(--text-primary)] font-sans overflow-hidden">
      {/* Header */}
      <div className="px-5 py-4 sm:px-6 border-b border-[var(--border-default)] bg-[var(--header-bg)] backdrop-blur-xl flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#2563EB]/15 border border-[#38BDF8]/30 flex items-center justify-center text-[#38BDF8] shadow-sm">
            <Target size={20} />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold text-[var(--text-primary)] tracking-tight">
              Goal Roadmap
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Track multi-day milestones, daily tasks, and AI-generated study plans in real time.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowCreateModal(true)}
          className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-[0_4px_16px_rgba(37,99,235,0.3)] cursor-pointer"
        >
          <Plus size={15} />
          <span>New Goal</span>
        </button>
      </div>

      {/* Goal Selector Strip */}
      <div className="px-5 sm:px-6 py-2.5 bg-[var(--bg-secondary)]/60 border-b border-[var(--border-default)] flex items-center gap-2 overflow-x-auto scrollbar-none shrink-0">
        {goals.map((g) => {
          const isActive = g.id === activeGoal.id;
          const gDone = g.tasks.filter((t) => t.completed).length;
          const gPct = g.tasks.length > 0 ? Math.round((gDone / g.tasks.length) * 100) : 0;
          return (
            <div
              key={g.id}
              onClick={() => setActiveGoalId(g.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') setActiveGoalId(g.id);
              }}
              className={`group flex items-center gap-2.5 px-3.5 py-2 rounded-xl text-xs font-medium transition-all whitespace-nowrap border cursor-pointer ${
                isActive
                  ? 'bg-[#2563EB]/15 border-[#38BDF8]/45 text-[var(--text-primary)] font-semibold shadow-sm'
                  : 'bg-[var(--bg-card)]/70 border-[var(--border-default)] hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <Trophy size={13} className={isActive ? 'text-[#38BDF8]' : 'text-[var(--text-muted)]'} />
              <span className="truncate max-w-[180px]">{g.title}</span>
              <span className="px-1.5 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-default)] text-[10px] font-mono text-[var(--text-muted)]">
                {gPct}%
              </span>
              {goals.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleDeleteGoal(g.id);
                  }}
                  aria-label={`Delete ${g.title}`}
                  className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-[var(--text-muted)] hover:text-[var(--status-error)] transition-opacity cursor-pointer"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 sm:p-6 custom-scrollbar">
        <div className="max-w-4xl mx-auto space-y-5 animate-auth-card">
          {/* 4 Real-Time KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                <span>Active Roadmaps</span>
                <Target size={14} className="text-[#38BDF8]" />
              </div>
              <div className="text-xl font-black text-[var(--text-primary)]">{goals.length}</div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {completedGoalsCount} completed
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                <span>Tasks Completed</span>
                <ListChecks size={14} className="text-emerald-400" />
              </div>
              <div className="text-xl font-black text-[var(--text-primary)]">
                {completedTasksAll}
                <span className="text-xs font-semibold text-[var(--text-muted)]"> / {totalTasksAll}</span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">Across all roadmaps</div>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                <span>Goal Progress</span>
                <Flame size={14} className="text-amber-400" />
              </div>
              <div className="text-xl font-black text-[#38BDF8]">{progressPercent}%</div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {completedCount} of {activeGoal.tasks.length} tasks done
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] shadow-sm">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-muted)] mb-1">
                <span>Timeline Pace</span>
                <Calendar size={14} className="text-[#2563EB]" />
              </div>
              <div className="text-xl font-black text-[var(--text-primary)]">
                Day {activeGoal.currentDay}
                <span className="text-xs font-semibold text-[var(--text-muted)]"> / {activeGoal.targetDays}</span>
              </div>
              <div className="text-[11px] text-[var(--text-muted)] mt-0.5">
                {dayProgressPercent}% of timeline
              </div>
            </div>
          </div>

          {/* Active Goal Overview Card */}
          <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-[#2563EB]/15 border border-[#38BDF8]/30 text-[#38BDF8]">
                    {activeGoal.category}
                  </span>
                  <span className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                    <Clock size={11} /> Updated {activeGoal.updatedAt}
                  </span>
                </div>
                <h3 className="text-xl sm:text-2xl font-black text-[var(--text-primary)] tracking-tight mt-2">
                  {activeGoal.title}
                </h3>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Day Stepper */}
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  <button
                    type="button"
                    onClick={() => handleChangeDay(-1)}
                    aria-label="Previous day"
                    className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="text-xs font-mono font-bold px-1.5 text-[var(--text-primary)]">
                    Day {activeGoal.currentDay}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleChangeDay(1)}
                    aria-label="Next day"
                    className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] transition-colors cursor-pointer"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>

                {/* Status Selector */}
                <select
                  aria-label="Goal status"
                  value={activeGoal.status}
                  onChange={(e) => handleStatusChange(e.target.value as GoalItem['status'])}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border outline-none cursor-pointer transition-colors ${
                    activeGoal.status === 'Completed'
                      ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-400'
                      : activeGoal.status === 'At Risk'
                      ? 'bg-amber-500/15 border-amber-500/35 text-amber-400'
                      : 'bg-[#2563EB]/15 border-[#38BDF8]/35 text-[#38BDF8]'
                  }`}
                >
                  <option value="On track">On track</option>
                  <option value="At Risk">At Risk</option>
                  <option value="Completed">Completed</option>
                </select>
              </div>
            </div>

            {/* Animated Progress Bar */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-semibold">
                <span className="text-[var(--text-secondary)]">Task Completion</span>
                <span className="text-[#38BDF8] font-mono">{progressPercent}%</span>
              </div>
              <div className="w-full bg-[var(--bg-secondary)] border border-[var(--border-default)] rounded-full h-2.5 overflow-hidden">
                <div
                  className="bg-gradient-to-r from-[#2563EB] to-[#38BDF8] h-full rounded-full transition-all duration-500 ease-out"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>
          </div>

          {/* Tasks Checklist Section */}
          <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border-default)] p-5 sm:p-6 shadow-md space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-[var(--text-primary)]">
                  Actionable Tasks
                </h4>
                <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border-default)]">
                  {(['all', 'pending', 'completed'] as TaskFilter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setTaskFilter(f)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize transition-all cursor-pointer ${
                        taskFilter === f
                          ? 'bg-[#2563EB] text-white shadow-sm'
                          : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                onClick={handleGenerateAiTasks}
                disabled={isGeneratingTasks}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#2563EB]/15 hover:bg-[#2563EB]/25 border border-[#38BDF8]/35 text-[#38BDF8] text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
              >
                {isGeneratingTasks ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Sparkles size={13} />
                )}
                <span>{isGeneratingTasks ? 'Generating...' : 'AI Suggest Tasks'}</span>
              </button>
            </div>

            {/* Inline Add Task Form */}
            <form onSubmit={handleAddTask} className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newTaskText}
                onChange={(e) => setNewTaskText(e.target.value)}
                placeholder="Add a new milestone or task..."
                className="flex-1 px-3.5 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)] focus:border-[#38BDF8] text-xs text-[var(--text-primary)] placeholder-[var(--input-placeholder)] outline-none transition-colors"
              />
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-[var(--input-bg)] border border-[var(--border-default)]">
                  <span className="text-[11px] text-[var(--text-muted)] font-mono">Day</span>
                  <input
                    type="number"
                    min={1}
                    max={activeGoal.targetDays}
                    value={newTaskDay}
                    onChange={(e) => setNewTaskDay(Number(e.target.value))}
                    className="w-12 bg-transparent text-xs font-mono text-[var(--text-primary)] outline-none"
                    aria-label="Task day number"
                  />
                </div>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
                >
                  Add Task
                </button>
              </div>
            </form>

            {/* Task Items */}
            <div className="space-y-2">
              {filteredTasks.length === 0 ? (
                <div className="py-8 text-center text-xs text-[var(--text-muted)] border border-dashed border-[var(--border-default)] rounded-xl">
                  No {taskFilter === 'all' ? '' : taskFilter} tasks yet. Add one above or click &quot;AI Suggest Tasks&quot;.
                </div>
              ) : (
                filteredTasks.map((t) => (
                  <div
                    key={t.id}
                    onClick={() => handleToggleTask(t.id)}
                    className={`group p-3.5 rounded-xl border transition-all duration-150 flex items-center justify-between gap-3 cursor-pointer ${
                      t.completed
                        ? 'bg-[var(--bg-secondary)]/40 border-[var(--border-default)] text-[var(--text-muted)]'
                        : 'bg-[var(--bg-secondary)]/80 border-[var(--border-default)] hover:border-[#38BDF8]/40 text-[var(--text-primary)]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-5 h-5 rounded-lg flex items-center justify-center border transition-all shrink-0 ${
                          t.completed
                            ? 'bg-[#2563EB] border-[#38BDF8] text-white scale-100'
                            : 'border-[var(--border-strong)] group-hover:border-[#38BDF8]'
                        }`}
                      >
                        {t.completed && <Check size={12} />}
                      </div>
                      <span className={`text-xs font-medium truncate ${t.completed ? 'line-through' : ''}`}>
                        {t.taskText}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border-default)] text-[10px] font-mono text-[var(--text-muted)]">
                        Day {t.dayNumber}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteTask(t.id);
                        }}
                        aria-label={`Delete task ${t.taskText}`}
                        className="opacity-0 group-hover:opacity-100 p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--status-error)] hover:bg-[var(--status-error-bg)] transition-all cursor-pointer"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Create Goal Modal */}
      {showCreateModal && (
        <div
          onClick={() => setShowCreateModal(false)}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreateGoal}
            className="w-full max-w-md bg-[var(--modal-bg)] border border-[var(--modal-border)] rounded-2xl p-6 shadow-[var(--shadow-lg)] space-y-4 font-sans animate-auth-card"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-default)] pb-3">
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-[#38BDF8]" />
                <h3 className="text-sm font-bold text-[var(--text-primary)]">Create Goal Roadmap</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] cursor-pointer"
              >
                <X size={14} />
              </button>
            </div>

            {/* Quick Presets */}
            <div>
              <span className="block text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
                Quick Templates
              </span>
              <div className="flex flex-wrap gap-1.5">
                {GOAL_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.title}
                    type="button"
                    onClick={() => {
                      setNewTitle(tpl.title);
                      setNewCategory(tpl.category);
                      setNewDays(tpl.days);
                    }}
                    className="px-2.5 py-1 rounded-lg bg-[var(--bg-secondary)] hover:bg-[#2563EB]/15 border border-[var(--border-default)] hover:border-[#38BDF8]/40 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
                  >
                    {tpl.title}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1 uppercase tracking-wider">
                Goal Title
              </label>
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Master DSA in 60 Days"
                className="w-full px-3.5 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none placeholder-[var(--input-placeholder)]"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1 uppercase tracking-wider">
                  Category
                </label>
                <input
                  type="text"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  placeholder="e.g. Algorithms"
                  className="w-full px-3.5 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none placeholder-[var(--input-placeholder)]"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[var(--text-secondary)] mb-1 uppercase tracking-wider">
                  Target Days
                </label>
                <input
                  type="number"
                  value={newDays}
                  onChange={(e) => setNewDays(Number(e.target.value))}
                  min={7}
                  max={365}
                  className="w-full px-3.5 py-2.5 bg-[var(--input-bg)] border border-[var(--input-border)] focus:border-[#38BDF8] rounded-xl text-xs text-[var(--text-primary)] outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--border-default)]">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-3.5 py-2 bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] rounded-xl text-xs font-semibold border border-[var(--border-default)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-xl text-xs font-bold shadow-md cursor-pointer"
              >
                Start Roadmap
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
