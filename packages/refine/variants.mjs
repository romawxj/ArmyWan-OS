// RQ-308 variant re-gate: a human-edited / founder-refined / OpenFilm-refined
// video is registered as a NEW variant and must pass the full RQ-304 dual gate
// again before it may be archived. FAIL returns a ticket to the named stage
// and is not archived.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { runQaPipeline } from '../qa/pipeline.mjs';
import { resolveRefinePolicyContext } from './policy.mjs';

export const VARIANT_SCHEMA = 'armywan.refine-variant.v1';
export const ARCHIVE_RECORD_SCHEMA = 'armywan.refine-archive-record.v1';
export const ARCHIVE_LEDGER_SCHEMA = 'armywan.refine-archive-ledger.v1';

export function readArchiveLedger(ledgerPath) {
  if (!ledgerPath || !existsSync(ledgerPath)) {
    return { schema: ARCHIVE_LEDGER_SCHEMA, quest: 'RQ-308', records: [] };
  }
  const parsed = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  if (!parsed || !Array.isArray(parsed.records)) return { schema: ARCHIVE_LEDGER_SCHEMA, quest: 'RQ-308', records: [] };
  return { ...parsed, schema: ARCHIVE_LEDGER_SCHEMA, quest: 'RQ-308' };
}

export function appendArchiveRecord(ledgerPath, record) {
  const ledger = readArchiveLedger(ledgerPath);
  if (ledger.records.some((r) => r.variant_id === record.variant_id)) throw new Error(`variant "${record.variant_id}" is already present in the archive ledger`);
  const next = { ...ledger, records: [...ledger.records, record] };
  mkdirSync(dirname(ledgerPath), { recursive: true });
  writeFileSync(ledgerPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return next;
}

function fail(code, message, detail = undefined) {
  const err = new Error(message);
  err.code = code;
  if (detail !== undefined) err.detail = detail;
  return err;
}

// Register a returned/edited video as a new variant and re-gate it.
// options/input:
//   variant_id (new id != parent_variant_id), parent_variant_id, deliverable_id,
//   origin ('human_edit' | 'founder_refinement' | 'openfilm_refinement'),
//   provenance {source, edited_by, edited_at, notes?},
//   video_path + video_label, plan (compose plan), subtitles?, assetRoot?,
//   framesDir?, framesLabel?, archiveLedgerPath?, archiveLedgerLabel?,
//   decisionLogPath?, decisionLogLabel?, attempt?, now?, policy overrides...
export function registerEditedVariant(input, options = {}) {
  const { policy, meta } = resolveRefinePolicyContext(options.policy ?? input?.refine_policy, options.policyMeta ?? input?.refine_policyMeta);
  const nowFn = options.now ?? (() => new Date());
  if (!input || typeof input !== 'object') throw fail('VARIANT_INPUT_INVALID', 'variant input object is required');
  const variantId = input.variant_id;
  const parentVariantId = input.parent_variant_id;
  if (typeof variantId !== 'string' || variantId.trim().length === 0) throw fail('VARIANT_INPUT_INVALID', 'variant_id is required');
  if (typeof parentVariantId !== 'string' || parentVariantId.trim().length === 0) throw fail('VARIANT_INPUT_INVALID', 'parent_variant_id is required (returned edits must be a new variant of an existing cut)');
  if (variantId === parentVariantId) throw fail('VARIANT_NOT_NEW', `variant_id "${variantId}" must differ from parent_variant_id; an edited return is a NEW variant`);
  if (typeof input.deliverable_id !== 'string' || input.deliverable_id.length === 0) throw fail('VARIANT_INPUT_INVALID', 'deliverable_id is required');
  if (!policy.variants.origin_values.includes(input.origin)) throw fail('VARIANT_ORIGIN_INVALID', `origin "${input.origin}" is not allowed (allowed: ${policy.variants.origin_values.join(', ')})`);

  const prov = input.provenance;
  const provProblems = [];
  if (!prov || typeof prov !== 'object') provProblems.push('provenance object is required');
  else {
    if (typeof prov.source !== 'string' || prov.source.trim().length === 0) provProblems.push('provenance.source is required');
    if (typeof prov.edited_by !== 'string' || prov.edited_by.trim().length === 0) provProblems.push('provenance.edited_by is required');
    if (typeof prov.edited_at !== 'string' || Number.isNaN(Date.parse(prov.edited_at))) provProblems.push('provenance.edited_at must be an ISO-8601 timestamp');
  }
  if (provProblems.length > 0) throw fail('VARIANT_PROVENANCE_REQUIRED', `variant provenance is incomplete: ${provProblems.join('; ')}`, provProblems);

  if (typeof input.video_path !== 'string' || input.video_path.length === 0) throw fail('VARIANT_INPUT_INVALID', 'video_path (the returned/edited video) is required');
  if (!input.plan || typeof input.plan !== 'object') throw fail('VARIANT_INPUT_INVALID', 'plan (compose plan) is required for the pre-compose gate');

  const archiveLedgerPath = options.archiveLedgerPath ?? input.archiveLedgerPath ?? null;
  const archiveLedgerLabel = options.archiveLedgerLabel ?? input.archiveLedgerLabel ?? null;
  if (archiveLedgerPath && readArchiveLedger(archiveLedgerPath).records.some((r) => r.variant_id === variantId)) {
    throw fail('VARIANT_ID_DUPLICATE', `variant_id "${variantId}" is already archived in the ledger; returned edits need a new variant id`);
  }

  const report = runQaPipeline({
    plan: input.plan,
    video_path: input.video_path,
    video_label: input.video_label ?? basename(input.video_path),
    subtitles: input.subtitles,
    assetRoot: input.assetRoot,
    framesDir: input.framesDir,
    framesLabel: input.framesLabel,
    decisionLogPath: options.decisionLogPath ?? input.decisionLogPath,
    decisionLogLabel: options.decisionLogLabel ?? input.decisionLogLabel,
    attempt: input.attempt ?? 1,
    policy: options.qaPolicy ?? input.qa_policy,
    policyMeta: options.qaPolicyMeta ?? input.qa_policyMeta,
    now: nowFn,
  });

  const allowed = policy.jianying.archive.allowed_conclusions;
  const archived = allowed.includes(report.conclusion);
  const createdAt = nowFn().toISOString();
  const post = report.gates.post_render;
  const video = {
    path: post?.video?.path ?? input.video_label ?? basename(input.video_path),
    sha256: post?.video?.sha256 ?? null,
    bytes: post?.video?.bytes ?? null,
  };

  let archiveRecord = null;
  let archive;
  if (archived) {
    archiveRecord = {
      schema: ARCHIVE_RECORD_SCHEMA,
      quest: 'RQ-308',
      variant_id: variantId,
      parent_variant_id: parentVariantId,
      deliverable_id: input.deliverable_id,
      origin: input.origin,
      archived: true,
      archived_at: createdAt,
      qa_report_id: report.report_id,
      qa_conclusion: report.conclusion,
      qa_conditions: report.conditions,
      variant_video_sha256: video.sha256,
      variant_video_path: video.path,
      frames_dir: post?.frames?.frames_dir ?? null,
      frames_extracted: post?.frames?.extracted ?? 0,
      provenance: { ...prov },
      policy: { refine: meta, qa: report.policy },
    };
    archive = { archived: true, status: 'archived', archived_at: createdAt, ledger: archiveLedgerLabel, record: archiveRecord, target_stage: null };
    if (archiveLedgerPath) appendArchiveRecord(archiveLedgerPath, archiveRecord);
  } else {
    archive = {
      archived: false,
      status: 'returned_to_stage',
      archived_at: null,
      ledger: archiveLedgerLabel,
      record: null,
      target_stage: report.return_ticket?.target_stage ?? null,
      return_ticket: report.return_ticket,
    };
  }

  return {
    schema: VARIANT_SCHEMA,
    quest: 'RQ-308',
    variant_id: variantId,
    parent_variant_id: parentVariantId,
    deliverable_id: input.deliverable_id,
    origin: input.origin,
    title: input.title ?? null,
    provenance: { ...prov },
    created_at: createdAt,
    video,
    qa_report_id: report.report_id,
    qa_conclusion: report.conclusion,
    qa_failed_gates: report.failed_gates,
    archived,
    archive_status: archive.status,
    target_stage: archive.target_stage,
    return_ticket: report.return_ticket,
    archive_record: archiveRecord,
    archive,
    report,
    policy: { refine: meta, qa: report.policy },
  };
}
