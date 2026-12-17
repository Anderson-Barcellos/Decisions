import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  List,
  Search,
  X,
} from 'lucide-react';
import type {
  DocumentRecord,
  FindingDecisionType,
  PrumoFinding,
} from '../../types/prumoTrama';

interface EvidenceDrawerProps {
  findings: PrumoFinding[];
  activeFindingId: string | null;
  sources: DocumentRecord[];
  onSelectFinding: (id: string) => void;
  onClose: () => void;
  onDecideFinding: (
    finding: PrumoFinding,
    decision: FindingDecisionType,
    note?: string,
    additionalSourceId?: string,
  ) => Promise<void>;
  onApplySuggestedRewrite: (finding: PrumoFinding, replacement: string) => Promise<void>;
  onExpandSearch: () => Promise<void>;
  onOpenComprehensibility: () => void;
  onJumpToSource: (documentId: string, turnId: string) => void;
}

const CATEGORY_LABELS: Record<PrumoFinding['category'], { label: string; pattern: string }> = {
  certeza: { label: 'Mudança de certeza / ato de fala', pattern: 'Sublinhado tracejado' },
  autoria: { label: 'Autoria ou correção posterior', pattern: 'Sublinhado ondulado' },
  conflito: { label: 'Conflito com fonte', pattern: 'Sublinhado ondulado' },
  omissao: { label: 'Omissão relevante (revisão inversa)', pattern: 'Sublinhado pontilhado' },
  apoio: { label: 'Apoio localizado', pattern: 'Sublinhado contínuo' },
  insuficiente: { label: 'Material insuficiente', pattern: 'Sublinhado pontilhado' },
  tensao_interna: { label: 'Tensão interna (sem fontes)', pattern: 'Sublinhado tracejado' },
};

export function EvidenceDrawer({
  findings,
  activeFindingId,
  sources,
  onSelectFinding,
  onClose,
  onDecideFinding,
  onApplySuggestedRewrite,
  onExpandSearch,
  onOpenComprehensibility,
  onJumpToSource,
}: EvidenceDrawerProps) {
  const [viewMode, setViewMode] = useState<'unico' | 'lista'>('unico');
  const [showContextTurns, setShowContextTurns] = useState(true);
  const [note, setNote] = useState('');
  const [customRewrite, setCustomRewrite] = useState('');
  const [showRewriteBox, setShowRewriteBox] = useState(false);
  const [showOtherSourceBox, setShowOtherSourceBox] = useState(false);
  const [pickedSourceId, setPickedSourceId] = useState(sources[0]?.id ?? '');
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const activeFinding =
    findings.find((f) => f.id === activeFindingId) ?? findings[0] ?? null;

  useEffect(() => {
    setShowRewriteBox(false);
    setShowOtherSourceBox(false);
    setNote('');
    setCustomRewrite(activeFinding?.suggestedRewrite ?? activeFinding?.claimSpan.quote ?? '');
  }, [activeFinding?.id]);

  // Esc closes drawer and returns focus to editor (Section 02)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeFindingId) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeFindingId, onClose]);

  if (!activeFinding && findings.length === 0) {
    return (
      <aside
        aria-label="Painel de evidências"
        className="hidden w-full border-t border-stone-200 bg-white p-5 lg:block lg:w-[360px] lg:shrink-0 lg:border-t-0 lg:border-l"
      >
        <h2 className="font-editorial text-base font-semibold text-stone-900">Evidência da seleção</h2>
        <p className="mt-2 text-sm leading-relaxed text-stone-600">
          Selecione um trecho sublinhado no rascunho ou execute uma revisão para conferir autoria,
          grau de certeza, correções posteriores e omissões relevantes.
        </p>
      </aside>
    );
  }

  const handleAction = async (decision: FindingDecisionType) => {
    if (!activeFinding) return;
    setSubmitting(true);
    try {
      await onDecideFinding(
        activeFinding,
        decision,
        note.trim() || undefined,
        decision === 'selecionar_fonte' ? pickedSourceId : undefined,
      );
      setNote('');
      setShowOtherSourceBox(false);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmRewrite = async () => {
    if (!activeFinding || !customRewrite.trim()) return;
    setSubmitting(true);
    try {
      await onApplySuggestedRewrite(activeFinding, customRewrite.trim());
      setShowRewriteBox(false);
    } finally {
      setSubmitting(false);
    }
  };

  const meta = activeFinding ? CATEGORY_LABELS[activeFinding.category] : null;

  return (
    <aside
      aria-label="Painel de evidências"
      className={`fixed inset-x-0 bottom-0 z-30 flex flex-col border-t border-stone-300 bg-white shadow-2xl transition-transform duration-200 lg:static lg:z-auto lg:h-full lg:w-[376px] lg:shrink-0 lg:border-t-0 lg:border-l lg:border-stone-200 lg:shadow-none ${
        activeFindingId
          ? mobileExpanded
            ? 'h-[85vh] translate-y-0'
            : 'h-[52vh] translate-y-0'
          : 'hidden lg:flex'
      }`}
    >
      {/* Mobile drag / expand handle (Section 02) */}
      <div className="flex justify-center pt-2 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileExpanded((v) => !v)}
          aria-label={mobileExpanded ? 'Reduzir painel de evidência' : 'Expandir leitura da evidência'}
          className="flex items-center gap-1 rounded-full px-4 py-1 text-xs font-medium text-stone-500 hover:bg-stone-100"
        >
          <span className="h-1 w-8 rounded-full bg-stone-300" />
          <span className="sr-only">Alternar altura</span>
        </button>
      </div>

      {/* Header */}
      <div className="flex items-center justify-between border-b border-stone-200 px-5 py-3.5">
        <div className="min-w-0">
          <h2 className="font-editorial text-base font-semibold text-stone-900">
            {viewMode === 'lista' ? 'Lista de achados' : 'Evidência da seleção'}
          </h2>
          <p className="text-xs text-stone-500">
            {activeFinding
              ? `${findings.findIndex((f) => f.id === activeFinding.id) + 1} de ${findings.length} · ${
                  activeFinding.isProvisional ? 'leitura provisória' : 'revisado'
                }`
              : `${findings.length} achados`}
          </p>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'unico' ? 'lista' : 'unico'))}
            className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 whitespace-nowrap"
          >
            <List className="h-3.5 w-3.5" />
            {viewMode === 'lista' ? 'Ver atual' : `Ver lista (${findings.length})`}
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel de evidências e devolver foco ao editor"
            className="rounded-md p-1.5 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        {viewMode === 'lista' ? (
          <div className="divide-y divide-stone-200">
            {findings.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  onSelectFinding(f.id);
                  setViewMode('unico');
                }}
                className={`block w-full py-3 text-left transition-colors hover:bg-stone-50 ${
                  f.id === activeFinding?.id ? 'bg-blue-50/40' : ''
                }`}
              >
                <div className="text-xs font-medium text-stone-500">
                  {CATEGORY_LABELS[f.category].label} · {f.status}
                </div>
                <p className="mt-1 font-editorial text-sm text-stone-900">
                  “{f.claimSpan.quote}”
                </p>
                <p className="mt-1 text-xs text-stone-600 line-clamp-2">{f.changeSummary}</p>
              </button>
            ))}
          </div>
        ) : activeFinding ? (
          <div className="space-y-5">
            {/* Selected claim quote */}
            <div>
              <div className="text-xs text-stone-500">
                {meta?.label} · {meta?.pattern}
              </div>
              <p className="mt-1.5 font-editorial text-base leading-snug text-stone-900">
                “{activeFinding.claimSpan.quote}”
              </p>
              <div className="mt-1.5 text-xs text-stone-500 tabular-nums">
                Estado: <span className="font-medium text-stone-800">{activeFinding.status}</span> ·
                UTF-16 [{activeFinding.claimSpan.start}, {activeFinding.claimSpan.end})
              </div>
            </div>

            {/* Structured Section 03 fields */}
            <dl className="space-y-3.5 border-y border-stone-200 py-4 text-sm">
              <div>
                <dt className="text-xs font-medium text-stone-500">Mudança</dt>
                <dd className="mt-1 leading-relaxed text-stone-900">
                  {activeFinding.changeSummary}
                </dd>
              </div>

              {activeFinding.addedJudgment && (
                <div>
                  <dt className="text-xs font-medium text-stone-500">Julgamento acrescentado</dt>
                  <dd className="mt-1 leading-relaxed text-stone-900">
                    {activeFinding.addedJudgment}
                  </dd>
                </div>
              )}

              {activeFinding.speechActOrigin && (
                <div>
                  <dt className="text-xs font-medium text-stone-500">Ato de fala na origem</dt>
                  <dd className="mt-1 text-stone-800">
                    {activeFinding.speechActOrigin}
                    {activeFinding.speechActDraft ? ` → ${activeFinding.speechActDraft}` : ''}
                  </dd>
                </div>
              )}
            </dl>

            {/* Partial coverage warning (Section 04 / P05) */}
            {activeFinding.coverage === 'parcial' && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 text-xs text-amber-950">
                <p className="font-medium">
                  {activeFinding.evidences.length === 0
                    ? 'Não localizado nos trechos examinados.'
                    : 'Busca parcial: parte das fontes do caderno ficou fora do escopo.'}
                </p>
                <p className="mt-1 text-amber-900">
                  Ausência de resultado não equivale a prova de falsidade.
                </p>
                <button
                  type="button"
                  onClick={onExpandSearch}
                  className="mt-2 inline-flex items-center gap-1.5 font-semibold text-blue-800 hover:underline"
                >
                  <Search className="h-3.5 w-3.5" />
                  Ampliar busca para todas as fontes autorizadas
                </button>
              </div>
            )}

            {/* Literal Source Evidences with Prev / Next Turns */}
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-stone-700">
                  Origem ({activeFinding.evidences.length})
                </h3>
                {activeFinding.evidences.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowContextTurns((v) => !v)}
                    className="inline-flex items-center gap-1 text-xs text-stone-500 hover:text-stone-900"
                  >
                    {showContextTurns ? (
                      <>
                        Ocultar contexto <ChevronUp className="h-3.5 w-3.5" />
                      </>
                    ) : (
                      <>
                        Turnos adjacentes <ChevronDown className="h-3.5 w-3.5" />
                      </>
                    )}
                  </button>
                )}
              </div>

              {activeFinding.evidences.length === 0 ? (
                <p className="mt-2 text-xs text-stone-500">
                  {activeFinding.coverage === 'indisponivel'
                    ? 'Verificação externa indisponível no modo só rascunho.'
                    : 'Não localizado nos trechos examinados.'}
                </p>
              ) : (
                <div className="mt-2.5 space-y-3">
                  {activeFinding.evidences.map((ev, idx) => (
                    <div
                      key={`${ev.turnId}-${idx}`}
                      className="rounded-lg border border-stone-200 bg-stone-50/70 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
                        <span className="font-mono font-medium text-stone-800">
                          {ev.turnLabel} · {ev.speaker}
                        </span>
                        <span>
                          {ev.role === 'correcao'
                            ? 'Correção posterior'
                            : ev.role === 'limite'
                              ? 'Condição / limite'
                              : ev.role === 'apoio'
                                ? 'Apoio'
                                : 'Fala original'}
                        </span>
                      </div>

                      {showContextTurns && ev.prevTurn && !ev.sourceDeleted && (
                        <p className="mt-2 text-xs leading-relaxed text-stone-500">
                          <span className="font-mono">{ev.prevTurn.label}</span> ({ev.prevTurn.speaker}):{' '}
                          {ev.prevTurn.text}
                        </p>
                      )}

                      <p className="mt-2 rounded bg-white px-3 py-2 text-sm leading-relaxed text-stone-900 ring-1 ring-stone-200/80">
                        {ev.sourceDeleted ? 'Fonte excluída' : `“${ev.quote}”`}
                      </p>

                      {showContextTurns && ev.nextTurn && !ev.sourceDeleted && (
                        <p className="mt-2 text-xs leading-relaxed text-stone-500">
                          <span className="font-mono">{ev.nextTurn.label}</span> ({ev.nextTurn.speaker}):{' '}
                          {ev.nextTurn.text}
                        </p>
                      )}

                      {!ev.sourceDeleted && (
                        <div className="mt-2.5 flex items-center justify-between text-xs">
                          <span className="truncate text-stone-500">{ev.documentTitle}</span>
                          <button
                            type="button"
                            onClick={() => onJumpToSource(ev.documentId, ev.turnId)}
                            className="inline-flex shrink-0 items-center gap-1 font-medium text-blue-700 hover:underline"
                          >
                            Ir à origem <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Suggested Rewrite (only applied when author chooses) */}
            {showRewriteBox && (
              <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/40 p-3.5">
                <label htmlFor="rewrite-textarea" className="block text-xs font-medium text-stone-800">
                  Redação escolhida pelo autor (cria nova versão)
                </label>
                <textarea
                  id="rewrite-textarea"
                  rows={3}
                  value={customRewrite}
                  onChange={(e) => setCustomRewrite(e.target.value)}
                  className="w-full rounded-md border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowRewriteBox(false)}
                    className="rounded-md px-3 py-1.5 text-xs font-medium text-stone-600 hover:bg-stone-100"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={submitting || !customRewrite.trim()}
                    onClick={handleConfirmRewrite}
                    className="rounded-md bg-blue-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-50"
                  >
                    Aplicar e salvar versão
                  </button>
                </div>
              </div>
            )}

            {/* Pick another source */}
            {showOtherSourceBox && (
              <div className="space-y-2 rounded-lg border border-stone-200 bg-stone-50 p-3.5">
                <label htmlFor="other-source-select" className="block text-xs font-medium text-stone-800">
                  Vincular outra fonte do caderno
                </label>
                <select
                  id="other-source-select"
                  value={pickedSourceId}
                  onChange={(e) => setPickedSourceId(e.target.value)}
                  className="w-full rounded-md border border-stone-300 bg-white px-2.5 py-1.5 text-xs text-stone-900"
                >
                  {sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </select>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowOtherSourceBox(false)}
                    className="rounded-md px-3 py-1.5 text-xs text-stone-600"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={submitting || !pickedSourceId}
                    onClick={() => handleAction('selecionar_fonte')}
                    className="rounded-md bg-stone-900 px-3 py-1.5 text-xs font-medium text-white"
                  >
                    Vincular fonte
                  </button>
                </div>
              </div>
            )}

            {/* Optional author note */}
            <div>
              <label htmlFor="finding-note-input" className="block text-xs font-medium text-stone-600">
                Nota do autor (opcional, preservada na decisão)
              </label>
              <input
                id="finding-note-input"
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ex.: Manter formulação provisória até revisar compreensibilidade"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400"
              />
            </div>

            {/* Primary review decisions (Section 03) */}
            <div className="space-y-2">
              <div className="text-xs font-medium text-stone-500">Ação disponível</div>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setShowRewriteBox(true)}
                  className="rounded-lg bg-stone-900 px-3 py-2 text-xs font-medium text-white hover:bg-stone-800 whitespace-nowrap"
                >
                  Reformular
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleAction('manter')}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-800 hover:bg-stone-50 whitespace-nowrap"
                >
                  Manter assim
                </button>
                <button
                  type="button"
                  disabled={submitting || sources.length === 0}
                  onClick={() => setShowOtherSourceBox((v) => !v)}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 whitespace-nowrap disabled:opacity-40"
                >
                  Outra fonte
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleAction('contestar')}
                  className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-medium text-stone-700 hover:bg-stone-50 whitespace-nowrap"
                >
                  Contestar leitura
                </button>
              </div>
            </div>

            {/* Bridge to Compreensibilidade */}
            <div className="border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={onOpenComprehensibility}
                className="flex w-full items-center justify-between rounded-lg border border-blue-200 bg-blue-50/60 px-4 py-2.5 text-sm font-medium text-blue-900 hover:bg-blue-50"
              >
                <span>Avaliar compreensibilidade do rascunho</span>
                <ArrowRight className="h-4 w-4 text-blue-700" />
              </button>
            </div>

            {/* Decision history */}
            {activeFinding.decisionHistory.length > 0 && (
              <div className="border-t border-stone-200 pt-3">
                <div className="text-xs font-medium text-stone-500">Decisões registradas</div>
                <ul className="mt-2 space-y-1.5">
                  {activeFinding.decisionHistory.map((d) => (
                    <li key={d.id} className="flex items-start gap-2 text-xs text-stone-700">
                      <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700" />
                      <span>
                        <strong className="font-medium capitalize">{d.decision}</strong>
                        {d.note ? ` — ${d.note}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
