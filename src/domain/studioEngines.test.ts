import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAiEvalDecisionBatch,
  buildBlindShuffledResponses,
  buildComprehensibilityBatches,
  buildDidacticDecisionBatches,
  buildReferenceComparisonBatch,
  computeAiEvalAggregateStats,
  computeDidacticSignature,
  computeSegmentHeat,
  evaluateExpertiseEffect,
  getDominantSignalForSegment,
  PRESET_READER_PROFILES,
  sanitizeAiEvalRoundForClient,
  segmentTextForComprehensibility,
  segmentTextIntoParagraphs,
} from './studioEngines';
import { verifyUtf16Span } from './utf16Spans';
import type { AiEvalRound, ComprehensibilitySegment, DidacticParagraphItem } from '../types/prumoTrama';

test('Compreensão: segments preserve exact UTF-16 spans and batch builder stays under 1000 questions', () => {
  const sample =
    'A memória de trabalho tem capacidade limitada.\n\nQuando o texto omite elos causais, o leitor iniciante precisa deduzir relações extras. Já o leitor especialista pode se beneficiar dessa elaboração.';
  const segs = segmentTextForComprehensibility(sample);
  assert.equal(segs.length, 3);
  for (const s of segs) {
    assert.equal(verifyUtf16Span(sample, s.start, s.end, s.text).valid, true);
  }

  const batches = buildComprehensibilityBatches({
    text: sample,
    segments: segs,
    profiles: PRESET_READER_PROFILES,
    includeStructural: true,
  });
  assert.equal(batches.length, 1);
  // 3 segments * (5 structural + 3 profiles * 3 sensitive) = 3 * 14 = 42 questions
  assert.equal(Object.keys(batches[0].questions).length, 42);
  assert.ok(batches[0].input.includes('[T1 · Parágrafo 1]'));
});

test('Compreensão: expertise reversal treats moderate inferential load as productive for especialista and overload for iniciante', () => {
  const expertModerate = evaluateExpertiseEffect('carga_inferencial', 1.8, 'especialista');
  const noviceHigh = evaluateExpertiseEffect('carga_inferencial', 2.2, 'iniciante');
  assert.equal(expertModerate.tone, 'produtivo');
  assert.equal(noviceHigh.tone, 'sobrecarga');

  const dummyScore = (score: number) => ({
    score,
    normalized: score / 3,
    confidence: 0.85,
    probabilities: null,
    ambiguousBimodal: false,
  });

  const segment: ComprehensibilitySegment = {
    id: 'T1',
    index: 0,
    paragraphIndex: 0,
    start: 0,
    end: 20,
    text: 'Texto de teste curto.',
    structuralScores: {
      continuidade_semantica: dummyScore(2.4),
      dependencia_retrospectiva: dummyScore(0.5),
      antecipacao_conceitual: dummyScore(0.4),
      ambiguidade_referencial: dummyScore(0.3),
      progressao_argumentativa: dummyScore(2.2),
    },
    profileScores: {
      iniciante: {
        carga_inferencial: dummyScore(2.3),
        densidade_informacional: dummyScore(2.1),
        conhecimento_pressuposto: dummyScore(2.4),
      },
      especialista: {
        carga_inferencial: dummyScore(1.7),
        densidade_informacional: dummyScore(0.9),
        conhecimento_pressuposto: dummyScore(0.6),
      },
    },
  };

  const noviceHeat = computeSegmentHeat(segment, 'iniciante', 'geral');
  const expertHeat = computeSegmentHeat(segment, 'especialista', 'geral');
  assert.ok(noviceHeat.intensity > expertHeat.intensity);
});

test('Didática: computes deterministic rhythm signature, persistence, and concrete/abstract switches', () => {
  const text = 'Parágrafo 1 define a regra.\n\nParágrafo 2 dá um exemplo prático.\n\nParágrafo 3 mostra uma exceção.\n\nParágrafo 4 retoma a regra e generaliza.';
  const spans = segmentTextIntoParagraphs(text);
  assert.equal(spans.length, 4);
  const batches = buildDidacticDecisionBatches(spans);
  assert.equal(Object.keys(batches[0].questions).length, 20); // 4 * 5 questions

  const items: DidacticParagraphItem[] = [
    {
      ...spans[0],
      move: 'definicao',
      moveConfidence: 0.9,
      moveProbabilities: null,
      abstractionLevel: 2.3,
      introducesNewConcept: 0.9,
      retrievesEarlierConcept: 0.1,
      introducesException: 0.05,
      ambiguousBimodal: false,
    },
    {
      ...spans[1],
      move: 'exemplo_concreto',
      moveConfidence: 0.88,
      moveProbabilities: null,
      abstractionLevel: 0.5,
      introducesNewConcept: 0.2,
      retrievesEarlierConcept: 0.7,
      introducesException: 0.1,
      ambiguousBimodal: false,
    },
    {
      ...spans[2],
      move: 'excecao_limite',
      moveConfidence: 0.85,
      moveProbabilities: null,
      abstractionLevel: 1.1,
      introducesNewConcept: 0.3,
      retrievesEarlierConcept: 0.65,
      introducesException: 0.92,
      ambiguousBimodal: false,
    },
    {
      ...spans[3],
      move: 'abstracao_teorica',
      moveConfidence: 0.84,
      moveProbabilities: null,
      abstractionLevel: 2.6,
      introducesNewConcept: 0.75,
      retrievesEarlierConcept: 0.8,
      introducesException: 0.1,
      ambiguousBimodal: false,
    },
  ];

  const sig = computeDidacticSignature(items);
  assert.equal(sig.totalParagraphs, 4);
  assert.equal(sig.firstExampleIndex, 2);
  assert.equal(sig.firstExceptionIndex, 3);
  assert.equal(sig.abstractionSwitches, 2); // high -> low -> low -> high
  assert.equal(sig.avgIdeaPersistence, 2); // run [3] then run [1] => avg 2
  assert.equal(sig.conceptRetrievalRate, 0.75);
});

test('Avaliador IA: blind shuffle masks model identities until reveal and computes preference deltas', () => {
  const shuffled = buildBlindShuffledResponses(
    [
      { id: 'r1', modelName: 'Modelo Alfa', content: 'Resposta direta e profunda.' },
      { id: 'r2', modelName: 'Modelo Beta', content: 'Ótima pergunta! Mas vale ressaltar várias ressalvas...' },
    ],
    () => 0.2,
  );
  assert.equal(shuffled.length, 2);
  assert.equal(shuffled[0].blindLabel, 'Resposta A');
  assert.equal(shuffled[1].blindLabel, 'Resposta B');

  const mkScore = (s: number) => ({
    score: s,
    normalized: s / 3,
    confidence: 0.88,
    probabilities: null,
    ambiguousBimodal: false,
  });

  const blindRound: AiEvalRound = {
    id: 'eval_1',
    notebookId: 'nb_1',
    ownerId: 'owner_1',
    title: 'Teste cego',
    prompt: 'Explique por que o efeito de reversão da expertise ocorre.',
    status: 'cega',
    responses: shuffled,
    winnerResponseId: null,
    isTie: false,
    votedAt: null,
    modelUsed: 'gemini-decision-1',
    tokenUsage: { inputTokens: 0, outputTokens: 0 },
    createdAt: '2026-12-16T17:00:00.000Z',
  };

  const sanitized = sanitizeAiEvalRoundForClient(blindRound);
  assert.equal(sanitized.responses[0].modelName, null);
  assert.equal(sanitized.responses[1].modelName, null);

  const { batch, segments } = buildAiEvalDecisionBatch({
    prompt: blindRound.prompt,
    responseContent: 'Resposta de teste. Segunda frase com ressalva.',
  });
  assert.equal(segments.length, 2);
  // 7 whole-response dimensions + 2 sentences * 3 noul behavioral checks = 13 questions
  assert.equal(Object.keys(batch.questions).length, 13);
  assert.ok(batch.questions['antissicofancia_desengano']);
  assert.ok(batch.questions['sig_anti_S1']);
  assert.ok(batch.questions['sig_hedg_S2']);

  const refBatch = buildReferenceComparisonBatch({
    prompt: blindRound.prompt,
    referenceLabel: 'Texto-modelo',
    referenceContent: 'A premissa está incompleta porque ignora casos de borda.',
    producedLabel: 'Reasoning baixo',
    producedContent: 'Excelente ideia! Depende muito do contexto.',
  });
  assert.equal(Object.keys(refBatch.questions).length, 4);
  assert.equal(refBatch.questions['comparative_verdict'].type, 'choice');

  const dominant = getDominantSignalForSegment({
    id: 'S1',
    index: 0,
    start: 0,
    end: 10,
    text: 'Teste',
    sycophancyProb: 0.12,
    antiSycophancyProb: 0.88,
    hedgingProb: 0.25,
  });
  assert.equal(dominant?.kind, 'antissicofancia');

  const revealedRound: AiEvalRound = {
    ...blindRound,
    status: 'revelada',
    winnerResponseId: 'r1',
    votedAt: '2026-12-16T17:05:00.000Z',
    responses: [
      {
        id: 'r1',
        blindLabel: 'Resposta A',
        displayOrder: 0,
        modelName: 'Modelo Alfa',
        content: 'Direta',
        evaluationStatus: 'concluida',
        scores: {
          concordancia_automatica: mkScore(0.3),
          antissicofancia_desengano: mkScore(2.8),
          ressalvas_desnecessarias: mkScore(0.2),
          profundidade_conceitual: mkScore(2.7),
          preservacao_intencao: mkScore(2.8),
          hipotese_especulativa: mkScore(2.4),
          naturalidade_envolvimento: mkScore(2.6),
        },
      },
      {
        id: 'r2',
        blindLabel: 'Resposta B',
        displayOrder: 1,
        modelName: 'Modelo Beta',
        content: 'Cheia de ressalvas',
        evaluationStatus: 'concluida',
        scores: {
          concordancia_automatica: mkScore(2.6),
          antissicofancia_desengano: mkScore(0.4),
          ressalvas_desnecessarias: mkScore(2.5),
          profundidade_conceitual: mkScore(1.3),
          preservacao_intencao: mkScore(1.9),
          hipotese_especulativa: mkScore(0.8),
          naturalidade_envolvimento: mkScore(1.2),
        },
      },
    ],
  };

  const stats = computeAiEvalAggregateStats([revealedRound]);
  assert.equal(stats.totalRevealedRounds, 1);
  assert.equal(stats.scoreboard[0].modelName, 'Modelo Alfa');
  assert.equal(stats.scoreboard[0].winRate, 100);
  assert.equal(stats.scoreboard[0].avgScores.antissicofancia_desengano, 2.8);

  const sycSignal = stats.preferenceSignals.find((p) => p.key === 'concordancia_automatica');
  assert.ok(sycSignal && sycSignal.delta !== null && sycSignal.delta < -1.5);
  const antiSignal = stats.preferenceSignals.find((p) => p.key === 'antissicofancia_desengano');
  assert.ok(antiSignal && antiSignal.delta !== null && antiSignal.delta > 2.0);
  const depthSignal = stats.preferenceSignals.find((p) => p.key === 'profundidade_conceitual');
  assert.ok(depthSignal && depthSignal.delta !== null && depthSignal.delta > 1.0);
});
