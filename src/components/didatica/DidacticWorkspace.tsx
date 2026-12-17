import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  GitCompareArrows,
  Plus,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import type {
  DidacticAnalysis,
  DidacticMoveType,
  Notebook,
} from '../../types/prumoTrama';
import { DIDACTIC_MOVES } from '../../domain/studioEngines';

interface DidacticWorkspaceProps {
  notebook: Notebook;
  analyses: DidacticAnalysis[];
  geminiConfigured: boolean;
  decisionModel: string;
  onUpdatePreferences: (prefs: Partial<Notebook['preferences']>) => Promise<void>;
  onAnalyzeDidactic: (payload: {
    title: string;
    authorName: string;
    workReference: string;
    content: string;
  }) => Promise<DidacticAnalysis>;
  onDeleteAnalysis: (analysisId: string) => Promise<void>;
}

const MOVE_META_MAP = Object.fromEntries(
  DIDACTIC_MOVES.map((m) => [m.key, m]),
) as Record<DidacticMoveType, (typeof DIDACTIC_MOVES)[number]>;

export function DidacticWorkspace({
  notebook,
  analyses,
  geminiConfigured,
  decisionModel,
  onUpdatePreferences,
  onAnalyzeDidactic,
  onDeleteAnalysis,
}: DidacticWorkspaceProps) {
  const [sidebarOpen, setSidebarOpen] = useState(
    () => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true),
  );
  const [activeId, setActiveId] = useState<string | null>(analyses[0]?.id ?? null);
  const [viewMode, setViewMode] = useState<'analise' | 'comparar' | 'novo'>(
    analyses.length > 0 ? 'analise' : 'novo',
  );
  const [selectedParagraphId, setSelectedParagraphId] = useState<string | null>(null);

  // New model-text form
  const [title, setTitle] = useState('');
  const [authorName, setAuthorName] = useState('');
  const [workReference, setWorkReference] = useState('');
  const [content, setContent] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    kind: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  const paragraphRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  useEffect(() => {
    if (!activeId || !analyses.some((a) => a.id === activeId)) {
      setActiveId(analyses[0]?.id ?? null);
    }
  }, [analyses, activeId]);

  const activeAnalysis = useMemo(
    () => analyses.find((a) => a.id === activeId) ?? analyses[0] ?? null,
    [analyses, activeId],
  );

  useEffect(() => {
    if (activeAnalysis && !activeAnalysis.paragraphs.some((p) => p.id === selectedParagraphId)) {
      setSelectedParagraphId(activeAnalysis.paragraphs[0]?.id ?? null);
    }
  }, [activeAnalysis?.id]);

  const selectedParagraph = useMemo(() => {
    if (!activeAnalysis) return null;
    return (
      activeAnalysis.paragraphs.find((p) => p.id === selectedParagraphId) ??
      activeAnalysis.paragraphs[0] ??
      null
    );
  }, [activeAnalysis, selectedParagraphId]);

  const handleSelectParagraph = (pId: string, scroll = false) => {
    setSelectedParagraphId(pId);
    if (scroll) {
      paragraphRefs.current[pId]?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMsg(null);
    if (!title.trim() || !content.trim()) {
      setStatusMsg({
        kind: 'error',
        text: 'Informe o título e cole o texto-modelo antes de dissecar a didática.',
      });
      return;
    }
    if (!notebook.preferences.externalAiEnabled) {
      setStatusMsg({
        kind: 'warning',
        text: 'Ative a análise externa do caderno abaixo para classificar os movimentos didáticos.',
      });
      return;
    }

    setSubmitting(true);
    try {
      const created = await onAnalyzeDidactic({
        title: title.trim(),
        authorName: authorName.trim() || 'Autor não informado',
        workReference: workReference.trim() || 'Referência avulsa',
        content: content.trim(),
      });
      setActiveId(created.id);
      setSelectedParagraphId(created.paragraphs[0]?.id ?? null);
      setViewMode('analise');
      setTitle('');
      setAuthorName('');
      setWorkReference('');
      setContent('');
      setStatusMsg({
        kind: 'info',
        text: `Estrutura didática mapeada em ${created.paragraphs.length} parágrafos.`,
      });
    } catch (err) {
      setStatusMsg({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Não foi possível concluir a análise didática.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-57px)] flex-col lg:h-[calc(100vh-57px)] lg:flex-row lg:overflow-hidden">
      {/* Left collapsible library rail */}
      <aside
        aria-label="Biblioteca de textos-modelo"
        className={`border-b border-slate-200/80 bg-white/60 backdrop-blur-md transition-all lg:overflow-y-auto lg:border-r lg:border-b-0 ${
          sidebarOpen ? 'w-full lg:w-[272px] lg:shrink-0' : 'w-full lg:w-12 lg:shrink-0'
        }`}
      >
        <div className="flex items-center justify-between border-b border-slate-200/80 px-3.5 py-3">
          {sidebarOpen && (
            <span className="text-xs font-semibold text-slate-700">
              Textos-modelo ({analyses.length})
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
                Novo texto
              </button>
            )}
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              aria-label={sidebarOpen ? 'Recolher biblioteca didática' : 'Expandir biblioteca didática'}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
            >
              {sidebarOpen ? <ChevronLeft className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {sidebarOpen && (
          <div className="space-y-3 p-3.5">
            {analyses.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-white/70 p-4 text-center">
                <p className="text-xs text-slate-600">
                  Adicione capítulos ou artigos exemplares para revelar seus padrões de ensino.
                </p>
                <button
                  type="button"
                  onClick={() => setViewMode('novo')}
                  className="mt-2 text-xs font-medium text-blue-700 hover:underline"
                >
                  Adicionar texto-modelo
                </button>
              </div>
            ) : (
              <ul className="space-y-2">
                {analyses.map((item) => {
                  const isCurrent = item.id === activeAnalysis?.id && viewMode === 'analise';
                  return (
                    <li
                      key={item.id}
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
                            setActiveId(item.id);
                            setViewMode('analise');
                          }}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="text-xs font-semibold leading-snug text-slate-900">
                            {item.title}
                          </div>
                          <div className="mt-0.5 truncate text-[11px] text-slate-600">
                            {item.authorName}
                          </div>
                          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
                            {item.signature.totalParagraphs} parág. · 1º ex.:{' '}
                            {item.signature.firstExampleIndex
                              ? `P${item.signature.firstExampleIndex}`
                              : '—'}{' '}
                            · perm. {item.signature.avgIdeaPersistence.toFixed(1)}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteAnalysis(item.id)}
                          aria-label={`Excluir análise didática ${item.title}`}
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

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto px-5 py-6 sm:px-8 lg:px-10">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* Header & mode switch */}
          <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-slate-200/90 pb-4">
            <div>
              <h1 className="font-editorial text-2xl font-semibold tracking-tight text-slate-900">
                {viewMode === 'novo'
                  ? 'Dissecar novo texto-modelo'
                  : viewMode === 'comparar'
                    ? 'Comparador de assinaturas didáticas'
                    : activeAnalysis?.title ?? 'Engenharia reversa da didática'}
              </h1>
              <p className="mt-1 text-xs text-slate-600">
                {viewMode === 'novo'
                  ? 'Cole capítulos, artigos ou aulas que considera excepcionalmente didáticos para mapear como o autor conduz exemplos, retomadas, exceções e abstrações.'
                  : viewMode === 'comparar'
                    ? `Comparando ${analyses.length} textos-modelo salvos neste caderno.`
                    : activeAnalysis
                      ? `${activeAnalysis.authorName} · ${activeAnalysis.workReference} · ${activeAnalysis.signature.totalParagraphs} parágrafos`
                      : 'Nenhum texto-modelo analisado ainda.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {analyses.length >= 2 && (
                <button
                  type="button"
                  onClick={() => setViewMode((m) => (m === 'comparar' ? 'analise' : 'comparar'))}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    viewMode === 'comparar'
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <GitCompareArrows className="h-3.5 w-3.5" />
                  {viewMode === 'comparar'
                    ? 'Ver análise individual'
                    : `Comparar textos (${analyses.length})`}
                </button>
              )}
              {viewMode !== 'novo' ? (
                <button
                  type="button"
                  onClick={() => setViewMode('novo')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Analisar texto-modelo
                </button>
              ) : (
                activeAnalysis && (
                  <button
                    type="button"
                    onClick={() => setViewMode('analise')}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    Voltar à análise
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

          {/* New Text Form */}
          {viewMode === 'novo' || !activeAnalysis ? (
            <form onSubmit={handleSubmit} className="glass-panel max-w-3xl space-y-4 rounded-xl p-6">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="did-title-input" className="block text-xs font-medium text-slate-700">
                    Título do capítulo ou explicação
                  </label>
                  <input
                    id="did-title-input"
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ex.: O que é entropia sem fórmulas prévias"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label htmlFor="did-author-input" className="block text-xs font-medium text-slate-700">
                    Autor(a)
                  </label>
                  <input
                    id="did-author-input"
                    type="text"
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                    placeholder="Ex.: Richard Feynman, Steven Strogatz…"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
                <div>
                  <label htmlFor="did-work-input" className="block text-xs font-medium text-slate-700">
                    Obra / seção de referência
                  </label>
                  <input
                    id="did-work-input"
                    type="text"
                    value={workReference}
                    onChange={(e) => setWorkReference(e.target.value)}
                    placeholder="Ex.: Cap. 3 — p. 42–48"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="did-content-textarea" className="block text-xs font-medium text-slate-700">
                  Texto integral (separe parágrafos com uma linha em branco)
                </label>
                <textarea
                  id="did-content-textarea"
                  rows={11}
                  required
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Cole aqui os parágrafos do capítulo ou explicação que deseja estudar…"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 font-editorial text-base leading-relaxed text-slate-900 placeholder:text-slate-400"
                />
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

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  {submitting ? 'Mapeando movimentos didáticos…' : 'Dissecar estrutura didática'}
                </button>
              </div>
            </form>
          ) : viewMode === 'comparar' ? (
            /* Multi-text Comparison Table */
            <section className="glass-panel overflow-hidden rounded-xl">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-semibold text-slate-600">
                      <th className="px-4 py-3">Texto-modelo</th>
                      <th className="px-3 py-3 text-right">Parág.</th>
                      <th className="px-3 py-3 text-right">1º exemplo</th>
                      <th className="px-3 py-3 text-right">1ª exceção</th>
                      <th className="px-3 py-3 text-right">Perm. / ideia</th>
                      <th className="px-3 py-3 text-right">Retomada</th>
                      <th className="px-3 py-3 text-right">Ex / Abstr.</th>
                      <th className="px-3 py-3 text-right">Alternâncias</th>
                      <th className="px-4 py-3">Sequência de ritmo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80">
                    {analyses.map((item) => (
                      <tr key={item.id} className="hover:bg-white/70">
                        <td className="px-4 py-3.5">
                          <button
                            type="button"
                            onClick={() => {
                              setActiveId(item.id);
                              setViewMode('analise');
                            }}
                            className="text-left font-semibold text-slate-900 hover:text-blue-700"
                          >
                            {item.title}
                          </button>
                          <div className="text-[11px] text-slate-500">
                            {item.authorName} · {item.workReference}
                          </div>
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {item.signature.totalParagraphs}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {item.signature.firstExampleIndex
                            ? `P${item.signature.firstExampleIndex}`
                            : '—'}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {item.signature.firstExceptionIndex
                            ? `P${item.signature.firstExceptionIndex}`
                            : '—'}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {item.signature.avgIdeaPersistence.toFixed(1)}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {Math.round(item.signature.conceptRetrievalRate * 100)}%
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {item.signature.exampleToAbstractionRatio.toFixed(2)}
                        </td>
                        <td className="px-3 py-3.5 text-right font-mono tabular-nums text-slate-800">
                          {item.signature.abstractionSwitches}
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap gap-1">
                            {item.paragraphs.map((p) => {
                              const m = MOVE_META_MAP[p.move];
                              return (
                                <span
                                  key={p.id}
                                  title={`${p.id}: ${m.label} (abstração ${p.abstractionLevel.toFixed(1)}/3)`}
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${m.bgClass} ${m.textClass} ${m.borderClass}`}
                                >
                                  {m.shortCode}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : (
            /* Single Text Didactic Reverse-Engineering View */
            <>
              {/* Assinatura Didática KPI Strip */}
              <section aria-label="Assinatura didática" className="glass-panel rounded-xl p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-200/80 pb-3">
                  <h2 className="font-editorial text-base font-semibold text-slate-900">
                    Assinatura didática
                  </h2>
                  <span className="text-xs text-slate-500">
                    Abstração média:{' '}
                    <strong className="font-mono text-slate-800 tabular-nums">
                      {activeAnalysis.signature.avgAbstraction.toFixed(2)}/3
                    </strong>
                  </span>
                </div>

                <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  {[
                    {
                      label: 'Permanência / ideia',
                      value: `${activeAnalysis.signature.avgIdeaPersistence.toFixed(1)} parág.`,
                    },
                    {
                      label: '1º exemplo / analogia',
                      value: activeAnalysis.signature.firstExampleIndex
                        ? `Parágrafo ${activeAnalysis.signature.firstExampleIndex}`
                        : 'Ausente',
                    },
                    {
                      label: '1ª exceção / limite',
                      value: activeAnalysis.signature.firstExceptionIndex
                        ? `Parágrafo ${activeAnalysis.signature.firstExceptionIndex}`
                        : 'Ausente',
                    },
                    {
                      label: 'Retomada conceitual',
                      value: `${Math.round(activeAnalysis.signature.conceptRetrievalRate * 100)}%`,
                    },
                    {
                      label: 'Razão ex. / abstração',
                      value: activeAnalysis.signature.exampleToAbstractionRatio.toFixed(2),
                    },
                    {
                      label: 'Alternâncias C↔A',
                      value: String(activeAnalysis.signature.abstractionSwitches),
                    },
                  ].map((kpi) => (
                    <div
                      key={kpi.label}
                      className="rounded-lg border border-slate-200/80 bg-white/80 px-3 py-2.5"
                    >
                      <div className="text-[11px] text-slate-500">{kpi.label}</div>
                      <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                        {kpi.value}
                      </div>
                    </div>
                  ))}
                </div>

                <p className="mt-4 text-xs leading-relaxed text-slate-700">
                  {activeAnalysis.signature.summaryNarrative}
                </p>
              </section>

              {/* Horizontal Rhythm Ribbon + Abstraction Curve */}
              <section
                aria-label="Faixa de ritmo didático e curva de abstração"
                className="glass-panel rounded-xl p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="font-editorial text-base font-semibold text-slate-900">
                      Faixa de ritmo didático e curva de abstração
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Clique em qualquer bloco para inspecionar o parágrafo correspondente e ver a transição entre concreto (0) e abstrato (3).
                    </p>
                  </div>
                </div>

                <div className="mt-4 overflow-x-auto pb-2">
                  <div className="flex min-w-max items-end gap-2">
                    {activeAnalysis.paragraphs.map((p) => {
                      const m = MOVE_META_MAP[p.move];
                      const isSel = selectedParagraph?.id === p.id;
                      const barHeightPx = Math.max(12, Math.round((p.abstractionLevel / 3) * 64));
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectParagraph(p.id, true)}
                          className={`group flex w-20 flex-col items-center rounded-lg border p-2 transition-all ${
                            isSel
                              ? 'border-blue-700 bg-blue-50/70 ring-2 ring-blue-700/30'
                              : 'border-slate-200/90 bg-white/85 hover:border-slate-400 hover:bg-white'
                          }`}
                        >
                          {/* Abstraction column */}
                          <div className="flex h-16 w-full items-end justify-center">
                            <div
                              className={`w-6 rounded-t transition-all ${
                                p.abstractionLevel >= 2.0
                                  ? 'bg-indigo-600'
                                  : p.abstractionLevel >= 1.2
                                    ? 'bg-blue-500'
                                    : 'bg-emerald-500'
                              }`}
                              style={{ height: `${barHeightPx}px` }}
                              title={`Abstração: ${p.abstractionLevel.toFixed(1)}/3`}
                            />
                          </div>

                          <div className="mt-1.5 font-mono text-[10px] text-slate-500 tabular-nums">
                            {p.abstractionLevel.toFixed(1)}
                          </div>

                          {/* Move code block */}
                          <div
                            className={`mt-1 w-full rounded border px-1.5 py-1 text-center font-mono text-[11px] font-semibold ${m.bgClass} ${m.textClass} ${m.borderClass}`}
                          >
                            {m.shortCode}
                          </div>

                          <div className="mt-1 flex items-center gap-1 font-mono text-[10px] text-slate-600">
                            <span>{p.id}</span>
                            {p.introducesNewConcept >= 0.55 && (
                              <span title="Introduz conceito novo" className="font-bold text-blue-700">
                                +
                              </span>
                            )}
                            {p.retrievesEarlierConcept >= 0.55 && (
                              <span title="Retoma conceito anterior" className="font-bold text-amber-700">
                                ↺
                              </span>
                            )}
                            {p.introducesException >= 0.55 && (
                              <span title="Apresenta exceção ou limite" className="font-bold text-rose-700">
                                !
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Quiet Legend */}
                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-slate-200/80 pt-3 text-[11px] text-slate-600">
                  {DIDACTIC_MOVES.map((m) => (
                    <span key={m.key} className="inline-flex items-center gap-1">
                      <span
                        className={`inline-block rounded border px-1 font-mono text-[10px] font-semibold ${m.bgClass} ${m.textClass} ${m.borderClass}`}
                      >
                        {m.shortCode}
                      </span>
                      <span>{m.label}</span>
                    </span>
                  ))}
                  <span className="text-slate-400">·</span>
                  <span className="font-mono">+ novo conceito</span>
                  <span className="font-mono">↺ retomada</span>
                  <span className="font-mono">! exceção/limite</span>
                </div>
              </section>

              {/* Annotated Paragraphs + Right Inspector */}
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
                <section aria-label="Parágrafos anotados" className="space-y-3">
                  {activeAnalysis.paragraphs.map((p) => {
                    const m = MOVE_META_MAP[p.move];
                    const isSel = selectedParagraph?.id === p.id;
                    return (
                      <button
                        key={p.id}
                        ref={(el) => {
                          paragraphRefs.current[p.id] = el;
                        }}
                        type="button"
                        onClick={() => handleSelectParagraph(p.id, false)}
                        className={`block w-full rounded-xl border p-5 text-left transition-colors ${
                          isSel
                            ? 'border-blue-600 bg-white shadow-sm'
                            : 'border-slate-200/90 bg-white/75 hover:bg-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-slate-500">{p.id}</span>
                            <span
                              className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${m.bgClass} ${m.textClass} ${m.borderClass}`}
                            >
                              {m.shortCode} · {m.label}
                            </span>
                          </div>
                          <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                            Abstração {p.abstractionLevel.toFixed(1)}/3
                          </span>
                        </div>
                        <p className="mt-3 font-editorial text-[16px] leading-[1.8] text-slate-900">
                          {p.text}
                        </p>
                      </button>
                    );
                  })}
                </section>

                {/* Sticky paragraph move inspector */}
                {selectedParagraph && (
                  <aside
                    aria-label="Detalhes do parágrafo selecionado"
                    className="glass-panel h-fit space-y-4 rounded-xl p-5 lg:sticky lg:top-6"
                  >
                    <div className="border-b border-slate-200 pb-3">
                      <div className="text-xs font-mono font-semibold text-slate-500">
                        {selectedParagraph.id} · Movimento dominante
                      </div>
                      <div className="mt-1 font-editorial text-base font-semibold text-slate-900">
                        {MOVE_META_MAP[selectedParagraph.move].label}
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-600">
                        {MOVE_META_MAP[selectedParagraph.move].description}
                      </p>
                    </div>

                    <div className="space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-slate-600">Confiança na classificação</span>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {Math.round(selectedParagraph.moveConfidence * 100)}%
                        </span>
                      </div>

                      {[
                        {
                          label: 'Nível de abstração (0–3)',
                          valueText: `${selectedParagraph.abstractionLevel.toFixed(1)} / 3.0`,
                          pct: (selectedParagraph.abstractionLevel / 3) * 100,
                          color: 'bg-indigo-600',
                        },
                        {
                          label: 'Introduz conceito novo',
                          valueText: `${Math.round(selectedParagraph.introducesNewConcept * 100)}%`,
                          pct: selectedParagraph.introducesNewConcept * 100,
                          color: 'bg-blue-600',
                        },
                        {
                          label: 'Retoma conceito anterior',
                          valueText: `${Math.round(selectedParagraph.retrievesEarlierConcept * 100)}%`,
                          pct: selectedParagraph.retrievesEarlierConcept * 100,
                          color: 'bg-amber-500',
                        },
                        {
                          label: 'Apresenta exceção / limite',
                          valueText: `${Math.round(selectedParagraph.introducesException * 100)}%`,
                          pct: selectedParagraph.introducesException * 100,
                          color: 'bg-rose-600',
                        },
                      ].map((metric) => (
                        <div key={metric.label} className="space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-slate-700">{metric.label}</span>
                            <span className="font-mono font-medium text-slate-900 tabular-nums">
                              {metric.valueText}
                            </span>
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                            <div
                              className={`h-full rounded-full ${metric.color}`}
                              style={{ width: `${Math.min(100, Math.max(0, metric.pct))}%` }}
                            />
                          </div>
                        </div>
                      ))}

                      {selectedParagraph.ambiguousBimodal && (
                        <div className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-[11px] text-amber-900">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                          <span>
                            Nível de abstração bimodal: o parágrafo combina exemplo concreto com formulação geral simultaneamente.
                          </span>
                        </div>
                      )}
                    </div>

                    {selectedParagraph.moveProbabilities && (
                      <div className="border-t border-slate-200 pt-3">
                        <div className="text-[11px] font-semibold text-slate-600">
                          Distribuição de movimentos candidatos
                        </div>
                        <ul className="mt-2 space-y-1 text-xs">
                          {Object.entries(selectedParagraph.moveProbabilities)
                            .sort((a, b) => b[1] - a[1])
                            .slice(0, 4)
                            .map(([moveKey, prob]) => (
                              <li
                                key={moveKey}
                                className="flex items-center justify-between text-slate-700"
                              >
                                <span>
                                  {MOVE_META_MAP[moveKey as DidacticMoveType]?.label ?? moveKey}
                                </span>
                                <span className="font-mono tabular-nums text-slate-900">
                                  {Math.round(prob * 100)}%
                                </span>
                              </li>
                            ))}
                        </ul>
                      </div>
                    )}
                  </aside>
                )}
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}
