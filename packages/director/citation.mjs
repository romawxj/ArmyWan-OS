// RQ-303 fact-citation audit: every script sentence is either backed by a knowledge
// source ID from the research artifact, or explicitly labelled `hypothesis`.
// 100% coverage is mandatory; a dangling source ID is always an error.

import { DirectorError, ERROR_CODES } from './errors.mjs';

/** Index facts and sources from the research artifact. */
export function indexResearch(research) {
  const facts = new Map();
  for (const fact of research?.facts ?? []) facts.set(fact.id, fact);
  const sources = new Map();
  for (const source of research?.sources ?? []) sources.set(source.id, source);
  const hypotheses = new Map();
  for (const hypothesis of research?.hypotheses ?? []) hypotheses.set(hypothesis.id, hypothesis);
  return { facts, sources, hypotheses };
}

/**
 * Audit a script artifact against its research artifact.
 *
 * A sentence is covered when:
 *  - kind === 'hypothesis' and source_id === 'hypothesis' (and no fact_id), or
 *  - kind === 'fact' and source_id is a knowledge source in research.sources;
 *    if fact_id is present it must be a research fact whose source_id equals source_id.
 *
 * @returns {{coverage: number, errors: string[], summary: object}}
 */
export function auditCitations(script, research) {
  const { facts, sources } = indexResearch(research);
  const errors = [];
  const sentences = script?.sentences ?? [];
  const citedFacts = new Set();
  const citedSources = new Set();
  let hypothesisCount = 0;
  let factCount = 0;
  let uncovered = 0;

  for (const sentence of sentences) {
    const sentenceId = sentence?.id ?? '<no id>';
    const { kind, source_id: sourceId, fact_id: factId } = sentence ?? {};
    if (kind === 'hypothesis') {
      hypothesisCount += 1;
      if (sourceId !== 'hypothesis') {
        errors.push(`${sentenceId}: hypothesis sentence must set source_id to "hypothesis" (got ${JSON.stringify(sourceId)})`);
      }
      if (factId !== undefined) errors.push(`${sentenceId}: hypothesis sentence must not carry fact_id`);
      continue;
    }
    if (kind !== 'fact') {
      uncovered += 1;
      errors.push(`${sentenceId}: kind must be "fact" or "hypothesis" (got ${JSON.stringify(kind)})`);
      continue;
    }
    factCount += 1;
    if (typeof sourceId !== 'string' || sourceId.length === 0 || sourceId === 'hypothesis') {
      uncovered += 1;
      errors.push(`${sentenceId}: fact sentence needs a concrete knowledge source_id`);
      continue;
    }
    if (!sources.has(sourceId)) {
      // A research fact ID (fact-XX) resolves through its source; a bare unknown ID is dangling.
      const fact = facts.get(sourceId);
      if (fact && sources.has(fact.source_id)) {
        errors.push(`${sentenceId}: source_id "${sourceId}" is a fact ID; cite the knowledge source "${fact.source_id}" instead`);
      } else {
        errors.push(`${sentenceId}: source_id "${sourceId}" is not a knowledge source in the research artifact`);
      }
      uncovered += 1;
      continue;
    }
    if (factId !== undefined) {
      const fact = facts.get(factId);
      if (!fact) {
        errors.push(`${sentenceId}: fact_id "${factId}" is not a fact in the research artifact`);
        uncovered += 1;
        continue;
      }
      if (fact.source_id !== sourceId) {
        errors.push(`${sentenceId}: fact_id "${factId}" belongs to source "${fact.source_id}", not "${sourceId}"`);
        uncovered += 1;
        continue;
      }
      citedFacts.add(factId);
    }
    citedSources.add(sourceId);
  }

  const total = sentences.length;
  const coverage = total === 0 ? 0 : (hypothesisCount + factCount) / total;
  if (total === 0) errors.push('script has no sentences');
  if (coverage < 1) errors.push(`citation coverage ${(coverage * 100).toFixed(1)}% is below 100%`);

  const summary = {
    total_sentences: total,
    fact_sentences: factCount,
    hypothesis_sentences: hypothesisCount,
    cited_fact_sentences: citedFacts.size,
    coverage,
  };
  return {
    coverage,
    errors,
    summary,
    facts_cited: [...citedFacts],
    sources_cited: [...citedSources],
  };
}

/** Throw CITATION_UNRESOLVED / CITATION_COVERAGE_BELOW_100 when the audit fails. */
export function assertCitations(script, research) {
  const audit = auditCitations(script, research);
  if (audit.errors.length > 0) {
    const dangling = audit.errors.some((error) => error.includes('not a knowledge source') || error.includes('not a fact'));
    const code = dangling && audit.coverage >= 1
      ? ERROR_CODES.CITATION_UNRESOLVED
      : ERROR_CODES.CITATION_COVERAGE_BELOW_100;
    throw new DirectorError(code, `script citation audit failed: ${audit.errors[0]}`, {
      errors: audit.errors,
      coverage: audit.coverage,
      summary: audit.summary,
    });
  }
  return audit;
}
