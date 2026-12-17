import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Download,
  FileJson,
  FileSpreadsheet,
  FileText,
  Search,
  Trash2,
} from 'lucide-react';
import type {
  AiEvalRound,
  AppMode,
  ComprehensibilityRun,
  DidacticAnalysis,
  Notebook,
} from '../../types/prumoTrama';
import { computeAiEvalAggregateStats } from '../../domain/studioEngines';

interface HistoryWorkspaceProps {
  notebook: Notebook;
  comprehensibilityRuns: ComprehensibilityRun[];
  didacticAnalyses: DidacticAnalysis[];
  aiEvalRounds: AiEvalRound[];
  onOpenMode: (mode: AppMode) => void;
  onDeleteComprehensibility: (id: string) => Promise<void>;
  onDeleteDidactic: (id: string) => Promise<void>;
  onDeleteAiEval: (id: string) => Promise<void>;
  onExport: (format: 'json' | 'csv' | 'markdown') => Promise<void>;
}

type HistoryFilter = 'todos' | 'compreensao' | 'didatica' | 'avaliador';

interface UnifiedHistoryItem {
  id: string;
  module: Exclude<HistoryFilter, 'todos'>;
  moduleLabel: string;
  title: string;
  subtitle: string;
  meta: string;
  createdAt: string;
  canDelete: boolean;
}

export function HistoryWorkspace({
  notebook,
  comprehensibilityRuns,
  didacticAnalyses,
  aiEvalRounds,
  onOpenMode,
  onDeleteComprehensibility,
  onDeleteDidactic,
  onDeleteAiEval,
  onExport,
}: HistoryWorkspaceProps) {
  const [filter, setFilter] = useState<HistoryFilter>('todos');
  const [query, setQuery] = useState('');
  const [exporting, setExporting] = useState<'json' | 'csv' | 'markdown' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const aiStats = useMemo(() => computeAiEvalAggregateStats(aiEvalRounds), [aiEvalRounds]);

  const items = useMemo<UnifiedHistoryItem[]>(() => {
    const list: UnifiedHistoryItem[] = [];

    for (const run of comprehensibilityRuns) {
      const validated = run.segments.filter((s) => s.humanValidation).length;
      list.push({
        id: run.id,
        module: 'compreensao',
        moduleLabel: 'Compreensão',
        title: run.title,
        subtitle: `${run.segments.length} trecho(s) · ${run.profiles.length} perfis (${run.profiles.map((p) => p.label).join(', ')})`,
        meta: validated > 0 ? `${validated} validações humanas` : run.model,
        createdAt: run.createdAt,
        canDelete: true,
      });
    }

    for (const did of didacticAnalyses) {
      list.push({
        id: did.id,
        module: 'didatica',
        moduleLabel: 'Didática',
        title: `${did.title} — ${did.authorName}`,
        subtitle: did.signature.summaryNarrative,
        meta: `${did.signature.totalParagraphs} parágrafos · ${did.workReference}`,
        createdAt: did.createdAt,
        canDelete: true,
      });
    }

    for (const round of aiEvalRounds) {
      const isRefMode = round.evalMode === 'referencia_vs_produzido';
      const subtitle = isRefMode
        ? round.referenceComparison?.summary ??
          'Auditoria comparativa entre texto-modelo (referência) e texto produzido.'
        : `${
            round.status === 'cega'
              ? 'Voto às cegas pendente'
              : round.isTie
                ? 'Empate'
                : `Escolhida: ${
                    round.responses.find((r) => r.id === round.winnerResponseId)?.modelName ?? '—'
                  }`
          } · ${round.responses.length} respostas`;
      list.push({
        id: round.id,
        module: 'avaliador',
        moduleLabel: 'Avaliador IA',
        title: round.title,
        subtitle,
        meta: isRefMode
          ? 'Referência vs. Produzido'
          : round.status === 'cega'
            ? 'Na fila (cega)'
            : 'Cega revelada',
        createdAt: round.createdAt,
        canDelete: true,
      });
    }

    return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [comprehensibilityRuns, didacticAnalyses, aiEvalRounds]);

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== 'todos' && item.module !== filter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.meta.toLowerCase().includes(q) ||
        item.moduleLabel.toLowerCase().includes(q)
      );
    });
  }, [items, filter, query]);

  const handleExport = async (format: 'json' | 'csv' | 'markdown') => {
    setExportError(null);
    setExporting(format);
    try {
      await onExport(format);
    } catch (err) {
      setExportError(err instanceof Error ? err.message : 'Erro ao exportar o caderno.');
    } finally {
      setExporting(null);
    }
  };

  const handleDeleteItem = async (item: UnifiedHistoryItem) => {
    if (item.module === 'compreensao') await onDeleteComprehensibility(item.id);
    if (item.module === 'didatica') await onDeleteDidactic(item.id);
    if (item.module === 'avaliador') await onDeleteAiEval(item.id);
  };

  return (
    <main className="mx-auto max-w-5xl space-y-6 px-5 py-7 sm:px-8">
      {/* Header & Unified Export Actions */}
      <div className="flex flex-col gap-4 border-b border-slate-200/90 pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h1 className="font-editorial text-2xl font-semibold tracking-tight text-slate-900">
            Histórico e exportação do caderno
          </h1>
          <p className="mt-1 text-xs text-slate-600">
            {notebook.title} · Todos os registros locais em SQLite num só lugar.
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-0.5">
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => handleExport('json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap disabled:opacity-50"
          >
            <FileJson className="h-3.5 w-3.5 text-blue-700" />
            {exporting === 'json' ? 'Exportando…' : 'JSON completo'}
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => handleExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap disabled:opacity-50"
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
            {exporting === 'csv' ? 'Exportando…' : 'CSV seguro'}
          </button>
          <button
            type="button"
            disabled={exporting !== null}
            onClick={() => handleExport('markdown')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap disabled:opacity-50"
          >
            <FileText className="h-3.5 w-3.5" />
            {exporting === 'markdown' ? 'Exportando…' : 'Relatório Markdown'}
          </button>
        </div>
      </div>

      {exportError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-900"
        >
          {exportError}
        </div>
      )}

      {/* 3-Mode Summary Strip */}
      <section aria-label="Resumo do caderno" className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[11px] font-medium text-slate-500">Compreensão</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {comprehensibilityRuns.length} mapa(s)
          </div>
          <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
            {comprehensibilityRuns.reduce((sum, r) => sum + r.segments.length, 0)} trechos avaliados
          </div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[11px] font-medium text-slate-500">Didática</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {didacticAnalyses.length} texto(s)
          </div>
          <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
            {didacticAnalyses.reduce((sum, d) => sum + d.paragraphs.length, 0)} parágrafos dissecados
          </div>
        </div>
        <div className="glass-panel rounded-xl p-4">
          <div className="text-[11px] font-medium text-slate-500">Avaliador IA</div>
          <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
            {aiEvalRounds.length} rodada(s)
          </div>
          <div className="mt-0.5 text-[11px] text-slate-600 tabular-nums">
            {aiStats.totalRevealedRounds} revelada(s) · {aiStats.scoreboard.length} modelo(s)
          </div>
        </div>
      </section>

      {/* Filter & Search Bar */}
      <section className="glass-panel rounded-xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1"
            role="tablist"
            aria-label="Filtrar histórico por módulo"
          >
            {(
              [
                ['todos', 'Todos'],
                ['compreensao', 'Compreensão'],
                ['didatica', 'Didática'],
                ['avaliador', 'Avaliador IA'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                onClick={() => setFilter(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  filter === key
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              aria-label="Buscar no histórico"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar por título, autor ou resumo…"
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400"
            />
          </div>
        </div>

        {/* Chronological Unified Timeline */}
        <div className="mt-4 divide-y divide-slate-200/80">
          {filteredItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Nenhum registro encontrado para este filtro.
            </div>
          ) : (
            filteredItems.map((item) => (
              <div
                key={`${item.module}-${item.id}`}
                className="flex flex-wrap items-start justify-between gap-3 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-semibold text-blue-800">{item.moduleLabel}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(item.createdAt).toLocaleString('pt-BR', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{item.meta}</span>
                  </div>
                  <h3 className="mt-1 font-editorial text-sm font-semibold text-slate-900">
                    {item.title}
                  </h3>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-600 line-clamp-2">
                    {item.subtitle}
                  </p>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenMode(item.module)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Abrir
                    <ArrowUpRight className="h-3.5 w-3.5 text-slate-500" />
                  </button>
                  {item.canDelete && (
                    <button
                      type="button"
                      onClick={() => handleDeleteItem(item)}
                      aria-label={`Excluir registro ${item.title}`}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </section>

      <footer className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <Download className="h-3.5 w-3.5" />
          Exportações CSV neutralizam fórmulas automaticamente e ocultam modelos de rodadas ainda cegas.
        </span>
        <span className="tabular-nums">
          Consumo diário de tokens: {notebook.preferences.tokensUsedToday.toLocaleString('pt-BR')} /{' '}
          {notebook.preferences.dailyTokenBudget.toLocaleString('pt-BR')}
        </span>
      </footer>
    </main>
  );
}
