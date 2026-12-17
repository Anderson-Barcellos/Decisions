import type {
  AiEvalRound,
  BootstrapPayload,
  ComprehensibilityRun,
  ComprehensibilitySegment,
  DidacticAnalysis,
  DocumentRecord,
  DocumentVersion,
  FindingDecisionType,
  Notebook,
  PrumoFinding,
  PrumoReviewRun,
  PrumoStartMode,
  ReaderProfile,
  SourceTurn,
} from '../types/prumoTrama';
import {
  enqueuePendingMutation,
  listPendingMutations,
  removePendingMutation,
} from './offlineStore';

export class ApiRequestError extends Error {
  status: number;
  payload: Record<string, unknown>;
  isNetworkError: boolean;

  constructor(
    message: string,
    status: number,
    payload: Record<string, unknown> = {},
    isNetworkError = false,
  ) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.payload = payload;
    this.isNetworkError = isNetworkError;
  }
}

export function createCommandId(prefix = 'cmd'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

async function apiFetch<T>(
  ownerId: string,
  url: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: Record<string, unknown>;
    queueOnOffline?: boolean;
    commandId?: string;
  } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Prumo-Owner': ownerId,
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) {
      throw new ApiRequestError(
        typeof data.error === 'string' ? data.error : `Erro HTTP ${res.status}`,
        res.status,
        data,
      );
    }
    return data as T;
  } catch (err) {
    if (err instanceof ApiRequestError) throw err;
    if (options.queueOnOffline && method !== 'GET' && options.body) {
      await enqueuePendingMutation({
        id: options.commandId ?? createCommandId('offline'),
        ownerId,
        endpoint: url,
        method,
        body: options.body,
        createdAt: new Date().toISOString(),
      });
    }
    throw new ApiRequestError(
      'Conexão interrompida. Alteração guardada neste dispositivo para sincronizar depois.',
      0,
      {},
      true,
    );
  }
}

export async function flushPendingQueue(
  ownerId: string,
): Promise<{ synced: number; remaining: number }> {
  const items = await listPendingMutations(ownerId);
  let synced = 0;
  for (const item of items) {
    try {
      await apiFetch(ownerId, item.endpoint, {
        method: item.method,
        body: item.body,
        queueOnOffline: false,
      });
      await removePendingMutation(item.id);
      synced += 1;
    } catch {
      break;
    }
  }
  const rest = await listPendingMutations(ownerId);
  return { synced, remaining: rest.length };
}

export const apiClient = {
  bootstrap(ownerId: string, notebookId?: string) {
    const q = notebookId ? `?notebookId=${encodeURIComponent(notebookId)}` : '';
    return apiFetch<BootstrapPayload>(ownerId, `/api/bootstrap${q}`);
  },

  createNotebook(ownerId: string, title: string, description: string) {
    return apiFetch<{ notebook: Notebook; initialDraft: DocumentRecord }>(
      ownerId,
      '/api/notebooks',
      { method: 'POST', body: { title, description } },
    );
  },

  updateNotebook(
    ownerId: string,
    notebookId: string,
    payload: { title?: string; preferences?: Partial<Notebook['preferences']> },
  ) {
    return apiFetch<{ notebook: Notebook }>(ownerId, `/api/notebooks/${notebookId}`, {
      method: 'PATCH',
      body: payload as Record<string, unknown>,
    });
  },

  /* ----------------------------- Mode 1: Prumo ----------------------------- */

  createDocument(
    ownerId: string,
    payload: {
      notebookId: string;
      role: 'source' | 'draft';
      title: string;
      sourceKind?: 'conversa' | 'markdown' | 'texto';
      content: string;
      turns?: Array<{ label: string; speaker: string; text: string; isEssential?: boolean }>;
      includedInScope?: boolean;
      summaryNote?: string;
    },
  ) {
    return apiFetch<{ document: DocumentRecord }>(ownerId, '/api/documents', {
      method: 'POST',
      body: payload as Record<string, unknown>,
    });
  },

  updateDocument(
    ownerId: string,
    documentId: string,
    payload: { includedInScope?: boolean; title?: string },
  ) {
    return apiFetch<{ document: DocumentRecord }>(ownerId, `/api/documents/${documentId}`, {
      method: 'PATCH',
      body: payload as Record<string, unknown>,
    });
  },

  saveDocumentVersion(
    ownerId: string,
    documentId: string,
    payload: {
      content: string;
      turns?: SourceTurn[];
      expectedPreviousVersionId: string | null;
      summaryNote?: string;
      force?: boolean;
      commandId?: string;
    },
  ) {
    const commandId = payload.commandId ?? createCommandId('ver');
    return apiFetch<{ document: DocumentRecord; version: DocumentVersion }>(
      ownerId,
      `/api/documents/${documentId}/versions`,
      {
        method: 'POST',
        body: { ...payload, commandId },
        queueOnOffline: true,
        commandId,
      },
    );
  },

  deleteDocument(ownerId: string, documentId: string) {
    return apiFetch<{ deletedId: string }>(ownerId, `/api/documents/${documentId}`, {
      method: 'DELETE',
    });
  },

  runPrumoReview(
    ownerId: string,
    payload: {
      draftDocumentId: string;
      draftVersionId: string;
      mode: PrumoStartMode;
      expandSearch?: boolean;
      selectedClaimText?: string;
      forceRefresh?: boolean;
    },
  ) {
    return apiFetch<{ review: PrumoReviewRun; tokensUsedToday?: number }>(
      ownerId,
      '/api/prumo/reviews',
      { method: 'POST', body: payload as Record<string, unknown> },
    );
  },

  reviewFinding(
    ownerId: string,
    findingId: string,
    payload: {
      decision: FindingDecisionType;
      note?: string;
      appliedVersionId?: string;
      additionalSourceId?: string;
    },
  ) {
    return apiFetch<{ finding: PrumoFinding }>(
      ownerId,
      `/api/findings/${findingId}/reviews`,
      { method: 'POST', body: payload as Record<string, unknown> },
    );
  },

  /* ------------------------- Mode 2: Compreensão --------------------------- */

  analyzeComprehensibility(
    ownerId: string,
    payload: {
      notebookId: string;
      title: string;
      content: string;
      sourceDocumentId?: string | null;
      sourceVersionId?: string | null;
      customProfile?: { label: string; description: string };
      forceRefresh?: boolean;
    },
  ) {
    return apiFetch<{ run: ComprehensibilityRun; tokensUsedToday?: number }>(
      ownerId,
      '/api/comprehensibility/analyze',
      { method: 'POST', body: payload as Record<string, unknown> },
    );
  },

  addComprehensibilityProfile(
    ownerId: string,
    runId: string,
    payload: { label: string; description: string },
  ) {
    return apiFetch<{
      run: ComprehensibilityRun;
      profile: ReaderProfile;
      tokensUsedToday?: number;
    }>(ownerId, `/api/comprehensibility/${runId}/profile`, {
      method: 'POST',
      body: payload as Record<string, unknown>,
    });
  },

  validateComprehensibilitySegment(
    ownerId: string,
    runId: string,
    segmentId: string,
    payload: { verdict: 'concordo' | 'discordo' | 'parcial'; note?: string },
  ) {
    return apiFetch<{ run: ComprehensibilityRun; segment: ComprehensibilitySegment }>(
      ownerId,
      `/api/comprehensibility/${runId}/segments/${segmentId}/validate`,
      { method: 'POST', body: payload as Record<string, unknown> },
    );
  },

  deleteComprehensibilityRun(ownerId: string, runId: string) {
    return apiFetch<{ deletedId: string }>(ownerId, `/api/comprehensibility/${runId}`, {
      method: 'DELETE',
    });
  },

  /* --------------------------- Mode 3: Didática ---------------------------- */

  analyzeDidactic(
    ownerId: string,
    payload: {
      notebookId: string;
      title: string;
      authorName: string;
      workReference: string;
      content: string;
      forceRefresh?: boolean;
    },
  ) {
    return apiFetch<{ analysis: DidacticAnalysis; tokensUsedToday?: number }>(
      ownerId,
      '/api/didactic/analyze',
      { method: 'POST', body: payload as Record<string, unknown> },
    );
  },

  deleteDidacticAnalysis(ownerId: string, analysisId: string) {
    return apiFetch<{ deletedId: string }>(ownerId, `/api/didactic/${analysisId}`, {
      method: 'DELETE',
    });
  },

  /* ------------------------- Mode 4: Avaliador IA -------------------------- */

  createAiEvalRound(
    ownerId: string,
    payload: {
      notebookId: string;
      evalMode?: 'cega' | 'referencia_vs_produzido';
      title?: string;
      prompt: string;
      contextText?: string;
      responses?: Array<{ modelName: string; content: string }>;
      reference?: { label?: string; content: string };
      produced?: { label?: string; content: string };
    },
  ) {
    return apiFetch<{ round: AiEvalRound; tokensUsedToday?: number }>(
      ownerId,
      '/api/ai-eval/rounds',
      {
        method: 'POST',
        body: payload as Record<string, unknown>,
      },
    );
  },

  voteAiEvalRound(
    ownerId: string,
    roundId: string,
    payload: {
      winnerResponseId?: string | null;
      isTie?: boolean;
      userNote?: string;
      runDecisions?: boolean;
    },
  ) {
    return apiFetch<{ round: AiEvalRound; tokensUsedToday?: number }>(
      ownerId,
      `/api/ai-eval/rounds/${roundId}/vote`,
      { method: 'POST', body: payload as Record<string, unknown> },
    );
  },

  scoreAiEvalRound(ownerId: string, roundId: string) {
    return apiFetch<{ round: AiEvalRound; tokensUsedToday?: number }>(
      ownerId,
      `/api/ai-eval/rounds/${roundId}/score`,
      { method: 'POST', body: {} },
    );
  },

  deleteAiEvalRound(ownerId: string, roundId: string) {
    return apiFetch<{ deletedId: string }>(ownerId, `/api/ai-eval/rounds/${roundId}`, {
      method: 'DELETE',
    });
  },

  /* ------------------------------- Exports --------------------------------- */

  async downloadExport(
    ownerId: string,
    notebookId: string,
    format: 'json' | 'csv' | 'markdown',
  ) {
    const res = await fetch(
      `/api/export?notebookId=${encodeURIComponent(notebookId)}&format=${format}`,
      { headers: { 'X-Prumo-Owner': ownerId } },
    );
    if (!res.ok) throw new Error('Falha ao exportar caderno.');
    const blob = await res.blob();
    const ext = format === 'markdown' ? 'md' : format;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `prumo-estudo-${notebookId}.${ext}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};
