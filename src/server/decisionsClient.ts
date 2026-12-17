import { GoogleGenAI } from '@google/genai';
import type { DecisionQuestionSpec } from '../domain/prumoRules';

export const DECISION_MODEL_ID = 'gemini-decision-1';

export class DecisionsUnavailableError extends Error {
  statusCode: number;
  reasonCode: string;

  constructor(message: string, statusCode = 503, reasonCode = 'analysis_unavailable') {
    super(message);
    this.name = 'DecisionsUnavailableError';
    this.statusCode = statusCode;
    this.reasonCode = reasonCode;
  }
}

export interface NormalizedDecisionAnswer {
  type: 'noul' | 'choice' | 'score';
  noul?: number;
  choice?: string;
  score?: number;
  confidence?: number;
  probabilities?: Record<string, number>;
  legend?: Record<string, string>;
}

export interface DecisionCallResult {
  model: string;
  answers: Record<string, NormalizedDecisionAnswer>;
  inputTokens: number;
  outputTokens: number;
}

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | undefined;

function getDecisionsClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new DecisionsUnavailableError(
      'Análise externa indisponível: variável GEMINI_API_KEY não configurada no servidor. O editor, as fontes, a validação humana e o voto às cegas continuam disponíveis.',
      503,
      'missing_api_key',
    );
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedKey = apiKey;
    cachedClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedClient;
}

export function isGeminiKeyConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

/**
 * Calls Gemini Decisions API (`gemini-decision-1` on `v1beta`) server-side.
 * Never fabricates fallback probabilities when unavailable or blocked.
 */
export async function runDecisionsBatch(params: {
  input: string;
  questions: Record<string, DecisionQuestionSpec>;
}): Promise<DecisionCallResult> {
  const client = getDecisionsClient();

  if (!params.input.trim() || Object.keys(params.questions).length === 0) {
    throw new DecisionsUnavailableError(
      'Entrada vazia ou sem perguntas para a Decisions API.',
      400,
      'invalid_request',
    );
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const response: any = await (client as any).decisions.create({
      model: DECISION_MODEL_ID,
      input: params.input,
      questions: params.questions,
    });

    if (!response || !response.answers || Object.keys(response.answers).length === 0) {
      const blockReason =
        response?.prompt_feedback?.block_reason ?? 'retorno_ausente_ou_bloqueado';
      throw new DecisionsUnavailableError(
        `Análise bloqueada ou sem respostas retornadas pelo serviço (${blockReason}).`,
        400,
        'blocked_or_empty',
      );
    }

    const normalized: Record<string, NormalizedDecisionAnswer> = {};
    for (const [key, rawAns] of Object.entries(response.answers)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ans = rawAns as any;
      if (!ans || !ans.type) continue;
      normalized[key] = {
        type: ans.type,
        noul: typeof ans.noul === 'number' ? ans.noul : undefined,
        choice: typeof ans.choice === 'string' ? ans.choice : undefined,
        score: typeof ans.score === 'number' ? ans.score : undefined,
        confidence: typeof ans.confidence === 'number' ? ans.confidence : undefined,
        probabilities:
          ans.probabilities && typeof ans.probabilities === 'object'
            ? ans.probabilities
            : undefined,
        legend: ans.legend && typeof ans.legend === 'object' ? ans.legend : undefined,
      };
    }

    const inputTokens =
      response?.usage?.total_input_tokens ??
      response?.usage?.input_tokens ??
      Math.ceil(params.input.length / 3.5);
    const outputTokens = response?.usage?.total_output_tokens ?? 0;

    return {
      model: DECISION_MODEL_ID,
      answers: normalized,
      inputTokens,
      outputTokens,
    };
  } catch (err: unknown) {
    if (err instanceof DecisionsUnavailableError) {
      throw err;
    }
    const status =
      typeof (err as { status?: number })?.status === 'number'
        ? (err as { status: number }).status
        : 502;
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (status === 400 || /safety|block|prohibited/i.test(rawMsg)) {
      throw new DecisionsUnavailableError(
        'A análise externa foi bloqueada ou rejeitada pelo provedor para este trecho.',
        400,
        'provider_blocked',
      );
    }
    if (status === 429 || /quota|RESOURCE_EXHAUSTED/i.test(rawMsg)) {
      throw new DecisionsUnavailableError(
        'Limite de cota atingido no serviço de análise externa. O editor e os registros locais permanecem disponíveis.',
        429,
        'quota_exceeded',
      );
    }
    throw new DecisionsUnavailableError(
      `Serviço de análise externa indisponível no momento (${status}). O editor, as fontes e os cadernos locais continuam operando normalmente.`,
      status >= 400 && status < 600 ? status : 502,
      'provider_error',
    );
  }
}
