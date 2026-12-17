import { useCallback, useEffect, useState } from 'react';
import { Plus, RefreshCw, X } from 'lucide-react';
import type {
  AppMode,
  BootstrapPayload,
  Notebook,
} from './types/prumoTrama';
import {
  apiClient,
  flushPendingQueue,
} from './services/apiClient';
import { listPendingMutations } from './services/offlineStore';
import { ComprehensibilityWorkspace } from './components/compreensao/ComprehensibilityWorkspace';
import { DidacticWorkspace } from './components/didatica/DidacticWorkspace';
import { AiEvaluatorWorkspace } from './components/avaliador/AiEvaluatorWorkspace';
import { HistoryWorkspace } from './components/history/HistoryWorkspace';

const NAV_TABS: ReadonlyArray<{ id: AppMode; label: string; mobileLabel: string }> = [
  { id: 'compreensao', label: 'Compreensão', mobileLabel: 'Compreensão' },
  { id: 'didatica', label: 'Didática', mobileLabel: 'Didática' },
  { id: 'avaliador', label: 'Avaliador IA', mobileLabel: 'Avaliador' },
  { id: 'historico', label: 'Histórico', mobileLabel: 'Histórico' },
];

export default function App() {
  const [ownerId] = useState('pesquisadora-local');
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [mode, setMode] = useState<AppMode>('compreensao');
  const [syncState, setSyncState] = useState<'sincronizado' | 'salvando' | 'local'>('sincronizado');
  const [pendingLocalCount, setPendingLocalCount] = useState(0);
  const [showNewNotebookModal, setShowNewNotebookModal] = useState(false);
  const [newNbTitle, setNewNbTitle] = useState('');
  const [newNbDesc, setNewNbDesc] = useState('');

  const loadBootstrap = useCallback(
    async (notebookId?: string) => {
      try {
        setLoadError(null);
        const payload = await apiClient.bootstrap(ownerId, notebookId);
        setData(payload);
        const pending = await listPendingMutations(ownerId);
        setPendingLocalCount(pending.length);
        setSyncState(pending.length > 0 ? 'local' : 'sincronizado');
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'Não foi possível carregar o caderno.',
        );
      } finally {
        setLoading(false);
      }
    },
    [ownerId],
  );

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    const onOnline = async () => {
      const res = await flushPendingQueue(ownerId);
      setPendingLocalCount(res.remaining);
      setSyncState(res.remaining === 0 ? 'sincronizado' : 'local');
      if (res.synced > 0) {
        loadBootstrap(data?.activeNotebookId);
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [ownerId, data?.activeNotebookId, loadBootstrap]);

  const activeNotebook =
    data?.notebooks.find((n) => n.id === data.activeNotebookId) ?? data?.notebooks[0] ?? null;

  const updateNotebookTokenUsage = (tokensUsedToday?: number) => {
    if (typeof tokensUsedToday !== 'number') return;
    setData((prev) =>
      prev
        ? {
            ...prev,
            notebooks: prev.notebooks.map((nb) =>
              nb.id === prev.activeNotebookId
                ? { ...nb, preferences: { ...nb.preferences, tokensUsedToday } }
                : nb,
            ),
          }
        : prev,
    );
  };

  const handleUpdatePreferences = async (prefs: Partial<Notebook['preferences']>) => {
    if (!activeNotebook) return;
    setSyncState('salvando');
    try {
      const { notebook } = await apiClient.updateNotebook(ownerId, activeNotebook.id, {
        preferences: prefs,
      });
      setData((prev) =>
        prev
          ? {
              ...prev,
              notebooks: prev.notebooks.map((n) => (n.id === notebook.id ? notebook : n)),
            }
          : prev,
      );
      setSyncState('sincronizado');
    } catch {
      setSyncState('local');
    }
  };

  const handleCreateNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNbTitle.trim()) return;
    setSyncState('salvando');
    const res = await apiClient.createNotebook(ownerId, newNbTitle.trim(), newNbDesc.trim());
    setNewNbTitle('');
    setNewNbDesc('');
    setShowNewNotebookModal(false);
    await loadBootstrap(res.notebook.id);
    setMode('compreensao');
  };

  /* ----------------------- Compreensão Handlers ------------------------- */

  const handleAnalyzeComprehensibility = async (payload: {
    title: string;
    content: string;
    sourceDocumentId?: string | null;
    sourceVersionId?: string | null;
    customProfile?: { label: string; description: string };
  }) => {
    if (!activeNotebook) throw new Error('Caderno ativo indisponível.');
    setSyncState('salvando');
    try {
      const res = await apiClient.analyzeComprehensibility(ownerId, {
        notebookId: activeNotebook.id,
        ...payload,
      });
      setData((prev) =>
        prev
          ? { ...prev, comprehensibilityRuns: [res.run, ...prev.comprehensibilityRuns] }
          : prev,
      );
      updateNotebookTokenUsage(res.tokensUsedToday);
      setSyncState('sincronizado');
      return res.run;
    } catch (err) {
      setSyncState('sincronizado');
      throw err;
    }
  };

  const handleAddComprehensibilityProfile = async (
    runId: string,
    payload: { label: string; description: string },
  ) => {
    setSyncState('salvando');
    try {
      const res = await apiClient.addComprehensibilityProfile(ownerId, runId, payload);
      setData((prev) =>
        prev
          ? {
              ...prev,
              comprehensibilityRuns: prev.comprehensibilityRuns.map((r) =>
                r.id === res.run.id ? res.run : r,
              ),
            }
          : prev,
      );
      updateNotebookTokenUsage(res.tokensUsedToday);
      setSyncState('sincronizado');
    } catch (err) {
      setSyncState('sincronizado');
      throw err;
    }
  };

  const handleValidateSegment = async (
    runId: string,
    segmentId: string,
    payload: { verdict: 'concordo' | 'discordo' | 'parcial'; note?: string },
  ) => {
    setSyncState('salvando');
    try {
      const res = await apiClient.validateComprehensibilitySegment(
        ownerId,
        runId,
        segmentId,
        payload,
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              comprehensibilityRuns: prev.comprehensibilityRuns.map((r) =>
                r.id === res.run.id ? res.run : r,
              ),
            }
          : prev,
      );
      setSyncState('sincronizado');
    } catch (err) {
      setSyncState('sincronizado');
      throw err;
    }
  };

  const handleDeleteComprehensibility = async (runId: string) => {
    setSyncState('salvando');
    await apiClient.deleteComprehensibilityRun(ownerId, runId);
    setData((prev) =>
      prev
        ? {
            ...prev,
            comprehensibilityRuns: prev.comprehensibilityRuns.filter((r) => r.id !== runId),
          }
        : prev,
    );
    setSyncState('sincronizado');
  };

  /* ------------------------- Didática Handlers -------------------------- */

  const handleAnalyzeDidactic = async (payload: {
    title: string;
    authorName: string;
    workReference: string;
    content: string;
  }) => {
    if (!activeNotebook) throw new Error('Caderno ativo indisponível.');
    setSyncState('salvando');
    try {
      const res = await apiClient.analyzeDidactic(ownerId, {
        notebookId: activeNotebook.id,
        ...payload,
      });
      setData((prev) =>
        prev ? { ...prev, didacticAnalyses: [res.analysis, ...prev.didacticAnalyses] } : prev,
      );
      updateNotebookTokenUsage(res.tokensUsedToday);
      setSyncState('sincronizado');
      return res.analysis;
    } catch (err) {
      setSyncState('sincronizado');
      throw err;
    }
  };

  const handleDeleteDidactic = async (analysisId: string) => {
    setSyncState('salvando');
    await apiClient.deleteDidacticAnalysis(ownerId, analysisId);
    setData((prev) =>
      prev
        ? {
            ...prev,
            didacticAnalyses: prev.didacticAnalyses.filter((a) => a.id !== analysisId),
          }
        : prev,
    );
    setSyncState('sincronizado');
  };

  /* ----------------------- Avaliador IA Handlers ------------------------ */

  const handleCreateAiEvalRound = async (payload: {
    evalMode?: 'cega' | 'referencia_vs_produzido';
    title?: string;
    prompt: string;
    contextText?: string;
    responses?: Array<{ modelName: string; content: string }>;
    reference?: { label?: string; content: string };
    produced?: { label?: string; content: string };
  }) => {
    if (!activeNotebook) throw new Error('Caderno ativo indisponível.');
    setSyncState('salvando');
    try {
      const res = await apiClient.createAiEvalRound(ownerId, {
        notebookId: activeNotebook.id,
        ...payload,
      });
      setData((prev) =>
        prev ? { ...prev, aiEvalRounds: [res.round, ...prev.aiEvalRounds] } : prev,
      );
      updateNotebookTokenUsage(res.tokensUsedToday);
      setSyncState('sincronizado');
      return res.round;
    } catch (err) {
      setSyncState('sincronizado');
      throw err;
    }
  };

  const handleVoteAiEvalRound = async (
    roundId: string,
    payload: {
      winnerResponseId?: string | null;
      isTie?: boolean;
      userNote?: string;
      runDecisions?: boolean;
    },
  ) => {
    setSyncState('salvando');
    try {
      const res = await apiClient.voteAiEvalRound(ownerId, roundId, payload);
      setData((prev) =>
        prev
          ? {
              ...prev,
              aiEvalRounds: prev.aiEvalRounds.map((r) =>
                r.id === res.round.id ? res.round : r,
              ),
            }
          : prev,
      );
      updateNotebookTokenUsage(res.tokensUsedToday);
      setSyncState('sincronizado');
      return res.round;
    } catch (err) {
      setSyncState('sincronizado');
      throw err;
    }
  };

  const handleScoreAiEvalRound = async (roundId: string) => {
    setSyncState('salvando');
    try {
      const res = await apiClient.scoreAiEvalRound(ownerId, roundId);
      setData((prev) =>
        prev
          ? {
              ...prev,
              aiEvalRounds: prev.aiEvalRounds.map((r) =>
                r.id === res.round.id ? res.round : r,
              ),
            }
          : prev,
      );
      updateNotebookTokenUsage(res.tokensUsedToday);
      setSyncState('sincronizado');
      return res.round;
    } catch (err) {
      setSyncState('sincronizado');
      throw err;
    }
  };

  const handleDeleteAiEvalRound = async (roundId: string) => {
    setSyncState('salvando');
    await apiClient.deleteAiEvalRound(ownerId, roundId);
    setData((prev) =>
      prev
        ? { ...prev, aiEvalRounds: prev.aiEvalRounds.filter((r) => r.id !== roundId) }
        : prev,
    );
    setSyncState('sincronizado');
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="text-center">
          <div className="font-editorial text-xl font-semibold text-slate-900">Prumo</div>
          <p className="mt-2 text-sm text-slate-500">Carregando seu caderno local…</p>
        </div>
      </div>
    );
  }

  if (loadError || !data || !activeNotebook) {
    return (
      <div className="flex min-h-screen items-center justify-center px-6">
        <div className="glass-panel max-w-md rounded-xl p-6 text-center">
          <h1 className="font-editorial text-lg font-semibold text-slate-900">
            Não foi possível abrir o caderno
          </h1>
          <p className="mt-2 text-sm text-slate-600">{loadError ?? 'Erro inesperado.'}</p>
          <button
            type="button"
            onClick={() => loadBootstrap()}
            className="mt-4 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
          >
            Tentar novamente
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen text-slate-900">
      {/* Unified Frosted-Glass Top Bar Contract */}
      <header className="glass-header sticky top-0 z-20">
        <div className="mx-auto max-w-[1600px] px-4 sm:px-6">
          <div className="flex h-11 items-center justify-between gap-3 sm:h-14 sm:gap-6">
            {/* Zone 1: Brand + Active Notebook Selector */}
            <div className="flex min-w-0 items-center gap-2">
              <span className="font-editorial text-base font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
                Prumo
              </span>
              <span aria-hidden="true" className="hidden text-slate-300 md:inline">
                /
              </span>
              <label htmlFor="active-notebook-select" className="sr-only">
                Caderno ativo
              </label>
              <select
                id="active-notebook-select"
                value={activeNotebook.id}
                onChange={(e) => loadBootstrap(e.target.value)}
                className="hidden w-auto max-w-[220px] truncate rounded-md border border-transparent bg-transparent py-1 pr-2 text-sm text-slate-600 hover:border-slate-200 hover:bg-white/70 focus:border-blue-600 focus:outline-none md:block"
              >
                {data.notebooks.map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.title}
                  </option>
                ))}
              </select>
            </div>

            {/* Zone 2: Desktop Primary Mode Navigation (5 crisp single-line tabs) */}
            <nav aria-label="Modos do aplicativo" className="hidden items-center gap-6 sm:flex">
              {NAV_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-current={mode === tab.id ? 'page' : undefined}
                  onClick={() => setMode(tab.id)}
                  className={`relative py-4 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    mode === tab.id
                      ? 'text-slate-950 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-blue-700'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>

            {/* Zone 3: Save state + Primary notebook action */}
            <div className="flex items-center gap-2.5 shrink-0">
              <span className="hidden text-xs text-slate-500 xl:inline whitespace-nowrap">
                {syncState === 'salvando'
                  ? 'Salvando…'
                  : syncState === 'local'
                    ? `Salvo neste dispositivo (${pendingLocalCount})`
                    : 'SQLite sincronizado'}
              </span>
              {syncState === 'local' && (
                <button
                  type="button"
                  onClick={async () => {
                    const res = await flushPendingQueue(ownerId);
                    setPendingLocalCount(res.remaining);
                    if (res.remaining === 0) {
                      setSyncState('sincronizado');
                      loadBootstrap(activeNotebook.id);
                    }
                  }}
                  aria-label="Sincronizar pendências locais"
                  className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowNewNotebookModal(true)}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
                Novo caderno
              </button>
            </div>
          </div>

          {/* Compact mobile mode bar (<640px, total sticky height ~80px <= 10% of 844px) */}
          <nav
            aria-label="Modos do aplicativo (mobile)"
            className="flex items-center gap-4 overflow-x-auto border-t border-slate-200/70 sm:hidden"
          >
            {NAV_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                aria-current={mode === tab.id ? 'page' : undefined}
                onClick={() => setMode(tab.id)}
                className={`relative py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  mode === tab.id
                    ? 'text-slate-950 after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-blue-700'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                {tab.mobileLabel}
              </button>
            ))}
          </nav>
        </div>
      </header>

      {/* Active Mode Views */}
      {mode === 'compreensao' && (
        <ComprehensibilityWorkspace
          notebook={activeNotebook}
          runs={data.comprehensibilityRuns}
          activeDraft={null}
          prefill={null}
          onClearPrefill={() => {}}
          geminiConfigured={data.geminiConfigured}
          decisionModel={data.decisionModel}
          onUpdatePreferences={handleUpdatePreferences}
          onAnalyzeText={handleAnalyzeComprehensibility}
          onAddProfile={handleAddComprehensibilityProfile}
          onValidateSegment={handleValidateSegment}
          onDeleteRun={handleDeleteComprehensibility}
        />
      )}

      {mode === 'didatica' && (
        <DidacticWorkspace
          notebook={activeNotebook}
          analyses={data.didacticAnalyses}
          geminiConfigured={data.geminiConfigured}
          decisionModel={data.decisionModel}
          onUpdatePreferences={handleUpdatePreferences}
          onAnalyzeDidactic={handleAnalyzeDidactic}
          onDeleteAnalysis={handleDeleteDidactic}
        />
      )}

      {mode === 'avaliador' && (
        <AiEvaluatorWorkspace
          notebook={activeNotebook}
          rounds={data.aiEvalRounds}
          geminiConfigured={data.geminiConfigured}
          decisionModel={data.decisionModel}
          onUpdatePreferences={handleUpdatePreferences}
          onCreateRound={handleCreateAiEvalRound}
          onVoteRound={handleVoteAiEvalRound}
          onScoreRound={handleScoreAiEvalRound}
          onDeleteRound={handleDeleteAiEvalRound}
        />
      )}

      {mode === 'historico' && (
        <HistoryWorkspace
          notebook={activeNotebook}
          comprehensibilityRuns={data.comprehensibilityRuns}
          didacticAnalyses={data.didacticAnalyses}
          aiEvalRounds={data.aiEvalRounds}
          onOpenMode={(target) => setMode(target)}
          onDeleteComprehensibility={handleDeleteComprehensibility}
          onDeleteDidactic={handleDeleteDidactic}
          onDeleteAiEval={handleDeleteAiEvalRound}
          onExport={(format) => apiClient.downloadExport(ownerId, activeNotebook.id, format)}
        />
      )}

      {/* New Notebook Modal */}
      {showNewNotebookModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-notebook-title"
        >
          <form
            onSubmit={handleCreateNotebook}
            className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h2 id="new-notebook-title" className="font-editorial text-lg font-semibold text-slate-900">
                Criar novo caderno
              </h2>
              <button
                type="button"
                onClick={() => setShowNewNotebookModal(false)}
                aria-label="Fechar modal de novo caderno"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label htmlFor="nb-title" className="block text-xs font-medium text-slate-700">
                  Título do caderno
                </label>
                <input
                  id="nb-title"
                  type="text"
                  required
                  value={newNbTitle}
                  onChange={(e) => setNewNbTitle(e.target.value)}
                  placeholder="Ex.: Revisão de artigo — Método experimental"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="nb-desc" className="block text-xs font-medium text-slate-700">
                  Descrição breve (opcional)
                </label>
                <textarea
                  id="nb-desc"
                  rows={2}
                  value={newNbDesc}
                  onChange={(e) => setNewNbDesc(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewNotebookModal(false)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800"
              >
                Criar caderno
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
