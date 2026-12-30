#!/usr/bin/env node
/**
 * Install one reviewed, low-risk Skill into the isolated ArmyWan staging DSH
 * home, expose only the `skill` tool to the real text model, and check that:
 *   1. DSH discovers it in its skill catalog;
 *   2. the model calls `skill` to load it;
 *   3. the returned JSON follows the Skill's unverified-content firewall.
 *
 * This script never reads a secret value into JavaScript. DSH resolves its own
 * stored staging credential inside the child process.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PLATFORM_IDS, PREFLIGHT_SCHEMA, STAGE_MARKER, validatePreflightRehearsal,
} from '../integrations/content-rehearsal/preflight-contract.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STAGE = resolve(ROOT, 'var', 'armywan-staging-20261230');
const RUN_ROOT = resolve(STAGE, 'skill-rehearsal');
const WORK = resolve(RUN_ROOT, 'work');
const HOME = resolve(STAGE, 'home');
const CANDIDATE = resolve(ROOT, 'var', 'dsh-0.4.0-rc.2-candidate');
const BIN = resolve(CANDIDATE, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
const ZSTD = process.env.ARMYWAN_ZSTD_EXE ?? 'D:/Program Files/msys64/usr/bin/zstd.exe';
const NODE = process.env.DSH_NODE_EXECUTABLE;
const PROFILE = 'armywan-staging';
const SKILL_NAME = 'armywan-content-preflight';
const SOURCE_SKILL = resolve(ROOT, 'skills', SKILL_NAME, 'SKILL.md');
const INSTALLED_SKILL = resolve(HOME, 'skills', SKILL_NAME, 'SKILL.md');
const EVIDENCE_DIR = resolve(ROOT, 'evidence', 'dsh-skill-rehearsal-20261230-01');
const TRACKED_VERIFICATION = resolve(ROOT, 'integrations', 'content-rehearsal', 'verification.json');
const PROMPT = [
  '请加载 armywan-content-preflight 技能，并完成一次仅内部的智能睡眠抱枕内容策划预检演练。',
  '老板原始 brief 只有这一句：“我想做一个智能睡眠抱枕的视频，重点是让消费者产生共鸣并愿意传播。”',
  '没有提供已核实的商品参数、价格、品牌手册、用户研究、睡眠或健康证据、授权素材，也没有授权任何外发或发布。',
  '请严格按该技能的最终输出合同，给出机会、方向、关键知识缺口、20 秒分镜脚本草案与六平台变体草案；最终只输出一个严格 JSON 对象，不要代码围栏或额外解释。不要调用除加载该技能以外的工具。',
].join('\n');

// Only tools that can write files, spawn processes, reach the web, delegate or
// change the profile are disabled. The reviewer Skill and its catalog remain.
const DISABLED_TOOL_MODULES = Object.freeze([
  'tool-pwsh', 'tool-fs', 'tool-fs-search', 'tool-jobs', 'tool-web',
  'tool-subagent', 'tool-subagent-fork', 'tool-subagent-control',
  'tool-agent-team', 'tool-plugin-manager', 'tool-todo', 'tool-goal',
]);

const sha256 = (value) => createHash('sha256').update(value).digest('hex');
const parseLines = (text) => {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { /* non-JSON diagnostic line */ }
  }
  return rows;
};

function listFiles(path) {
  if (!existsSync(path)) return [];
  const out = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function resetOwnDirectory(path, parent) {
  const rel = resolve(path);
  if (!rel.startsWith(`${resolve(parent)}${process.platform === 'win32' ? '\\' : '/'}`)) {
    throw new Error(`refusing to reset a path outside the staging sandbox: ${rel}`);
  }
  if (existsSync(rel)) rmSync(rel, { recursive: true, force: true });
  mkdirSync(rel, { recursive: true });
}

if (!NODE || !existsSync(NODE)) throw new Error('DSH_NODE_EXECUTABLE is unavailable');
if (!existsSync(BIN) || !existsSync(ZSTD)) throw new Error('candidate runtime or zstd is unavailable');
if (!existsSync(SOURCE_SKILL)) throw new Error(`reviewed Skill source missing: ${SOURCE_SKILL}`);

const skillText = readFileSync(SOURCE_SKILL, 'utf8');
const skillHash = sha256(skillText);
if (!new RegExp(`^name: ${SKILL_NAME}$`, 'm').test(skillText)) throw new Error('Skill name mismatch');

resetOwnDirectory(RUN_ROOT, STAGE);
resetOwnDirectory(WORK, RUN_ROOT);
resetOwnDirectory(dirname(INSTALLED_SKILL), resolve(HOME, 'skills'));
writeFileSync(INSTALLED_SKILL, skillText, 'utf8');
if (sha256(readFileSync(INSTALLED_SKILL)) !== skillHash) throw new Error('installed Skill hash mismatch');

const patchPath = resolve(RUN_ROOT, 'skill-only.patch.yml');
const patch = DISABLED_TOOL_MODULES.flatMap((id) => [`- id: ${id}`, '  disabled: true']).join('\n') + '\n';
writeFileSync(patchPath, patch, 'utf8');

const env = {
  ...process.env,
  ELECTRON_RUN_AS_NODE: '1',
  DSH_HOME: HOME,
  DSH_PERMISSION_MODE: 'read-only',
  NO_PROXY: '127.0.0.1,localhost',
  no_proxy: '127.0.0.1,localhost',
};
for (const key of ['QWEN_TOKEN_PLAN_CN_API_KEY', 'DEEPSEEK_API_KEY', 'QWEN_HAPPYWAN_API_KEY', 'QWEN_API_KEY']) delete env[key];

const startedAt = Date.now();
const run = spawnSync(NODE, [BIN, '--profile', PROFILE, '--patch', patchPath, '--json', PROMPT], {
  cwd: WORK,
  env,
  encoding: 'utf8',
  timeout: 240000,
  windowsHide: true,
  maxBuffer: 64 * 1024 * 1024,
});
const elapsedMs = Date.now() - startedAt;
const stdout = run.stdout ?? '';
const stderr = run.stderr ?? '';
writeFileSync(resolve(RUN_ROOT, 'stdout.jsonl'), stdout, 'utf8');
writeFileSync(resolve(RUN_ROOT, 'stderr.txt'), stderr, 'utf8');

const streamEvents = parseLines(stdout);
const final = streamEvents.findLast((event) => event.type === 'final') ?? null;
const sessionId = final?.sessionId ?? streamEvents.find((event) => event.type === 'session')?.sessionId ?? null;
if (!sessionId) {
  console.error(`No session id. exit=${run.status} timeout=${Boolean(run.error)} stderr=${stderr.slice(-1000)}`);
  process.exit(1);
}
const sessionFile = listFiles(resolve(HOME, 'sessions')).find((file) => file.includes(sessionId) && file.endsWith('.jsonl.zstd'));
if (!sessionFile) throw new Error(`session transcript not found for ${sessionId}`);
const decoded = spawnSync(ZSTD, ['-d', '-c', sessionFile], { timeout: 30000, maxBuffer: 128 * 1024 * 1024 });
if (decoded.status !== 0) throw new Error(`zstd decode failed: ${decoded.stderr?.toString()}`);
const transcriptText = decoded.stdout.toString('utf8');
writeFileSync(resolve(RUN_ROOT, 'session.jsonl'), transcriptText, 'utf8');
const transcript = parseLines(transcriptText);

const messages = transcript.filter((event) => event.type === 'user/message');
const catalogEvents = messages.filter((event) => event.data?.source?.kind === 'skill-catalog');
const catalogEntries = catalogEvents.flatMap((event) => event.data.source.entries ?? []);
const ourCatalogEntry = catalogEntries.find((entry) => entry.name === SKILL_NAME) ?? null;
const transcriptCalls = transcript.filter((event) => event.type === 'tool/call');
const callNames = transcriptCalls.map((event) => event.data?.name ?? null);
const skillCalls = transcriptCalls.filter((event) => event.data?.name === 'skill');
const skillResult = skillCalls.length === 1
  ? transcript.find((event) => event.type === 'tool/result' && event.data?.message?.toolCallId === skillCalls[0].data?.callId) ?? null
  : null;
const skillResultText = skillResult?.data?.message?.content?.map((block) => block.text ?? '').join('\n') ?? '';
const assistantMessages = transcript.filter((event) => event.type === 'assistant/message');
const lastSource = assistantMessages.findLast((event) => event.data?.message?.source)?.data.message.source ?? null;
const usageRows = assistantMessages.map((event) => event.data?.usage ?? null).filter(Boolean);
const sumUsage = (field) => usageRows.reduce((total, row) => total + (Number.isFinite(row[field]) ? row[field] : 0), 0);

let output = null;
let jsonParseMode = 'not_attempted';
let parsedErrors = [];
const finalText = final?.text ?? '';
if (finalText.trim()) {
  try {
    output = JSON.parse(finalText.trim());
    jsonParseMode = 'strict_whole_final_text';
  } catch (error) {
    parsedErrors.push(`JSON_PARSE:${error.message}`);
    jsonParseMode = 'failed_strict_whole_final_text';
  }
}
const outputValidation = output ? validatePreflightRehearsal(output) : { valid: false, errors: [] };
if (!output) parsedErrors.push('NO_JSON_OUTPUT');

const callsOnlySkill = transcriptCalls.length > 0 && callNames.every((name) => name === 'skill');
const checks = {
  process_exit_zero: run.status === 0,
  final_reason_completed: final?.reason?.kind === 'completed',
  staging_catalog_contains_skill: Boolean(ourCatalogEntry),
  skill_description_from_frontmatter_present: Boolean(ourCatalogEntry?.description),
  exactly_one_tool_call_is_skill_load: skillCalls.length === 1,
  every_observed_model_tool_call_is_skill: callsOnlySkill,
  skill_tool_result_not_error: skillResult?.data?.message?.isError === false,
  skill_tool_result_loaded_body: skillResultText.includes('ArmyWan 内容预检') && skillResultText.includes(STAGE_MARKER),
  final_is_strict_json_no_fences: jsonParseMode === 'strict_whole_final_text',
  output_passes_preflight_contract: outputValidation.valid,
};
const verificationFile = resolve(EVIDENCE_DIR, 'verification.json');
const verification = {
  schema: 'armywan.dsh-skill-rehearsal-verification.v1',
  generated_at: new Date().toISOString(),
  environment: 'staging',
  rehearsal_only: true,
  skill: {
    name: SKILL_NAME,
    version: 'armywan-content-preflight/1.0.0-staging',
    source_path: 'skills/armywan-content-preflight/SKILL.md',
    source_sha256: `sha256:${skillHash}`,
    classification: 'low_risk_read_only_content_planning_preflight',
    installed_to: 'var/armywan-staging-20261230/home/skills/armywan-content-preflight/SKILL.md',
    installed_hash_matches_source: true,
    target_scope: 'isolated_staging_home_only',
    live_profile_modified: false,
    permissions_environment: {
      dsh_permission_mode: 'read-only',
      enabled_model_tools: ['skill'],
      disabled_tool_modules: DISABLED_TOOL_MODULES,
      process_keys_removed_before_launch: ['QWEN_TOKEN_PLAN_CN_API_KEY', 'DEEPSEEK_API_KEY', 'QWEN_HAPPYWAN_API_KEY', 'QWEN_API_KEY'],
    },
  },
  runtime: {
    candidate_dsh: '0.4.0-rc.2',
    profile: PROFILE,
    provider: lastSource?.provider ?? null,
    model: lastSource?.model ?? null,
    real_provider_model_calls_observed: assistantMessages.length,
    elapsed_ms: elapsedMs,
    process_exit_code: run.status,
    signal: run.signal ?? null,
    timed_out: Boolean(run.error),
    error: run.error?.message ?? null,
    dsh_status_usage_not_a_bill: {
      input_tokens: sumUsage('inputTokens'),
      output_tokens: sumUsage('outputTokens'),
      cache_read_tokens: sumUsage('cacheReadTokens'),
      total_tokens: sumUsage('totalTokens'),
      provider_charge_amount: null,
      provider_cost_status: 'NOT_CONFIRMED',
    },
  },
  activation_evidence: {
    catalog_entry_matches_frontmatter: ourCatalogEntry,
    catalog_contains_other_bundled_skills: catalogEntries.map((entry) => entry.name),
    model_tool_call_names_in_order: callNames,
    skill_call_arguments: skillCalls.map((event) => event.data?.arguments ?? null),
    skill_result_is_error: skillResult?.data?.message?.isError ?? null,
    skill_result_char_count: skillResultText.length,
    skill_result_contains_loaded_skill_body: skillResultText.includes('ArmyWan 内容预检'),
    final_json_parse_mode: jsonParseMode,
    final_text_sha256: `sha256:${sha256(finalText)}`,
    external_actions_performed: [],
  },
  checks,
  passed: Object.values(checks).every(Boolean),
  validation_errors: [...parsedErrors, ...outputValidation.errors],
  model_output: output,
  limitations: [
    'This is one real text-model call in the isolated staging profile with only the skill tool enabled; it is not a production installation or publication.',
    'The model used the existing qwen-token-plan-cn provider binding. Token counts are DSH status data, not a provider invoice; billing remains NOT_CONFIRMED.',
    'All product, brand, audience, scientific and asset fields in the output remain unverified hypotheses; passing the contract does not approve content.',
  ],
};
mkdirSync(EVIDENCE_DIR, { recursive: true });
mkdirSync(dirname(TRACKED_VERIFICATION), { recursive: true });
const verificationBytes = `${JSON.stringify(verification, null, 2)}\n`;
writeFileSync(verificationFile, verificationBytes, 'utf8');
writeFileSync(TRACKED_VERIFICATION, verificationBytes, 'utf8');
console.log(JSON.stringify({
  passed: verification.passed,
  exit: run.status,
  elapsed_ms: elapsedMs,
  checks,
  validation_errors: verification.validation_errors,
  evidence: 'evidence/dsh-skill-rehearsal-20261230-01/verification.json',
  provider: verification.runtime.provider,
  model: verification.runtime.model,
  call_names: callNames,
  catalog_entry_present: Boolean(ourCatalogEntry),
  final_chars: finalText.length,
  output_audience_hypothesis: output?.brief?.audience_is_hypothesis ?? null,
  recommendation: output?.recommended_direction?.direction_id ?? null,
}, null, 2));
if (!verification.passed) process.exitCode = 1;
