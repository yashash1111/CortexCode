'use client';

import React, { useMemo, useState } from 'react';
import {
  Network,
  Filter,
  Search,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  AlertTriangle,
  ExternalLink,
  ArrowRight,
} from 'lucide-react';

export interface GraphFile {
  id: string;
  path: string;
  language?: string | null;
  symbols?: Array<{ name: string; type: string; startLine: number; endLine: number }>;
  imports?: string[];
}

export interface GraphEdge {
  id: string;
  sourceFile: string;
  sourceSymbol?: string | null;
  targetFile: string;
  targetSymbol?: string | null;
  edgeType: string;
}

function detectCircularNodes(edges: GraphEdge[]): Set<string> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.edgeType !== 'import') continue;
    const list = adj.get(e.sourceFile) || [];
    list.push(e.targetFile);
    adj.set(e.sourceFile, list);
  }
  const visited = new Set<string>();
  const inStack = new Set<string>();
  const cyclic = new Set<string>();

  const dfs = (node: string, stack: string[]) => {
    visited.add(node);
    inStack.add(node);
    stack.push(node);
    for (const nxt of adj.get(node) || []) {
      if (!visited.has(nxt)) {
        dfs(nxt, stack);
      } else if (inStack.has(nxt)) {
        const startIdx = stack.indexOf(nxt);
        for (let i = startIdx; i < stack.length; i++) {
          cyclic.add(stack[i]);
        }
      }
    }
    stack.pop();
    inStack.delete(node);
  };

  for (const node of adj.keys()) {
    if (!visited.has(node)) dfs(node, []);
  }
  return cyclic;
}

export function RepoGraphViewer({
  files,
  edges,
  repoFullName,
  defaultBranch = 'main',
}: {
  files: GraphFile[];
  edges: GraphEdge[];
  repoFullName?: string;
  defaultBranch?: string;
}) {
  const [selectedFile, setSelectedFile] = useState<string | null>(files[0]?.path || null);
  const [edgeFilter, setEdgeFilter] = useState<string>('all');
  const [langFilter, setLangFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [zoom, setZoom] = useState(1);

  const languages = useMemo(() => {
    const set = new Set<string>();
    for (const f of files) {
      if (f.language) set.add(f.language);
    }
    return Array.from(set).sort();
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((f) => {
      if (langFilter !== 'all' && f.language !== langFilter) return false;
      if (q) {
        const hitPath = f.path.toLowerCase().includes(q);
        const hitSymbol = (f.symbols || []).some((s) => s.name.toLowerCase().includes(q));
        return hitPath || hitSymbol;
      }
      return true;
    });
  }, [files, langFilter, searchQuery]);

  const filteredEdges = useMemo(() => {
    return edges.filter((e) => edgeFilter === 'all' || e.edgeType === edgeFilter);
  }, [edges, edgeFilter]);

  const circularNodes = useMemo(() => detectCircularNodes(edges), [edges]);

  const activeFileObj =
    filteredFiles.find((f) => f.path === selectedFile) ||
    files.find((f) => f.path === selectedFile) ||
    filteredFiles[0] ||
    null;

  const outgoingEdges = useMemo(() => {
    if (!activeFileObj) return [];
    return filteredEdges.filter((e) => e.sourceFile === activeFileObj.path);
  }, [filteredEdges, activeFileObj]);

  const incomingEdges = useMemo(() => {
    if (!activeFileObj) return [];
    return filteredEdges.filter((e) => e.targetFile === activeFileObj.path);
  }, [filteredEdges, activeFileObj]);

  const graphNodes = useMemo(() => {
    const uniqueNames = Array.from(
      new Set([
        ...filteredFiles.slice(0, 14).map((f) => f.path),
        ...(activeFileObj ? [activeFileObj.path] : []),
        ...outgoingEdges.slice(0, 8).map((e) => e.targetFile),
        ...incomingEdges.slice(0, 6).map((e) => e.sourceFile),
      ])
    ).slice(0, 20);

    const cx = 290;
    const cy = 200;
    const r = uniqueNames.length > 14 ? 155 : 135;
    return uniqueNames.map((name, idx) => {
      const angle = (idx / Math.max(1, uniqueNames.length)) * Math.PI * 2 - Math.PI / 2;
      return {
        id: name,
        label: name.split('/').pop() || name,
        isCycle: circularNodes.has(name),
        x: cx + r * Math.cos(angle),
        y: cy + r * Math.sin(angle),
      };
    });
  }, [filteredFiles, activeFileObj, outgoingEdges, incomingEdges, circularNodes]);

  const nodePos = useMemo(() => new Map(graphNodes.map((n) => [n.id, n])), [graphNodes]);

  if (files.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/20 p-12 text-center">
        <Network className="w-6 h-6 text-zinc-500 mx-auto mb-2" />
        <p className="text-sm font-medium text-zinc-200">No dependency graph indexed yet</p>
        <p className="text-xs text-zinc-500 mt-1">
          Index a repository first to extract Tree-sitter symbols, imports, routes, and database models.
        </p>
      </div>
    );
  }

  const githubFileUrl =
    repoFullName && activeFileObj
      ? `https://github.com/${repoFullName}/blob/${encodeURIComponent(defaultBranch)}/${activeFileObj.path
          .split('/')
          .map(encodeURIComponent)
          .join('/')}`
      : null;

  return (
    <div className="space-y-3">
      {/* Controls Bar */}
      <div className="rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-3 flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search files or symbols..."
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-8 pr-3 py-1.5 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600"
          />
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            <Filter className="w-3.5 h-3.5 text-zinc-500" />
            <select
              value={edgeFilter}
              onChange={(e) => setEdgeFilter(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-[11px] text-zinc-300"
            >
              <option value="all">All Edges</option>
              <option value="import">Imports</option>
              <option value="call">Calls</option>
              <option value="route">API Routes</option>
              <option value="model">DB Models</option>
            </select>
          </div>
          {languages.length > 0 && (
            <select
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1.5 text-[11px] text-zinc-300"
            >
              <option value="all">All Languages</option>
              {languages.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          )}
          <div className="flex items-center gap-1 border border-zinc-800 rounded-lg bg-zinc-950 px-1 py-0.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.15).toFixed(2)))}
              className="p-1 text-zinc-400 hover:text-zinc-100"
              title="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <span className="text-[10px] font-mono text-zinc-400 w-9 text-center">{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2, +(z + 0.15).toFixed(2)))}
              className="p-1 text-zinc-400 hover:text-zinc-100"
              title="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="p-1 text-zinc-400 hover:text-zinc-100"
              title="Fit / Reset zoom"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {circularNodes.size > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 flex items-center gap-2 text-xs text-amber-200">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>
            Detected <strong>{circularNodes.size}</strong> module(s) participating in circular import dependencies (highlighted in amber).
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Interactive Directed SVG Graph */}
        <div className="lg:col-span-7 rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-4 flex flex-col overflow-hidden">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
              <Network className="w-4 h-4 text-blue-400" />
              Dependency Graph ({filteredFiles.length}/{files.length} files, {filteredEdges.length} edges)
            </div>
            <span className="text-[10px] text-zinc-500">Showing up to 20 focal nodes</span>
          </div>

          <div className="w-full h-[400px] overflow-auto rounded-lg bg-zinc-950/80 border border-zinc-800/60 flex items-center justify-center">
            <svg
              viewBox="0 0 580 400"
              style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
              className="w-full h-full transition-transform duration-150"
            >
              <defs>
                <marker id="dep-arrow" markerWidth="6" markerHeight="6" refX="14" refY="3" orient="auto">
                  <path d="M0,0 L6,3 L0,6 Z" fill="#60a5fa" />
                </marker>
                <marker id="dep-arrow-muted" markerWidth="5" markerHeight="5" refX="14" refY="2.5" orient="auto">
                  <path d="M0,0 L5,2.5 L0,5 Z" fill="#52525b" />
                </marker>
              </defs>
              {filteredEdges.slice(0, 80).map((e) => {
                const s = nodePos.get(e.sourceFile);
                const t = nodePos.get(e.targetFile);
                if (!s || !t || s.id === t.id) return null;
                const highlighted =
                  activeFileObj && (e.sourceFile === activeFileObj.path || e.targetFile === activeFileObj.path);
                const isCycleEdge = s.isCycle && t.isCycle && e.edgeType === 'import';
                return (
                  <line
                    key={e.id}
                    x1={s.x}
                    y1={s.y}
                    x2={t.x}
                    y2={t.y}
                    stroke={isCycleEdge ? '#f59e0b' : highlighted ? '#60a5fa' : '#3f3f46'}
                    strokeWidth={highlighted || isCycleEdge ? 1.8 : 0.9}
                    strokeOpacity={highlighted || isCycleEdge ? 0.9 : 0.4}
                    markerEnd={highlighted ? 'url(#dep-arrow)' : 'url(#dep-arrow-muted)'}
                  />
                );
              })}
              {graphNodes.map((n) => {
                const isSelected = activeFileObj?.path === n.id;
                return (
                  <g
                    key={n.id}
                    onClick={() => setSelectedFile(n.id)}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={isSelected ? 10 : 7}
                      fill={isSelected ? '#3b82f6' : n.isCycle ? '#f59e0b' : '#27272a'}
                      stroke={isSelected ? '#93c5fd' : n.isCycle ? '#fcd34d' : '#71717a'}
                      strokeWidth={1.5}
                    />
                    <text
                      x={n.x}
                      y={n.y + 19}
                      textAnchor="middle"
                      className="fill-zinc-300 text-[9px] font-mono select-none"
                    >
                      {n.label.slice(0, 18)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>

        {/* File & Dependency Inspector */}
        <div className="lg:col-span-5 rounded-xl border border-zinc-800/80 bg-zinc-900/30 p-4 space-y-4 max-h-[465px] overflow-y-auto">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="block text-[11px] font-medium text-zinc-400">Inspect File</label>
              {githubFileUrl && (
                <a
                  href={githubFileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] text-blue-400 hover:underline"
                >
                  Open on GitHub <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <select
              value={activeFileObj?.path || ''}
              onChange={(e) => setSelectedFile(e.target.value)}
              className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 text-xs font-mono text-zinc-200"
            >
              {filteredFiles.map((f) => (
                <option key={f.id} value={f.path}>
                  {f.path}
                </option>
              ))}
            </select>
          </div>

          {activeFileObj && (
            <>
              <div>
                <h4 className="text-xs font-semibold text-zinc-200 mb-1.5">
                  Symbols ({activeFileObj.symbols?.length || 0})
                </h4>
                {(activeFileObj.symbols || []).length === 0 ? (
                  <p className="text-[11px] text-zinc-500">No extracted symbols for this file.</p>
                ) : (
                  <div className="space-y-1 max-h-32 overflow-y-auto">
                    {(activeFileObj.symbols || []).map((s, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between px-2.5 py-1 rounded bg-zinc-950 border border-zinc-800/80 text-[11px] font-mono"
                      >
                        <span className="text-zinc-200 truncate">{s.name}</span>
                        <span className="text-zinc-500 shrink-0 ml-2">
                          L{s.startLine}-{s.endLine}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 className="text-xs font-semibold text-zinc-200 mb-1.5">
                  Outgoing Dependencies ({outgoingEdges.length})
                </h4>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {outgoingEdges.length === 0 ? (
                    <p className="text-[11px] text-zinc-500">No outgoing dependencies.</p>
                  ) : (
                    outgoingEdges.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => setSelectedFile(e.targetFile)}
                        className="w-full text-left px-2.5 py-1.5 rounded bg-zinc-950 hover:bg-zinc-900 border border-zinc-800/80 text-[11px] font-mono text-zinc-300 flex items-center gap-1.5"
                      >
                        <span className="text-blue-400 shrink-0">[{e.edgeType}]</span>
                        <ArrowRight className="w-3 h-3 text-zinc-600 shrink-0" />
                        <span className="truncate">{e.targetSymbol || e.targetFile}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>

              <div>
                <h4 className="text-xs font-semibold text-zinc-200 mb-1.5">
                  Incoming Dependents ({incomingEdges.length})
                </h4>
                <div className="space-y-1 max-h-32 overflow-y-auto">
                  {incomingEdges.length === 0 ? (
                    <p className="text-[11px] text-zinc-500">No incoming dependents.</p>
                  ) : (
                    incomingEdges.map((e) => (
                      <button
                        key={e.id}
                        type="button"
                        onClick={() => setSelectedFile(e.sourceFile)}
                        className="w-full text-left px-2.5 py-1.5 rounded bg-zinc-950 hover:bg-zinc-900 border border-zinc-800/80 text-[11px] font-mono text-zinc-300 flex items-center gap-1.5"
                      >
                        <span className="text-emerald-400 shrink-0">[{e.edgeType}]</span>
                        <span className="truncate">{e.sourceFile}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
