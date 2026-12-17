import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileDown,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserPlus,
} from 'lucide-react';
import type {
  ComprehensibilityDimensionKey,
  ComprehensibilityRun,
  ComprehensibilitySegment,
  DocumentRecord,
  Notebook,
} from '../../types/prumoTrama';
import {
  COMPREHENSIBILITY_DIMENSIONS,
  computeSegmentHeat,
  evaluateExpertiseEffect,
  getSegmentScoreForDimension,
} from '../../domain/studioEngines';

export interface ComprehensibilityPrefill {
  title: string;
  content: string;
  sourceDocumentId?: string | null;
  sourceVersionId?: string | null;
}

interface ComprehensibilityWorkspaceProps {
  notebook: Notebook;
  runs: ComprehensibilityRun[];
  activeDraft: DocumentRecord | null;
  prefill: ComprehensibilityPrefill | null;
  onClearPrefill: () => void;
  geminiConfigured: boolean;
  decisionModel: string;
  onUpdatePreferences: (prefs: Partial<Notebook['preferences']>) => Promise<void>;
  onAnalyzeText: (payload: {
    title: string;
    content: string;
    sourceDocumentId?: string | null;
    sourceVersionId?: string | null;
    customProfile?: { label: string; description: string };
  }) => Promise<ComprehensibilityRun>;
  onAddProfile: (runId: string, payload: { label: string; description: string }) => Promise<void>;
  onValidateSegment: (
    runId: string,
    segmentId: string,
    payload: { verdict: 'concordo' | 'discordo' | 'parcial'; note?: string },
  ) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
}

function getHeatSurfaceClass(
  tone: 'produtivo' | 'neutro' | 'atencao' | 'sobrecarga',
  selected: boolean,
): string {
  const ring = selected ? 'ring-2 ring-blue-700 ring-offset-1' : '';
  if (tone === 'sobrecarga') {
    return `bg-rose-100/85 text-slate-950 border-b-2 border-rose-600 hover:bg-rose-200/80 ${ring}`;
  }
  if (tone === 'atencao') {
    return `bg-amber-100/80 text-slate-950 border-b-2 border-dashed border-amber-600 hover:bg-amber-200/75 ${ring}`;
  }
  if (tone === 'produtivo') {
    return `bg-emerald-50/90 text-slate-900 border-b-2 border-emerald-600 hover:bg-emerald-100/80 ${ring}`;
  }
  return `bg-slate-100/75 text-slate-900 border-b border-slate-300 hover:bg-slate-200/70 ${ring}`;
}

export function ComprehensibilityWorkspace({
  notebook,
  runs,
  activeDraft,
  prefill,
  onClearPrefill,
  geminiConfigured,
  decisionModel,
  onUpdatePreferences,
  onAnalyzeText,
  onAddProfile,
  onValidateSegment,
  onDeleteRun,
}: ComprehensibilityWorkspaceProps) {
  const [sidebarOpen, setSidebarOpen] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true),
  );
  const [activeRunId, setActiveRunId] = useState<string | null>(runs[0]?.id ?? null);
  const [showNewForm, setShowNewForm] = useState(false);

  // New analysis form state
  const [formTitle, setFormTitle] = useState('');
  const [formContent, setFormContent] = useState('');
  const [formSourceDocId, setFormSourceDocId] = useState<string | null>(null);
  const [formSourceVerId, setFormSourceVerId] = useState<string | null>(null);
  const [includeCustomOnCreate, setIncludeCustomOnCreate] = useState(false);
  const [customCreateLabel, setCustomCreateLabel] = useState('');
  const [customCreateDesc, setCustomCreateDesc] = useState('');
  const [analyzing, setAnalyzing] = useState(false);

  // Heatmap view controls
  const [selectedDimension, setSelectedDimension] = useState<
    ComprehensibilityDimensionKey | 'geral'
  >('geral');
  const [activeProfileId, setActiveProfileId] = useState<string>('iniciante');
  const [compareMode, setCompareMode] = useState(false);
  const [compareProfileId, setCompareProfileId] = useState<string>('especialista');
  const [selectedSegmentId, setSelectedSegmentId] = useState<string | null>(null);

  // Add custom profile to existing run
  const [showAddProfileForm, setShowAddProfileForm] = useState(false);
  const [newProfileLabel, setNewProfileLabel] = useState('');
  const [newProfileDesc, setNewProfileDesc] = useState('');
  const [addingProfile, setAddingProfile] = useState(false);

  // Human segment validation form
  const [validationNote, setValidationNote] = useState('');
  const [savingValidation, setSavingValidation] = useState(false);

  // Status banner
  const [statusMsg, setStatusMsg] = useState<{
    kind: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  // Keep activeRunId valid when runs change
  useEffect(() => {
    if (!activeRunId || !runs.some((r) => r.id === activeRunId)) {
      setActiveRunId(runs[0]?.id ?? null);
    }
  }, [runs, activeRunId]);

  // Apply prefill arriving from Prumo
  useEffect(() => {
    if (prefill) {
      setFormTitle(prefill.title);
      setFormContent(prefill.content);
      setFormSourceDocId(prefill.sourceDocumentId ?? null);
      setFormSourceVerId(prefill.sourceVersionId ?? null);
      setShowNewForm(true);
      onClearPrefill();
    }
  }, [prefill, onClearPrefill]);

  const activeRun = useMemo(
    () => runs.find((r) => r.id === activeRunId) ?? runs[0] ?? null,
    [runs, activeRunId],
  );

  // Keep selected segment and profile valid for activeRun
  useEffect(() => {
    if (!activeRun) {
      setSelectedSegmentId(null);
      return;
    }
    if (!activeRun.profiles.some((p) => p.id === activeProfileId)) {
      setActiveProfileId(activeRun.profiles[0]?.id ?? 'iniciante');
    }
    if (!activeRun.profiles.some((p) => p.id === compareProfileId)) {
      setCompareProfileId(
        activeRun.profiles.find((p) => p.id === 'especialista')?.id ??
          activeRun.profiles[activeRun.profiles.length - 1]?.id ??
          'especialista',
      );
    }
    if (!activeRun.segments.some((s) => s.id === selectedSegmentId)) {
      setSelectedSegmentId(activeRun.segments[0]?.id ?? null);
    }
  }, [activeRun?.id]);

  const selectedSegment: ComprehensibilitySegment | null = useMemo(() => {
    if (!activeRun) return null;
    return (
      activeRun.segments.find((s) => s.id === selectedSegmentId) ?? activeRun.segments[0] ?? null
    );
  }, [activeRun, selectedSegmentId]);

  useEffect(() => {
    setValidationNote(selectedSegment?.humanValidation?.note ?? '');
  }, [selectedSegment?.id, selectedSegment?.humanValidation?.note]);

  // Group segments by paragraphIndex so the heatmap reads like a real document
  const paragraphs = useMemo(() => {
    if (!activeRun) return [];
    const map = new Map<number, ComprehensibilitySegment[]>();
    for (const seg of activeRun.segments) {
      const list = map.get(seg.paragraphIndex) ?? [];
      list.push(seg);
      map.set(seg.paragraphIndex, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([pIdx, segs]) => ({ paragraphIndex: pIdx, segments: segs }));
  }, [activeRun]);

  const handleImportPrumoDraft = () => {
    if (!activeDraft) return;
    const activeVer =
      activeDraft.versions.find((v) => v.id === activeDraft.activeVersionId) ??
      activeDraft.versions[activeDraft.versions.length - 1];
    if (!activeVer?.content.trim()) {
      setStatusMsg({
        kind: 'warning',
        text: 'O rascunho ativo no Prumo está vazio.',
      });
      return;
    }
    setFormTitle(`${activeDraft.title} (${activeVer.label})`);
    setFormContent(activeVer.content);
    setFormSourceDocId(activeDraft.id);
    setFormSourceVerId(activeVer.id);
    setStatusMsg({
      kind: 'info',
      text: `Texto importado da versão ${activeVer.label} do Prumo.`,
    });
  };

  const handleSubmitAnalysis = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    if (!formContent.trim()) {
      setStatusMsg({ kind: 'error', text: 'Cole ou importe um texto antes de gerar o mapa.' });
      return;
    }
    if (!notebook.preferences.externalAiEnabled) {
      setStatusMsg({
        kind: 'warning',
        text: 'Ative a análise externa do caderno abaixo para enviar o texto ao Gemini Decisions.',
      });
      return;
    }
    setAnalyzing(true);
    try {
      const created = await onAnalyzeText({
        title: formTitle.trim() || 'Análise de compreensibilidade',
        content: formContent.trim(),
        sourceDocumentId: formSourceDocId,
        sourceVersionId: formSourceVerId,
        customProfile:
          includeCustomOnCreate && customCreateLabel.trim() && customCreateDesc.trim()
            ? { label: customCreateLabel.trim(), description: customCreateDesc.trim() }
            : undefined,
      });
      setActiveRunId(created.id);
      setSelectedSegmentId(created.segments[0]?.id ?? null);
      setShowNewForm(false);
      setFormTitle('');
      setFormContent('');
      setFormSourceDocId(null);
      setFormSourceVerId(null);
      setStatusMsg({
        kind: 'info',
        text: `Mapa gerado com ${created.segments.length} trechos e ${created.profiles.length} perfis de leitor.`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Falha ao analisar compreensibilidade.',
      });
    } finally {
      setAnalyzing(false);
    }
  };

  const handleAddCustomProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRun) return;
    setStatusMsg(null);
    if (!newProfileLabel.trim() || !newProfileDesc.trim()) {
      setStatusMsg({
        kind: 'error',
        text: 'Informe o nome e a descrição do perfil de leitor personalizado.',
      });
      return;
    }
    setAddingProfile(true);
    try {
      await onAddProfile(activeRun.id, {
        label: newProfileLabel.trim(),
        description: newProfileDesc.trim(),
      });
      setNewProfileLabel('');
      setNewProfileDesc('');
      setShowAddProfileForm(false);
      setStatusMsg({
        kind: 'info',
        text: 'Novo perfil de leitor adicionado e calculado nas 3 dimensões sensíveis a conhecimento prévio.',
      });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível adicionar o perfil.',
      });
    } finally {
      setAddingProfile(false);
    }
  };

  const handleSaveValidation = async (verdict: 'concordo' | 'discordo' | 'parcial') => {
    if (!activeRun || !selectedSegment) return;
    setSavingValidation(true);
    setStatusMsg(null);
    try {
      await onValidateSegment(activeRun.id, selectedSegment.id, {
        verdict,
        note: validationNote.trim() || undefined,
      });
      setStatusMsg({
        kind: 'info',
        text: `Validação humana registrada para ${selectedSegment.id} (${verdict}).`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Erro ao salvar validação.',
      });
    } finally {
      setSavingValidation(false);
    }
  };

  const activeProfile = activeRun?.profiles.find((p) => p.id === activeProfileId) ?? null;
  const compareProfile = activeRun?.profiles.find((p) => p.id === compareProfileId) ?? null;

  const validatedCount = activeRun
    ? activeRun.segments.filter((s) => Boolean(s.humanValidation)).length
    : 0;

  return (
    <div className="flex min-h-[calc(100vh-57px)] flex-col lg:h-[calc(100vh-57px)] lg:flex-row lg:overflow-hidden">
      {/* Left collapsible rail: saved runs */}
      <aside
        aria-label="Análises de compreensibilidade"
        className={`border-b border-slate-200/80 bg-white/60 backdrop-blur-md transition-all lg:overflow-y-auto lg:border-r lg:border-b-0 ${
          sidebarOpen ? 'w-full lg:w-[272px] lg:shrink-0' : 'w-full lg:w-12 lg:shrink-0'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200/80 px-3.5 py-3">
          {sidebarOpen && (
            <span className="text-xs font-semibold text-slate-700">
              Textos analisados ({runs.length})
            </span>
          )}
          <div className="flex items-center gap-1">
            {sidebarOpen && (
              <button
                type="button"
                onClick={() => setShowNewForm((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-slate-200/70 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Nova análise
              </button>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? 'Recolher lista de análises' : 'Expandir lista de análises'}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            >
              {sidebarOpen ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {sidebarOpen && (
          <div className="space-y-3 p-3.5">
            {runs.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-white/70 p-4 text-center">
                <p className="text-xs text-slate-600">Nenhum mapa gerado neste caderno ainda.</p>
                <button
                  type="button"
                  onClick={() => setShowNewForm(true)}
                  className="mt-2 text-xs font-medium text-blue-700 hover:underline"
                >
                  Colar ou importar texto
                </button>
              </div>
            ) : (
              <ul className="space-y-2">
                {runs.map((run) => {
                  const isCurrent = run.id === activeRun?.id && !showNewForm;
                  const valCount = run.segments.filter((s) => s.humanValidation).length;
                  return (
                    <li
                      key={run.id}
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
                            setActiveRunId(run.id);
                            setShowNewForm(false);
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-xs font-semibold leading-snug text-slate-900">
                            {run.title}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                            {run.segments.length} trechos · {run.profiles.length} perfis
                            {valCount > 0 ? ` · ${valCount} valid.` : ''}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteRun(run.id)}
                          aria-label={`Excluir análise ${run.title}`}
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

            {/* Quick external AI toggle for this notebook */}
            <div className="border-t border-slate-200/80 pt-3">
              <label className="flex items-start gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={notebook.preferences.externalAiEnabled}
                  onChange={(e) => onUpdatePreferences({ externalAiEnabled: e.target.checked })}
                  className="mt-0.5 rounded border-slate-300 text-blue-700"
                />
                <span>
                  Análise externa ({decisionModel}){' '}
                  <span className="text-slate-500">
                    · {geminiConfigured ? 'chave ativa' : 'sem chave no servidor'}
                  </span>
                </span>
              </label>
            </div>
          </div>
        )}
      </aside>

      {/* Main editorial heatmap canvas */}
      <main className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 lg:px-10">
        <div className="mx-auto max-w-[74ch]">
          {/* Header row */}
          <div className="flex flex-col gap-3 border-b border-slate-200/90 pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 flex-1">
              <h1 className="font-editorial text-2xl font-semibold tracking-tight text-slate-900">
                {showNewForm
                  ? 'Nova análise de compreensibilidade'
                  : activeRun?.title ?? 'Mapa de compreensibilidade textual'}
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                {showNewForm
                  ? 'Avalie 8 dimensões cognitivas e compare como diferentes níveis de conhecimento prévio lêem o mesmo trecho.'
                  : activeRun
                    ? `${activeRun.segments.length} trechos avaliados · ${activeRun.profiles.length} perfis de conhecimento · ${validatedCount} validações humanas`
                    : 'Cole qualquer texto para gerar o mapa de calor em 8 dimensões.'}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-2 sm:pt-0.5">
              {!showNewForm && (
                <button
                  type="button"
                  onClick={() => setShowNewForm(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Analisar novo texto
                </button>
              )}
              {showNewForm && activeRun && (
                <button
                  type="button"
                  onClick={() => setShowNewForm(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Voltar ao mapa
                </button>
              )}
            </div>
          </div>

          {statusMsg && (
            <div
              role="status"
              className={`mt-4 flex items-center justify-between rounded-lg border px-4 py-2.5 text-xs ${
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

          {showNewForm || !activeRun ? (
            <form
              onSubmit={handleSubmitAnalysis}
              className="glass-panel mt-5 space-y-4 rounded-xl p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">Texto para diagnóstico</span>
                {activeDraft && (
                  <button
                    type="button"
                    onClick={handleImportPrumoDraft}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-1.5 text-xs font-medium text-blue-800 hover:bg-blue-100/70 whitespace-nowrap"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    Importar rascunho ativo do Prumo
                  </button>
                )}
              </div>

              <div>
                <label htmlFor="comp-title-input" className="block text-xs font-medium text-slate-700">
                  Título da análise
                </label>
                <input
                  id="comp-title-input"
                  type="text"
                  value={formTitle}
                  onChange={(e) => setFormTitle(e.target.value)}
                  placeholder="Ex.: Seção 2 — Mecanismo de atenuação seletiva"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                />
              </div>

              <div>
                <label htmlFor="comp-content-textarea" className="block text-xs font-medium text-slate-700">
                  Redação (parágrafos separados por linha em branco)
                </label>
                <textarea
                  id="comp-content-textarea"
                  rows={10}
                  value={formContent}
                  onChange={(e) => setFormContent(e.target.value)}
                  placeholder="Cole aqui o texto para gerar o mapa de calor em 8 dimensões (carga inferencial, continuidade semântica, antecipação conceitual, ambiguidade referencial…)."
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-editorial text-base leading-relaxed text-slate-900 placeholder:text-slate-400"
                />
              </div>

              {/* Optional custom reader profile during initial run */}
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-800">
                  <input
                    type="checkbox"
                    checked={includeCustomOnCreate}
                    onChange={(e) => setIncludeCustomOnCreate(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700"
                  />
                  Incluir também um 4º perfil personalizado (além de Iniciante, Intermediário e Especialista)
                </label>
                {includeCustomOnCreate && (
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={customCreateLabel}
                      onChange={(e) => setCustomCreateLabel(e.target.value)}
                      placeholder="Nome (ex.: Jurista sem base em estatística)"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      value={customCreateDesc}
                      onChange={(e) => setCustomCreateDesc(e.target.value)}
                      placeholder="Conhecimento prévio esperado deste leitor"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                )}
              </div>

              {!notebook.preferences.externalAiEnabled && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-950">
                  <span className="inline-flex items-center gap-1.5">
                    <ShieldCheck className="h-4 w-4 text-amber-700" />
                    A análise externa está desativada neste caderno.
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

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="submit"
                  disabled={analyzing || !formContent.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {analyzing ? 'Avaliando 8 dimensões…' : 'Gerar mapa de compreensibilidade'}
                </button>
              </div>
            </form>
          ) : (
            <div className="mt-5 space-y-5">
              {/* Profile switcher & compare mode bar */}
              <div className="glass-panel-subtle flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-600">Perfil do leitor:</span>
                  <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1">
                    {activeRun.profiles.map((prof) => (
                      <button
                        key={prof.id}
                        type="button"
                        onClick={() => {
                          setActiveProfileId(prof.id);
                          if (compareProfileId === prof.id) {
                            const fallback = activeRun.profiles.find((p) => p.id !== prof.id);
                            if (fallback) setCompareProfileId(fallback.id);
                          }
                        }}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                          activeProfileId === prof.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {prof.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowAddProfileForm((v) => !v)}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 whitespace-nowrap"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Perfil personalizado
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setCompareMode((prev) => {
                        const next = !prev;
                        if (next && compareProfileId === activeProfileId) {
                          const fallback = activeRun.profiles.find((p) => p.id !== activeProfileId);
                          if (fallback) setCompareProfileId(fallback.id);
                        }
                        return next;
                      });
                    }}
                    aria-pressed={compareMode}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                      compareMode
                        ? 'border-blue-600 bg-blue-50 text-blue-800'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Columns2 className="h-3.5 w-3.5" />
                    Comparar perfis
                  </button>

                  {compareMode && (
                    <select
                      aria-label="Segundo perfil para comparação"
                      value={compareProfileId}
                      onChange={(e) => setCompareProfileId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800"
                    >
                      {activeRun.profiles
                        .filter((p) => p.id !== activeProfileId)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            vs. {p.label}
                          </option>
                        ))}
                    </select>
                  )}
                </div>
              </div>

              {/* Inline Add Custom Profile form */}
              {showAddProfileForm && (
                <form
                  onSubmit={handleAddCustomProfile}
                  className="glass-panel rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900">
                      Adicionar perfil de conhecimento prévio a esta análise
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowAddProfileForm(false)}
                      className="text-xs text-slate-500 hover:text-slate-900"
                    >
                      Cancelar
                    </button>
                  </div>
                  <p className="text-xs text-slate-600">
                    Calcula apenas as 3 dimensões sensíveis ao leitor (carga inferencial, densidade informacional e conhecimento pressuposto), preservando as 5 dimensões estruturais.
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      required
                      value={newProfileLabel}
                      onChange={(e) => setNewProfileLabel(e.target.value)}
                      placeholder="Ex.: Estudante de graduação"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                    <input
                      type="text"
                      required
                      value={newProfileDesc}
                      onChange={(e) => setNewProfileDesc(e.target.value)}
                      placeholder="Ex.: Conhece estatística básica, mas não modelos cognitivos"
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={addingProfile}
                      className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {addingProfile ? 'Avaliando perfil…' : 'Avaliar novo perfil'}
                    </button>
                  </div>
                </form>
              )}

              {/* 8-dimension filter bar */}
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Dimensões de compreensibilidade">
                <button
                  type="button"
                  role="tab"
                  aria-selected={selectedDimension === 'geral'}
                  onClick={() => setSelectedDimension('geral')}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    selectedDimension === 'geral'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-white/80 text-slate-700 hover:bg-white'
                  }`}
                >
                  Visão geral (8 dim.)
                </button>
                {COMPREHENSIBILITY_DIMENSIONS.map((dim) => (
                  <button
                    key={dim.key}
                    type="button"
                    role="tab"
                    aria-selected={selectedDimension === dim.key}
                    onClick={() => setSelectedDimension(dim.key)}
                    title={dim.questionSummary}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                      selectedDimension === dim.key
                        ? 'border-blue-700 bg-blue-700 text-white'
                        : 'border-slate-200 bg-white/80 text-slate-700 hover:bg-white'
                    }`}
                  >
                    {dim.shortLabel}
                    {dim.profileSensitive ? ' *' : ''}
                  </button>
                ))}
              </div>

              {/* Interactive Heatmap Document Surface */}
              <article className="glass-panel rounded-xl p-6 sm:p-8">
                {activeProfile && (
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-3 text-xs text-slate-600">
                    <span>
                      Lendo como <strong className="text-slate-900">{activeProfile.label}</strong>
                      {compareMode && compareProfile
                        ? ` comparado a ${compareProfile.label}`
                        : ''}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      * Dimensões ajustadas ao conhecimento prévio do leitor
                    </span>
                  </div>
                )}

                <div className="space-y-5 font-editorial text-[17px] leading-[1.9] text-slate-900">
                  {paragraphs.map((para) => (
                    <p key={para.paragraphIndex} className="space-x-1">
                      {para.segments.map((seg) => {
                        const heat = computeSegmentHeat(seg, activeProfileId, selectedDimension);
                        const compHeat = compareMode
                          ? computeSegmentHeat(seg, compareProfileId, selectedDimension)
                          : null;
                        const isSelected = selectedSegment?.id === seg.id;
                        return (
                          <button
                            key={seg.id}
                            type="button"
                            onClick={() => setSelectedSegmentId(seg.id)}
                            className={`mr-1 inline rounded px-1 py-0.5 text-left transition-colors ${getHeatSurfaceClass(
                              heat.tone,
                              isSelected,
                            )}`}
                          >
                            <span>{seg.text}</span>
                            <span className="ml-1.5 inline-flex items-center gap-1 align-baseline font-mono text-[11px] font-medium text-slate-600 tabular-nums">
                              [{heat.scoreLabel}
                              {compHeat ? ` vs ${compHeat.scoreLabel}` : ''}]
                              {seg.humanValidation && (
                                <Check
                                  className="inline h-3 w-3 text-emerald-700"
                                  aria-label="Trecho validado"
                                />
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </p>
                  ))}
                </div>

                {/* Quiet accessible legend */}
                <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-slate-200/80 pt-4 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-4 rounded-xs border-b-2 border-emerald-600 bg-emerald-50" />
                    Fluido / elaboração produtiva
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-4 rounded-xs border-b border-slate-300 bg-slate-100" />
                    Equilibrado
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-4 rounded-xs border-b-2 border-dashed border-amber-600 bg-amber-100" />
                    Atenção / ponte útil
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="inline-block h-2.5 w-4 rounded-xs border-b-2 border-rose-600 bg-rose-100" />
                    Atrito alto / sobrecarga
                  </span>
                </div>
              </article>
            </div>
          )}
        </div>
      </main>

      {/* Right Segment Inspector & Human Validation */}
      <aside
        aria-label="Inspetor de trecho"
        className="w-full border-t border-slate-200/90 bg-white/85 backdrop-blur-md lg:h-full lg:w-[388px] lg:shrink-0 lg:overflow-y-auto lg:border-t-0 lg:border-l"
      >
        {!activeRun || !selectedSegment ? (
          <div className="p-6">
            <h2 className="font-editorial text-base font-semibold text-slate-900">
              Inspetor de trecho
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-slate-600">
              Clique em qualquer frase do mapa de calor para inspecionar as 8 dimensões calibradas,
              comparar perfis de conhecimento prévio e registrar sua validação humana.
            </p>
          </div>
        ) : (
          <div className="space-y-5 p-5">
            <div className="border-b border-slate-200 pb-4">
              <div className="flex items-center justify-between text-xs text-slate-500 tabular-nums">
                <span className="font-mono font-semibold text-slate-800">
                  {selectedSegment.id} · Parágrafo {selectedSegment.paragraphIndex + 1}
                </span>
                <span>
                  UTF-16 [{selectedSegment.start}, {selectedSegment.end})
                </span>
              </div>
              <p className="mt-2 font-editorial text-sm leading-relaxed text-slate-900">
                “{selectedSegment.text}”
              </p>

              {/* Expertise reversal interpretation box */}
              {(() => {
                const focusDim: ComprehensibilityDimensionKey =
                  selectedDimension === 'geral' ? 'carga_inferencial' : selectedDimension;
                const entry = getSegmentScoreForDimension(
                  selectedSegment,
                  focusDim,
                  activeProfileId,
                );
                const eff = evaluateExpertiseEffect(focusDim, entry?.score ?? 0, activeProfileId);
                return (
                  <div
                    className={`mt-3 rounded-lg border p-3 text-xs ${
                      eff.tone === 'produtivo'
                        ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                        : eff.tone === 'sobrecarga'
                          ? 'border-rose-200 bg-rose-50/70 text-rose-950'
                          : eff.tone === 'atencao'
                            ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                            : 'border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="font-semibold">
                      {eff.label} ({activeProfile?.label ?? activeProfileId})
                    </div>
                    <p className="mt-1 leading-relaxed">{eff.rationale}</p>
                  </div>
                );
              })()}
            </div>

            {/* 8 dimensions breakdown */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-slate-700">
                  8 dimensões calibradas (0 a 3)
                </h3>
                {compareMode && compareProfile && (
                  <span className="text-[11px] text-blue-700">
                    Δ vs {compareProfile.label}
                  </span>
                )}
              </div>

              <div className="space-y-2.5">
                {COMPREHENSIBILITY_DIMENSIONS.map((dim) => {
                  const entry = getSegmentScoreForDimension(
                    selectedSegment,
                    dim.key,
                    activeProfileId,
                  );
                  const compEntry = compareMode
                    ? getSegmentScoreForDimension(selectedSegment, dim.key, compareProfileId)
                    : null;
                  const score = entry?.score ?? 0;
                  const pct = Math.min(100, Math.max(0, (score / 3) * 100));
                  const delta =
                    compEntry !== null ? Number((score - compEntry.score).toFixed(1)) : null;

                  const barColor =
                    dim.direction === 'flow'
                      ? score >= 2.0
                        ? 'bg-emerald-600'
                        : score >= 1.2
                          ? 'bg-amber-500'
                          : 'bg-rose-600'
                      : score >= 2.1
                        ? 'bg-rose-600'
                        : score >= 1.25
                          ? 'bg-amber-500'
                          : 'bg-blue-600';

                  return (
                    <div
                      key={dim.key}
                      className={`rounded-lg border p-2.5 transition-colors ${
                        selectedDimension === dim.key
                          ? 'border-blue-500 bg-blue-50/40'
                          : 'border-slate-200/80 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => setSelectedDimension(dim.key)}
                          className="text-left font-medium text-slate-900 hover:text-blue-700"
                        >
                          {dim.label}
                          {dim.profileSensitive ? ' *' : ''}
                        </button>
                        <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums">
                          <span className="font-semibold text-slate-900">{score.toFixed(1)}</span>
                          {delta !== null && dim.profileSensitive && (
                            <span
                              className={`text-[11px] ${
                                delta > 0
                                  ? 'text-rose-700'
                                  : delta < 0
                                    ? 'text-emerald-700'
                                    : 'text-slate-400'
                              }`}
                            >
                              ({delta > 0 ? `+${delta}` : delta})
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                      </div>
                      {entry?.ambiguousBimodal && (
                        <div className="mt-1.5 flex items-center gap-1 text-[11px] text-amber-800">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>
                            Distribuição bimodal — probabilidade dividida entre extremos (
                            {entry.probabilities
                              ? Object.entries(entry.probabilities)
                                  .map(([k, v]) => `n${k}:${Math.round(v * 100)}%`)
                                  .join(' ')
                              : 'ambíguo'}
                            )
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Human validation form (persisted in SQLite) */}
            <div className="border-t border-slate-200 pt-4 space-y-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-800">
                  Validação humana deste trecho
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Registre se o diagnóstico corresponde à sua percepção de leitura para calibrar o estudo.
                </p>
              </div>

              <textarea
                rows={2}
                aria-label="Observação de validação humana"
                value={validationNote}
                onChange={(e) => setValidationNote(e.target.value)}
                placeholder="Nota opcional (ex.: o salto aqui é intencional para especialistas)"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400"
              />

              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    ['concordo', 'Concordo'],
                    ['parcial', 'Parcial'],
                    ['discordo', 'Discordo'],
                  ] as const
                ).map(([verdict, label]) => {
                  const active = selectedSegment.humanValidation?.verdict === verdict;
                  return (
                    <button
                      key={verdict}
                      type="button"
                      disabled={savingValidation}
                      onClick={() => handleSaveValidation(verdict)}
                      className={`rounded-lg border px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                        active
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              {selectedSegment.humanValidation && (
                <p className="text-[11px] text-emerald-800">
                  Salvo no caderno: <strong className="capitalize">{selectedSegment.humanValidation.verdict}</strong>
                  {selectedSegment.humanValidation.note
                    ? ` — “${selectedSegment.humanValidation.note}”`
                    : ''}
                </p>
              )}
            </div>
          </div>
        )}
      </aside>
    </div>
  );
}
