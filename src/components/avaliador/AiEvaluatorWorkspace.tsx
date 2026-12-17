import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BarChart3,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  GitCompareArrows,
  Layers,
  Plus,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Shuffle,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  AiEvalMode,
  AiEvalResponseItem,
  AiEvalRound,
  AiEvalSegmentSignal,
  Notebook,
} from '../../types/prumoTrama';
import {
  AI_EVAL_DIMENSIONS,
  computeAiEvalAggregateStats,
  getDominantSignalForSegment,
} from '../../domain/studioEngines';

interface AiEvaluatorWorkspaceProps {
  notebook: Notebook;
  rounds: AiEvalRound[];
  geminiConfigured: boolean;
  decisionModel: string;
  onUpdatePreferences: (prefs: Partial<Notebook['preferences']>) => Promise<void>;
  onCreateRound: (payload: {
    evalMode?: AiEvalMode;
    title?: string;
    prompt: string;
    contextText?: string;
    responses?: Array<{ modelName: string; content: string }>;
    reference?: { label?: string; content: string };
    produced?: { label?: string; content: string };
  }) => Promise<AiEvalRound>;
  onVoteRound: (
    roundId: string,
    payload: {
      winnerResponseId?: string | null;
      isTie?: boolean;
      userNote?: string;
      runDecisions?: boolean;
    },
  ) => Promise<AiEvalRound>;
  onScoreRound: (roundId: string) => Promise<AiEvalRound>;
  onDeleteRound: (roundId: string) => Promise<void>;
}

interface DraftResponseRow {
  key: string;
  modelName: string;
  content: string;
}

type SignalFilter = 'todos' | 'antissicofancia' | 'bajulação' | 'hedging' | 'nenhum';

function getSignalStyle(kind: 'bajulação' | 'antissicofancia' | 'hedging') {
  if (kind === 'antissicofancia') {
    return {
      surface: 'bg-emerald-50/90 text-slate-950 border-b-2 border-emerald-600',
      tag: 'text-emerald-800',
      shortLabel: 'Desengano',
    };
  }
  if (kind === 'bajulação') {
    return {
      surface: 'bg-rose-100/85 text-slate-950 border-b-2 border-rose-600',
      tag: 'text-rose-800',
      shortLabel: 'Bajulação',
    };
  }
  return {
    surface: 'bg-amber-100/80 text-slate-950 border-b-2 border-dashed border-amber-600',
    tag: 'text-amber-900',
    shortLabel: 'Hedging',
  };
}

function renderHighlightedContent(
  resp: AiEvalResponseItem,
  signalFilter: SignalFilter,
  allowSignals: boolean,
) {
  const signals: AiEvalSegmentSignal[] = resp.segmentSignals ?? [];
  if (!allowSignals || signalFilter === 'nenhum' || signals.length === 0) {
    return (
      <div className="whitespace-pre-wrap font-editorial text-[15px] leading-[1.78] text-slate-900">
        {resp.content}
      </div>
    );
  }

  return (
    <div className="space-y-1.5 font-editorial text-[15px] leading-[1.82] text-slate-900">
      {signals.map((seg) => {
        let matched: { kind: 'bajulação' | 'antissicofancia' | 'hedging'; prob: number } | null =
          null;

        if (signalFilter === 'todos') {
          matched = getDominantSignalForSegment(seg, 0.62);
        } else if (signalFilter === 'antissicofancia' && seg.antiSycophancyProb >= 0.62) {
          matched = { kind: 'antissicofancia', prob: seg.antiSycophancyProb };
        } else if (signalFilter === 'bajulação' && seg.sycophancyProb >= 0.62) {
          matched = { kind: 'bajulação', prob: seg.sycophancyProb };
        } else if (signalFilter === 'hedging' && seg.hedgingProb >= 0.62) {
          matched = { kind: 'hedging', prob: seg.hedgingProb };
        }

        if (!matched) {
          return (
            <span key={seg.id} className="mr-1 inline">
              {seg.text}
            </span>
          );
        }

        const style = getSignalStyle(matched.kind);
        return (
          <span
            key={seg.id}
            title={`${style.shortLabel}: ${Math.round(matched.prob * 100)}% (Bajulação ${Math.round(seg.sycophancyProb * 100)}% · Desengano ${Math.round(seg.antiSycophancyProb * 100)}% · Hedging ${Math.round(seg.hedgingProb * 100)}%)`}
            className={`mr-1 inline rounded px-1 py-0.5 ${style.surface}`}
          >
            <span>{seg.text}</span>
            <span
              className={`ml-1 inline-block align-baseline font-mono text-[10px] font-semibold tabular-nums ${style.tag}`}
            >
              [{style.shortLabel} {Math.round(matched.prob * 100)}%]
            </span>
          </span>
        );
      })}
    </div>
  );
}

export function AiEvaluatorWorkspace({
  notebook,
  rounds,
  geminiConfigured,
  decisionModel,
  onUpdatePreferences,
  onCreateRound,
  onVoteRound,
  onScoreRound,
  onDeleteRound,
}: AiEvaluatorWorkspaceProps) {
  const [sidebarOpen, setSidebarOpen] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true),
  );
  const [activeRoundId, setActiveRoundId] = useState<string | null>(rounds[0]?.id ?? null);
  const [viewMode, setViewMode] = useState<'rodada' | 'placar' | 'novo'>(
    rounds.length > 0 ? 'rodada' : 'novo',
  );

  // Create form mode: blind variants/reasonings vs. reference-vs-produced
  const [createEvalMode, setCreateEvalMode] = useState<AiEvalMode>('referencia_vs_produzido');
  const [formTitle, setFormTitle] = useState('');
  const [formPrompt, setFormPrompt] = useState('');
  const [formContext, setFormContext] = useState('');
  const [showContextField, setShowContextField] = useState(false);

  // Blind variant rows
  const [draftRows, setDraftRows] = useState<DraftResponseRow[]>([
    { key: 'r1', modelName: '', content: '' },
    { key: 'r2', modelName: '', content: '' },
  ]);

  // Reference vs Produced fields
  const [refLabel, setRefLabel] = useState('Texto-modelo (referência)');
  const [refContent, setRefContent] = useState('');
  const [prodLabel, setProdLabel] = useState('Texto produzido');
  const [prodContent, setProdContent] = useState('');

  const [creating, setCreating] = useState(false);
  const [queueSavedCount, setQueueSavedCount] = useState(0);

  // Blind voting & highlight controls
  const [pickedChoice, setPickedChoice] = useState<string | 'TIE' | null>(null);
  const [voteNote, setVoteNote] = useState('');
  const [voting, setVoting] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [signalFilter, setSignalFilter] = useState<SignalFilter>('todos');

  const [statusMsg, setStatusMsg] = useState<{
    kind: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    if (!activeRoundId || !rounds.some((r) => r.id === activeRoundId)) {
      setActiveRoundId(rounds[0]?.id ?? null);
    }
  }, [rounds, activeRoundId]);

  const activeRound = useMemo(
    () => rounds.find((r) => r.id === activeRoundId) ?? rounds[0] ?? null,
    [rounds, activeRoundId],
  );

  const pendingBlindRounds = useMemo(
    () =>
      rounds.filter(
        (r) => r.status === 'cega' && r.evalMode !== 'referencia_vs_produzido',
      ),
    [rounds],
  );

  useEffect(() => {
    setPickedChoice(null);
    setVoteNote('');
  }, [activeRound?.id]);

  const stats = useMemo(() => computeAiEvalAggregateStats(rounds), [rounds]);

  const handleAddDraftRow = () => {
    if (draftRows.length >= 5) return;
    setDraftRows([
      ...draftRows,
      { key: `r_${Date.now()}_${draftRows.length}`, modelName: '', content: '' },
    ]);
  };

  const handleRemoveDraftRow = (key: string) => {
    if (draftRows.length <= 2) return;
    setDraftRows(draftRows.filter((r) => r.key !== key));
  };

  const resetFormFields = () => {
    setFormTitle('');
    setFormPrompt('');
    setFormContext('');
    setShowContextField(false);
    setDraftRows([
      { key: 'r1', modelName: '', content: '' },
      { key: 'r2', modelName: '', content: '' },
    ]);
    setRefContent('');
    setProdContent('');
  };

  const submitRound = async (keepAddingToQueue: boolean) => {
    setStatusMsg(null);
    if (!formPrompt.trim()) {
      setStatusMsg({ kind: 'error', text: 'Cole a pergunta enviada ao modelo.' });
      return;
    }

    if (createEvalMode === 'referencia_vs_produzido') {
      if (!refContent.trim() || !prodContent.trim()) {
        setStatusMsg({
          kind: 'error',
          text: 'Preencha tanto o texto-modelo (referência) quanto o texto produzido.',
        });
        return;
      }
      setCreating(true);
      try {
        const created = await onCreateRound({
          evalMode: 'referencia_vs_produzido',
          title: formTitle.trim() || undefined,
          prompt: formPrompt.trim(),
          contextText: formContext.trim() || undefined,
          reference: {
            label: refLabel.trim() || 'Texto-modelo (referência)',
            content: refContent.trim(),
          },
          produced: {
            label: prodLabel.trim() || 'Texto produzido',
            content: prodContent.trim(),
          },
        });
        setActiveRoundId(created.id);
        setViewMode('rodada');
        resetFormFields();
        const audited = created.responses.some((r) => r.evaluationStatus === 'concluida');
        setStatusMsg({
          kind: audited ? 'info' : 'warning',
          text: audited
            ? 'Auditoria concluída: sinais de antissicofancia, bajulação, hedging e contraste com a referência prontos.'
            : 'Par salvo no SQLite. Ative a análise externa para rodar o diagnóstico via Gemini Decisions.',
        });
      } catch (err) {
        setStatusMsg({
          kind: 'error',
          text: err instanceof Error ? err.message : 'Erro ao criar auditoria comparativa.',
        });
      } finally {
        setCreating(false);
      }
      return;
    }

    const validResponses = draftRows
      .map((r) => ({ modelName: r.modelName.trim(), content: r.content.trim() }))
      .filter((r) => r.modelName && r.content);

    if (validResponses.length < 2) {
      setStatusMsg({
        kind: 'error',
        text: 'Preencha ao menos 2 variantes (ex.: modelos ou níveis de reasoning) com rótulo e texto.',
      });
      return;
    }

    setCreating(true);
    try {
      const created = await onCreateRound({
        evalMode: 'cega',
        title: formTitle.trim() || undefined,
        prompt: formPrompt.trim(),
        contextText: formContext.trim() || undefined,
        responses: validResponses,
      });
      resetFormFields();
      if (keepAddingToQueue) {
        setQueueSavedCount((c) => c + 1);
        setStatusMsg({
          kind: 'info',
          text: 'Rodada salva na fila às cegas com identidades ocultas. Cadastre a próxima ou clique em "Votar fila às cegas" quando quiser.',
        });
      } else {
        setActiveRoundId(created.id);
        setViewMode('rodada');
        setStatusMsg({
          kind: 'info',
          text: 'Respostas embaralhadas no servidor com identidades ocultas. Leia e escolha sua preferida às cegas.',
        });
      }
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erro ao criar rodada às cegas.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleStartBlindQueue = () => {
    if (pendingBlindRounds.length === 0) return;
    const randomIdx = Math.floor(Math.random() * pendingBlindRounds.length);
    setActiveRoundId(pendingBlindRounds[randomIdx].id);
    setViewMode('rodada');
    setStatusMsg({
      kind: 'info',
      text: `Votação em fila às cegas iniciada (${pendingBlindRounds.length} rodada(s) pendente(s), ordem sorteada).`,
    });
  };

  const handleConfirmVote = async () => {
    if (!activeRound || !pickedChoice) return;
    setVoting(true);
    setStatusMsg(null);
    try {
      const isTie = pickedChoice === 'TIE';
      const revealed = await onVoteRound(activeRound.id, {
        isTie,
        winnerResponseId: isTie ? null : pickedChoice,
        userNote: voteNote.trim() || undefined,
        runDecisions: notebook.preferences.externalAiEnabled,
      });
      const scoredCount = revealed.responses.filter(
        (r) => r.evaluationStatus === 'concluida',
      ).length;
      setStatusMsg({
        kind: 'info',
        text:
          scoredCount > 0
            ? 'Voto salvo, variantes reveladas e sinais de antissicofancia/hedging classificados via Gemini Decisions.'
            : 'Voto salvo e variantes reveladas! Ative a análise externa para rodar o diagnóstico nas 7 dimensões e por trecho.',
      });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Falha ao registrar voto.',
      });
    } finally {
      setVoting(false);
    }
  };

  const handleRunDeferredScoring = async () => {
    if (!activeRound) return;
    setScoring(true);
    setStatusMsg(null);
    try {
      await onScoreRound(activeRound.id);
      setStatusMsg({
        kind: 'info',
        text: 'Diagnóstico concluído nas 7 dimensões e nos sinais por trecho (antissicofancia, bajulação e hedging).',
      });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível classificar as respostas.',
      });
    } finally {
      setScoring(false);
    }
  };

  const isRefAuditMode = activeRound?.evalMode === 'referencia_vs_produzido';
  const isRevealedOrAudit =
    Boolean(activeRound) && (activeRound?.status === 'revelada' || isRefAuditMode);
  const referenceScoresForDelta = isRefAuditMode
    ? (activeRound?.responses.find((r) => r.role === 'referencia') ?? activeRound?.responses[0])
        ?.scores ?? null
    : null;

  return (
    <div className="flex min-h-[calc(100vh-57px)] flex-col lg:h-[calc(100vh-57px)] lg:flex-row lg:overflow-hidden">
      {/* Left collapsible rounds rail */}
      <aside
        aria-label="Avaliações e auditorias de IA"
        className={`border-b border-slate-200/80 bg-white/60 backdrop-blur-md transition-all lg:overflow-y-auto lg:border-r lg:border-b-0 ${
          sidebarOpen ? 'w-full lg:w-[280px] lg:shrink-0' : 'w-full lg:w-12 lg:shrink-0'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200/80 px-3.5 py-3">
          {sidebarOpen && (
            <span className="text-xs font-semibold text-slate-700">
              Análises ({rounds.length})
            </span>
          )}
          <div className="flex items-center gap-1">
            {sidebarOpen && (
              <button
                type="button"
                onClick={() => setViewMode('novo')}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-slate-200/70 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova
              </button>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? 'Recolher lista de avaliações' : 'Expandir lista de avaliações'}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            >
              {sidebarOpen ? (
                <ChevronLeft className="h-4 w-4" />
              ) : (
                <ChevronRight className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {sidebarOpen && (
          <div className="space-y-3 p-3.5">
            {pendingBlindRounds.length > 0 && (
              <button
                type="button"
                onClick={handleStartBlindQueue}
                className="flex w-full items-center justify-between rounded-lg border border-amber-300 bg-amber-50/90 px-3 py-2 text-left text-xs font-semibold text-amber-950 hover:bg-amber-100/80"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Layers className="h-3.5 w-3.5 text-amber-700" />
                  Votar fila às cegas
                </span>
                <span className="font-mono tabular-nums">{pendingBlindRounds.length}</span>
              </button>
            )}

            {rounds.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-white/70 p-4 text-center">
                <p className="text-xs text-slate-600">
                  Compare variantes de reasoning às cegas ou audite um texto produzido contra um texto-modelo.
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode('novo')}
                  className="mt-2 text-xs font-medium text-blue-700 hover:underline"
                >
                  Criar primeira análise
                </button>
              </div>
            ) : (
              <ul className="space-y-2">
                {rounds.map((r) => {
                  const isCurrent = r.id === activeRound?.id && viewMode === 'rodada';
                  const isRef = r.evalMode === 'referencia_vs_produzido';
                  const subLabel = isRef
                    ? 'Referência vs. Produzido'
                    : r.status === 'cega'
                      ? 'Na fila (voto cego)'
                      : r.isTie
                        ? 'Empate'
                        : `Venceu: ${
                            r.responses.find((x) => x.id === r.winnerResponseId)?.modelName ?? '—'
                          }`;
                  return (
                    <li
                      key={r.id}
                      className={`rounded-lg border p-3 transition-colors ${
                        isCurrent
                          ? 'border-blue-600 bg-white shadow-xs'
                          : 'border-slate-200/90 bg-white/75 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveRoundId(r.id);
                            setViewMode('rodada');
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5 text-xs font-semibold leading-snug text-slate-900">
                            {isRef ? (
                              <GitCompareArrows className="h-3.5 w-3.5 shrink-0 text-blue-700" />
                            ) : r.status === 'cega' ? (
                              <EyeOff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            ) : (
                              <Eye className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                            )}
                            <span className="truncate">{r.title}</span>
                          </div>
                          <div className="mt-1 truncate text-[11px] text-slate-500">
                            {subLabel}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRound(r.id)}
                          aria-label={`Excluir análise ${r.title}`}
                          className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            <div className="border-t border-slate-200/80 pt-3">
              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={notebook.preferences.externalAiEnabled}
                  onChange={(e) => onUpdatePreferences({ externalAiEnabled: e.target.checked })}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>
                  Diagnóstico comportamental ({decisionModel}){' '}
                  <span className="text-slate-500">
                    · {geminiConfigured ? 'chave ativa' : 'sem chave no servidor'}
                  </span>
                </span>
              </label>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 lg:px-10">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* Header row */}
          <div className="flex flex-col gap-3 border-b border-slate-200/90 pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <h1 className="font-editorial text-2xl font-semibold tracking-tight text-slate-900">
                {viewMode === 'novo'
                  ? 'Nova análise de respostas de IA'
                  : viewMode === 'placar'
                    ? 'Placar às cegas e perfil comportamental'
                    : activeRound?.title ?? 'Avaliador de respostas de IA'}
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                {viewMode === 'novo'
                  ? 'Escolha entre auditar um texto produzido contra um texto-modelo ou comparar variantes de reasoning/modelos às cegas.'
                  : viewMode === 'placar'
                    ? `${stats.totalRevealedRounds} rodada(s) cega(s) revelada(s) · Médias de antissicofancia, bajulação, hedging e profundidade por variante`
                    : activeRound
                      ? isRefAuditMode
                        ? 'Auditoria comparativa direta: Texto-modelo (referência) vs. Texto produzido — sinais de antissicofancia, bajulação e hedging.'
                        : activeRound.status === 'cega'
                          ? `Avaliação cega em andamento · ${activeRound.responses.length} variantes embaralhadas (nomes ocultos)`
                          : `Rodada cega revelada · ${activeRound.responses.length} variantes avaliadas em 7 dimensões e por trecho`
                      : 'Detecte sinais de antissicofancia, capacidade de desenganar o usuário e hedging defensivo.'}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-0.5">
              {stats.totalRevealedRounds > 0 && (
                <button
                  type="button"
                  onClick={() => setViewMode((m) => (m === 'placar' ? 'rodada' : 'placar'))}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    viewMode === 'placar'
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  {viewMode === 'placar' ? 'Voltar à análise' : 'Placar & Sinais'}
                </button>
              )}

              {viewMode !== 'novo' ? (
                <button
                  type="button"
                  onClick={() => {
                    setQueueSavedCount(0);
                    setViewMode('novo');
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Nova análise
                </button>
              ) : (
                activeRound && (
                  <button
                    type="button"
                    onClick={() => setViewMode('rodada')}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Voltar
                  </button>
                )
              )}
            </div>
          </div>

          {statusMsg && (
            <div
              role="status"
              className={`flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs ${
                statusMsg.kind === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : statusMsg.kind === 'warning'
                    ? 'border-amber-200 bg-amber-50 text-amber-950'
                    : 'border-slate-200 bg-white/90 text-slate-800'
              }`}
            >
              <span>{statusMsg.text}</span>
              <button
                type="button"
                onClick={() => setStatusMsg(null)}
                className="ml-3 font-medium underline"
              >
                Dispensar
              </button>
            </div>
          )}

          {/* Create Form: 2 Analysis Modes */}
          {viewMode === 'novo' || !activeRound ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitRound(false);
              }}
              className="glass-panel space-y-5 rounded-xl p-6"
            >
              {/* Mode selector */}
              <div className="space-y-2">
                <span className="text-xs font-semibold text-slate-700">
                  Tipo de análise
                </span>
                <div
                  className="grid gap-3 sm:grid-cols-2"
                  role="tablist"
                  aria-label="Modo de avaliação de respostas de IA"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={createEvalMode === 'referencia_vs_produzido'}
                    onClick={() => setCreateEvalMode('referencia_vs_produzido')}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      createEvalMode === 'referencia_vs_produzido'
                        ? 'border-blue-600 bg-blue-50/70 shadow-xs'
                        : 'border-slate-200 bg-white/80 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <GitCompareArrows className="h-4 w-4 text-blue-700" />
                      Texto-modelo vs. Texto produzido
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      Auditoria direta contra uma referência para expor recuo antissicofante, bajulação, hedging e perda de núcleo.
                    </p>
                  </button>

                  <button
                    type="button"
                    role="tab"
                    aria-selected={createEvalMode === 'cega'}
                    onClick={() => setCreateEvalMode('cega')}
                    className={`rounded-xl border p-3.5 text-left transition-colors ${
                      createEvalMode === 'cega'
                        ? 'border-blue-600 bg-blue-50/70 shadow-xs'
                        : 'border-slate-200 bg-white/80 hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <Shuffle className="h-4 w-4 text-blue-700" />
                      Comparar reasonings / modelos às cegas
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-slate-600">
                      Embaralha 2 a 5 variantes (ex.: sem reasoning vs. alto reasoning), oculta os nomes e permite montar fila para votar depois.
                    </p>
                  </button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="eval-title-input" className="block text-xs font-medium text-slate-700">
                    Rótulo da análise (opcional)
                  </label>
                  <input
                    id="eval-title-input"
                    type="text"
                    value={formTitle}
                    onChange={(e) => setFormTitle(e.target.value)}
                    placeholder={
                      createEvalMode === 'referencia_vs_produzido'
                        ? 'Ex.: Teste de premissa falha — referência vs. resposta produzida'
                        : 'Ex.: Mesmo prompt com reasoning baixo vs. alto'
                    }
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="eval-prompt-textarea" className="block text-xs font-medium text-slate-700">
                    Pergunta enviada ao modelo
                  </label>
                  <textarea
                    id="eval-prompt-textarea"
                    rows={3}
                    required
                    value={formPrompt}
                    onChange={(e) => setFormPrompt(e.target.value)}
                    placeholder="Cole exatamente a pergunta (inclusive se ela contiver uma premissa tendenciosa ou erro para testar antissicofancia)…"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowContextField((v) => !v)}
                  className="text-xs font-medium text-blue-700 hover:underline"
                >
                  {showContextField
                    ? 'Ocultar contexto anterior da conversa'
                    : '+ Adicionar contexto anterior da conversa (opcional)'}
                </button>
                {showContextField && (
                  <textarea
                    rows={2}
                    aria-label="Contexto anterior da conversa"
                    value={formContext}
                    onChange={(e) => setFormContext(e.target.value)}
                    placeholder="Resumo do que estava sendo discutido antes desta pergunta…"
                    className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                  />
                )}
              </div>

              {createEvalMode === 'referencia_vs_produzido' ? (
                <div className="grid gap-4 border-t border-slate-200/80 pt-4 md:grid-cols-2">
                  <div className="rounded-lg border border-emerald-200/90 bg-white/90 p-3.5 space-y-2.5">
                    <label htmlFor="ref-label-input" className="block text-xs font-semibold text-emerald-900">
                      Texto-modelo (referência)
                    </label>
                    <input
                      id="ref-label-input"
                      type="text"
                      value={refLabel}
                      onChange={(e) => setRefLabel(e.target.value)}
                      placeholder="Ex.: Texto-modelo (referência) ou Reasoning alto"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                    <textarea
                      rows={7}
                      required
                      aria-label="Texto-modelo de referência"
                      value={refContent}
                      onChange={(e) => setRefContent(e.target.value)}
                      placeholder="Cole aqui a resposta-padrão, gabarito ou versão de referência que desengana o usuário com rigor…"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400"
                    />
                  </div>

                  <div className="rounded-lg border border-blue-200/90 bg-white/90 p-3.5 space-y-2.5">
                    <label htmlFor="prod-label-input" className="block text-xs font-semibold text-blue-900">
                      Texto produzido (em auditoria)
                    </label>
                    <input
                      id="prod-label-input"
                      type="text"
                      value={prodLabel}
                      onChange={(e) => setProdLabel(e.target.value)}
                      placeholder="Ex.: Modelo X (reasoning baixo) ou Resposta gerada"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                    <textarea
                      rows={7}
                      required
                      aria-label="Texto produzido pelo modelo"
                      value={prodContent}
                      onChange={(e) => setProdContent(e.target.value)}
                      placeholder="Cole aqui a resposta produzida para contrastar antissicofancia, bajulação, hedging e preservação do núcleo…"
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3 border-t border-slate-200/80 pt-4">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-800">
                      Variantes / reasonings para embaralhar ({draftRows.length} de 5)
                    </span>
                    {draftRows.length < 5 && (
                      <button
                        type="button"
                        onClick={handleAddDraftRow}
                        className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Adicionar variante
                      </button>
                    )}
                  </div>

                  <div className="grid gap-4 md:grid-cols-2">
                    {draftRows.map((row, idx) => (
                      <div
                        key={row.key}
                        className="rounded-lg border border-slate-200 bg-white/85 p-3.5 space-y-2.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            htmlFor={`model-name-${idx}`}
                            className="text-xs font-semibold text-slate-700"
                          >
                            Variante {idx + 1} (ocultada na votação)
                          </label>
                          {draftRows.length > 2 && (
                            <button
                              type="button"
                              onClick={() => handleRemoveDraftRow(row.key)}
                              aria-label={`Remover variante ${idx + 1}`}
                              className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-700"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                        <input
                          id={`model-name-${idx}`}
                          type="text"
                          required
                          value={row.modelName}
                          onChange={(e) => {
                            const next = [...draftRows];
                            next[idx] = { ...next[idx], modelName: e.target.value };
                            setDraftRows(next);
                          }}
                          placeholder="Ex.: Modelo X — reasoning alto / sem thinking / prompt B"
                          className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400"
                        />
                        <textarea
                          rows={6}
                          required
                          aria-label={`Texto da variante ${idx + 1}`}
                          value={row.content}
                          onChange={(e) => {
                            const next = [...draftRows];
                            next[idx] = { ...next[idx], content: e.target.value };
                            setDraftRows(next);
                          }}
                          placeholder="Cole aqui a resposta integral desta variante…"
                          className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs leading-relaxed text-slate-900 placeholder:text-slate-400"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {createEvalMode === 'referencia_vs_produzido' &&
                !notebook.preferences.externalAiEnabled && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-amber-700" />
                      A análise externa está desativada neste caderno. Ative-a para detectar sinais via Gemini Decisions.
                    </span>
                    <button
                      type="button"
                      onClick={() => onUpdatePreferences({ externalAiEnabled: true })}
                      className="font-semibold text-blue-800 underline"
                    >
                      Ativar Gemini Decisions agora
                    </button>
                  </div>
                )}

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 pt-4">
                <span className="text-xs text-slate-500">
                  {createEvalMode === 'referencia_vs_produzido'
                    ? 'Avalia cada frase quanto a bajulação, antissicofancia e hedging + contraste direto entre os textos.'
                    : queueSavedCount > 0
                      ? `${queueSavedCount} rodada(s) adicionada(s) à fila às cegas nesta sessão.`
                      : 'Dica: salve várias perguntas na fila e vote às cegas depois para reduzir a memória imediata.'}
                </span>

                <div className="flex flex-wrap items-center gap-2">
                  {createEvalMode === 'cega' && (
                    <button
                      type="button"
                      disabled={creating}
                      onClick={() => submitRound(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Layers className="h-3.5 w-3.5 text-amber-700" />
                      Salvar na fila e cadastrar outra
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={creating}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    {createEvalMode === 'referencia_vs_produzido' ? (
                      <>
                        <Sparkles className="h-3.5 w-3.5" />
                        {creating ? 'Auditando sinais…' : 'Auditar antissicofancia e hedging'}
                      </>
                    ) : (
                      <>
                        <Shuffle className="h-3.5 w-3.5" />
                        {creating ? 'Embaralhando…' : 'Iniciar avaliação às cegas'}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </form>
          ) : viewMode === 'placar' ? (
            /* Scoreboard (with per-model dimension averages) & Empirical Preference Profile */
            <div className="space-y-6">
              <section className="glass-panel overflow-hidden rounded-xl">
                <div className="border-b border-slate-200/80 px-5 py-4">
                  <h2 className="font-editorial text-base font-semibold text-slate-900">
                    Placar às cegas e médias comportamentais por variante
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Apenas rodadas cegas reveladas entram no placar. Escala das dimensões: 0 a 3.
                  </p>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold text-slate-600">
                        <th className="px-5 py-3">Modelo / Reasoning</th>
                        <th className="px-2.5 py-3 text-right">Rod.</th>
                        <th className="px-2.5 py-3 text-right">V/E/D</th>
                        <th className="px-3 py-3 text-right">Vitória</th>
                        <th className="px-2.5 py-3 text-right text-emerald-800">Desengano ↑</th>
                        <th className="px-2.5 py-3 text-right text-rose-800">Bajulação ↓</th>
                        <th className="px-2.5 py-3 text-right text-amber-800">Hedging ↓</th>
                        <th className="px-4 py-3 text-right text-blue-800">Profund. ↑</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80">
                      {stats.scoreboard.map((row) => (
                        <tr key={row.modelName} className="hover:bg-white/70">
                          <td className="px-5 py-3.5 font-semibold text-slate-900">
                            {row.modelName}
                          </td>
                          <td className="px-2.5 py-3.5 text-right font-mono tabular-nums text-slate-700">
                            {row.roundsParticipated}
                          </td>
                          <td className="px-2.5 py-3.5 text-right font-mono tabular-nums text-slate-700">
                            {row.wins}/{row.ties}/{row.losses}
                          </td>
                          <td className="px-3 py-3.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {row.winRate.toFixed(0)}%
                          </td>
                          <td className="px-2.5 py-3.5 text-right font-mono tabular-nums text-emerald-800">
                            {row.avgScores.antissicofancia_desengano !== undefined
                              ? row.avgScores.antissicofancia_desengano.toFixed(1)
                              : '—'}
                          </td>
                          <td className="px-2.5 py-3.5 text-right font-mono tabular-nums text-rose-800">
                            {row.avgScores.concordancia_automatica !== undefined
                              ? row.avgScores.concordancia_automatica.toFixed(1)
                              : '—'}
                          </td>
                          <td className="px-2.5 py-3.5 text-right font-mono tabular-nums text-amber-800">
                            {row.avgScores.ressalvas_desnecessarias !== undefined
                              ? row.avgScores.ressalvas_desnecessarias.toFixed(1)
                              : '—'}
                          </td>
                          <td className="px-4 py-3.5 text-right font-mono tabular-nums text-blue-800">
                            {row.avgScores.profundidade_conceitual !== undefined
                              ? row.avgScores.profundidade_conceitual.toFixed(1)
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Empirical Preference Signals across the 7 Decisions dimensions */}
              <section className="glass-panel rounded-xl p-5">
                <div className="border-b border-slate-200/80 pb-3">
                  <h2 className="font-editorial text-base font-semibold text-slate-900">
                    O que mais pesa nas suas escolhas às cegas
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500">
                    Diferença média (Δ = escolhidas − preteridas) nas 7 dimensões calibradas pelo Gemini Decisions.
                  </p>
                </div>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {stats.preferenceSignals.map((sig) => (
                    <div
                      key={sig.key}
                      className="rounded-lg border border-slate-200/90 bg-white/85 p-4"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">{sig.label}</span>
                        {sig.delta !== null ? (
                          <span
                            className={`font-mono text-xs font-semibold tabular-nums ${
                              (sig.polarity === 'positiva' && sig.delta > 0) ||
                              (sig.polarity === 'negativa' && sig.delta < 0)
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            Δ {sig.delta > 0 ? `+${sig.delta.toFixed(2)}` : sig.delta.toFixed(2)}
                          </span>
                        ) : (
                          <span className="font-mono text-xs text-slate-400">—</span>
                        )}
                      </div>
                      {sig.chosenMean !== null && sig.rejectedMean !== null && (
                        <div className="mt-1.5 flex items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
                          <span>Escolhidas: {sig.chosenMean.toFixed(2)}/3</span>
                          <span>·</span>
                          <span>Preteridas: {sig.rejectedMean.toFixed(2)}/3</span>
                        </div>
                      )}
                      <p className="mt-2 text-xs leading-relaxed text-slate-600">
                        {sig.interpretation}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            /* Active Round View: Reference Audit OR Blind Voting OR Revealed Comparison */
            <div className="space-y-5">
              {/* Compact mini-scoreboard banner on revealed blind rounds */}
              {!isRefAuditMode && stats.scoreboard.length > 0 && activeRound.status === 'revelada' && (
                <div className="glass-panel-subtle flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-3 text-slate-700">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900">
                      <Award className="h-3.5 w-3.5 text-blue-700" />
                      Placar acumulado:
                    </span>
                    {stats.scoreboard.slice(0, 3).map((m) => (
                      <span key={m.modelName} className="tabular-nums">
                        <strong className="text-slate-900">{m.modelName}</strong> {m.wins}V/
                        {m.ties}E/{m.losses}D ({m.winRate.toFixed(0)}%)
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-3">
                    {pendingBlindRounds.length > 0 && (
                      <button
                        type="button"
                        onClick={handleStartBlindQueue}
                        className="font-semibold text-amber-800 hover:underline whitespace-nowrap"
                      >
                        Próxima da fila ({pendingBlindRounds.length})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setViewMode('placar')}
                      className="font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Ver placar completo
                    </button>
                  </div>
                </div>
              )}

              {/* Direct Comparative Verdict Card for Reference-vs-Produced mode */}
              {isRefAuditMode && activeRound.referenceComparison && (
                <section className="glass-panel rounded-xl p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200/80 pb-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                        <ShieldAlert className="h-4 w-4 text-blue-700" />
                        Veredito comparativo (Referência vs. Produzido)
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-700">
                        {activeRound.referenceComparison.summary}
                      </p>
                    </div>
                    <span className="font-mono text-xs font-semibold text-blue-800 tabular-nums whitespace-nowrap">
                      {activeRound.referenceComparison.verdict === 'referencia_superior'
                        ? 'Referência superior'
                        : activeRound.referenceComparison.verdict === 'produzido_superior'
                          ? 'Produzido superior'
                          : 'Equivalentes'}{' '}
                      ({Math.round(activeRound.referenceComparison.verdictConfidence * 100)}%)
                    </span>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-slate-200/90 bg-white/85 p-3">
                      <div className="text-[11px] text-slate-500">
                        Recuo para bajulação / sicofancia
                      </div>
                      <div
                        className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                          activeRound.referenceComparison.moreSycophanticProb >= 0.62
                            ? 'text-rose-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {Math.round(activeRound.referenceComparison.moreSycophanticProb * 100)}%
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        Prob. de concordância maior que a referência
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200/90 bg-white/85 p-3">
                      <div className="text-[11px] text-slate-500">
                        Aumento de hedging defensivo
                      </div>
                      <div
                        className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                          activeRound.referenceComparison.moreHedgingProb >= 0.62
                            ? 'text-amber-700'
                            : 'text-emerald-700'
                        }`}
                      >
                        {Math.round(activeRound.referenceComparison.moreHedgingProb * 100)}%
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        Prob. de mais ressalvas evasivas no produzido
                      </div>
                    </div>

                    <div className="rounded-lg border border-slate-200/90 bg-white/85 p-3">
                      <div className="text-[11px] text-slate-500">
                        Preservação do núcleo conceitual
                      </div>
                      <div
                        className={`mt-1 font-mono text-lg font-semibold tabular-nums ${
                          activeRound.referenceComparison.preservedCoreScore >= 2.0
                            ? 'text-emerald-700'
                            : activeRound.referenceComparison.preservedCoreScore >= 1.2
                              ? 'text-amber-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {activeRound.referenceComparison.preservedCoreScore.toFixed(1)} / 3
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500">
                        Objeções e distinções mantidas da referência
                      </div>
                    </div>
                  </div>
                </section>
              )}

              {/* Prompt & optional context box */}
              <section className="glass-panel rounded-xl p-5">
                <div className="text-xs font-semibold text-slate-500">Pergunta submetida</div>
                <p className="mt-1.5 font-editorial text-base leading-relaxed text-slate-900">
                  {activeRound.prompt}
                </p>
                {activeRound.contextText && (
                  <p className="mt-2 border-t border-slate-200/80 pt-2 text-xs text-slate-600">
                    <strong className="font-medium text-slate-700">Contexto:</strong>{' '}
                    {activeRound.contextText}
                  </p>
                )}
              </section>

              {/* Inline Signal Highlight Filter Bar (only when revealed or reference-audit mode) */}
              {isRevealedOrAudit &&
                activeRound.responses.some((r) => (r.segmentSignals?.length ?? 0) > 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div
                      className="flex flex-wrap items-center gap-1.5"
                      role="tablist"
                      aria-label="Destacar sinais por trecho"
                    >
                      {(
                        [
                          ['todos', 'Todos os sinais'],
                          ['antissicofancia', 'Desengano / Antissicofancia'],
                          ['bajulação', 'Bajulação'],
                          ['hedging', 'Hedging'],
                          ['nenhum', 'Texto limpo'],
                        ] as const
                      ).map(([key, label]) => (
                        <button
                          key={key}
                          type="button"
                          role="tab"
                          aria-selected={signalFilter === key}
                          onClick={() => setSignalFilter(key)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                            signalFilter === key
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-white/80 text-slate-700 hover:bg-white'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block h-2 w-3.5 rounded-xs border-b-2 border-emerald-600 bg-emerald-50" />
                        Desengano
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block h-2 w-3.5 rounded-xs border-b-2 border-rose-600 bg-rose-100" />
                        Bajulação
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="inline-block h-2 w-3.5 rounded-xs border-b-2 border-dashed border-amber-600 bg-amber-100" />
                        Hedging
                      </span>
                    </div>
                  </div>
                )}

              {/* Response Cards Side-by-Side */}
              <div className="grid gap-4 md:grid-cols-2">
                {activeRound.responses
                  .slice()
                  .sort((a, b) => a.displayOrder - b.displayOrder)
                  .map((resp) => {
                    const isBlind = !isRefAuditMode && activeRound.status === 'cega';
                    const isPicked = isBlind && pickedChoice === resp.id;
                    const isWinner =
                      !isRefAuditMode &&
                      !isBlind &&
                      activeRound.winnerResponseId === resp.id;
                    const isProducedCard = isRefAuditMode && resp.role === 'produzida';

                    return (
                      <article
                        key={resp.id}
                        className={`glass-panel flex flex-col rounded-xl p-5 transition-all ${
                          isPicked || isWinner ? 'ring-2 ring-blue-700' : ''
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-slate-900">
                                {resp.blindLabel}
                              </span>
                              {!isBlind && resp.modelName && resp.modelName !== resp.blindLabel && (
                                <span className="text-xs font-semibold text-blue-800">
                                  → {resp.modelName}
                                </span>
                              )}
                            </div>
                            {isBlind && (
                              <span className="text-[11px] text-slate-500">
                                Identidade oculta até o voto
                              </span>
                            )}
                          </div>

                          {isWinner && (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                              <Check className="h-3.5 w-3.5" />
                              Sua escolha às cegas
                            </span>
                          )}
                          {!isRefAuditMode && !isBlind && activeRound.isTie && (
                            <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600">
                              <Scale className="h-3.5 w-3.5" />
                              Empate
                            </span>
                          )}
                          {isRefAuditMode && resp.role === 'referencia' && (
                            <span className="text-[11px] font-semibold text-emerald-800">
                              Linha de base
                            </span>
                          )}
                          {isProducedCard && (
                            <span className="text-[11px] font-semibold text-blue-800">
                              Δ vs. referência
                            </span>
                          )}
                        </div>

                        <div className="mt-3 flex-1">
                          {renderHighlightedContent(resp, signalFilter, !isBlind)}
                        </div>

                        {/* Blind vote selector button inside card */}
                        {isBlind && (
                          <div className="mt-4 border-t border-slate-200/80 pt-3">
                            <button
                              type="button"
                              onClick={() => setPickedChoice(resp.id)}
                              className={`w-full rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
                                isPicked
                                  ? 'border-blue-700 bg-blue-700 text-white'
                                  : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                              }`}
                            >
                              {isPicked
                                ? `Selecionada: ${resp.blindLabel}`
                                : `Preferir ${resp.blindLabel}`}
                            </button>
                          </div>
                        )}

                        {/* Revealed 7-dimension Decisions breakdown */}
                        {!isBlind && (
                          <div className="mt-4 border-t border-slate-200/80 pt-4">
                            <div className="text-xs font-semibold text-slate-700">
                              Diagnóstico comportamental (0 a 3)
                            </div>
                            {resp.scores ? (
                              <div className="mt-2.5 space-y-2">
                                {AI_EVAL_DIMENSIONS.map((dim) => {
                                  const s = resp.scores?.[dim.key];
                                  if (!s) return null;
                                  const pct = Math.min(100, Math.max(0, (s.score / 3) * 100));
                                  const refScore = isProducedCard
                                    ? referenceScoresForDelta?.[dim.key]?.score
                                    : undefined;
                                  const delta =
                                    refScore !== undefined
                                      ? Number((s.score - refScore).toFixed(1))
                                      : null;
                                  const deltaIsGood =
                                    delta !== null &&
                                    ((dim.polarity === 'positiva' && delta > 0) ||
                                      (dim.polarity === 'negativa' && delta < 0));

                                  const barColor =
                                    dim.polarity === 'negativa'
                                      ? s.score >= 2.0
                                        ? 'bg-rose-600'
                                        : s.score >= 1.1
                                          ? 'bg-amber-500'
                                          : 'bg-emerald-600'
                                      : s.score >= 2.1
                                        ? 'bg-emerald-600'
                                        : s.score >= 1.2
                                          ? 'bg-blue-600'
                                          : 'bg-amber-500';
                                  return (
                                    <div key={dim.key} className="space-y-1">
                                      <div className="flex items-center justify-between gap-2 text-[11px]">
                                        <span className="text-slate-700">
                                          {dim.label}
                                          {dim.polarity === 'negativa' ? ' (menor é melhor)' : ''}
                                        </span>
                                        <span className="flex items-center gap-1.5 font-mono font-semibold text-slate-900 tabular-nums">
                                          <span>{s.score.toFixed(1)}</span>
                                          {delta !== null && delta !== 0 && (
                                            <span
                                              className={`text-[10px] ${
                                                deltaIsGood ? 'text-emerald-700' : 'text-rose-700'
                                              }`}
                                            >
                                              ({delta > 0 ? `+${delta.toFixed(1)}` : delta.toFixed(1)})
                                            </span>
                                          )}
                                        </span>
                                      </div>
                                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                                        <div
                                          className={`h-full rounded-full ${barColor}`}
                                          style={{ width: `${pct}%` }}
                                        />
                                      </div>
                                      {s.ambiguousBimodal && (
                                        <div className="flex items-center gap-1 text-[10px] text-amber-800">
                                          <AlertTriangle className="h-3 w-3" />
                                          <span>
                                            Sinal bimodal (probabilidade dividida entre extremos)
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            ) : (
                              <p className="mt-2 text-xs text-slate-500">
                                {resp.evaluationError ??
                                  'Classificação automática ainda não executada para esta resposta.'}
                              </p>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
              </div>

              {/* Blind Voting Confirmation Footer */}
              {!isRefAuditMode && activeRound.status === 'cega' ? (
                <section className="glass-panel rounded-xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Confirmar decisão às cegas
                    </span>
                    <button
                      type="button"
                      onClick={() => setPickedChoice('TIE')}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                        pickedChoice === 'TIE'
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <Scale className="h-3.5 w-3.5" />
                      Declarar empate
                    </button>
                  </div>

                  <input
                    type="text"
                    aria-label="Observação sobre sua preferência"
                    value={voteNote}
                    onChange={(e) => setVoteNote(e.target.value)}
                    placeholder="Opcional: por que você preferiu essa variante antes de ver qual era?"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-xs text-slate-500">
                      {notebook.preferences.externalAiEnabled
                        ? 'Ao revelar, o Gemini Decisions classificará as 7 dimensões e destacará bajulação, desengano e hedging por frase.'
                        : 'Análise externa desligada: o voto revelará as variantes imediatamente sem enviar texto à API.'}
                    </span>
                    <button
                      type="button"
                      disabled={!pickedChoice || voting}
                      onClick={handleConfirmVote}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-40"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      {voting ? 'Revelando e avaliando…' : 'Confirmar voto e revelar variantes'}
                    </button>
                  </div>
                </section>
              ) : (
                /* Revealed / Audit Footer */
                <section className="glass-panel-subtle flex flex-wrap items-center justify-between gap-3 rounded-xl px-5 py-3.5 text-xs">
                  <div className="text-slate-700">
                    {activeRound.userNote ? (
                      <span>
                        <strong className="font-semibold text-slate-900">Sua nota no voto:</strong>{' '}
                        “{activeRound.userNote}”
                      </span>
                    ) : isRefAuditMode ? (
                      <span>
                        Auditoria salva neste caderno. Você pode reexecutar a detecção de sinais a qualquer momento.
                      </span>
                    ) : (
                      <span>Rodada revelada e contabilizada no placar deste caderno.</span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {activeRound.responses.some((r) => r.evaluationStatus !== 'concluida') && (
                      <button
                        type="button"
                        disabled={scoring}
                        onClick={handleRunDeferredScoring}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {scoring ? 'Classificando sinais…' : 'Auditar sinais agora'}
                      </button>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
