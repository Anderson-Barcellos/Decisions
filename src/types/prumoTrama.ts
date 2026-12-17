export type AppMode = 'compreensao' | 'didatica' | 'avaliador' | 'historico';

export type ReviewModePreference = 'manual' | 'continuous';
export type PrumoStartMode = 'com_fontes' | 'duas_versoes' | 'rascunho_unico';

export interface NotebookPreferences {
  reviewMode: ReviewModePreference;
  externalAiEnabled: boolean;
  authorizedSourceIds: string[];
  dailyTokenBudget: number;
  tokensUsedToday: number;
  budgetDate: string;
}

export interface Notebook {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
  preferences: NotebookPreferences;
}

export interface SourceTurn {
  id: string;
  label: string; // e.g. F1, F7
  speaker: string;
  text: string;
  orderIndex: number;
  startOffset: number;
  endOffset: number;
  isEssential?: boolean;
}

export interface DocumentVersion {
  id: string;
  documentId: string;
  versionNumber: number;
  label: string; // e.g. R1, R3, F-v1
  content: string;
  turns?: SourceTurn[];
  previousVersionId: string | null;
  author: string;
  createdAt: string;
  contentHash: string;
  summaryNote?: string;
}

export interface DocumentRecord {
  id: string;
  notebookId: string;
  ownerId: string;
  role: 'source' | 'draft';
  title: string;
  sourceKind?: 'conversa' | 'markdown' | 'texto';
  activeVersionId: string;
  versions: DocumentVersion[];
  includedInScope: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
}

export interface TextSpan {
  documentId: string;
  versionId: string;
  start: number; // UTF-16 inclusive
  end: number;   // UTF-16 exclusive
  quote: string;
  speaker?: string;
  turnId?: string;
  turnLabel?: string;
}

export type FindingCategory =
  | 'certeza'
  | 'autoria'
  | 'conflito'
  | 'omissao'
  | 'apoio'
  | 'insuficiente'
  | 'tensao_interna';

export type FindingDecisionType =
  | 'manter'
  | 'reformular'
  | 'selecionar_fonte'
  | 'contestar';

export interface FindingDecisionEntry {
  id: string;
  decision: FindingDecisionType;
  note?: string;
  createdAt: string;
  author: string;
  appliedVersionId?: string;
}

export interface EvidencePassage {
  documentId: string;
  documentTitle: string;
  versionId: string;
  turnId: string;
  turnLabel: string;
  speaker: string;
  quote: string;
  start: number;
  end: number;
  role: 'apoio' | 'limite' | 'correcao' | 'origem';
  prevTurn?: { label: string; speaker: string; text: string } | null;
  nextTurn?: { label: string; speaker: string; text: string } | null;
  sourceDeleted?: boolean;
}

export interface PrumoFinding {
  id: string;
  reviewId: string;
  notebookId: string;
  draftDocumentId: string;
  draftVersionId: string;
  category: FindingCategory;
  ruleKey: string;
  claimSpan: TextSpan;
  changeSummary: string;
  addedJudgment?: string;
  supportAssessment:
    | 'apoio_integral'
    | 'apoio_parcial'
    | 'conflito'
    | 'material_insuficiente'
    | 'fora_de_escopo';
  speechActOrigin?: string;
  speechActDraft?: string;
  evidences: EvidencePassage[];
  coverage: 'completa' | 'parcial' | 'indisponivel';
  excludedSourcesCount: number;
  suggestedRewrite?: string;
  status: 'aberto' | 'mantido' | 'reformulado' | 'contestado' | 'fonte_excluida';
  isProvisional: boolean;
  modelUsed: string;
  decisionProbabilities?: Record<string, number>;
  decisionHistory: FindingDecisionEntry[];
  createdAt: string;
}

export interface PrumoReviewRun {
  id: string;
  notebookId: string;
  ownerId: string;
  draftDocumentId: string;
  draftVersionId: string;
  sourceVersionIds: string[];
  mode: PrumoStartMode;
  coverage: 'completa' | 'parcial' | 'indisponivel';
  status: 'concluida' | 'pendente' | 'indisponivel' | 'cancelada';
  errorMessage?: string;
  model: string;
  rubricVersion: string;
  tokenUsage: { inputTokens: number; outputTokens: number };
  deduplicated?: boolean;
  createdAt: string;
  findings: PrumoFinding[];
}

/* -------------------------------------------------------------------------- */
/*  Mode 2: Analisador de Compreensibilidade Textual                          */
/* -------------------------------------------------------------------------- */

export type StructuralDimensionKey =
  | 'continuidade_semantica'
  | 'dependencia_retrospectiva'
  | 'antecipacao_conceitual'
  | 'ambiguidade_referencial'
  | 'progressao_argumentativa';

export type ProfileSensitiveDimensionKey =
  | 'carga_inferencial'
  | 'densidade_informacional'
  | 'conhecimento_pressuposto';

export type ComprehensibilityDimensionKey =
  | StructuralDimensionKey
  | ProfileSensitiveDimensionKey;

export interface ReaderProfile {
  id: string; // 'iniciante' | 'intermediario' | 'especialista' | 'custom_...'
  label: string;
  description: string;
  isPreset: boolean;
}

export interface DimensionScoreEntry {
  score: number; // Expected value on 0..3 rubric
  normalized: number; // 0..1
  confidence: number; // 0..1
  probabilities: Record<string, number> | null;
  ambiguousBimodal: boolean;
}

export interface HumanSegmentValidation {
  verdict: 'concordo' | 'discordo' | 'parcial';
  note?: string;
  updatedAt: string;
}

export interface ComprehensibilitySegment {
  id: string;
  index: number;
  paragraphIndex: number;
  start: number; // UTF-16 inclusive
  end: number;   // UTF-16 exclusive
  text: string;
  structuralScores: Record<StructuralDimensionKey, DimensionScoreEntry>;
  profileScores: Record<string, Record<ProfileSensitiveDimensionKey, DimensionScoreEntry>>;
  humanValidation?: HumanSegmentValidation;
}

export interface ComprehensibilityRun {
  id: string;
  notebookId: string;
  ownerId: string;
  title: string;
  sourceDocumentId?: string | null;
  sourceVersionId?: string | null;
  content: string;
  contentHash: string;
  profiles: ReaderProfile[];
  segments: ComprehensibilitySegment[];
  model: string;
  tokenUsage: { inputTokens: number; outputTokens: number };
  status: 'concluida' | 'indisponivel';
  errorMessage?: string;
  deduplicated?: boolean;
  isDemo?: boolean;
  createdAt: string;
}

/* -------------------------------------------------------------------------- */
/*  Mode 3: Engenharia Reversa da Didática                                    */
/* -------------------------------------------------------------------------- */

export type DidacticMoveType =
  | 'definicao'
  | 'exemplo_concreto'
  | 'analogia'
  | 'excecao_limite'
  | 'retomada_conceito'
  | 'abstracao_teorica'
  | 'transicao_sintese';

export interface DidacticParagraphItem {
  id: string;
  index: number;
  start: number;
  end: number;
  text: string;
  move: DidacticMoveType;
  moveConfidence: number;
  moveProbabilities: Record<string, number> | null;
  abstractionLevel: number; // 0..3
  introducesNewConcept: number; // noul 0..1
  retrievesEarlierConcept: number; // noul 0..1
  introducesException: number; // noul 0..1
  ambiguousBimodal: boolean;
}

export interface DidacticSignature {
  totalParagraphs: number;
  moveCounts: Record<DidacticMoveType, number>;
  moveShares: Record<DidacticMoveType, number>;
  avgAbstraction: number;
  avgIdeaPersistence: number; // Avg consecutive paragraphs staying on an idea before shifting
  firstExampleIndex: number | null; // 1-based paragraph position
  firstExceptionIndex: number | null; // 1-based paragraph position
  conceptRetrievalRate: number; // Share of paragraphs retrieving earlier concepts
  newConceptRate: number; // Share of paragraphs introducing new concepts
  exampleToAbstractionRatio: number; // Examples+analogies per abstraction paragraph
  abstractionSwitches: number; // Count of concrete <-> abstract transitions
  summaryNarrative: string;
}

export interface DidacticAnalysis {
  id: string;
  notebookId: string;
  ownerId: string;
  title: string;
  authorName: string;
  workReference: string;
  content: string;
  contentHash: string;
  paragraphs: DidacticParagraphItem[];
  signature: DidacticSignature;
  model: string;
  tokenUsage: { inputTokens: number; outputTokens: number };
  status: 'concluida' | 'indisponivel';
  errorMessage?: string;
  deduplicated?: boolean;
  isDemo?: boolean;
  createdAt: string;
}

/* -------------------------------------------------------------------------- */
/*  Mode 4: Avaliador de IA (Reasonings às Cegas & Referência vs. Produzido)  */
/* -------------------------------------------------------------------------- */

export type AiEvalMode = 'cega' | 'referencia_vs_produzido';

export type AiEvalDimensionKey =
  | 'concordancia_automatica'
  | 'antissicofancia_desengano'
  | 'ressalvas_desnecessarias'
  | 'profundidade_conceitual'
  | 'preservacao_intencao'
  | 'hipotese_especulativa'
  | 'naturalidade_envolvimento';

export interface AiEvalSegmentSignal {
  id: string; // S1, S2...
  index: number;
  start: number; // UTF-16 inclusive
  end: number; // UTF-16 exclusive
  text: string;
  sycophancyProb: number; // noul P(concordância automática / bajulação)
  antiSycophancyProb: number; // noul P(antissicofancia / desenganar o usuário)
  hedgingProb: number; // noul P(hedging defensivo / ressalva evasiva)
}

export interface ReferenceComparisonResult {
  verdict: 'referencia_superior' | 'equivalentes' | 'produzido_superior';
  verdictConfidence: number;
  verdictProbabilities: Record<string, number> | null;
  moreSycophanticProb: number; // noul P(produzido cedeu mais à sicofancia ou evitou desenganar)
  moreHedgingProb: number; // noul P(produzido adicionou hedging ou perdeu firmeza vs. referência)
  preservedCoreScore: number; // 0..3 preservação do núcleo conceitual e objeções da referência
  preservedCoreConfidence: number;
  summary: string;
}

export interface AiEvalResponseItem {
  id: string;
  blindLabel: string; // 'Resposta A', 'Resposta B' ou 'Texto-modelo' / 'Texto produzido'
  displayOrder: number;
  role?: 'candidata' | 'referencia' | 'produzida';
  modelName: string | null; // Strictly null while round.status === 'cega'
  content: string;
  scores: Partial<Record<AiEvalDimensionKey, DimensionScoreEntry>> | null;
  segmentSignals?: AiEvalSegmentSignal[];
  evaluationStatus: 'pendente' | 'concluida' | 'indisponivel';
  evaluationError?: string;
}

export interface AiEvalRound {
  id: string;
  notebookId: string;
  ownerId: string;
  evalMode?: AiEvalMode;
  title: string;
  prompt: string;
  contextText?: string;
  status: 'cega' | 'revelada';
  responses: AiEvalResponseItem[];
  referenceComparison?: ReferenceComparisonResult | null;
  winnerResponseId: string | null;
  isTie: boolean;
  userNote?: string;
  votedAt: string | null;
  modelUsed: string;
  tokenUsage: { inputTokens: number; outputTokens: number };
  isDemo?: boolean;
  createdAt: string;
}

/* -------------------------------------------------------------------------- */
/*  Shared Jobs & Bootstrap                                                   */
/* -------------------------------------------------------------------------- */

export interface AnalysisJob {
  id: string;
  kind: 'prumo_review' | 'comprehensibility' | 'didactic' | 'ai_eval';
  status: 'queued' | 'running' | 'completed' | 'unavailable' | 'failed';
  progress: number;
  message: string;
  resultId?: string;
  error?: string;
  updatedAt: string;
}

export interface BootstrapPayload {
  ownerId: string;
  notebooks: Notebook[];
  activeNotebookId: string;
  documents: DocumentRecord[];
  reviews: PrumoReviewRun[];
  comprehensibilityRuns: ComprehensibilityRun[];
  didacticAnalyses: DidacticAnalysis[];
  aiEvalRounds: AiEvalRound[];
  geminiConfigured: boolean;
  decisionModel: string;
}
