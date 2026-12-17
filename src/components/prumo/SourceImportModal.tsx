import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { parseConversationTurns } from '../../domain/utf16Spans';

interface EditableTurn {
  label: string;
  speaker: string;
  text: string;
  isEssential: boolean;
}

interface SourceImportModalProps {
  onClose: () => void;
  onSaveSource: (payload: {
    title: string;
    sourceKind: 'conversa' | 'markdown' | 'texto';
    content: string;
    turns: EditableTurn[];
  }) => Promise<void>;
}

export function SourceImportModal({ onClose, onSaveSource }: SourceImportModalProps) {
  const [step, setStep] = useState<'entrada' | 'previa'>('entrada');
  const [title, setTitle] = useState('');
  const [sourceKind, setSourceKind] = useState<'conversa' | 'markdown' | 'texto'>('conversa');
  const [rawText, setRawText] = useState('');
  const [turns, setTurns] = useState<EditableTurn[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handlePreparePreview = () => {
    setError(null);
    if (!title.trim()) {
      setError('Informe um título para identificar a fonte no caderno.');
      return;
    }

    if (!rawText.trim()) {
      setError('Cole o texto ou conversa que deseja conferir antes de avançar.');
      return;
    }

    const parsed = parseConversationTurns(rawText, 'F');
    setTurns(
      parsed.map((t) => ({
        label: t.label,
        speaker: t.speaker,
        text: t.text,
        isEssential: false,
      })),
    );
    setStep('previa');
  };

  const moveTurn = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= turns.length) return;
    const copy = [...turns];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    setTurns(copy);
  };

  const handleConfirmSave = async () => {
    setError(null);
    const nonEmpty = turns.filter((t) => t.text.trim().length > 0);
    if (nonEmpty.length === 0) {
      setError('Mantenha ao menos um turno com conteúdo.');
      return;
    }
    setSaving(true);
    try {
      await onSaveSource({
        title: title.trim(),
        sourceKind,
        content: rawText,
        turns: nonEmpty,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a fonte.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-import-title"
    >
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-xl border border-stone-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-stone-200 px-6 py-4">
          <div>
            <h2 id="source-import-title" className="font-editorial text-lg font-semibold text-stone-900">
              {step === 'entrada' ? 'Adicionar fonte ao caderno' : 'Prévia de autoria e ordem dos turnos'}
            </h2>
            <p className="mt-0.5 text-xs text-stone-500">
              {step === 'entrada'
                ? 'Novas importações ficam fora do envio automático até autorização explícita.'
                : 'Confira falantes, ordem cronológica e marque trechos essenciais antes de salvar.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de importação de fonte"
            className="rounded-lg p-2 text-stone-500 hover:bg-stone-100 hover:text-stone-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          {error && (
            <div
              role="alert"
              className="mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800"
            >
              {error}
            </div>
          )}

          {step === 'entrada' ? (
            <div className="space-y-4">
              <div>
                <label htmlFor="source-title-input" className="block text-sm font-medium text-stone-800">
                  Título da fonte
                </label>
                <input
                  id="source-title-input"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex.: Conversa de revisão — 16/12"
                  className="mt-1.5 w-full rounded-lg border border-stone-300 px-3.5 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div>
                <span className="block text-sm font-medium text-stone-800">Tipo de material</span>
                <div className="mt-1.5 flex flex-wrap gap-1.5 rounded-lg bg-stone-100 p-1">
                  {(
                    [
                      ['conversa', 'Conversa com falantes'],
                      ['texto', 'Texto / anotações'],
                      ['markdown', 'Markdown'],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setSourceKind(val)}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        sourceKind === val
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label htmlFor="source-content-textarea" className="block text-sm font-medium text-slate-800">
                  Conteúdo da fonte
                </label>
                <p className="mt-0.5 text-xs text-slate-500">
                  Use linhas no formato “Falante: texto” ou “F1 | Falante | texto” para separar turnos automaticamente.
                </p>
                <textarea
                  id="source-content-textarea"
                  rows={8}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder={'Autora: Será que o filtro altera a ordem das chegadas?\nRevisor: Apenas sinais recebidos entram no registro.'}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 font-sans text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {turns.map((turn, idx) => (
                <div
                  key={`${turn.label}-${idx}`}
                  className="rounded-lg border border-stone-200 bg-stone-50/70 p-3.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label={`Identificador do turno ${idx + 1}`}
                      value={turn.label}
                      onChange={(e) => {
                        const copy = [...turns];
                        copy[idx] = { ...copy[idx], label: e.target.value };
                        setTurns(copy);
                      }}
                      className="w-16 rounded border border-stone-300 bg-white px-2 py-1 font-mono text-xs text-stone-800"
                    />
                    <input
                      type="text"
                      aria-label={`Falante do turno ${idx + 1}`}
                      value={turn.speaker}
                      onChange={(e) => {
                        const copy = [...turns];
                        copy[idx] = { ...copy[idx], speaker: e.target.value };
                        setTurns(copy);
                      }}
                      className="min-w-[140px] flex-1 rounded border border-stone-300 bg-white px-2.5 py-1 text-xs font-medium text-stone-900"
                    />
                    <label className="flex items-center gap-1.5 text-xs text-stone-700">
                      <input
                        type="checkbox"
                        checked={turn.isEssential}
                        onChange={(e) => {
                          const copy = [...turns];
                          copy[idx] = { ...copy[idx], isEssential: e.target.checked };
                          setTurns(copy);
                        }}
                        className="rounded border-stone-300 text-blue-700"
                      />
                      Essencial
                    </label>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => moveTurn(idx, -1)}
                        disabled={idx === 0}
                        aria-label={`Mover turno ${turn.label} para cima`}
                        className="rounded p-1 text-stone-500 hover:bg-stone-200 disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveTurn(idx, 1)}
                        disabled={idx === turns.length - 1}
                        aria-label={`Mover turno ${turn.label} para baixo`}
                        className="rounded p-1 text-stone-500 hover:bg-stone-200 disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setTurns(turns.filter((_, i) => i !== idx))}
                        aria-label={`Remover turno ${turn.label}`}
                        className="rounded p-1 text-stone-500 hover:bg-rose-100 hover:text-rose-700"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    aria-label={`Texto literal do turno ${turn.label}`}
                    value={turn.text}
                    onChange={(e) => {
                      const copy = [...turns];
                      copy[idx] = { ...copy[idx], text: e.target.value };
                      setTurns(copy);
                    }}
                    className="mt-2 w-full rounded border border-stone-200 bg-white px-3 py-1.5 text-sm text-stone-900"
                  />
                </div>
              ))}

              <button
                type="button"
                onClick={() =>
                  setTurns([
                    ...turns,
                    {
                      label: `F${turns.length + 1}`,
                      speaker: 'Falante',
                      text: '',
                      isEssential: false,
                    },
                  ])
                }
                className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-900"
              >
                <Plus className="h-3.5 w-3.5" />
                Acrescentar turno
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-stone-200 px-6 py-4">
          {step === 'previa' ? (
            <button
              type="button"
              onClick={() => setStep('entrada')}
              className="rounded-lg px-4 py-2 text-sm font-medium text-stone-600 hover:bg-stone-100"
            >
              Voltar ao texto
            </button>
          ) : (
            <span className="text-xs text-stone-500">As posições UTF-16 são fixadas ao salvar.</span>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-stone-300 px-4 py-2 text-sm font-medium text-stone-700 hover:bg-stone-50"
            >
              Cancelar
            </button>
            {step === 'entrada' ? (
              <button
                type="button"
                onClick={handlePreparePreview}
                className="rounded-lg bg-stone-900 px-4 py-2 text-sm font-medium text-white hover:bg-stone-800"
              >
                Conferir autoria e ordem
              </button>
            ) : (
              <button
                type="button"
                disabled={saving}
                onClick={handleConfirmSave}
                className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {saving ? 'Salvando…' : 'Salvar fonte no caderno'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
