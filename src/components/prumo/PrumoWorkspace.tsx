import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  FileDiff,
  GitBranch,
  Layers,
  Plus,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  DocumentRecord,
  DocumentVersion,
  FindingDecisionType,
  Notebook,
  PrumoFinding,
  PrumoReviewRun,
  PrumoStartMode,
  TextSpan,
} from '../../types/prumoTrama';
import {
  diffVersions,
  locateExactSpan,
  segmentDraftUnits,
  verifyUtf16Span,
} from '../../domain/utf16Spans';
import { EvidenceDrawer } from './EvidenceDrawer';
import { SourceImportModal } from './SourceImportModal';

interface PrumoWorkspaceProps {
  notebook: Notebook;
  documents: DocumentRecord[];
  reviews: PrumoReviewRun[];
  geminiConfigured: boolean;
  decisionModel: string;
  onUpdatePreferences: (prefs: Partial<Notebook['preferences']>) => Promise<void>;
  onCreateSource: (payload: {
    title: string;
    sourceKind: 'conversa' | 'markdown' | 'texto';
    content: string;
    turns: Array<{ label: string; speaker: string; text: string; isEssential: boolean }>;
  }) => Promise<void>;
  onToggleSourceScope: (docId: string, includedInScope: boolean) => Promise<void>;
  onDeleteDocument: (docId: string) => Promise<void>;
  onSaveDraftVersion: (
    docId: string,
    content: string,
    expectedPreviousVersionId: string | null,
    summaryNote: string,
    force?: boolean,
  ) => Promise<{ version: DocumentVersion } | { conflict: true; currentVersion: DocumentVersion }>;
  onRunReview: (params: {
    draftDocumentId: string;
    draftVersionId: string;
    mode: PrumoStartMode;
    expandSearch?: boolean;
    selectedClaimText?: string;
  }) => Promise<void>;
  onDecideFinding: (
    finding: PrumoFinding,
    decision: FindingDecisionType,
    note?: string,
    additionalSourceId?: string,
  ) => Promise<void>;
  onSendDraftToComprehensibility: (payload: {
    title: string;
    content: string;
    sourceDocumentId: string;
    sourceVersionId: string;
  }) => void;
}

function getMarkClass(finding: PrumoFinding): string {
  if (finding.status === 'mantido') return 'prumo-mark prumo-mark-mantido';
  if (finding.category === 'certeza' || finding.category === 'tensao_interna') {
    return 'prumo-mark prumo-mark-certeza';
  }
  if (finding.category === 'conflito' || finding.category === 'autoria') {
    return 'prumo-mark prumo-mark-conflito';
  }
  if (finding.category === 'omissao' || finding.category === 'insuficiente') {
    return 'prumo-mark prumo-mark-omissao';
  }
  return 'prumo-mark prumo-mark-apoio';
}

export function PrumoWorkspace({
  notebook,
  documents,
  reviews,
  geminiConfigured,
  decisionModel,
  onUpdatePreferences,
  onCreateSource,
  onToggleSourceScope,
  onDeleteDocument,
  onSaveDraftVersion,
  onRunReview,
  onDecideFinding,
  onSendDraftToComprehensibility,
}: PrumoWorkspaceProps) {
  const drafts = useMemo(() => documents.filter((d) => d.role === 'draft'), [documents]);
  const sources = useMemo(() => documents.filter((d) => d.role === 'source'), [documents]);
  const activeDraft = drafts[0] ?? null;

  const activeDraftVersion = useMemo(() => {
    if (!activeDraft) return null;
    return (
      activeDraft.versions.find((v) => v.id === activeDraft.activeVersionId) ??
      activeDraft.versions[activeDraft.versions.length - 1] ??
      null
    );
  }, [activeDraft]);

  const [sidebarOpen, setSidebarOpen] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true),
  );
  const [startMode, setStartMode] = useState<PrumoStartMode>('com_fontes');
  const [editorMode, setEditorMode] = useState<'revisao' | 'edicao'>('revisao');
  const [draftText, setDraftText] = useState(activeDraftVersion?.content ?? '');
  const [activeFindingId, setActiveFindingId] = useState<string | null>(null);
  const [highlightedSourceTurn, setHighlightedSourceTurn] = useState<{
    docId: string;
    turnId: string;
  } | null>(null);
  const [inspectedSourceId, setInspectedSourceId] = useState<string | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showConsentPanel, setShowConsentPanel] = useState(false);

  // Version comparison selectors (duas_versoes mode)
  const [compareRefVersionId, setCompareRefVersionId] = useState<string>(
    activeDraft?.versions[0]?.id ?? '',
  );
  const [compareTargetVersionId, setCompareTargetVersionId] = useState<string>(
    activeDraftVersion?.id ?? '',
  );

  // Optimistic version conflict banner (X01)
  const [conflictState, setConflictState] = useState<{
    serverVersion: DocumentVersion;
    localContent: string;
  } | null>(null);

  // Deletion confirmation dialog showing preserved text notice (Sec 13)
  const [pendingDeleteSource, setPendingDeleteSource] = useState<DocumentRecord | null>(null);

  // Feedback banner for review runs / errors
  const [reviewBusy, setReviewBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    kind: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);
  const [savingVersion, setSavingVersion] = useState(false);

  // Manual claim split selection
  const [splitModeUnitId, setSplitModeUnitId] = useState<string | null>(null);
  const [customSplitSpans, setCustomSplitSpans] = useState<TextSpan[]>([]);

  const editorRef = useRef<HTMLTextAreaElement | null>(null);
  const debounceRef = useRef<number | null>(null);
  const latestReviewReqRef = useRef(0);

  // Sync draftText when switching notebooks or active version changes externally
  useEffect(() => {
    if (activeDraftVersion) {
      setDraftText(activeDraftVersion.content);
      setCompareTargetVersionId(activeDraftVersion.id);
      if (activeDraft && activeDraft.versions.length >= 2) {
        setCompareRefVersionId(activeDraft.versions[activeDraft.versions.length - 2].id);
      } else {
        setCompareRefVersionId(activeDraftVersion.id);
      }
    }
  }, [activeDraftVersion?.id]);

  // Continuous review debounce (900ms, cancels stale responses — Section 04)
  useEffect(() => {
    if (
      notebook.preferences.reviewMode !== 'continuous' ||
      !notebook.preferences.externalAiEnabled ||
      !activeDraft ||
      !activeDraftVersion ||
      draftText === activeDraftVersion.content
    ) {
      return;
    }
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    debounceRef.current = window.setTimeout(async () => {
      const reqToken = ++latestReviewReqRef.current;
      try {
        const saved = await onSaveDraftVersion(
          activeDraft.id,
          draftText,
          activeDraftVersion.id,
          'Salvamento automático antes de revisão contínua',
        );
        if ('conflict' in saved || reqToken !== latestReviewReqRef.current) return;
        await onRunReview({
          draftDocumentId: activeDraft.id,
          draftVersionId: saved.version.id,
          mode: startMode,
        });
      } catch {
        // Silent in continuous mode; status handled by caller
      }
    }, 900);
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, [draftText, notebook.preferences.reviewMode, notebook.preferences.externalAiEnabled]);

  // Latest review findings anchored strictly to the active version (P04)
  const latestReview = useMemo(() => {
    if (!activeDraft) return null;
    return (
      reviews.find((r) => r.draftDocumentId === activeDraft.id && r.status === 'concluida') ??
      reviews.find((r) => r.draftDocumentId === activeDraft.id) ??
      null
    );
  }, [reviews, activeDraft]);

  const versionMismatchReview =
    latestReview &&
    activeDraftVersion &&
    latestReview.draftVersionId !== activeDraftVersion.id;

  const verifiedFindings = useMemo(() => {
    if (!latestReview || !activeDraftVersion) return [];
    if (latestReview.draftVersionId !== activeDraftVersion.id) return [];
    return latestReview.findings.filter((f) =>
      verifyUtf16Span(
        activeDraftVersion.content,
        f.claimSpan.start,
        f.claimSpan.end,
        f.claimSpan.quote,
      ).valid,
    );
  }, [latestReview, activeDraftVersion]);

  const isDirty = activeDraftVersion ? draftText !== activeDraftVersion.content : false;

  // Build annotated segments over the exact saved UTF-16 text
  const annotatedSegments = useMemo(() => {
    const content = activeDraftVersion?.content ?? '';
    if (!content) return [];
    const sorted = [...verifiedFindings].sort((a, b) => a.claimSpan.start - b.claimSpan.start);
    const out: Array<
      | { type: 'text'; text: string; key: string }
      | { type: 'finding'; text: string; finding: PrumoFinding; key: string }
    > = [];
    let cursor = 0;

    for (const f of sorted) {
      if (f.claimSpan.start < cursor) continue; // skip overlap
      if (f.claimSpan.start > cursor) {
        out.push({
          type: 'text',
          text: content.slice(cursor, f.claimSpan.start),
          key: `t_${cursor}`,
        });
      }
      out.push({
        type: 'finding',
        text: content.slice(f.claimSpan.start, f.claimSpan.end),
        finding: f,
        key: f.id,
      });
      cursor = f.claimSpan.end;
    }

    if (cursor < content.length) {
      out.push({ type: 'text', text: content.slice(cursor), key: `t_${cursor}` });
    }
    return out;
  }, [activeDraftVersion?.content, verifiedFindings]);

  const handleSaveVersionClick = async () => {
    if (!activeDraft || !activeDraftVersion) return;
    setSavingVersion(true);
    setStatusMessage(null);
    try {
      const res = await onSaveDraftVersion(
        activeDraft.id,
        draftText,
        activeDraftVersion.id,
        'Edição manual do autor',
      );
      if ('conflict' in res) {
        setConflictState({
          serverVersion: res.currentVersion,
          localContent: draftText,
        });
      } else {
        setStatusMessage({
          kind: 'info',
          text: `Versão ${res.version.label} salva com histórico preservado.`,
        });
        setEditorMode('revisao');
      }
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar versão.',
      });
    } finally {
      setSavingVersion(false);
    }
  };

  const handleTriggerReview = async (expandSearch = false) => {
    if (!activeDraft || !activeDraftVersion) return;
    if (!notebook.preferences.externalAiEnabled) {
      setShowConsentPanel(true);
      setStatusMessage({
        kind: 'warning',
        text: 'Autorize o escopo de fontes e o serviço Gemini Decisions antes de enviar trechos para análise externa.',
      });
      return;
    }

    setReviewBusy(true);
    setStatusMessage(null);
    try {
      let targetVersionId = activeDraftVersion.id;
      if (isDirty) {
        const saved = await onSaveDraftVersion(
          activeDraft.id,
          draftText,
          activeDraftVersion.id,
          'Versão salva para revisão no Prumo',
        );
        if ('conflict' in saved) {
          setConflictState({ serverVersion: saved.currentVersion, localContent: draftText });
          return;
        }
        targetVersionId = saved.version.id;
      }

      await onRunReview({
        draftDocumentId: activeDraft.id,
        draftVersionId: targetVersionId,
        mode: startMode,
        expandSearch,
      });
      setEditorMode('revisao');
      setStatusMessage({
        kind: 'info',
        text: expandSearch
          ? 'Busca ampliada concluída com Gemini Decisions.'
          : 'Análise concluída. Clique em qualquer trecho sublinhado para conferir a evidência.',
      });
    } catch (err) {
      setStatusMessage({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Análise externa indisponível no momento. O editor e as fontes continuam funcionando.',
      });
    } finally {
      setReviewBusy(false);
    }
  };

  const handleApplyFindingRewrite = async (finding: PrumoFinding, replacement: string) => {
    if (!activeDraft || !activeDraftVersion) return;
    const before = activeDraftVersion.content.slice(0, finding.claimSpan.start);
    const after = activeDraftVersion.content.slice(finding.claimSpan.end);
    const updatedContent = `${before}${replacement}${after}`;

    const res = await onSaveDraftVersion(
      activeDraft.id,
      updatedContent,
      activeDraftVersion.id,
      `Reformulação aplicada pelo autor a partir do achado (${finding.category})`,
    );
    if ('conflict' in res) {
      setConflictState({ serverVersion: res.currentVersion, localContent: updatedContent });
      return;
    }
    await onDecideFinding(
      finding,
      'reformular',
      `Substituído por “${replacement}” na versão ${res.version.label}`,
    );
    setDraftText(updatedContent);
    setActiveFindingId(null);
    setStatusMessage({
      kind: 'info',
      text: `Nova versão ${res.version.label} criada com a reformulação escolhida.`,
    });
  };

  const handleSendToComprehensibility = () => {
    if (!activeDraft || !activeDraftVersion) return;
    const textToSend = (isDirty ? draftText : activeDraftVersion.content).trim();
    if (!textToSend) {
      setStatusMessage({
        kind: 'warning',
        text: 'Escreva ao menos uma frase no rascunho antes de enviar para o mapa de compreensibilidade.',
      });
      return;
    }
    onSendDraftToComprehensibility({
      title: `${activeDraft.title} (${activeDraftVersion.label})`,
      content: textToSend,
      sourceDocumentId: activeDraft.id,
      sourceVersionId: activeDraftVersion.id,
    });
  };

  const inspectedSource = sources.find((s) => s.id === inspectedSourceId) ?? null;

  const refVer = activeDraft?.versions.find((v) => v.id === compareRefVersionId) ?? null;
  const targetVer = activeDraft?.versions.find((v) => v.id === compareTargetVersionId) ?? null;
  const twoVersionDiff = useMemo(() => {
    if (!refVer || !targetVer) return null;
    return diffVersions(refVer.content, targetVer.content);
  }, [refVer, targetVer]);

  const draftUnits = useMemo(
    () => segmentDraftUnits(activeDraftVersion?.content ?? ''),
    [activeDraftVersion?.content],
  );

  return (
    <div className="flex min-h-[calc(100vh-57px)] flex-col lg:h-[calc(100vh-57px)] lg:flex-row lg:overflow-hidden">
      {/* Left collapsible sources rail */}
      <aside
        aria-label="Fontes do caderno"
        className={`border-b border-slate-200/80 bg-white/60 backdrop-blur-md transition-all lg:overflow-y-auto lg:border-r lg:border-b-0 ${
          sidebarOpen ? 'w-full lg:w-[272px] lg:shrink-0' : 'w-full lg:w-12 lg:shrink-0'
        }`}
      >
        <div className="flex items-center justify-between border-b border-stone-200 px-3.5 py-3">
          {sidebarOpen && (
            <span className="text-xs font-semibold text-stone-700">
              Fontes ({sources.length})
            </span>
          )}
          <div className="flex items-center gap-1">
            {sidebarOpen && (
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-stone-200/70 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova fonte
              </button>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? 'Recolher painel de fontes' : 'Expandir painel de fontes'}
              className="rounded-md p-1.5 text-stone-500 hover:bg-stone-200/70 hover:text-stone-900"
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
          <div className="space-y-4 p-3.5">
            {sources.length === 0 ? (
              <div className="rounded-lg border border-dashed border-stone-300 bg-white/60 p-4 text-center">
                <p className="text-xs text-stone-600">Nenhuma fonte adicionada ainda.</p>
                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  className="mt-2 text-xs font-medium text-blue-700 hover:underline"
                >
                  Colar conversa ou texto
                </button>
              </div>
            ) : (
              <ul className="space-y-2">
                {sources.map((src) => {
                  const ver = src.versions.find((v) => v.id === src.activeVersionId);
                  const turnCount = ver?.turns?.length ?? 0;
                  const isInspected = inspectedSourceId === src.id;
                  return (
                    <li
                      key={src.id}
                      className={`rounded-lg border p-3 transition-colors ${
                        isInspected
                          ? 'border-blue-600 bg-white'
                          : 'border-stone-200/90 bg-white/80 hover:bg-white'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <input
                          type="checkbox"
                          aria-label={`Incluir fonte ${src.title} na revisão`}
                          checked={src.includedInScope}
                          onChange={(e) => onToggleSourceScope(src.id, e.target.checked)}
                          className="mt-0.5 rounded border-stone-300 text-blue-700"
                        />
                        <div className="min-w-0 flex-1">
                          <button
                            type="button"
                            onClick={() =>
                              setInspectedSourceId((cur) => (cur === src.id ? null : src.id))
                            }
                            className="block w-full text-left text-xs font-semibold leading-snug text-stone-900 hover:text-blue-700"
                          >
                            {src.title}
                          </button>
                          <div className="mt-1 text-[11px] text-stone-500 tabular-nums">
                            {turnCount} turnos · {ver?.label ?? 'F-v1'}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPendingDeleteSource(src)}
                          aria-label={`Excluir fonte ${src.title}`}
                          className="rounded p-1 text-stone-400 hover:bg-rose-50 hover:text-rose-700"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Inspected source inline reader */}
            {inspectedSource && (
              <div className="rounded-lg border border-stone-200 bg-white p-3">
                <div className="flex items-center justify-between border-b border-stone-100 pb-2">
                  <span className="truncate text-xs font-semibold text-stone-900">
                    {inspectedSource.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => setInspectedSourceId(null)}
                    className="text-xs text-stone-500 hover:text-stone-900"
                  >
                    Fechar
                  </button>
                </div>
                <div className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-1">
                  {(
                    inspectedSource.versions.find(
                      (v) => v.id === inspectedSource.activeVersionId,
                    )?.turns ?? []
                  ).map((turn) => {
                    const isTarget =
                      highlightedSourceTurn?.docId === inspectedSource.id &&
                      highlightedSourceTurn?.turnId === turn.id;
                    return (
                      <div
                        key={turn.id}
                        className={`rounded px-2 py-1.5 text-xs leading-relaxed ${
                          isTarget
                            ? 'bg-amber-100/80 text-stone-950 ring-1 ring-amber-400'
                            : 'bg-stone-50 text-stone-700'
                        }`}
                      >
                        <div className="font-mono text-[11px] font-medium text-stone-500">
                          {turn.label} · {turn.speaker}
                        </div>
                        <p className="mt-0.5">{turn.text}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Draft versions quick list */}
            {activeDraft && (
              <div className="border-t border-stone-200 pt-3">
                <div className="text-xs font-semibold text-stone-600">
                  Versões do rascunho ({activeDraft.versions.length})
                </div>
                <ul className="mt-2 space-y-1">
                  {[...activeDraft.versions].reverse().map((ver) => (
                    <li
                      key={ver.id}
                      className="flex items-center justify-between text-xs text-stone-600"
                    >
                      <span className="font-mono font-medium text-stone-800">{ver.label}</span>
                      <span className="truncate pl-2 text-[11px] text-stone-500">
                        {ver.summaryNote ?? 'Salva'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </aside>

      {/* Central 65–80ch writing column */}
      <main className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 lg:px-12">
        <div className="mx-auto max-w-[74ch]">
          {/* Workspace mode & review controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 pb-4">
            <div className="flex items-center gap-1 rounded-lg bg-stone-100 p-1" role="tablist" aria-label="Forma de começar no Prumo">
              {(
                [
                  ['com_fontes', 'Com fontes'],
                  ['duas_versoes', 'Duas versões'],
                  ['rascunho_unico', 'Só rascunho'],
                ] as const
              ).map(([modeKey, label]) => (
                <button
                  key={modeKey}
                  type="button"
                  role="tab"
                  aria-selected={startMode === modeKey}
                  onClick={() => setStartMode(modeKey)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    startMode === modeKey
                      ? 'bg-white text-stone-900 shadow-xs'
                      : 'text-stone-600 hover:text-stone-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowConsentPanel((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 whitespace-nowrap"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-stone-500" />
                {notebook.preferences.externalAiEnabled
                  ? 'Análise externa ativa'
                  : 'Análise externa desligada'}
              </button>

              <button
                type="button"
                disabled={reviewBusy}
                onClick={() => handleTriggerReview(false)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                {reviewBusy ? 'Analisando…' : 'Revisar agora'}
              </button>
            </div>
          </div>

          {/* Explicit External AI Consent & Budget drawer (Section 13) */}
          {showConsentPanel && (
            <section
              aria-label="Autorização de análise externa"
              className="mt-4 rounded-xl border border-stone-200 bg-white p-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-stone-900">
                    Escopo de envio para análise externa ({decisionModel})
                  </h3>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    Somente trechos selecionados das fontes marcadas abaixo saem do caderno. A escrita,
                    a consulta às fontes e a votação às cegas funcionam sem IA externa.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConsentPanel(false)}
                  className="text-xs text-stone-500 hover:text-stone-900"
                >
                  Ocultar
                </button>
              </div>

              <div className="mt-3 space-y-2 border-t border-stone-100 pt-3">
                <label className="flex items-center gap-2 text-xs font-medium text-stone-800">
                  <input
                    type="checkbox"
                    checked={notebook.preferences.externalAiEnabled}
                    onChange={(e) =>
                      onUpdatePreferences({ externalAiEnabled: e.target.checked })
                    }
                    className="rounded border-stone-300 text-blue-700"
                  />
                  Habilitar verificação semântica via Gemini Decisions ({geminiConfigured ? 'chave disponível no servidor' : 'chave não configurada — retornará indisponível'})
                </label>

                <label className="flex items-center gap-2 text-xs text-stone-700">
                  <input
                    type="checkbox"
                    checked={notebook.preferences.reviewMode === 'continuous'}
                    onChange={(e) =>
                      onUpdatePreferences({
                        reviewMode: e.target.checked ? 'continuous' : 'manual',
                      })
                    }
                    className="rounded border-stone-300 text-blue-700"
                  />
                  Revisar durante a escrita (após 900 ms de inatividade; padrão: revisar quando eu pedir)
                </label>

                <div className="pt-1">
                  <div className="text-[11px] font-medium text-stone-500">
                    Fontes autorizadas para envio externo
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3">
                    {sources.map((src) => {
                      const authIds = notebook.preferences.authorizedSourceIds;
                      const isAuth = authIds.includes(src.id);
                      return (
                        <label key={src.id} className="flex items-center gap-1.5 text-xs text-stone-700">
                          <input
                            type="checkbox"
                            checked={isAuth}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...authIds, src.id]
                                : authIds.filter((id) => id !== src.id);
                              onUpdatePreferences({ authorizedSourceIds: next });
                            }}
                            className="rounded border-stone-300 text-blue-700"
                          />
                          {src.title}
                        </label>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-100 pt-2.5 text-[11px] text-stone-500 tabular-nums">
                  <span>
                    Consumo hoje: {notebook.preferences.tokensUsedToday.toLocaleString('pt-BR')} /{' '}
                    {notebook.preferences.dailyTokenBudget.toLocaleString('pt-BR')} tokens
                  </span>
                  <span>Uso profissional e prototipagem — evitar dados clínicos identificáveis.</span>
                </div>
              </div>
            </section>
          )}

          {/* Status / Error banner */}
          {statusMessage && (
            <div
              role="status"
              className={`mt-4 flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs ${
                statusMessage.kind === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-900'
                  : statusMessage.kind === 'warning'
                    ? 'border-amber-200 bg-amber-50 text-amber-950'
                    : 'border-stone-200 bg-white text-stone-700'
              }`}
            >
              <span>{statusMessage.text}</span>
              <button
                type="button"
                onClick={() => setStatusMessage(null)}
                className="ml-3 font-medium underline"
              >
                Dispensar
              </button>
            </div>
          )}

          {/* Version conflict comparison (X01) */}
          {conflictState && (
            <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50/70 p-4">
              <h3 className="text-sm font-semibold text-amber-950">
                Conflito de versão detectado — os dois rascunhos foram preservados
              </h3>
              <p className="mt-1 text-xs text-amber-900">
                Outra aba ou etapa salvou a versão {conflictState.serverVersion.label}. Compare antes de escolher.
              </p>
              <div className="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-xs leading-relaxed">
                {diffVersions(conflictState.serverVersion.content, conflictState.localContent).segments.map(
                  (seg, i) => (
                    <span
                      key={i}
                      className={
                        seg.type === 'added'
                          ? 'bg-emerald-100 text-emerald-950'
                          : seg.type === 'removed'
                            ? 'bg-rose-100 text-rose-900 line-through'
                            : 'text-stone-800'
                      }
                    >
                      {seg.text}
                    </span>
                  ),
                )}
              </div>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDraftText(conflictState.serverVersion.content);
                    setConflictState(null);
                  }}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-700"
                >
                  Manter versão do servidor ({conflictState.serverVersion.label})
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!activeDraft) return;
                    await onSaveDraftVersion(
                      activeDraft.id,
                      conflictState.localContent,
                      conflictState.serverVersion.id,
                      'Resolução manual de conflito (versão local aplicada)',
                      true,
                    );
                    setConflictState(null);
                  }}
                  className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-medium text-white"
                >
                  Salvar minha edição como nova versão
                </button>
              </div>
            </div>
          )}

          {/* Two-version comparison mode */}
          {startMode === 'duas_versoes' && activeDraft ? (
            <section className="mt-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h1 className="font-editorial text-2xl font-semibold text-stone-900">
                    Comparar duas versões
                  </h1>
                  <p className="mt-1 text-xs text-stone-500">
                    Escolha qual versão serve de referência para ver o que entrou, saiu ou mudou de sentido.
                  </p>
                </div>
                <FileDiff className="h-5 w-5 text-stone-400" />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="ref-ver-select" className="block text-xs font-medium text-stone-600">
                    Versão de referência
                  </label>
                  <select
                    id="ref-ver-select"
                    value={compareRefVersionId}
                    onChange={(e) => setCompareRefVersionId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
                  >
                    {activeDraft.versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.summaryNote ?? v.createdAt.slice(0, 10)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="target-ver-select" className="block text-xs font-medium text-stone-600">
                    Versão comparada
                  </label>
                  <select
                    id="target-ver-select"
                    value={compareTargetVersionId}
                    onChange={(e) => setCompareTargetVersionId(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
                  >
                    {activeDraft.versions.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.summaryNote ?? v.createdAt.slice(0, 10)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {twoVersionDiff && (
                <div className="rounded-xl border border-stone-200 bg-white p-6">
                  <div className="mb-4 flex items-center gap-4 text-xs text-stone-500 tabular-nums">
                    <span>+{twoVersionDiff.addedWords} palavras incluídas</span>
                    <span>·</span>
                    <span>−{twoVersionDiff.removedWords} palavras removidas</span>
                  </div>
                  <div className="whitespace-pre-wrap font-editorial text-[17px] leading-[1.8] text-stone-900">
                    {twoVersionDiff.segments.map((seg, idx) => (
                      <span
                        key={idx}
                        className={
                          seg.type === 'added'
                            ? 'rounded bg-emerald-100 px-0.5 text-emerald-950'
                            : seg.type === 'removed'
                              ? 'rounded bg-rose-100 px-0.5 text-rose-900 line-through'
                              : ''
                        }
                      >
                        {seg.text}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          ) : (
            /* Primary Prumo Editorial Document Area (65–80ch measure) */
            <article className="mt-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div>
                  <h1 className="font-editorial text-2xl font-semibold tracking-tight text-stone-900">
                    {activeDraft?.title ?? 'Rascunho sem título'}
                  </h1>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-stone-500 tabular-nums">
                    <span>Versão {activeDraftVersion?.label ?? 'R1'}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {notebook.preferences.reviewMode === 'manual'
                        ? 'Revisar quando eu pedir'
                        : 'Revisão durante a escrita (900 ms)'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {startMode === 'rascunho_unico'
                        ? 'Verificação externa indisponível (só rascunho)'
                        : `${sources.filter((s) => s.includedInScope).length} fontes ativas`}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setEditorMode((m) => (m === 'revisao' ? 'edicao' : 'revisao'))}
                    className="rounded-lg border border-stone-300 bg-white px-3 py-1.5 text-xs font-medium text-stone-800 hover:bg-stone-50 whitespace-nowrap"
                  >
                    {editorMode === 'revisao' ? 'Editar texto' : 'Ver marcações'}
                  </button>
                  <button
                    type="button"
                    onClick={handleSendToComprehensibility}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Layers className="h-3.5 w-3.5 text-blue-700" />
                    Mapa de compreensão
                  </button>
                </div>
              </div>

              {/* Notice if review belongs to an older version (P04) */}
              {versionMismatchReview && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-stone-200 bg-stone-50 px-4 py-2.5 text-xs text-stone-700">
                  <span>
                    Os achados anteriores permanecem ancorados na versão de origem para não deslocar evidências.
                  </span>
                  <button
                    type="button"
                    onClick={() => setStartMode('duas_versoes')}
                    className="inline-flex items-center gap-1 font-medium text-blue-700 hover:underline"
                  >
                    <GitBranch className="h-3.5 w-3.5" />
                    Comparar com a versão atual
                  </button>
                </div>
              )}

              {/* Writing / Annotated surface */}
              <div className="mt-5 rounded-xl border border-stone-200 bg-white p-6 sm:p-8">
                {editorMode === 'edicao' ? (
                  <div>
                    <label htmlFor="prumo-draft-editor" className="sr-only">
                      Texto do rascunho
                    </label>
                    <textarea
                      id="prumo-draft-editor"
                      ref={editorRef}
                      rows={12}
                      value={draftText}
                      onChange={(e) => setDraftText(e.target.value)}
                      placeholder="Escreva ou cole aqui o texto que deseja conferir com suas fontes…"
                      className="w-full resize-y border-0 bg-transparent font-editorial text-[17px] leading-[1.8] text-stone-900 placeholder:text-stone-400 focus:outline-none"
                    />
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4">
                      <span className="text-xs text-stone-500">
                        {isDirty
                          ? 'Alterações não salvas em versão'
                          : `Igual à versão ${activeDraftVersion?.label ?? 'R1'}`}
                      </span>
                      <div className="flex items-center gap-2">
                        {isDirty && (
                          <button
                            type="button"
                            onClick={() => setDraftText(activeDraftVersion?.content ?? '')}
                            className="rounded-lg px-3 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100"
                          >
                            Descartar edição
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!isDirty || savingVersion}
                          onClick={handleSaveVersionClick}
                          className="rounded-lg bg-stone-900 px-4 py-1.5 text-xs font-medium text-white hover:bg-stone-800 disabled:opacity-40"
                        >
                          {savingVersion ? 'Salvando…' : 'Salvar nova versão'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div>
                    {annotatedSegments.length === 0 ? (
                      <div className="py-10 text-center">
                        <p className="font-editorial text-base text-stone-500">
                          Este rascunho ainda está vazio.
                        </p>
                        <button
                          type="button"
                          onClick={() => setEditorMode('edicao')}
                          className="mt-3 rounded-lg bg-stone-900 px-4 py-2 text-xs font-medium text-white"
                        >
                          Começar a escrever
                        </button>
                      </div>
                    ) : (
                      <div className="whitespace-pre-wrap font-editorial text-[17px] leading-[1.85] text-stone-900">
                        {annotatedSegments.map((seg) =>
                          seg.type === 'text' ? (
                            <span key={seg.key}>{seg.text}</span>
                          ) : (
                            <button
                              key={seg.key}
                              type="button"
                              data-active={activeFindingId === seg.finding.id ? 'true' : 'false'}
                              aria-label={`${seg.text} — ${seg.finding.category}: pressione Enter para abrir evidência`}
                              onClick={() => setActiveFindingId(seg.finding.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  setActiveFindingId(seg.finding.id);
                                  const firstEv = seg.finding.evidences[0];
                                  if (firstEv && !firstEv.sourceDeleted) {
                                    setInspectedSourceId(firstEv.documentId);
                                    setHighlightedSourceTurn({
                                      docId: firstEv.documentId,
                                      turnId: firstEv.turnId,
                                    });
                                    setSidebarOpen(true);
                                  }
                                }
                              }}
                              className={`inline text-left font-editorial text-[17px] leading-[1.85] text-stone-900 ${getMarkClass(
                                seg.finding,
                              )}`}
                            >
                              {seg.text}
                            </button>
                          ),
                        )}
                      </div>
                    )}

                    {/* Quiet legend + manual claim splitting tool (Section 03) */}
                    <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-4 text-xs text-stone-500">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="prumo-mark-certeza">Certeza / ato de fala</span>
                        <span className="prumo-mark-conflito">Conflito / autoria</span>
                        <span className="prumo-mark-omissao">Omissão / parcial</span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setSplitModeUnitId((cur) => (cur ? null : draftUnits[0]?.id ?? null))
                        }
                        className="inline-flex items-center gap-1 text-xs font-medium text-stone-600 hover:text-stone-900"
                      >
                        <Scissors className="h-3.5 w-3.5" />
                        Separar alegações
                      </button>
                    </div>

                    {splitModeUnitId && draftUnits.length > 0 && (
                      <div className="mt-4 rounded-lg border border-stone-200 bg-stone-50 p-4">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-stone-800">
                            Separar frase em duas alegações independentes
                          </span>
                          <button
                            type="button"
                            onClick={() => setSplitModeUnitId(null)}
                            className="text-xs text-stone-500 hover:text-stone-900"
                          >
                            Concluir
                          </button>
                        </div>
                        <p className="mt-1 text-xs text-stone-600">
                          Clique em uma palavra de corte para tratar atribuição e julgamento em separado.
                        </p>
                        <div className="mt-2.5 space-y-2">
                          {draftUnits.map((u) => {
                            const words = u.text.split(' ');
                            return (
                              <div key={u.id} className="rounded bg-white p-2.5 text-xs leading-relaxed">
                                <span className="mr-2 font-mono text-[11px] text-stone-400">
                                  {u.id}
                                </span>
                                {words.map((w, wi) => (
                                  <button
                                    key={wi}
                                    type="button"
                                    onClick={() => {
                                      if (!activeDraft || !activeDraftVersion || wi === 0) return;
                                      const left = words.slice(0, wi).join(' ');
                                      const right = words.slice(wi).join(' ');
                                      const lLoc = locateExactSpan(activeDraftVersion.content, left, u.start);
                                      const rLoc = locateExactSpan(activeDraftVersion.content, right, u.start + left.length);
                                      if (lLoc && rLoc) {
                                        setCustomSplitSpans([
                                          {
                                            documentId: activeDraft.id,
                                            versionId: activeDraftVersion.id,
                                            start: lLoc.start,
                                            end: lLoc.end,
                                            quote: left,
                                          },
                                          {
                                            documentId: activeDraft.id,
                                            versionId: activeDraftVersion.id,
                                            start: rLoc.start,
                                            end: rLoc.end,
                                            quote: right,
                                          },
                                        ]);
                                      }
                                    }}
                                    className="mr-1 inline-block rounded px-0.5 hover:bg-blue-100 hover:text-blue-900"
                                  >
                                    {w}
                                  </button>
                                ))}
                              </div>
                            );
                          })}
                        </div>
                        {customSplitSpans.length === 2 && (
                          <div className="mt-3 grid gap-2 sm:grid-cols-2">
                            {customSplitSpans.map((sp, i) => (
                              <div
                                key={i}
                                className="flex items-center justify-between rounded border border-blue-200 bg-blue-50/40 px-3 py-2 text-xs"
                              >
                                <span className="truncate font-medium text-stone-900">
                                  Parte {i + 1}: “{sp.quote}”
                                </span>
                                <button
                                  type="button"
                                  disabled={reviewBusy}
                                  onClick={async () => {
                                    if (!activeDraft || !activeDraftVersion) return;
                                    if (!notebook.preferences.externalAiEnabled) {
                                      setShowConsentPanel(true);
                                      return;
                                    }
                                    setReviewBusy(true);
                                    try {
                                      await onRunReview({
                                        draftDocumentId: activeDraft.id,
                                        draftVersionId: activeDraftVersion.id,
                                        mode: startMode,
                                        selectedClaimText: sp.quote,
                                      });
                                    } finally {
                                      setReviewBusy(false);
                                    }
                                  }}
                                  className="ml-2 inline-flex shrink-0 items-center gap-0.5 text-blue-700 hover:underline disabled:opacity-40"
                                >
                                  Revisar <ArrowRight className="h-3 w-3" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </article>
          )}
        </div>
      </main>

      {/* Right Evidence Drawer (Desktop) / Bottom Sheet (Mobile) */}
      <EvidenceDrawer
        findings={verifiedFindings}
        activeFindingId={activeFindingId}
        sources={sources}
        onSelectFinding={(id) => setActiveFindingId(id)}
        onClose={() => {
          setActiveFindingId(null);
          editorRef.current?.focus();
        }}
        onDecideFinding={onDecideFinding}
        onApplySuggestedRewrite={handleApplyFindingRewrite}
        onExpandSearch={() => handleTriggerReview(true)}
        onOpenComprehensibility={handleSendToComprehensibility}
        onJumpToSource={(documentId, turnId) => {
          setSidebarOpen(true);
          setInspectedSourceId(documentId);
          setHighlightedSourceTurn({ docId: documentId, turnId });
        }}
      />

      {/* Modals */}
      {showImportModal && (
        <SourceImportModal
          onClose={() => setShowImportModal(false)}
          onSaveSource={onCreateSource}
        />
      )}

      {/* Delete source confirmation informing preserved quotes (Section 13) */}
      {pendingDeleteSource && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-source-title"
        >
          <div className="w-full max-w-md rounded-xl border border-stone-200 bg-white p-6 shadow-xl">
            <h2 id="delete-source-title" className="font-editorial text-lg font-semibold text-stone-900">
              Excluir fonte “{pendingDeleteSource.title}”?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-stone-600">
              Referências vinculadas a esta fonte passarão a exibir “Fonte excluída”. Trechos que
              você já escreveu ou copiou manualmente nos seus rascunhos permanecerão preservados.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDeleteSource(null)}
                className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const id = pendingDeleteSource.id;
                  setPendingDeleteSource(null);
                  if (inspectedSourceId === id) setInspectedSourceId(null);
                  await onDeleteDocument(id);
                }}
                className="rounded-lg bg-rose-700 px-4 py-2 text-sm font-medium text-white hover:bg-rose-800"
              >
                Confirmar exclusão
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
