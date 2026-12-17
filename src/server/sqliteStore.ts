import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  AiEvalRound,
  AnalysisJob,
  ComprehensibilityRun,
  DidacticAnalysis,
  DocumentRecord,
  DocumentVersion,
  Notebook,
  PrumoFinding,
  PrumoReviewRun,
} from '../types/prumoTrama';
import { createSeedWorkspace, type OwnerWorkspaceStore } from './seedData';

export interface SqliteStoreStats {
  dbPath: string;
  owners: number;
  notebooks: number;
  documents: number;
  versions: number;
  reviews: number;
  findings: number;
  comprehensibilityRuns: number;
  didacticAnalyses: number;
  aiEvalRounds: number;
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SqliteWorkspaceStore {
  private readonly db: DatabaseSync;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = path.resolve(dbPath);
    const parentDir = path.dirname(this.dbPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');

    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS owners (
        owner_id TEXT PRIMARY KEY,
        active_notebook_id TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notebooks (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        preferences_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id) REFERENCES owners(owner_id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_notebooks_owner ON notebooks(owner_id, position);

      CREATE TABLE IF NOT EXISTS documents (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        role TEXT NOT NULL,
        title TEXT NOT NULL,
        source_kind TEXT,
        active_version_id TEXT NOT NULL,
        included_in_scope INTEGER NOT NULL DEFAULT 1,
        deleted_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id, notebook_id) REFERENCES notebooks(owner_id, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_documents_owner_nb ON documents(owner_id, notebook_id, position);

      CREATE TABLE IF NOT EXISTS document_versions (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        document_id TEXT NOT NULL,
        version_number INTEGER NOT NULL,
        label TEXT NOT NULL,
        content TEXT NOT NULL,
        turns_json TEXT,
        previous_version_id TEXT,
        author TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        summary_note TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id, document_id) REFERENCES documents(owner_id, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_versions_document ON document_versions(owner_id, document_id, version_number);

      CREATE TABLE IF NOT EXISTS prumo_reviews (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        draft_document_id TEXT NOT NULL,
        draft_version_id TEXT NOT NULL,
        source_version_ids_json TEXT NOT NULL,
        mode TEXT NOT NULL,
        coverage TEXT NOT NULL,
        status TEXT NOT NULL,
        error_message TEXT,
        model TEXT NOT NULL,
        rubric_version TEXT NOT NULL,
        token_usage_json TEXT NOT NULL,
        deduplicated INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id, notebook_id) REFERENCES notebooks(owner_id, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_reviews_owner_nb ON prumo_reviews(owner_id, notebook_id, position);

      CREATE TABLE IF NOT EXISTS prumo_findings (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        review_id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        draft_document_id TEXT NOT NULL,
        draft_version_id TEXT NOT NULL,
        category TEXT NOT NULL,
        rule_key TEXT NOT NULL,
        claim_span_json TEXT NOT NULL,
        change_summary TEXT NOT NULL,
        added_judgment TEXT,
        support_assessment TEXT NOT NULL,
        speech_act_origin TEXT,
        evidences_json TEXT NOT NULL,
        coverage TEXT NOT NULL,
        excluded_sources_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL,
        is_provisional INTEGER NOT NULL DEFAULT 1,
        model_used TEXT NOT NULL,
        decision_probabilities_json TEXT,
        decision_history_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id, review_id) REFERENCES prumo_reviews(owner_id, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_findings_review ON prumo_findings(owner_id, review_id, position);

      CREATE TABLE IF NOT EXISTS comprehensibility_runs (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        title TEXT NOT NULL,
        source_document_id TEXT,
        source_version_id TEXT,
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        model TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id, notebook_id) REFERENCES notebooks(owner_id, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_comp_owner_nb ON comprehensibility_runs(owner_id, notebook_id, position);

      CREATE TABLE IF NOT EXISTS didactic_analyses (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        title TEXT NOT NULL,
        author_name TEXT NOT NULL,
        work_reference TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        status TEXT NOT NULL,
        model TEXT NOT NULL,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id, notebook_id) REFERENCES notebooks(owner_id, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_didactic_owner_nb ON didactic_analyses(owner_id, notebook_id, position);

      CREATE TABLE IF NOT EXISTS ai_eval_rounds (
        owner_id TEXT NOT NULL,
        id TEXT NOT NULL,
        notebook_id TEXT NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL,
        winner_response_id TEXT,
        is_tie INTEGER NOT NULL DEFAULT 0,
        is_demo INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        voted_at TEXT,
        payload_json TEXT NOT NULL,
        position INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (owner_id, id),
        FOREIGN KEY (owner_id, notebook_id) REFERENCES notebooks(owner_id, id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_aieval_owner_nb ON ai_eval_rounds(owner_id, notebook_id, position);

      CREATE TABLE IF NOT EXISTS command_receipts (
        owner_id TEXT NOT NULL,
        command_id TEXT NOT NULL,
        receipt_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, command_id),
        FOREIGN KEY (owner_id) REFERENCES owners(owner_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS deleted_tombstones (
        owner_id TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        deleted_at TEXT NOT NULL,
        PRIMARY KEY (owner_id, entity_id),
        FOREIGN KEY (owner_id) REFERENCES owners(owner_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS analysis_jobs (
        id TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS dedup_cache (
        cache_key TEXT PRIMARY KEY,
        payload_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
    `);
  }

  private runTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors
      }
      throw err;
    }
  }

  public getOwnerWorkspace(ownerId: string): OwnerWorkspaceStore {
    const ownerRow = this.db
      .prepare('SELECT owner_id, active_notebook_id FROM owners WHERE owner_id = ?')
      .get(ownerId) as { owner_id: string; active_notebook_id: string } | undefined;

    if (!ownerRow) {
      const seeded = createSeedWorkspace(ownerId);
      this.saveOwnerWorkspace(seeded);
      return seeded;
    }

    const notebookRows = this.db
      .prepare(
        `SELECT id, owner_id, title, description, preferences_json, created_at, updated_at
         FROM notebooks WHERE owner_id = ? ORDER BY position ASC`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;

    const notebooks: Notebook[] = notebookRows.map((row) => ({
      id: String(row.id),
      ownerId: String(row.owner_id),
      title: String(row.title),
      description: String(row.description),
      preferences: safeJsonParse(row.preferences_json, {
        reviewMode: 'manual' as const,
        externalAiEnabled: false,
        authorizedSourceIds: [],
        dailyTokenBudget: 250_000,
        tokensUsedToday: 0,
        budgetDate: new Date().toISOString().slice(0, 10),
      }),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    }));

    const docRows = this.db
      .prepare(
        `SELECT id, notebook_id, owner_id, role, title, source_kind, active_version_id,
                included_in_scope, deleted_at, created_at, updated_at
         FROM documents WHERE owner_id = ? ORDER BY position ASC`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;

    const versionRows = this.db
      .prepare(
        `SELECT id, document_id, version_number, label, content, turns_json,
                previous_version_id, author, content_hash, summary_note, created_at
         FROM document_versions WHERE owner_id = ? ORDER BY version_number ASC`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;

    const versionsByDoc = new Map<string, DocumentVersion[]>();
    for (const row of versionRows) {
      const docId = String(row.document_id);
      const list = versionsByDoc.get(docId) ?? [];
      list.push({
        id: String(row.id),
        documentId: docId,
        versionNumber: Number(row.version_number),
        label: String(row.label),
        content: String(row.content),
        turns: row.turns_json ? safeJsonParse(row.turns_json, undefined) : undefined,
        previousVersionId: row.previous_version_id ? String(row.previous_version_id) : null,
        author: String(row.author),
        contentHash: String(row.content_hash),
        summaryNote: row.summary_note ? String(row.summary_note) : undefined,
        createdAt: String(row.created_at),
      });
      versionsByDoc.set(docId, list);
    }

    const documents: DocumentRecord[] = docRows.map((row) => {
      const id = String(row.id);
      return {
        id,
        notebookId: String(row.notebook_id),
        ownerId: String(row.owner_id),
        role: row.role === 'draft' ? 'draft' : 'source',
        title: String(row.title),
        sourceKind: row.source_kind ? (String(row.source_kind) as DocumentRecord['sourceKind']) : undefined,
        activeVersionId: String(row.active_version_id),
        versions: versionsByDoc.get(id) ?? [],
        includedInScope: Number(row.included_in_scope) === 1,
        deletedAt: row.deleted_at ? String(row.deleted_at) : undefined,
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
    });

    const reviewRows = this.db
      .prepare(
        `SELECT id, notebook_id, owner_id, draft_document_id, draft_version_id,
                source_version_ids_json, mode, coverage, status, error_message,
                model, rubric_version, token_usage_json, deduplicated, created_at
         FROM prumo_reviews WHERE owner_id = ? ORDER BY position ASC`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;

    const findingRows = this.db
      .prepare(
        `SELECT id, review_id, notebook_id, draft_document_id, draft_version_id,
                category, rule_key, claim_span_json, change_summary, added_judgment,
                support_assessment, speech_act_origin, evidences_json, coverage,
                excluded_sources_count, status, is_provisional,
                model_used, decision_probabilities_json, decision_history_json, created_at
         FROM prumo_findings WHERE owner_id = ? ORDER BY position ASC`,
      )
      .all(ownerId) as Array<Record<string, unknown>>;

    const findingsByReview = new Map<string, PrumoFinding[]>();
    for (const row of findingRows) {
      const reviewId = String(row.review_id);
      const list = findingsByReview.get(reviewId) ?? [];
      list.push({
        id: String(row.id),
        reviewId,
        notebookId: String(row.notebook_id),
        draftDocumentId: String(row.draft_document_id),
        draftVersionId: String(row.draft_version_id),
        category: String(row.category) as PrumoFinding['category'],
        ruleKey: String(row.rule_key),
        claimSpan: safeJsonParse(row.claim_span_json, {
          documentId: String(row.draft_document_id),
          versionId: String(row.draft_version_id),
          start: 0,
          end: 0,
          quote: '',
        }),
        changeSummary: String(row.change_summary),
        addedJudgment: row.added_judgment ? String(row.added_judgment) : undefined,
        supportAssessment: String(row.support_assessment) as PrumoFinding['supportAssessment'],
        speechActOrigin: row.speech_act_origin ? String(row.speech_act_origin) : undefined,
        evidences: safeJsonParse(row.evidences_json, []),
        coverage: String(row.coverage) as PrumoFinding['coverage'],
        excludedSourcesCount: Number(row.excluded_sources_count),
        status: String(row.status) as PrumoFinding['status'],
        isProvisional: Number(row.is_provisional) === 1,
        modelUsed: String(row.model_used),
        decisionProbabilities: row.decision_probabilities_json
          ? safeJsonParse(row.decision_probabilities_json, undefined)
          : undefined,
        decisionHistory: safeJsonParse(row.decision_history_json, []),
        createdAt: String(row.created_at),
      });
      findingsByReview.set(reviewId, list);
    }

    const reviews: PrumoReviewRun[] = reviewRows.map((row) => {
      const id = String(row.id);
      return {
        id,
        notebookId: String(row.notebook_id),
        ownerId: String(row.owner_id),
        draftDocumentId: String(row.draft_document_id),
        draftVersionId: String(row.draft_version_id),
        sourceVersionIds: safeJsonParse(row.source_version_ids_json, []),
        mode: String(row.mode) as PrumoReviewRun['mode'],
        coverage: String(row.coverage) as PrumoReviewRun['coverage'],
        status: String(row.status) as PrumoReviewRun['status'],
        errorMessage: row.error_message ? String(row.error_message) : undefined,
        model: String(row.model),
        rubricVersion: String(row.rubric_version),
        tokenUsage: safeJsonParse(row.token_usage_json, { inputTokens: 0, outputTokens: 0 }),
        deduplicated: Number(row.deduplicated) === 1 ? true : undefined,
        createdAt: String(row.created_at),
        findings: findingsByReview.get(id) ?? [],
      };
    });

    const compRows = this.db
      .prepare('SELECT payload_json FROM comprehensibility_runs WHERE owner_id = ? ORDER BY position ASC')
      .all(ownerId) as Array<{ payload_json: string }>;
    const comprehensibilityRuns = compRows
      .map((r) => safeJsonParse<ComprehensibilityRun | null>(r.payload_json, null))
      .filter((x): x is ComprehensibilityRun => x !== null);

    const didRows = this.db
      .prepare('SELECT payload_json FROM didactic_analyses WHERE owner_id = ? ORDER BY position ASC')
      .all(ownerId) as Array<{ payload_json: string }>;
    const didacticAnalyses = didRows
      .map((r) => safeJsonParse<DidacticAnalysis | null>(r.payload_json, null))
      .filter((x): x is DidacticAnalysis => x !== null);

    const evalRows = this.db
      .prepare('SELECT payload_json FROM ai_eval_rounds WHERE owner_id = ? ORDER BY position ASC')
      .all(ownerId) as Array<{ payload_json: string }>;
    const aiEvalRounds = evalRows
      .map((r) => safeJsonParse<AiEvalRound | null>(r.payload_json, null))
      .filter((x): x is AiEvalRound => x !== null);

    const receiptRows = this.db
      .prepare('SELECT command_id, receipt_json FROM command_receipts WHERE owner_id = ?')
      .all(ownerId) as Array<{ command_id: string; receipt_json: string }>;
    const commandReceipts: Record<string, unknown> = {};
    for (const row of receiptRows) {
      commandReceipts[row.command_id] = safeJsonParse(row.receipt_json, null);
    }

    const deletedRows = this.db
      .prepare('SELECT entity_id FROM deleted_tombstones WHERE owner_id = ?')
      .all(ownerId) as Array<{ entity_id: string }>;
    const deletedIds = deletedRows.map((r) => r.entity_id);

    // If upgrading from a previous SQLite database that lacked the 3 new tables' demo items,
    // seed demo entries once for the default demo notebook if all three are empty.
    const defaultNb = notebooks.find((n) => n.id === 'nb_demo_principal');
    if (
      defaultNb &&
      comprehensibilityRuns.length === 0 &&
      didacticAnalyses.length === 0 &&
      aiEvalRounds.length === 0 &&
      !deletedIds.includes('comp_demo_expertise')
    ) {
      const freshSeed = createSeedWorkspace(ownerId);
      const upgraded: OwnerWorkspaceStore = {
        ownerId,
        notebooks,
        activeNotebookId: ownerRow.active_notebook_id,
        documents,
        reviews,
        comprehensibilityRuns: freshSeed.comprehensibilityRuns,
        didacticAnalyses: freshSeed.didacticAnalyses,
        aiEvalRounds: freshSeed.aiEvalRounds,
        commandReceipts,
        deletedIds,
      };
      this.saveOwnerWorkspace(upgraded);
      return upgraded;
    }

    return {
      ownerId,
      notebooks,
      activeNotebookId: ownerRow.active_notebook_id,
      documents,
      reviews,
      comprehensibilityRuns,
      didacticAnalyses,
      aiEvalRounds,
      commandReceipts,
      deletedIds,
    };
  }

  public saveOwnerWorkspace(ws: OwnerWorkspaceStore): void {
    const now = new Date().toISOString();
    this.runTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO owners (owner_id, active_notebook_id, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(owner_id) DO UPDATE SET
             active_notebook_id = excluded.active_notebook_id,
             updated_at = excluded.updated_at`,
        )
        .run(ws.ownerId, ws.activeNotebookId, now);

      this.db.prepare('DELETE FROM notebooks WHERE owner_id = ?').run(ws.ownerId);
      this.db.prepare('DELETE FROM command_receipts WHERE owner_id = ?').run(ws.ownerId);
      this.db.prepare('DELETE FROM deleted_tombstones WHERE owner_id = ?').run(ws.ownerId);

      const insertNotebook = this.db.prepare(
        `INSERT INTO notebooks (owner_id, id, title, description, preferences_json, created_at, updated_at, position)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      ws.notebooks.forEach((nb, idx) => {
        insertNotebook.run(
          ws.ownerId,
          nb.id,
          nb.title,
          nb.description,
          JSON.stringify(nb.preferences),
          nb.createdAt,
          nb.updatedAt,
          idx,
        );
      });

      const insertDoc = this.db.prepare(
        `INSERT INTO documents (
           owner_id, id, notebook_id, role, title, source_kind, active_version_id,
           included_in_scope, deleted_at, created_at, updated_at, position
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertVersion = this.db.prepare(
        `INSERT INTO document_versions (
           owner_id, id, document_id, version_number, label, content, turns_json,
           previous_version_id, author, content_hash, summary_note, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      ws.documents.forEach((doc, idx) => {
        insertDoc.run(
          ws.ownerId,
          doc.id,
          doc.notebookId,
          doc.role,
          doc.title,
          doc.sourceKind ?? null,
          doc.activeVersionId,
          doc.includedInScope ? 1 : 0,
          doc.deletedAt ?? null,
          doc.createdAt,
          doc.updatedAt,
          idx,
        );
        for (const ver of doc.versions) {
          insertVersion.run(
            ws.ownerId,
            ver.id,
            doc.id,
            ver.versionNumber,
            ver.label,
            ver.content,
            ver.turns ? JSON.stringify(ver.turns) : null,
            ver.previousVersionId ?? null,
            ver.author,
            ver.contentHash,
            ver.summaryNote ?? null,
            ver.createdAt,
          );
        }
      });

      const insertReview = this.db.prepare(
        `INSERT INTO prumo_reviews (
           owner_id, id, notebook_id, draft_document_id, draft_version_id,
           source_version_ids_json, mode, coverage, status, error_message,
           model, rubric_version, token_usage_json, deduplicated, created_at, position
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insertFinding = this.db.prepare(
        `INSERT INTO prumo_findings (
           owner_id, id, review_id, notebook_id, draft_document_id, draft_version_id,
           category, rule_key, claim_span_json, change_summary, added_judgment,
           support_assessment, speech_act_origin, evidences_json, coverage,
           excluded_sources_count, status, is_provisional,
           model_used, decision_probabilities_json, decision_history_json, created_at, position
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );

      ws.reviews.forEach((rev, idx) => {
        insertReview.run(
          ws.ownerId,
          rev.id,
          rev.notebookId,
          rev.draftDocumentId,
          rev.draftVersionId,
          JSON.stringify(rev.sourceVersionIds),
          rev.mode,
          rev.coverage,
          rev.status,
          rev.errorMessage ?? null,
          rev.model,
          rev.rubricVersion,
          JSON.stringify(rev.tokenUsage),
          rev.deduplicated ? 1 : 0,
          rev.createdAt,
          idx,
        );
        rev.findings.forEach((f, fIdx) => {
          insertFinding.run(
            ws.ownerId,
            f.id,
            rev.id,
            f.notebookId,
            f.draftDocumentId,
            f.draftVersionId,
            f.category,
            f.ruleKey,
            JSON.stringify(f.claimSpan),
            f.changeSummary,
            f.addedJudgment ?? null,
            f.supportAssessment,
            f.speechActOrigin ?? null,
            JSON.stringify(f.evidences),
            f.coverage,
            f.excludedSourcesCount,
            f.status,
            f.isProvisional ? 1 : 0,
            f.modelUsed,
            f.decisionProbabilities ? JSON.stringify(f.decisionProbabilities) : null,
            JSON.stringify(f.decisionHistory),
            f.createdAt,
            fIdx,
          );
        });
      });

      const insertComp = this.db.prepare(
        `INSERT INTO comprehensibility_runs (
           owner_id, id, notebook_id, title, source_document_id, source_version_id,
           content_hash, status, model, is_demo, created_at, payload_json, position
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      ws.comprehensibilityRuns.forEach((run, idx) => {
        insertComp.run(
          ws.ownerId,
          run.id,
          run.notebookId,
          run.title,
          run.sourceDocumentId ?? null,
          run.sourceVersionId ?? null,
          run.contentHash,
          run.status,
          run.model,
          run.isDemo ? 1 : 0,
          run.createdAt,
          JSON.stringify(run),
          idx,
        );
      });

      const insertDidactic = this.db.prepare(
        `INSERT INTO didactic_analyses (
           owner_id, id, notebook_id, title, author_name, work_reference,
           content_hash, status, model, is_demo, created_at, payload_json, position
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      ws.didacticAnalyses.forEach((item, idx) => {
        insertDidactic.run(
          ws.ownerId,
          item.id,
          item.notebookId,
          item.title,
          item.authorName,
          item.workReference,
          item.contentHash,
          item.status,
          item.model,
          item.isDemo ? 1 : 0,
          item.createdAt,
          JSON.stringify(item),
          idx,
        );
      });

      const insertEval = this.db.prepare(
        `INSERT INTO ai_eval_rounds (
           owner_id, id, notebook_id, title, status, winner_response_id,
           is_tie, is_demo, created_at, voted_at, payload_json, position
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      ws.aiEvalRounds.forEach((round, idx) => {
        insertEval.run(
          ws.ownerId,
          round.id,
          round.notebookId,
          round.title,
          round.status,
          round.winnerResponseId ?? null,
          round.isTie ? 1 : 0,
          round.isDemo ? 1 : 0,
          round.createdAt,
          round.votedAt ?? null,
          JSON.stringify(round),
          idx,
        );
      });

      const insertReceipt = this.db.prepare(
        `INSERT INTO command_receipts (owner_id, command_id, receipt_json, created_at)
         VALUES (?, ?, ?, ?)`,
      );
      for (const [cmdId, receipt] of Object.entries(ws.commandReceipts)) {
        insertReceipt.run(ws.ownerId, cmdId, JSON.stringify(receipt), now);
      }

      const insertTombstone = this.db.prepare(
        `INSERT OR IGNORE INTO deleted_tombstones (owner_id, entity_id, deleted_at)
         VALUES (?, ?, ?)`,
      );
      for (const entityId of ws.deletedIds) {
        insertTombstone.run(ws.ownerId, entityId, now);
      }
    });
  }

  public isEntityDeleted(ownerId: string, entityId: string): boolean {
    const row = this.db
      .prepare('SELECT 1 AS found FROM deleted_tombstones WHERE owner_id = ? AND entity_id = ?')
      .get(ownerId, entityId) as { found: number } | undefined;
    return Boolean(row?.found);
  }

  public getJob(jobId: string): AnalysisJob | null {
    const row = this.db
      .prepare('SELECT payload_json FROM analysis_jobs WHERE id = ?')
      .get(jobId) as { payload_json: string } | undefined;
    return row ? safeJsonParse<AnalysisJob | null>(row.payload_json, null) : null;
  }

  public saveJob(job: AnalysisJob): void {
    this.db
      .prepare(
        `INSERT INTO analysis_jobs (id, payload_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`,
      )
      .run(job.id, JSON.stringify(job), job.updatedAt);
  }

  public getDedupPayload<T>(cacheKey: string): { payload: T; createdAt: string } | null {
    // Support both current payload_json and legacy review_json column gracefully
    const cols = this.db.prepare('PRAGMA table_info(dedup_cache)').all() as Array<{ name: string }>;
    const colName = cols.some((c) => c.name === 'payload_json') ? 'payload_json' : 'review_json';
    const row = this.db
      .prepare(`SELECT ${colName} AS data_json, created_at FROM dedup_cache WHERE cache_key = ?`)
      .get(cacheKey) as { data_json: string; created_at: string } | undefined;
    if (!row) return null;
    const payload = safeJsonParse<T | null>(row.data_json, null);
    return payload ? { payload, createdAt: row.created_at } : null;
  }

  public saveDedupPayload<T>(cacheKey: string, payload: T, createdAt: string): void {
    const cols = this.db.prepare('PRAGMA table_info(dedup_cache)').all() as Array<{ name: string }>;
    const colName = cols.some((c) => c.name === 'payload_json') ? 'payload_json' : 'review_json';
    this.db
      .prepare(
        `INSERT INTO dedup_cache (cache_key, ${colName}, created_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET
           ${colName} = excluded.${colName},
           created_at = excluded.created_at`,
      )
      .run(cacheKey, JSON.stringify(payload), createdAt);
  }

  public getStats(): SqliteStoreStats {
    const ALLOWED_TABLES = new Set([
      'owners',
      'notebooks',
      'documents',
      'document_versions',
      'prumo_reviews',
      'prumo_findings',
      'comprehensibility_runs',
      'didactic_analyses',
      'ai_eval_rounds',
    ]);
    const count = (table: string): number => {
      if (!ALLOWED_TABLES.has(table)) {
        throw new Error(`Invalid table name: ${table}`);
      }
      const row = this.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get() as {
        count: number;
      };
      return Number(row?.count ?? 0);
    };
    return {
      dbPath: this.dbPath,
      owners: count('owners'),
      notebooks: count('notebooks'),
      documents: count('documents'),
      versions: count('document_versions'),
      reviews: count('prumo_reviews'),
      findings: count('prumo_findings'),
      comprehensibilityRuns: count('comprehensibility_runs'),
      didacticAnalyses: count('didactic_analyses'),
      aiEvalRounds: count('ai_eval_rounds'),
    };
  }

  public close(): void {
    this.db.close();
  }
}
