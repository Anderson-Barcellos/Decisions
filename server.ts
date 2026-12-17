import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import type {
  AiEvalDimensionKey,
  AiEvalMode,
  AiEvalResponseItem,
  AiEvalRound,
  AiEvalSegmentSignal,
  AnalysisJob,
  ComprehensibilityRun,
  ComprehensibilitySegment,
  DidacticAnalysis,
  DidacticMoveType,
  DidacticParagraphItem,
  DimensionScoreEntry,
  DocumentRecord,
  DocumentVersion,
  EvidencePassage,
  FindingCategory,
  Notebook,
  ProfileSensitiveDimensionKey,
  PrumoFinding,
  PrumoReviewRun,
  ReaderProfile,
  ReferenceComparisonResult,
  StructuralDimensionKey,
} from './src/types/prumoTrama';
import {
  computeContentHash,
  parseConversationTurns,
  segmentDraftUnits,
  serializeTurnsToContent,
  verifyUtf16Span,
} from './src/domain/utf16Spans';
import {
  buildPrumoDecisionBatch,
  buildReverseCoverageDecisionBatch,
  detectBimodalScoreAmbiguity,
  retrieveCandidatesForClaim,
  type CandidateTurnRef,
} from './src/domain/prumoRules';
import {
  AI_EVAL_DIMENSIONS,
  buildAiEvalDecisionBatch,
  buildBlindShuffledResponses,
  buildComprehensibilityBatches,
  buildDidacticDecisionBatches,
  buildReferenceComparisonBatch,
  computeAiEvalAggregateStats,
  computeDidacticSignature,
  DIDACTIC_MOVES,
  escapeCsvCell,
  PRESET_READER_PROFILES,
  PROFILE_SENSITIVE_DIMENSION_KEYS,
  sanitizeAiEvalRoundForClient,
  segmentTextForComprehensibility,
  segmentTextIntoParagraphs,
  STRUCTURAL_DIMENSION_KEYS,
  summarizeReferenceComparison,
} from './src/domain/studioEngines';
import type { OwnerWorkspaceStore } from './src/server/seedData';
import { SqliteWorkspaceStore } from './src/server/sqliteStore';
import {
  DECISION_MODEL_ID,
  DecisionsUnavailableError,
  isGeminiKeyConfigured,
  runDecisionsBatch,
  type NormalizedDecisionAnswer,
} from './src/server/decisionsClient';

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.cwd(), '.data');
const DB_PATH = path.join(DATA_DIR, 'prumo-trama.sqlite');

const sqliteStore = new SqliteWorkspaceStore(DB_PATH);

const VALID_DIDACTIC_MOVES = new Set<DidacticMoveType>(DIDACTIC_MOVES.map((m) => m.key));

function persistWorkspace(ws: OwnerWorkspaceStore): void {
  sqliteStore.saveOwnerWorkspace(ws);
}

function getOwnerId(req: express.Request): string {
  const header = req.header('x-prumo-owner')?.trim();
  if (header && /^[a-zA-Z0-9._-]{2,64}$/.test(header)) {
    return header;
  }
  return 'pesquisadora-local';
}

function getOwnerWorkspace(ownerId: string): OwnerWorkspaceStore {
  return sqliteStore.getOwnerWorkspace(ownerId);
}

function newId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function secureRandomFloat(): number {
  return crypto.randomInt(0, 1_000_000) / 1_000_000;
}

function toDimensionScoreEntry(ans: NormalizedDecisionAnswer | undefined): DimensionScoreEntry {
  const rawScore = typeof ans?.score === 'number' && Number.isFinite(ans.score) ? ans.score : 0;
  const clamped = Math.max(0, Math.min(3, Number(rawScore.toFixed(3))));
  const probs = ans?.probabilities ?? null;
  const confidence =
    typeof ans?.confidence === 'number' && Number.isFinite(ans.confidence)
      ? Math.max(0, Math.min(1, Number(ans.confidence.toFixed(3))))
      : probs
        ? Number(Math.max(...Object.values(probs), 0).toFixed(3))
        : 0.5;

  return {
    score: clamped,
    normalized: Number((clamped / 3).toFixed(3)),
    confidence,
    probabilities: probs,
    ambiguousBimodal: detectBimodalScoreAmbiguity(probs),
  };
}

function checkConsentAndBudget(nb: Notebook, res: express.Response): boolean {
  if (!nb.preferences.externalAiEnabled) {
    res.status(403).json({
      error:
        'A análise externa está desativada para este caderno. Ative o serviço Gemini Decisions nas preferências do caderno antes de enviar trechos.',
      reasonCode: 'consent_required',
    });
    return false;
  }

  const today = todayIsoDate();
  if (nb.preferences.budgetDate !== today) {
    nb.preferences.budgetDate = today;
    nb.preferences.tokensUsedToday = 0;
  }
  if (nb.preferences.tokensUsedToday >= nb.preferences.dailyTokenBudget) {
    res.status(429).json({
      error:
        'Orçamento diário de tokens atingido para este caderno. O editor, a consulta às fontes e o voto às cegas continuam disponíveis.',
      reasonCode: 'budget_exceeded',
    });
    return false;
  }
  return true;
}

function buildEvidenceFromRef(
  ref: CandidateTurnRef,
  role: EvidencePassage['role'],
): EvidencePassage {
  return {
    documentId: ref.documentId,
    documentTitle: ref.documentTitle,
    versionId: ref.versionId,
    turnId: ref.turn.id,
    turnLabel: ref.turn.label,
    speaker: ref.turn.speaker,
    quote: ref.turn.text,
    start: ref.turn.startOffset,
    end: ref.turn.endOffset,
    role,
    prevTurn: ref.prevTurn
      ? { label: ref.prevTurn.label, speaker: ref.prevTurn.speaker, text: ref.prevTurn.text }
      : null,
    nextTurn: ref.nextTurn
      ? { label: ref.nextTurn.label, speaker: ref.nextTurn.speaker, text: ref.nextTurn.text }
      : null,
  };
}

async function createApp() {
  const app = express();
  app.use(express.json({ limit: '4mb' }));

  /* ======================================================================== */
  /*  BOOTSTRAP & NOTEBOOKS                                                   */
  /* ======================================================================== */

  app.get('/api/bootstrap', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const activeNotebookId =
      typeof req.query.notebookId === 'string' &&
      ws.notebooks.some((n) => n.id === req.query.notebookId)
        ? req.query.notebookId
        : ws.activeNotebookId;

    if (ws.activeNotebookId !== activeNotebookId) {
      ws.activeNotebookId = activeNotebookId;
      persistWorkspace(ws);
    }

    const docs = ws.documents.filter(
      (d) => d.notebookId === activeNotebookId && !d.deletedAt,
    );
    const reviews = ws.reviews.filter((r) => r.notebookId === activeNotebookId);
    const comprehensibilityRuns = ws.comprehensibilityRuns.filter(
      (r) => r.notebookId === activeNotebookId,
    );
    const didacticAnalyses = ws.didacticAnalyses.filter(
      (a) => a.notebookId === activeNotebookId,
    );
    const aiEvalRounds = ws.aiEvalRounds
      .filter((r) => r.notebookId === activeNotebookId)
      .map(sanitizeAiEvalRoundForClient);

    res.json({
      ownerId,
      notebooks: ws.notebooks,
      activeNotebookId,
      documents: docs,
      reviews,
      comprehensibilityRuns,
      didacticAnalyses,
      aiEvalRounds,
      geminiConfigured: isGeminiKeyConfigured(),
      decisionModel: DECISION_MODEL_ID,
    });
  });

  app.post('/api/notebooks', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const title = String(req.body?.title ?? '').trim();
    const description = String(req.body?.description ?? '').trim();
    if (!title) {
      res.status(400).json({ error: 'Informe um título para o caderno.' });
      return;
    }

    const now = new Date().toISOString();
    const nb: Notebook = {
      id: newId('nb'),
      ownerId,
      title: title.slice(0, 120),
      description: description.slice(0, 300),
      createdAt: now,
      updatedAt: now,
      preferences: {
        reviewMode: 'manual',
        externalAiEnabled: false,
        authorizedSourceIds: [],
        dailyTokenBudget: 250_000,
        tokensUsedToday: 0,
        budgetDate: todayIsoDate(),
      },
    };
    ws.notebooks.unshift(nb);
    ws.activeNotebookId = nb.id;

    const draftId = newId('doc_draft');
    const verId = newId('ver');
    const initialDraft: DocumentRecord = {
      id: draftId,
      notebookId: nb.id,
      ownerId,
      role: 'draft',
      title: 'Rascunho principal',
      activeVersionId: verId,
      includedInScope: true,
      createdAt: now,
      updatedAt: now,
      versions: [
        {
          id: verId,
          documentId: draftId,
          versionNumber: 1,
          label: 'R1',
          content: '',
          previousVersionId: null,
          author: ownerId,
          createdAt: now,
          contentHash: computeContentHash(''),
          summaryNote: 'Documento inicial',
        },
      ],
    };
    ws.documents.push(initialDraft);
    persistWorkspace(ws);
    res.status(201).json({ notebook: nb, initialDraft });
  });

  app.patch('/api/notebooks/:id', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const nb = ws.notebooks.find((n) => n.id === req.params.id);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado nesta conta.' });
      return;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      nb.title = req.body.title.trim().slice(0, 120);
    }
    if (req.body?.preferences && typeof req.body.preferences === 'object') {
      const p = req.body.preferences;
      if (p.reviewMode === 'manual' || p.reviewMode === 'continuous') {
        nb.preferences.reviewMode = p.reviewMode;
      }
      if (typeof p.externalAiEnabled === 'boolean') {
        nb.preferences.externalAiEnabled = p.externalAiEnabled;
      }
      if (Array.isArray(p.authorizedSourceIds)) {
        nb.preferences.authorizedSourceIds = p.authorizedSourceIds.filter(
          (id: unknown) => typeof id === 'string',
        );
      }
      if (typeof p.dailyTokenBudget === 'number' && p.dailyTokenBudget >= 5_000) {
        nb.preferences.dailyTokenBudget = Math.min(2_000_000, Math.round(p.dailyTokenBudget));
      }
    }
    nb.updatedAt = new Date().toISOString();
    persistWorkspace(ws);
    res.json({ notebook: nb });
  });

  /* ======================================================================== */
  /*  MODE 1: PRUMO (DOCUMENTS, VERSIONS, REVIEWS, FINDINGS)                  */
  /* ======================================================================== */

  app.post('/api/documents', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const notebookId = String(req.body?.notebookId || ws.activeNotebookId);
    const nb = ws.notebooks.find((n) => n.id === notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const role = req.body?.role === 'draft' ? 'draft' : 'source';
    const title = String(req.body?.title ?? '').trim();
    if (!title) {
      res.status(400).json({ error: 'Informe um título para o documento.' });
      return;
    }

    const sourceKind =
      req.body?.sourceKind === 'conversa' || req.body?.sourceKind === 'markdown'
        ? req.body.sourceKind
        : 'texto';

    let content = String(req.body?.content ?? '');
    let turns = undefined;

    if (role === 'source') {
      if (Array.isArray(req.body?.turns) && req.body.turns.length > 0) {
        const serialized = serializeTurnsToContent(req.body.turns);
        content = serialized.content;
        turns = serialized.turns;
      } else {
        const parsed = parseConversationTurns(content);
        const serialized = serializeTurnsToContent(parsed);
        content = serialized.content;
        turns = serialized.turns;
      }
    }

    const now = new Date().toISOString();
    const docId = newId(role === 'draft' ? 'doc_draft' : 'doc_src');
    const verId = newId('ver');

    const version: DocumentVersion = {
      id: verId,
      documentId: docId,
      versionNumber: 1,
      label: role === 'draft' ? 'R1' : 'F-v1',
      content,
      turns,
      previousVersionId: null,
      author: ownerId,
      createdAt: now,
      contentHash: computeContentHash(content),
      summaryNote: String(
        req.body?.summaryNote ?? (role === 'source' ? 'Importação inicial' : 'Rascunho inicial'),
      ),
    };

    const doc: DocumentRecord = {
      id: docId,
      notebookId: nb.id,
      ownerId,
      role,
      title: title.slice(0, 140),
      sourceKind: role === 'source' ? sourceKind : undefined,
      activeVersionId: verId,
      versions: [version],
      includedInScope: role === 'draft' ? true : Boolean(req.body?.includedInScope ?? true),
      createdAt: now,
      updatedAt: now,
    };

    ws.documents.push(doc);
    nb.updatedAt = now;
    persistWorkspace(ws);
    res.status(201).json({ document: doc });
  });

  app.patch('/api/documents/:id', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const doc = ws.documents.find((d) => d.id === req.params.id && !d.deletedAt);
    if (!doc) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }
    if (typeof req.body?.includedInScope === 'boolean') {
      doc.includedInScope = req.body.includedInScope;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) {
      doc.title = req.body.title.trim().slice(0, 140);
    }
    doc.updatedAt = new Date().toISOString();
    persistWorkspace(ws);
    res.json({ document: doc });
  });

  app.post('/api/documents/:id/versions', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const doc = ws.documents.find((d) => d.id === req.params.id && !d.deletedAt);
    if (!doc) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }

    const commandId = typeof req.body?.commandId === 'string' ? req.body.commandId : null;
    if (commandId && ws.commandReceipts[commandId]) {
      res.json(ws.commandReceipts[commandId]);
      return;
    }

    const expectedPreviousVersionId = req.body?.expectedPreviousVersionId ?? null;
    const forceNewBranch = Boolean(req.body?.force);

    if (
      !forceNewBranch &&
      expectedPreviousVersionId &&
      expectedPreviousVersionId !== doc.activeVersionId
    ) {
      const currentVersion = doc.versions.find((v) => v.id === doc.activeVersionId);
      res.status(409).json({
        error:
          'Conflito de versão: o documento foi alterado em outra aba ou etapa. Os dois rascunhos foram preservados para comparação.',
        conflict: true,
        currentVersion,
        proposedContent: String(req.body?.content ?? ''),
      });
      return;
    }

    let content = String(req.body?.content ?? '');
    let turns = undefined;
    if (doc.role === 'source') {
      if (Array.isArray(req.body?.turns) && req.body.turns.length > 0) {
        const serialized = serializeTurnsToContent(req.body.turns);
        content = serialized.content;
        turns = serialized.turns;
      } else {
        const parsed = parseConversationTurns(content);
        const serialized = serializeTurnsToContent(parsed);
        content = serialized.content;
        turns = serialized.turns;
      }
    }

    const now = new Date().toISOString();
    const nextNum = Math.max(0, ...doc.versions.map((v) => v.versionNumber)) + 1;
    const version: DocumentVersion = {
      id: newId('ver'),
      documentId: doc.id,
      versionNumber: nextNum,
      label: doc.role === 'draft' ? `R${nextNum}` : `F-v${nextNum}`,
      content,
      turns,
      previousVersionId: doc.activeVersionId,
      author: ownerId,
      createdAt: now,
      contentHash: computeContentHash(content),
      summaryNote: String(req.body?.summaryNote ?? 'Versão salva'),
    };

    doc.versions.push(version);
    doc.activeVersionId = version.id;
    doc.updatedAt = now;

    if (doc.role === 'source') {
      for (const rev of ws.reviews) {
        for (const f of rev.findings) {
          if (f.evidences.some((ev) => ev.documentId === doc.id) && f.status === 'mantido') {
            f.status = 'aberto';
          }
        }
      }
    }

    const receipt = { document: doc, version };
    if (commandId) {
      ws.commandReceipts[commandId] = receipt;
    }
    persistWorkspace(ws);
    res.status(201).json(receipt);
  });

  app.delete('/api/documents/:id', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const doc = ws.documents.find((d) => d.id === req.params.id && !d.deletedAt);
    if (!doc) {
      res.status(404).json({ error: 'Documento não encontrado.' });
      return;
    }

    doc.deletedAt = new Date().toISOString();
    ws.deletedIds.push(doc.id);

    for (const rev of ws.reviews) {
      for (const f of rev.findings) {
        let affected = false;
        for (const ev of f.evidences) {
          if (ev.documentId === doc.id) {
            ev.sourceDeleted = true;
            ev.quote = 'Fonte excluída';
            ev.prevTurn = null;
            ev.nextTurn = null;
            affected = true;
          }
        }
        if (affected) {
          f.status = 'fonte_excluida';
        }
      }
    }

    persistWorkspace(ws);
    res.json({ deletedId: doc.id });
  });

  app.post('/api/prumo/reviews', async (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);

    const draftDocumentId = String(req.body?.draftDocumentId ?? '');
    const draftVersionId = String(req.body?.draftVersionId ?? '');
    const mode =
      req.body?.mode === 'duas_versoes' || req.body?.mode === 'rascunho_unico'
        ? req.body.mode
        : 'com_fontes';
    const expandSearch = Boolean(req.body?.expandSearch);
    const selectedClaimText =
      typeof req.body?.selectedClaimText === 'string' && req.body.selectedClaimText.trim()
        ? req.body.selectedClaimText.trim()
        : null;

    const draftDoc = ws.documents.find(
      (d) => d.id === draftDocumentId && d.role === 'draft' && !d.deletedAt,
    );
    if (!draftDoc) {
      res.status(404).json({ error: 'Rascunho não encontrado.' });
      return;
    }
    const nb = ws.notebooks.find((n) => n.id === draftDoc.notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const draftVersion =
      draftDoc.versions.find((v) => v.id === draftVersionId) ??
      draftDoc.versions.find((v) => v.id === draftDoc.activeVersionId);
    if (!draftVersion) {
      res.status(404).json({ error: 'Versão do rascunho não encontrada.' });
      return;
    }

    if (!checkConsentAndBudget(nb, res)) return;

    const authorizedSet = new Set(nb.preferences.authorizedSourceIds);
    const allNotebookSources = ws.documents.filter(
      (d) => d.notebookId === nb.id && d.role === 'source' && !d.deletedAt,
    );

    const eligibleSources =
      mode === 'rascunho_unico'
        ? []
        : allNotebookSources.filter((s) => {
            if (expandSearch) return authorizedSet.has(s.id);
            return s.includedInScope && authorizedSet.has(s.id);
          });

    const sourceVersionIds = eligibleSources.map((s) => s.activeVersionId);
    const sourceHashes = eligibleSources
      .map((s) => s.versions.find((v) => v.id === s.activeVersionId)?.contentHash ?? '')
      .sort()
      .join(':');

    const dedupKey = [
      'prumo',
      ownerId,
      draftVersion.contentHash,
      sourceHashes,
      mode,
      expandSearch ? 'all' : 'scoped',
      selectedClaimText ?? 'full',
      DECISION_MODEL_ID,
    ].join('|');

    const cachedDedup = sqliteStore.getDedupPayload<PrumoReviewRun>(dedupKey);
    if (cachedDedup && !req.body?.forceRefresh) {
      res.json({
        review: { ...cachedDedup.payload, deduplicated: true },
        job: null,
      });
      return;
    }

    const jobId = newId('job');
    const job: AnalysisJob = {
      id: jobId,
      kind: 'prumo_review',
      status: 'running',
      progress: 15,
      message: 'Preparando unidades de afirmação e candidatos literais…',
      updatedAt: new Date().toISOString(),
    };
    sqliteStore.saveJob(job);

    const units = selectedClaimText
      ? (() => {
          const idx = draftVersion.content.indexOf(selectedClaimText);
          if (idx === -1) return segmentDraftUnits(draftVersion.content);
          return [
            {
              id: 'U_SEL',
              paragraphIndex: 0,
              start: idx,
              end: idx + selectedClaimText.length,
              text: selectedClaimText,
            },
          ];
        })()
      : segmentDraftUnits(draftVersion.content);

    if (units.length === 0) {
      res.status(400).json({ error: 'Escreva ao menos uma frase antes de analisar.' });
      return;
    }

    const reviewId = newId('rev');
    const now = new Date().toISOString();
    const findings: PrumoFinding[] = [];
    let totalInputTokens = 0;
    let totalOutputTokens = 0;
    let overallCoverage: 'completa' | 'parcial' | 'indisponivel' =
      mode === 'rascunho_unico'
        ? 'indisponivel'
        : eligibleSources.length < allNotebookSources.length
          ? 'parcial'
          : 'completa';

    try {
      const allCandidateRefs: CandidateTurnRef[] = [];

      for (let uIdx = 0; uIdx < Math.min(units.length, 8); uIdx++) {
        const unit = units[uIdx];
        job.progress = Math.min(75, 20 + Math.round(((uIdx + 1) / Math.min(units.length, 8)) * 50));
        job.message = `Analisando afirmação ${uIdx + 1} de ${Math.min(units.length, 8)} via Gemini Decisions…`;

        const retrieval =
          mode === 'rascunho_unico'
            ? {
                candidates: [],
                coverage: 'parcial' as const,
                excludedSourcesCount: allNotebookSources.length,
              }
            : retrieveCandidatesForClaim(unit, eligibleSources, {
                maxCandidates: expandSearch ? 12 : 6,
              });

        if (retrieval.coverage === 'parcial' && mode !== 'rascunho_unico') {
          overallCoverage = 'parcial';
        }
        allCandidateRefs.push(...retrieval.candidates);

        const batches = buildPrumoDecisionBatch(unit, retrieval.candidates);
        const mergedAnswers: Record<string, NormalizedDecisionAnswer> = {};
        let combinedCandidateMap: Record<string, CandidateTurnRef> = {};

        for (const batch of batches) {
          combinedCandidateMap = { ...combinedCandidateMap, ...batch.candidateIdMap };
          const result = await runDecisionsBatch({
            input: batch.input,
            questions: batch.questions,
          });
          totalInputTokens += result.inputTokens;
          totalOutputTokens += result.outputTokens;
          Object.assign(mergedAnswers, result.answers);
        }

        if (sqliteStore.isEntityDeleted(ownerId, draftDoc.id) || draftDoc.deletedAt) {
          job.status = 'failed';
          job.error = 'Documento excluído durante a análise; resultado descartado.';
          sqliteStore.saveJob(job);
          res.status(410).json({ error: job.error });
          return;
        }

        const spanCheck = verifyUtf16Span(draftVersion.content, unit.start, unit.end, unit.text);
        if (!spanCheck.valid) continue;

        if (mode === 'rascunho_unico') {
          const tension = mergedAnswers['tensao_interna'];
          if (tension?.type === 'noul' && (tension.noul ?? 0) >= 0.55) {
            findings.push({
              id: newId('fnd'),
              reviewId,
              notebookId: nb.id,
              draftDocumentId: draftDoc.id,
              draftVersionId: draftVersion.id,
              category: 'tensao_interna',
              ruleKey: 'rascunho_unico_tensao',
              claimSpan: {
                documentId: draftDoc.id,
                versionId: draftVersion.id,
                start: unit.start,
                end: unit.end,
                quote: unit.text,
              },
              changeSummary:
                'Possível premissa omitida ou salto lógico identificado no rascunho (verificação externa indisponível sem fontes).',
              supportAssessment: 'fora_de_escopo',
              evidences: [],
              coverage: 'indisponivel',
              excludedSourcesCount: allNotebookSources.length,
              status: 'aberto',
              isProvisional: true,
              modelUsed: DECISION_MODEL_ID,
              decisionProbabilities: { tensao_interna: tension.noul ?? 0 },
              decisionHistory: [],
              createdAt: now,
            });
          }
          continue;
        }

        const apoio = mergedAnswers['apoio_geral'];
        const melhor = mergedAnswers['melhor_origem'];
        const atoOrigem = mergedAnswers['ato_fala_origem'];
        const mudouCerteza = mergedAnswers['mudou_certeza'];
        const julgamento = mergedAnswers['julgamento_acrescentado'];
        const autoria = mergedAnswers['autoria_trocada_ou_corrigida'];

        const evidences: EvidencePassage[] = [];
        const addedTurnIds = new Set<string>();

        if (
          melhor?.type === 'choice' &&
          melhor.choice &&
          melhor.choice !== 'nenhum_suficiente' &&
          combinedCandidateMap[melhor.choice]
        ) {
          const bestRef = combinedCandidateMap[melhor.choice];
          const srcDoc = eligibleSources.find((s) => s.id === bestRef.documentId);
          const srcVer = srcDoc?.versions.find((v) => v.id === bestRef.versionId);
          if (
            srcVer &&
            verifyUtf16Span(
              srcVer.content,
              bestRef.turn.startOffset,
              bestRef.turn.endOffset,
              bestRef.turn.text,
            ).valid
          ) {
            evidences.push(buildEvidenceFromRef(bestRef, 'origem'));
            addedTurnIds.add(`${bestRef.versionId}:${bestRef.turn.id}`);
          }
        }

        for (const [cid, ref] of Object.entries(combinedCandidateMap)) {
          const linkAns = mergedAnswers[`vinculo_${cid}`];
          if (
            linkAns?.type === 'choice' &&
            (linkAns.choice === 'apoio' || linkAns.choice === 'limite') &&
            (linkAns.confidence ?? 0) >= 0.55
          ) {
            const key = `${ref.versionId}:${ref.turn.id}`;
            if (!addedTurnIds.has(key)) {
              const srcDoc = eligibleSources.find((s) => s.id === ref.documentId);
              const srcVer = srcDoc?.versions.find((v) => v.id === ref.versionId);
              if (
                srcVer &&
                verifyUtf16Span(
                  srcVer.content,
                  ref.turn.startOffset,
                  ref.turn.endOffset,
                  ref.turn.text,
                ).valid
              ) {
                evidences.push(
                  buildEvidenceFromRef(ref, linkAns.choice === 'apoio' ? 'apoio' : 'limite'),
                );
                addedTurnIds.add(key);
              }
            }
          }
        }

        evidences.sort((a, b) =>
          a.documentId === b.documentId
            ? a.start - b.start
            : a.documentTitle.localeCompare(b.documentTitle),
        );

        const supportChoice =
          apoio?.type === 'choice' &&
          (apoio.choice === 'apoio_integral' ||
            apoio.choice === 'apoio_parcial' ||
            apoio.choice === 'conflito' ||
            apoio.choice === 'material_insuficiente')
            ? apoio.choice
            : 'material_insuficiente';

        let category: FindingCategory = 'apoio';
        let changeSummary = 'O trecho encontra respaldo consistente nas fontes examinadas.';
        let addedJudgment: string | undefined;

        if ((autoria?.noul ?? 0) >= 0.62) {
          category = 'autoria';
          changeSummary =
            'Possível troca de autoria ou correção posterior ignorada entre os turnos consultados.';
        } else if ((mudouCerteza?.noul ?? 0) >= 0.62) {
          category = 'certeza';
          changeSummary =
            'A formulação do rascunho altera o grau de certeza ou o ato de fala presente na origem.';
        } else if (supportChoice === 'conflito') {
          category = 'conflito';
          changeSummary =
            'Há divergência de sentido, escopo ou condição entre o rascunho e os trechos consultados.';
        } else if (supportChoice === 'apoio_parcial') {
          category = 'certeza';
          changeSummary =
            'Apoio parcial: parte da formulação muda alcance, intensidade ou omite condição da fonte.';
        } else if (supportChoice === 'material_insuficiente' || evidences.length === 0) {
          category = 'insuficiente';
          changeSummary =
            retrieval.coverage === 'parcial'
              ? 'Não localizado nos trechos examinados (busca parcial). Amplie o escopo antes de concluir.'
              : 'Material insuficiente nas fontes selecionadas para sustentar ou refutar esta afirmação.';
        }

        if ((julgamento?.noul ?? 0) >= 0.62) {
          addedJudgment =
            'O rascunho acrescenta um julgamento ou refutação não localizado nos trechos consultados.';
        }

        findings.push({
          id: newId('fnd'),
          reviewId,
          notebookId: nb.id,
          draftDocumentId: draftDoc.id,
          draftVersionId: draftVersion.id,
          category,
          ruleKey: `decisions_${category}`,
          claimSpan: {
            documentId: draftDoc.id,
            versionId: draftVersion.id,
            start: unit.start,
            end: unit.end,
            quote: unit.text,
          },
          changeSummary,
          addedJudgment,
          supportAssessment: supportChoice,
          speechActOrigin: atoOrigem?.choice,
          evidences,
          coverage: retrieval.coverage,
          excludedSourcesCount:
            allNotebookSources.length - eligibleSources.length + retrieval.excludedSourcesCount,
          status: 'aberto',
          isProvisional: true,
          modelUsed: DECISION_MODEL_ID,
          decisionProbabilities: {
            mudou_certeza: Number((mudouCerteza?.noul ?? 0).toFixed(3)),
            julgamento_acrescentado: Number((julgamento?.noul ?? 0).toFixed(3)),
            autoria_trocada: Number((autoria?.noul ?? 0).toFixed(3)),
            confianca_apoio: Number((apoio?.confidence ?? 0).toFixed(3)),
          },
          decisionHistory: [],
          createdAt: now,
        });
      }

      if (mode === 'com_fontes' && allCandidateRefs.length > 0) {
        job.progress = 85;
        job.message = 'Executando revisão inversa de condições e ressalvas das fontes…';
        const uniqueRefs = Array.from(
          new Map(allCandidateRefs.map((r) => [`${r.versionId}:${r.turn.id}`, r])).values(),
        );
        const reverseBatch = buildReverseCoverageDecisionBatch(draftVersion.content, uniqueRefs);
        if (reverseBatch) {
          const revRes = await runDecisionsBatch({
            input: reverseBatch.input,
            questions: reverseBatch.questions,
          });
          totalInputTokens += revRes.inputTokens;
          totalOutputTokens += revRes.outputTokens;

          for (const [cid, ref] of Object.entries(reverseBatch.candidateIdMap)) {
            const ans = revRes.answers[`omissao_${cid}`];
            if (ans?.type === 'noul' && (ans.noul ?? 0) >= 0.68) {
              const firstUnit = units[0];
              findings.push({
                id: newId('fnd'),
                reviewId,
                notebookId: nb.id,
                draftDocumentId: draftDoc.id,
                draftVersionId: draftVersion.id,
                category: 'omissao',
                ruleKey: `revisao_inversa_${ref.turn.label}`,
                claimSpan: {
                  documentId: draftDoc.id,
                  versionId: draftVersion.id,
                  start: firstUnit.start,
                  end: firstUnit.end,
                  quote: firstUnit.text,
                },
                changeSummary: `Revisão inversa: a condição/ressalva em ${ref.turn.label} (${ref.turn.speaker}) parece ter ficado de fora do rascunho, alterando o alcance.`,
                supportAssessment: 'apoio_parcial',
                evidences: [buildEvidenceFromRef(ref, 'limite')],
                coverage: overallCoverage,
                excludedSourcesCount: allNotebookSources.length - eligibleSources.length,
                status: 'aberto',
                isProvisional: true,
                modelUsed: DECISION_MODEL_ID,
                decisionProbabilities: {
                  omissao_relevante: Number((ans.noul ?? 0).toFixed(3)),
                },
                decisionHistory: [],
                createdAt: now,
              });
            }
          }
        }
      }

      nb.preferences.tokensUsedToday += totalInputTokens + totalOutputTokens;

      const reviewRun: PrumoReviewRun = {
        id: reviewId,
        notebookId: nb.id,
        ownerId,
        draftDocumentId: draftDoc.id,
        draftVersionId: draftVersion.id,
        sourceVersionIds,
        mode,
        coverage: overallCoverage,
        status: 'concluida',
        model: DECISION_MODEL_ID,
        rubricVersion: 'prumo-0.4',
        tokenUsage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
        createdAt: now,
        findings,
      };

      ws.reviews.unshift(reviewRun);
      sqliteStore.saveDedupPayload(dedupKey, reviewRun, now);

      job.status = 'completed';
      job.progress = 100;
      job.resultId = reviewRun.id;
      job.message = 'Análise concluída.';
      job.updatedAt = new Date().toISOString();
      sqliteStore.saveJob(job);

      persistWorkspace(ws);
      res.status(201).json({
        review: reviewRun,
        job,
        tokensUsedToday: nb.preferences.tokensUsedToday,
      });
    } catch (err: unknown) {
      const isUnavailable = err instanceof DecisionsUnavailableError;
      const statusCode = isUnavailable ? err.statusCode : 502;
      const message =
        err instanceof Error ? err.message : 'Análise indisponível no momento.';

      job.status = 'unavailable';
      job.progress = 100;
      job.error = message;
      job.updatedAt = new Date().toISOString();
      sqliteStore.saveJob(job);

      const failedReview: PrumoReviewRun = {
        id: reviewId,
        notebookId: nb.id,
        ownerId,
        draftDocumentId: draftDoc.id,
        draftVersionId: draftVersion.id,
        sourceVersionIds,
        mode,
        coverage: 'indisponivel',
        status: 'indisponivel',
        errorMessage: message,
        model: DECISION_MODEL_ID,
        rubricVersion: 'prumo-0.4',
        tokenUsage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
        createdAt: now,
        findings: [],
      };
      ws.reviews.unshift(failedReview);
      persistWorkspace(ws);

      res.status(statusCode).json({
        error: message,
        reasonCode: isUnavailable ? err.reasonCode : 'analysis_unavailable',
        review: failedReview,
        job,
      });
    }
  });

  app.post('/api/findings/:id/reviews', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const findingId = req.params.id;

    let targetFinding: PrumoFinding | null = null;
    for (const rev of ws.reviews) {
      const found = rev.findings.find((f) => f.id === findingId);
      if (found) {
        targetFinding = found;
        break;
      }
    }
    if (!targetFinding) {
      res.status(404).json({ error: 'Achado não encontrado.' });
      return;
    }

    const decision = req.body?.decision;
    if (
      decision !== 'manter' &&
      decision !== 'reformular' &&
      decision !== 'selecionar_fonte' &&
      decision !== 'contestar'
    ) {
      res.status(400).json({ error: 'Decisão de revisão inválida.' });
      return;
    }

    const note =
      typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 600) : undefined;
    const appliedVersionId =
      typeof req.body?.appliedVersionId === 'string' ? req.body.appliedVersionId : undefined;

    const entry = {
      id: newId('frev'),
      decision,
      note,
      createdAt: new Date().toISOString(),
      author: ownerId,
      appliedVersionId,
    };

    targetFinding.decisionHistory.push(entry);
    if (decision === 'manter') targetFinding.status = 'mantido';
    if (decision === 'reformular') targetFinding.status = 'reformulado';
    if (decision === 'contestar') targetFinding.status = 'contestado';
    if (decision === 'selecionar_fonte' && req.body?.additionalSourceId) {
      const srcDoc = ws.documents.find(
        (d) => d.id === req.body.additionalSourceId && d.role === 'source' && !d.deletedAt,
      );
      const srcVer = srcDoc?.versions.find((v) => v.id === srcDoc.activeVersionId);
      const firstTurn = srcVer?.turns?.[0];
      if (srcDoc && srcVer && firstTurn) {
        targetFinding.evidences.push({
          documentId: srcDoc.id,
          documentTitle: srcDoc.title,
          versionId: srcVer.id,
          turnId: firstTurn.id,
          turnLabel: firstTurn.label,
          speaker: firstTurn.speaker,
          quote: firstTurn.text,
          start: firstTurn.startOffset,
          end: firstTurn.endOffset,
          role: 'origem',
          prevTurn: null,
          nextTurn: srcVer.turns?.[1]
            ? {
                label: srcVer.turns[1].label,
                speaker: srcVer.turns[1].speaker,
                text: srcVer.turns[1].text,
              }
            : null,
        });
      }
    }

    persistWorkspace(ws);
    res.json({ finding: targetFinding, entry });
  });

  /* ======================================================================== */
  /*  MODE 2: ANALISADOR DE COMPREENSIBILIDADE TEXTUAL                        */
  /* ======================================================================== */

  app.post('/api/comprehensibility/analyze', async (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const notebookId = String(req.body?.notebookId || ws.activeNotebookId);
    const nb = ws.notebooks.find((n) => n.id === notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const content = String(req.body?.content ?? '').trim();
    const title = String(req.body?.title ?? '').trim() || 'Análise de compreensibilidade';
    if (!content) {
      res.status(400).json({ error: 'Cole ou importe um texto para analisar.' });
      return;
    }
    if (content.length > 25_000) {
      res.status(400).json({
        error: 'O texto excede o limite de 25.000 caracteres por análise. Divida em seções menores.',
      });
      return;
    }

    if (!checkConsentAndBudget(nb, res)) return;

    const profiles: ReaderProfile[] = [...PRESET_READER_PROFILES];
    const customLabel = String(req.body?.customProfile?.label ?? '').trim();
    const customDesc = String(req.body?.customProfile?.description ?? '').trim();
    if (customLabel && customDesc) {
      profiles.push({
        id: newId('prof'),
        label: customLabel.slice(0, 80),
        description: customDesc.slice(0, 320),
        isPreset: false,
      });
    }

    const contentHash = computeContentHash(content);
    const profileSignature = profiles.map((p) => `${p.id}:${p.description}`).join('|');
    const dedupKey = ['comp', ownerId, contentHash, profileSignature, DECISION_MODEL_ID].join('|');

    if (!req.body?.forceRefresh) {
      const cached = sqliteStore.getDedupPayload<ComprehensibilityRun>(dedupKey);
      if (cached) {
        const cloned: ComprehensibilityRun = {
          ...cached.payload,
          id: newId('comp'),
          notebookId: nb.id,
          title: title.slice(0, 140),
          deduplicated: true,
          createdAt: new Date().toISOString(),
        };
        ws.comprehensibilityRuns.unshift(cloned);
        persistWorkspace(ws);
        res.status(201).json({ run: cloned, tokensUsedToday: nb.preferences.tokensUsedToday });
        return;
      }
    }

    const rawSegments = segmentTextForComprehensibility(content).slice(0, 40);
    if (rawSegments.length === 0) {
      res.status(400).json({ error: 'Não foi possível segmentar frases válidas no texto.' });
      return;
    }

    const batches = buildComprehensibilityBatches({
      text: content,
      segments: rawSegments,
      profiles,
      includeStructural: true,
    });

    const mergedAnswers: Record<string, NormalizedDecisionAnswer> = {};
    let totalInputTokens = 0;
    let totalOutputTokens = 0;

    try {
      for (const batch of batches) {
        const result = await runDecisionsBatch({
          input: batch.input,
          questions: batch.questions,
        });
        totalInputTokens += result.inputTokens;
        totalOutputTokens += result.outputTokens;
        Object.assign(mergedAnswers, result.answers);
      }

      const segments: ComprehensibilitySegment[] = rawSegments
        .filter((seg) => verifyUtf16Span(content, seg.start, seg.end, seg.text).valid)
        .map((seg) => {
          const structuralScores = {} as Record<StructuralDimensionKey, DimensionScoreEntry>;
          for (const key of STRUCTURAL_DIMENSION_KEYS) {
            structuralScores[key] = toDimensionScoreEntry(mergedAnswers[`s_${seg.id}_${key}`]);
          }

          const profileScores: Record<
            string,
            Record<ProfileSensitiveDimensionKey, DimensionScoreEntry>
          > = {};
          for (const profile of profiles) {
            const safeProfileKey = profile.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 20);
            const pMap = {} as Record<ProfileSensitiveDimensionKey, DimensionScoreEntry>;
            for (const key of PROFILE_SENSITIVE_DIMENSION_KEYS) {
              pMap[key] = toDimensionScoreEntry(
                mergedAnswers[`p_${safeProfileKey}_${seg.id}_${key}`],
              );
            }
            profileScores[profile.id] = pMap;
          }

          return {
            id: seg.id,
            index: seg.index,
            paragraphIndex: seg.paragraphIndex,
            start: seg.start,
            end: seg.end,
            text: seg.text,
            structuralScores,
            profileScores,
          };
        });

      const now = new Date().toISOString();
      nb.preferences.tokensUsedToday += totalInputTokens + totalOutputTokens;

      const run: ComprehensibilityRun = {
        id: newId('comp'),
        notebookId: nb.id,
        ownerId,
        title: title.slice(0, 140),
        sourceDocumentId:
          typeof req.body?.sourceDocumentId === 'string' ? req.body.sourceDocumentId : null,
        sourceVersionId:
          typeof req.body?.sourceVersionId === 'string' ? req.body.sourceVersionId : null,
        content,
        contentHash,
        profiles,
        segments,
        model: DECISION_MODEL_ID,
        tokenUsage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
        status: 'concluida',
        createdAt: now,
      };

      ws.comprehensibilityRuns.unshift(run);
      sqliteStore.saveDedupPayload(dedupKey, run, now);
      persistWorkspace(ws);

      res.status(201).json({ run, tokensUsedToday: nb.preferences.tokensUsedToday });
    } catch (err: unknown) {
      const isUnavailable = err instanceof DecisionsUnavailableError;
      res.status(isUnavailable ? err.statusCode : 502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Serviço Gemini Decisions indisponível para compreensibilidade.',
        reasonCode: isUnavailable ? err.reasonCode : 'analysis_unavailable',
      });
    }
  });

  app.post('/api/comprehensibility/:id/profile', async (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const run = ws.comprehensibilityRuns.find((r) => r.id === req.params.id);
    if (!run) {
      res.status(404).json({ error: 'Análise de compreensibilidade não encontrada.' });
      return;
    }
    const nb = ws.notebooks.find((n) => n.id === run.notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const label = String(req.body?.label ?? '').trim();
    const description = String(req.body?.description ?? '').trim();
    if (!label || !description) {
      res
        .status(400)
        .json({ error: 'Informe um nome e uma descrição para o perfil de leitor personalizado.' });
      return;
    }

    if (!checkConsentAndBudget(nb, res)) return;

    const newProfile: ReaderProfile = {
      id: newId('prof'),
      label: label.slice(0, 80),
      description: description.slice(0, 320),
      isPreset: false,
    };

    const batches = buildComprehensibilityBatches({
      text: run.content,
      segments: run.segments.map((s) => ({
        id: s.id,
        paragraphIndex: s.paragraphIndex,
        text: s.text,
      })),
      profiles: [newProfile],
      includeStructural: false,
    });

    const mergedAnswers: Record<string, NormalizedDecisionAnswer> = {};
    let totalInputTokens = 0;
    let totalOutputTokens = 0;

    try {
      for (const batch of batches) {
        const result = await runDecisionsBatch({
          input: batch.input,
          questions: batch.questions,
        });
        totalInputTokens += result.inputTokens;
        totalOutputTokens += result.outputTokens;
        Object.assign(mergedAnswers, result.answers);
      }

      const safeProfileKey = newProfile.id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 20);
      for (const seg of run.segments) {
        const pMap = {} as Record<ProfileSensitiveDimensionKey, DimensionScoreEntry>;
        for (const key of PROFILE_SENSITIVE_DIMENSION_KEYS) {
          pMap[key] = toDimensionScoreEntry(
            mergedAnswers[`p_${safeProfileKey}_${seg.id}_${key}`],
          );
        }
        seg.profileScores[newProfile.id] = pMap;
      }

      run.profiles.push(newProfile);
      run.tokenUsage.inputTokens += totalInputTokens;
      run.tokenUsage.outputTokens += totalOutputTokens;
      nb.preferences.tokensUsedToday += totalInputTokens + totalOutputTokens;

      persistWorkspace(ws);
      res.status(201).json({
        run,
        profile: newProfile,
        tokensUsedToday: nb.preferences.tokensUsedToday,
      });
    } catch (err: unknown) {
      const isUnavailable = err instanceof DecisionsUnavailableError;
      res.status(isUnavailable ? err.statusCode : 502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Não foi possível avaliar o novo perfil de leitor agora.',
        reasonCode: isUnavailable ? err.reasonCode : 'analysis_unavailable',
      });
    }
  });

  app.post('/api/comprehensibility/:id/segments/:segId/validate', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const run = ws.comprehensibilityRuns.find((r) => r.id === req.params.id);
    if (!run) {
      res.status(404).json({ error: 'Análise não encontrada.' });
      return;
    }
    const seg = run.segments.find((s) => s.id === req.params.segId);
    if (!seg) {
      res.status(404).json({ error: 'Trecho não encontrado.' });
      return;
    }
    const verdict = req.body?.verdict;
    if (verdict !== 'concordo' && verdict !== 'discordo' && verdict !== 'parcial') {
      res.status(400).json({ error: 'Veredito de validação inválido.' });
      return;
    }
    const note =
      typeof req.body?.note === 'string' && req.body.note.trim()
        ? req.body.note.trim().slice(0, 500)
        : undefined;

    seg.humanValidation = {
      verdict,
      note,
      updatedAt: new Date().toISOString(),
    };
    persistWorkspace(ws);
    res.json({ run, segment: seg });
  });

  app.delete('/api/comprehensibility/:id', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const idx = ws.comprehensibilityRuns.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Análise de compreensibilidade não encontrada.' });
      return;
    }
    const removed = ws.comprehensibilityRuns.splice(idx, 1)[0];
    ws.deletedIds.push(removed.id);
    persistWorkspace(ws);
    res.json({ deletedId: removed.id });
  });

  /* ======================================================================== */
  /*  MODE 3: ENGENHARIA REVERSA DA DIDÁTICA                                  */
  /* ======================================================================== */

  app.post('/api/didactic/analyze', async (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const notebookId = String(req.body?.notebookId || ws.activeNotebookId);
    const nb = ws.notebooks.find((n) => n.id === notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const title = String(req.body?.title ?? '').trim();
    const authorName = String(req.body?.authorName ?? '').trim() || 'Autor não informado';
    const workReference = String(req.body?.workReference ?? '').trim() || 'Referência avulsa';
    const content = String(req.body?.content ?? '').trim();

    if (!title || !content) {
      res.status(400).json({ error: 'Informe o título e o texto-modelo para dissecar a didática.' });
      return;
    }
    if (content.length > 35_000) {
      res.status(400).json({
        error: 'O texto excede o limite de 35.000 caracteres por análise.',
      });
      return;
    }

    if (!checkConsentAndBudget(nb, res)) return;

    const contentHash = computeContentHash(content);
    const dedupKey = ['didactic', ownerId, contentHash, DECISION_MODEL_ID].join('|');

    if (!req.body?.forceRefresh) {
      const cached = sqliteStore.getDedupPayload<DidacticAnalysis>(dedupKey);
      if (cached) {
        const cloned: DidacticAnalysis = {
          ...cached.payload,
          id: newId('did'),
          notebookId: nb.id,
          title: title.slice(0, 140),
          authorName: authorName.slice(0, 120),
          workReference: workReference.slice(0, 160),
          deduplicated: true,
          createdAt: new Date().toISOString(),
        };
        ws.didacticAnalyses.unshift(cloned);
        persistWorkspace(ws);
        res.status(201).json({ analysis: cloned, tokensUsedToday: nb.preferences.tokensUsedToday });
        return;
      }
    }

    const rawParagraphs = segmentTextIntoParagraphs(content).slice(0, 40);
    if (rawParagraphs.length === 0) {
      res.status(400).json({ error: 'Nenhum parágrafo válido encontrado no texto.' });
      return;
    }

    const batches = buildDidacticDecisionBatches(rawParagraphs);
    const mergedAnswers: Record<string, NormalizedDecisionAnswer> = {};
    let totalInputTokens = 0;
    let totalOutputTokens = 0;

    try {
      for (const batch of batches) {
        const result = await runDecisionsBatch({
          input: batch.input,
          questions: batch.questions,
        });
        totalInputTokens += result.inputTokens;
        totalOutputTokens += result.outputTokens;
        Object.assign(mergedAnswers, result.answers);
      }

      const paragraphs: DidacticParagraphItem[] = rawParagraphs.map((p) => {
        const moveAns = mergedAnswers[`move_${p.id}`];
        const absAns = mergedAnswers[`abs_${p.id}`];
        const newcAns = mergedAnswers[`newc_${p.id}`];
        const retAns = mergedAnswers[`ret_${p.id}`];
        const excAns = mergedAnswers[`exc_${p.id}`];

        const rawMove = moveAns?.choice as DidacticMoveType | undefined;
        const move: DidacticMoveType =
          rawMove && VALID_DIDACTIC_MOVES.has(rawMove) ? rawMove : 'transicao_sintese';
        const absEntry = toDimensionScoreEntry(absAns);

        return {
          id: p.id,
          index: p.index,
          start: p.start,
          end: p.end,
          text: p.text,
          move,
          moveConfidence: Number((moveAns?.confidence ?? 0.5).toFixed(3)),
          moveProbabilities: moveAns?.probabilities ?? null,
          abstractionLevel: absEntry.score,
          introducesNewConcept: Number((newcAns?.noul ?? 0).toFixed(3)),
          retrievesEarlierConcept: Number((retAns?.noul ?? 0).toFixed(3)),
          introducesException: Number((excAns?.noul ?? 0).toFixed(3)),
          ambiguousBimodal: absEntry.ambiguousBimodal,
        };
      });

      const signature = computeDidacticSignature(paragraphs);
      const now = new Date().toISOString();
      nb.preferences.tokensUsedToday += totalInputTokens + totalOutputTokens;

      const analysis: DidacticAnalysis = {
        id: newId('did'),
        notebookId: nb.id,
        ownerId,
        title: title.slice(0, 140),
        authorName: authorName.slice(0, 120),
        workReference: workReference.slice(0, 160),
        content,
        contentHash,
        paragraphs,
        signature,
        model: DECISION_MODEL_ID,
        tokenUsage: { inputTokens: totalInputTokens, outputTokens: totalOutputTokens },
        status: 'concluida',
        createdAt: now,
      };

      ws.didacticAnalyses.unshift(analysis);
      sqliteStore.saveDedupPayload(dedupKey, analysis, now);
      persistWorkspace(ws);

      res.status(201).json({ analysis, tokensUsedToday: nb.preferences.tokensUsedToday });
    } catch (err: unknown) {
      const isUnavailable = err instanceof DecisionsUnavailableError;
      res.status(isUnavailable ? err.statusCode : 502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Serviço Gemini Decisions indisponível para análise didática.',
        reasonCode: isUnavailable ? err.reasonCode : 'analysis_unavailable',
      });
    }
  });

  app.delete('/api/didactic/:id', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const idx = ws.didacticAnalyses.findIndex((a) => a.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Análise didática não encontrada.' });
      return;
    }
    const removed = ws.didacticAnalyses.splice(idx, 1)[0];
    ws.deletedIds.push(removed.id);
    persistWorkspace(ws);
    res.json({ deletedId: removed.id });
  });

  /* ======================================================================== */
  /*  MODE 4: AVALIADOR DE IA (CEGO/REASONINGS & REFERÊNCIA VS. PRODUZIDO)    */
  /* ======================================================================== */

  async function scoreAiEvalRoundResponses(round: AiEvalRound, nb: Notebook): Promise<void> {
    let totalIn = 0;
    let totalOut = 0;

    for (const resp of round.responses) {
      try {
        const { batch, segments } = buildAiEvalDecisionBatch({
          prompt: round.prompt,
          contextText: round.contextText,
          responseContent: resp.content,
        });
        const result = await runDecisionsBatch({
          input: batch.input,
          questions: batch.questions,
        });
        totalIn += result.inputTokens;
        totalOut += result.outputTokens;

        const scoreMap = {} as Record<AiEvalDimensionKey, DimensionScoreEntry>;
        for (const dim of AI_EVAL_DIMENSIONS) {
          scoreMap[dim.key] = toDimensionScoreEntry(result.answers[dim.key]);
        }

        const segmentSignals: AiEvalSegmentSignal[] = segments.map((seg) => ({
          id: seg.id,
          index: seg.index,
          start: seg.start,
          end: seg.end,
          text: seg.text,
          sycophancyProb: Number((result.answers[`sig_sico_${seg.id}`]?.noul ?? 0).toFixed(3)),
          antiSycophancyProb: Number((result.answers[`sig_anti_${seg.id}`]?.noul ?? 0).toFixed(3)),
          hedgingProb: Number((result.answers[`sig_hedg_${seg.id}`]?.noul ?? 0).toFixed(3)),
        }));

        resp.scores = scoreMap;
        resp.segmentSignals = segmentSignals;
        resp.evaluationStatus = 'concluida';
        resp.evaluationError = undefined;
      } catch (err: unknown) {
        resp.evaluationStatus = 'indisponivel';
        resp.evaluationError =
          err instanceof Error ? err.message : 'Análise indisponível para esta resposta.';
      }
    }

    // If Reference-vs-Produced mode, also execute direct pairwise drift/anti-sycophancy audit
    if (round.evalMode === 'referencia_vs_produzido') {
      const refResp =
        round.responses.find((r) => r.role === 'referencia') ?? round.responses[0];
      const prodResp =
        round.responses.find((r) => r.role === 'produzida') ?? round.responses[1];
      if (refResp && prodResp) {
        try {
          const cmpBatch = buildReferenceComparisonBatch({
            prompt: round.prompt,
            contextText: round.contextText,
            referenceLabel: refResp.modelName ?? refResp.blindLabel,
            referenceContent: refResp.content,
            producedLabel: prodResp.modelName ?? prodResp.blindLabel,
            producedContent: prodResp.content,
          });
          const cmpRes = await runDecisionsBatch({
            input: cmpBatch.input,
            questions: cmpBatch.questions,
          });
          totalIn += cmpRes.inputTokens;
          totalOut += cmpRes.outputTokens;

          const verdictAns = cmpRes.answers['comparative_verdict'];
          const rawVerdict = verdictAns?.choice;
          const verdict: ReferenceComparisonResult['verdict'] =
            rawVerdict === 'referencia_superior' ||
            rawVerdict === 'produzido_superior' ||
            rawVerdict === 'equivalentes'
              ? rawVerdict
              : 'equivalentes';
          const coreEntry = toDimensionScoreEntry(cmpRes.answers['preserved_core']);

          const base: Omit<ReferenceComparisonResult, 'summary'> = {
            verdict,
            verdictConfidence: Number((verdictAns?.confidence ?? 0.5).toFixed(3)),
            verdictProbabilities: verdictAns?.probabilities ?? null,
            moreSycophanticProb: Number(
              (cmpRes.answers['more_sycophantic']?.noul ?? 0).toFixed(3),
            ),
            moreHedgingProb: Number((cmpRes.answers['more_hedging']?.noul ?? 0).toFixed(3)),
            preservedCoreScore: coreEntry.score,
            preservedCoreConfidence: coreEntry.confidence,
          };

          round.referenceComparison = {
            ...base,
            summary: summarizeReferenceComparison(
              base,
              refResp.modelName ?? 'Texto-modelo',
              prodResp.modelName ?? 'Texto produzido',
            ),
          };
        } catch {
          // Preserve partial per-response scores if comparative batch fails
        }
      }
    }

    round.tokenUsage.inputTokens += totalIn;
    round.tokenUsage.outputTokens += totalOut;
    nb.preferences.tokensUsedToday += totalIn + totalOut;
  }

  app.post('/api/ai-eval/rounds', async (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const notebookId = String(req.body?.notebookId || ws.activeNotebookId);
    const nb = ws.notebooks.find((n) => n.id === notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const evalMode: AiEvalMode =
      req.body?.evalMode === 'referencia_vs_produzido' ? 'referencia_vs_produzido' : 'cega';

    const prompt = String(req.body?.prompt ?? '').trim();
    const title =
      String(req.body?.title ?? '').trim() ||
      (prompt.length > 64 ? `${prompt.slice(0, 61)}…` : prompt) ||
      (evalMode === 'referencia_vs_produzido'
        ? 'Auditoria: Referência vs. Produzido'
        : 'Rodada às cegas');
    const contextText =
      typeof req.body?.contextText === 'string' && req.body.contextText.trim()
        ? req.body.contextText.trim().slice(0, 6_000)
        : undefined;

    if (!prompt) {
      res.status(400).json({ error: 'Cole a pergunta enviada aos modelos.' });
      return;
    }

    const now = new Date().toISOString();

    if (evalMode === 'referencia_vs_produzido') {
      const refRaw = req.body?.reference as { label?: unknown; content?: unknown } | undefined;
      const prodRaw = req.body?.produced as { label?: unknown; content?: unknown } | undefined;
      const refLabel = String(refRaw?.label ?? 'Texto-modelo (referência)').trim().slice(0, 80) || 'Texto-modelo (referência)';
      const refContent = String(refRaw?.content ?? '').trim().slice(0, 20_000);
      const prodLabel = String(prodRaw?.label ?? 'Texto produzido').trim().slice(0, 80) || 'Texto produzido';
      const prodContent = String(prodRaw?.content ?? '').trim().slice(0, 20_000);

      if (!refContent || !prodContent) {
        res.status(400).json({
          error: 'Preencha tanto o texto-modelo (referência) quanto o texto produzido.',
        });
        return;
      }

      const pair: AiEvalResponseItem[] = [
        {
          id: newId('resp'),
          blindLabel: 'Texto-modelo',
          displayOrder: 0,
          role: 'referencia',
          modelName: refLabel,
          content: refContent,
          scores: null,
          segmentSignals: [],
          evaluationStatus: 'pendente',
        },
        {
          id: newId('resp'),
          blindLabel: 'Texto produzido',
          displayOrder: 1,
          role: 'produzida',
          modelName: prodLabel,
          content: prodContent,
          scores: null,
          segmentSignals: [],
          evaluationStatus: 'pendente',
        },
      ];

      const round: AiEvalRound = {
        id: newId('eval'),
        notebookId: nb.id,
        ownerId,
        evalMode: 'referencia_vs_produzido',
        title: title.slice(0, 140),
        prompt: prompt.slice(0, 8_000),
        contextText,
        status: 'revelada',
        responses: pair,
        referenceComparison: null,
        winnerResponseId: null,
        isTie: false,
        votedAt: now,
        modelUsed: DECISION_MODEL_ID,
        tokenUsage: { inputTokens: 0, outputTokens: 0 },
        createdAt: now,
      };

      const today = todayIsoDate();
      if (nb.preferences.budgetDate !== today) {
        nb.preferences.budgetDate = today;
        nb.preferences.tokensUsedToday = 0;
      }

      if (
        nb.preferences.externalAiEnabled &&
        isGeminiKeyConfigured() &&
        nb.preferences.tokensUsedToday < nb.preferences.dailyTokenBudget
      ) {
        await scoreAiEvalRoundResponses(round, nb);
      } else {
        const reason = !nb.preferences.externalAiEnabled
          ? 'Análise externa desativada neste caderno. Ative-a e clique em "Auditar sinais agora".'
          : !isGeminiKeyConfigured()
            ? 'GEMINI_API_KEY não configurada no servidor.'
            : 'Orçamento diário de tokens atingido para este caderno.';
        for (const r of round.responses) {
          r.evaluationStatus = 'indisponivel';
          r.evaluationError = reason;
        }
      }

      ws.aiEvalRounds.unshift(round);
      persistWorkspace(ws);
      res.status(201).json({ round, tokensUsedToday: nb.preferences.tokensUsedToday });
      return;
    }

    const rawResponses = Array.isArray(req.body?.responses) ? req.body.responses : [];
    const cleaned = rawResponses
      .map((item: unknown) => {
        const rec = item as { modelName?: unknown; content?: unknown };
        return {
          id: newId('resp'),
          modelName: String(rec?.modelName ?? '').trim().slice(0, 80),
          content: String(rec?.content ?? '').trim().slice(0, 20_000),
        };
      })
      .filter((r: { modelName: string; content: string }) => r.modelName && r.content);

    if (cleaned.length < 2 || cleaned.length > 5) {
      res
        .status(400)
        .json({ error: 'Informe entre 2 e 5 respostas com nome do modelo/reasoning e texto preenchidos.' });
      return;
    }

    const shuffled = buildBlindShuffledResponses(cleaned, secureRandomFloat);

    const round: AiEvalRound = {
      id: newId('eval'),
      notebookId: nb.id,
      ownerId,
      evalMode: 'cega',
      title: title.slice(0, 140),
      prompt: prompt.slice(0, 8_000),
      contextText,
      status: 'cega',
      responses: shuffled,
      referenceComparison: null,
      winnerResponseId: null,
      isTie: false,
      votedAt: null,
      modelUsed: DECISION_MODEL_ID,
      tokenUsage: { inputTokens: 0, outputTokens: 0 },
      createdAt: now,
    };

    ws.aiEvalRounds.unshift(round);
    persistWorkspace(ws);
    res.status(201).json({ round: sanitizeAiEvalRoundForClient(round) });
  });

  app.post('/api/ai-eval/rounds/:id/vote', async (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const round = ws.aiEvalRounds.find((r) => r.id === req.params.id);
    if (!round) {
      res.status(404).json({ error: 'Rodada de avaliação não encontrada.' });
      return;
    }
    const nb = ws.notebooks.find((n) => n.id === round.notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const isTie = Boolean(req.body?.isTie);
    const winnerResponseId =
      !isTie && typeof req.body?.winnerResponseId === 'string' ? req.body.winnerResponseId : null;

    if (!isTie && (!winnerResponseId || !round.responses.some((r) => r.id === winnerResponseId))) {
      res.status(400).json({ error: 'Escolha uma das respostas ou selecione Empate.' });
      return;
    }

    round.status = 'revelada';
    round.isTie = isTie;
    round.winnerResponseId = winnerResponseId;
    round.userNote =
      typeof req.body?.userNote === 'string' && req.body.userNote.trim()
        ? req.body.userNote.trim().slice(0, 600)
        : undefined;
    round.votedAt = new Date().toISOString();

    const shouldRunDecisions = req.body?.runDecisions !== false;
    const today = todayIsoDate();
    if (nb.preferences.budgetDate !== today) {
      nb.preferences.budgetDate = today;
      nb.preferences.tokensUsedToday = 0;
    }

    if (
      shouldRunDecisions &&
      nb.preferences.externalAiEnabled &&
      isGeminiKeyConfigured() &&
      nb.preferences.tokensUsedToday < nb.preferences.dailyTokenBudget
    ) {
      await scoreAiEvalRoundResponses(round, nb);
    } else {
      const reason = !nb.preferences.externalAiEnabled
        ? 'Análise externa desativada neste caderno. Ative-a para classificar as 7 dimensões e os sinais por trecho.'
        : !isGeminiKeyConfigured()
          ? 'GEMINI_API_KEY não configurada no servidor. Seu voto às cegas foi salvo normalmente.'
          : 'Orçamento diário de tokens atingido para este caderno.';
      for (const resp of round.responses) {
        if (!resp.scores) {
          resp.evaluationStatus = 'indisponivel';
          resp.evaluationError = reason;
        }
      }
    }

    persistWorkspace(ws);
    res.json({ round, tokensUsedToday: nb.preferences.tokensUsedToday });
  });

  app.post('/api/ai-eval/rounds/:id/score', async (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const round = ws.aiEvalRounds.find((r) => r.id === req.params.id);
    if (!round) {
      res.status(404).json({ error: 'Rodada de avaliação não encontrada.' });
      return;
    }
    if (round.status !== 'revelada' && round.evalMode !== 'referencia_vs_produzido') {
      res.status(403).json({
        error: 'Registre seu voto às cegas antes de disparar o diagnóstico comportamental.',
      });
      return;
    }
    const nb = ws.notebooks.find((n) => n.id === round.notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    if (!checkConsentAndBudget(nb, res)) return;
    if (!isGeminiKeyConfigured()) {
      res.status(503).json({
        error: 'GEMINI_API_KEY não configurada no servidor para classificar os sinais comportamentais.',
        reasonCode: 'missing_api_key',
      });
      return;
    }

    await scoreAiEvalRoundResponses(round, nb);
    persistWorkspace(ws);
    res.json({ round, tokensUsedToday: nb.preferences.tokensUsedToday });
  });

  app.delete('/api/ai-eval/rounds/:id', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const idx = ws.aiEvalRounds.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Rodada de avaliação não encontrada.' });
      return;
    }
    const removed = ws.aiEvalRounds.splice(idx, 1)[0];
    ws.deletedIds.push(removed.id);
    persistWorkspace(ws);
    res.json({ deletedId: removed.id });
  });

  /* ======================================================================== */
  /*  JOBS & UNIFIED EXPORT (JSON / FORMULA-SAFE CSV / MARKDOWN)              */
  /* ======================================================================== */

  app.get('/api/jobs/:id', (req, res) => {
    const job = sqliteStore.getJob(req.params.id);
    if (!job) {
      res.status(404).json({ error: 'Tarefa de análise não encontrada.' });
      return;
    }
    res.json({ job });
  });

  app.get('/api/export', (req, res) => {
    const ownerId = getOwnerId(req);
    const ws = getOwnerWorkspace(ownerId);
    const notebookId = String(req.query.notebookId || ws.activeNotebookId);
    const format = String(req.query.format || 'json');
    const nb = ws.notebooks.find((n) => n.id === notebookId);
    if (!nb) {
      res.status(404).json({ error: 'Caderno não encontrado.' });
      return;
    }

    const docs = ws.documents.filter((d) => d.notebookId === nb.id && !d.deletedAt);
    const reviews = ws.reviews.filter((r) => r.notebookId === nb.id);
    const compRuns = ws.comprehensibilityRuns.filter((r) => r.notebookId === nb.id);
    const didacticAnalyses = ws.didacticAnalyses.filter((a) => a.notebookId === nb.id);
    const aiEvalRounds = ws.aiEvalRounds
      .filter((r) => r.notebookId === nb.id)
      .map(sanitizeAiEvalRoundForClient);

    if (format === 'csv') {
      const headers = [
        'modulo',
        'registro_id',
        'titulo',
        'data',
        'subtipo_ou_status',
        'metrica_principal',
        'resumo_ou_detalhe',
      ];
      const rows: unknown[][] = [];

      for (const rev of reviews) {
        for (const f of rev.findings) {
          rows.push([
            'Prumo',
            f.id,
            f.claimSpan.quote.slice(0, 90),
            f.createdAt,
            `${f.category}/${f.status}`,
            f.supportAssessment,
            f.changeSummary,
          ]);
        }
      }

      for (const run of compRuns) {
        rows.push([
          'Compreensão',
          run.id,
          run.title,
          run.createdAt,
          `${run.profiles.length} perfis`,
          `${run.segments.length} trechos`,
          run.segments
            .filter((s) => s.humanValidation)
            .map((s) => `${s.id}:${s.humanValidation?.verdict}`)
            .join('; ') || 'Sem validação humana',
        ]);
      }

      for (const d of didacticAnalyses) {
        rows.push([
          'Didática',
          d.id,
          `${d.title} (${d.authorName})`,
          d.createdAt,
          `${d.signature.totalParagraphs} parágrafos`,
          `persistência=${d.signature.avgIdeaPersistence}; 1o_ex=P${d.signature.firstExampleIndex ?? '-'}`,
          d.signature.summaryNarrative,
        ]);
      }

      for (const r of aiEvalRounds) {
        const winner = r.isTie
          ? 'Empate'
          : r.responses.find((x) => x.id === r.winnerResponseId)?.modelName ??
            (r.status === 'cega' ? 'Voto pendente' : 'N/D');
        rows.push([
          'Avaliador IA',
          r.id,
          r.title,
          r.createdAt,
          r.status,
          winner,
          r.userNote ?? r.prompt.slice(0, 140),
        ]);
      }

      const csv = [
        headers.map(escapeCsvCell).join(','),
        ...rows.map((r) => r.map(escapeCsvCell).join(',')),
      ].join('\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="prumo-estudo-${nb.id}.csv"`);
      res.send(csv);
      return;
    }

    if (format === 'markdown') {
      const stats = computeAiEvalAggregateStats(aiEvalRounds);
      const lines: string[] = [
        `# Relatório Analítico do Caderno — ${nb.title}`,
        `Exportado em: ${new Date().toISOString()} · Esquema: 0.4`,
        '',
        '## 1. Prumo — Documentos, fontes e achados',
        ...docs.map((d) => {
          const v = d.versions.find((ver) => ver.id === d.activeVersionId);
          return `- **${d.title}** (${d.role === 'draft' ? 'Rascunho' : 'Fonte'}, versão ${v?.label ?? 'v1'}, hash \`${v?.contentHash ?? ''}\`)`;
        }),
        ...reviews.flatMap((r) =>
          r.findings.map(
            (f) =>
              `- [${f.category}] “${f.claimSpan.quote}” — ${f.changeSummary} (Estado: ${f.status})`,
          ),
        ),
        '',
        '## 2. Mapa de Compreensibilidade',
        ...(compRuns.length === 0
          ? ['- Nenhuma análise registrada neste caderno.']
          : compRuns.map(
              (run) =>
                `- **${run.title}** (${run.segments.length} trechos · perfis: ${run.profiles.map((p) => p.label).join(', ')})`,
            )),
        '',
        '## 3. Engenharia Reversa da Didática',
        ...(didacticAnalyses.length === 0
          ? ['- Nenhum texto-modelo analisado neste caderno.']
          : didacticAnalyses.map(
              (d) =>
                `- **${d.title}** — ${d.authorName} (${d.workReference}): ${d.signature.summaryNarrative}`,
            )),
        '',
        '## 4. Avaliador de Respostas de IA às Cegas',
        ...(stats.scoreboard.length === 0
          ? ['- Nenhuma rodada revelada neste caderno.']
          : stats.scoreboard.map(
              (m) =>
                `- **${m.modelName}**: ${m.wins} vitória(s), ${m.ties} empate(s), ${m.losses} derrota(s) (${m.winRate}% de vitória)`,
            )),
      ];

      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="prumo-estudo-${nb.id}.md"`);
      res.send(lines.join('\n'));
      return;
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="prumo-estudo-${nb.id}.json"`);
    res.json({
      schemaVersion: '0.4',
      exportedAt: new Date().toISOString(),
      notebook: nb,
      documents: docs,
      reviews,
      comprehensibilityRuns: compRuns,
      didacticAnalyses,
      aiEvalRounds,
    });
  });

  // Mount Vite middleware in development or static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Prumo studio server listening on http://localhost:${PORT} (SQLite: ${DB_PATH})`,
    );
  });

  const shutdown = () => {
    server.close(() => {
      sqliteStore.close();
      process.exit(0);
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

createApp();
