// Offline tests for the provider-onboarding template, schema and validator.
// Run: node --test tests/v5-routing-provider.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse as parseYaml, stringify as stringifyYaml } from 'yaml';
import {
  validateProviderText,
  validateProviderFile,
  REPO_ROOT,
} from '../tools/validate-routing-provider.mjs';

const TEMPLATE_PATH = path.join(REPO_ROOT, 'integrations', 'dsh-settings', 'provider-onboarding.template.yaml');
const VALIDATOR_PATH = path.join(REPO_ROOT, 'tools', 'validate-routing-provider.mjs');
const EXAMPLES_DIR = path.join(REPO_ROOT, 'evidence', 'v5', 'routing', 'billing', 'examples');

function baseDoc() {
  return parseYaml(fs.readFileSync(TEMPLATE_PATH, 'utf8'));
}

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-routing-provider-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const trials = path.join(root, 'evidence', 'v5', 'routing', 'trials');
  fs.mkdirSync(trials, { recursive: true });
  fs.writeFileSync(
    path.join(trials, 'gap.json'),
    JSON.stringify({ trigger_type: 'capability_gap', observed: true, real_call_count: 0 }),
  );
  fs.writeFileSync(
    path.join(trials, 'capability.json'),
    JSON.stringify({ synthetic: false, real_provider_call: true, provider_task_id: 'task-cap-001' }),
  );
  fs.writeFileSync(
    path.join(trials, 'job.json'),
    JSON.stringify({ synthetic: false, real_provider_call: true, jobs_total: 5, jobs_passed: 5 }),
  );
  return root;
}

function makeStagingDoc(root) {
  const doc = baseDoc();
  doc.status = 'STAGING_VERIFIED';
  doc.trigger.evidence_refs = ['evidence/v5/routing/trials/gap.json'];
  doc.approval = { founder_approved: true, paid_calls_approved: true, approved_ref: 'founder-note-2027-01-01' };
  const model = doc.models[0];
  model.status = 'STAGING_VERIFIED';
  model.context_tokens = 128000;
  model.max_output_tokens = 8192;
  model.price_ref = 'https://help.aliyun.com/zh/model-studio/model-pricing';
  const capability = model.trials.capability;
  capability.status = 'PASS';
  capability.real_provider_call = true;
  capability.provider_task_id = 'task-cap-001';
  capability.completed_at = '2027-01-01T10:00:00+08:00';
  capability.evidence_paths = ['evidence/v5/routing/trials/capability.json'];
  const job = model.trials.job;
  job.status = 'PASS';
  job.real_provider_call = true;
  job.completed_at = '2027-01-01T10:05:00+08:00';
  job.evidence_paths = ['evidence/v5/routing/trials/job.json'];
  job.jobs_total = 5;
  job.jobs_passed = 5;
  job.criteria_ref = 'docs/v5/routing-provider-onboarding.md#step-4-real-job-trial';
  job.pass_rate = 1.0;
  return doc;
}

function check(doc, root) {
  return validateProviderText(stringifyYaml(doc), { sourcePath: 'fixture.yaml', rootDir: root });
}

function errorText(result) {
  return result.errors.join('\n');
}

test('template is a valid unconnected DRAFT placeholder with no release effect', () => {
  const result = validateProviderFile(TEMPLATE_PATH);
  assert.equal(result.ok, true, errorText(result));
  assert.deepEqual(result.errors, []);
  assert.equal(result.summary.status, 'DRAFT');
  assert.equal(result.summary.cost_status, 'NOT_CONFIRMED');
  assert.equal(result.summary.gated, true);
  const doc = baseDoc();
  assert.equal(doc.release_effect, 'NONE');
  assert.equal(doc.models[0].status, 'UNVALIDATED');
  assert.equal(doc.provider.api_key_env, 'EXAMPLE_PROVIDER_API_KEY');
  assert.equal(doc.models[0].trials.capability.status, 'NOT_RUN');
  assert.equal(doc.models[0].trials.job.status, 'NOT_RUN');
});

test('CLI accepts the template and emits a machine-readable result', () => {
  const run = spawnSync(
    process.execPath,
    [VALIDATOR_PATH, 'integrations/dsh-settings/provider-onboarding.template.yaml', '--json'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const payload = JSON.parse(run.stdout);
  assert.equal(payload.ok, true);
  assert.equal(payload.results.length, 1);
  assert.equal(payload.results[0].summary.provider_id, 'example-openai-compatible');
});

test('STAGING_VERIFIED with real capability and job trials passes (positive)', (t) => {
  const root = makeRoot(t);
  const doc = makeStagingDoc(root);
  const result = check(doc, root);
  assert.equal(result.ok, true, errorText(result));
  assert.equal(result.summary.status, 'STAGING_VERIFIED');

  // Same request through the CLI using a fixture root.
  const requestPath = path.join(root, 'request.yaml');
  fs.writeFileSync(requestPath, stringifyYaml(doc));
  const run = spawnSync(
    process.execPath,
    [VALIDATOR_PATH, requestPath, '--root', root, '--json'],
    { cwd: REPO_ROOT, encoding: 'utf8' },
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.equal(JSON.parse(run.stdout).ok, true);
});

test('STAGING_VERIFIED is rejected when real trials are still NOT_RUN', (t) => {
  const root = makeRoot(t);
  const doc = makeStagingDoc(root);
  doc.models[0].trials = baseDoc().models[0].trials;
  const result = check(doc, root);
  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /STAGING_VERIFIED requires a PASS real capability trial/);
  assert.match(text, /STAGING_VERIFIED requires a PASS real job trial/);
});

test('PASS claims without real_provider_call, provider task id or valid completion fail', (t) => {
  const root = makeRoot(t);
  const doc = makeStagingDoc(root);
  doc.models[0].trials.capability.real_provider_call = false;
  doc.models[0].trials.capability.provider_task_id = null;
  doc.models[0].trials.capability.completed_at = null;
  doc.models[0].trials.job.real_provider_call = false;
  doc.models[0].trials.job.completed_at = null;
  const result = check(doc, root);
  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /capability\.real_provider_call: PASS requires a real provider call/);
  assert.match(text, /capability\.provider_task_id: PASS requires the provider task\/request id/);
  assert.match(text, /job\.real_provider_call: PASS requires a real provider call/);
  assert.match(text, /capability\.completed_at: PASS requires a valid ISO timestamp/);
});

test('cited evidence must exist, be a real file and not be fixture/synthetic', (t) => {
  const root = makeRoot(t);

  const missing = makeStagingDoc(root);
  missing.models[0].trials.capability.evidence_paths = ['evidence/v5/routing/trials/missing.json'];
  let result = check(missing, root);
  assert.equal(result.ok, false);
  assert.match(errorText(result), /does not exist/);

  const fixtureDir = path.join(root, 'evidence', 'v5', 'routing', 'fixtures');
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.writeFileSync(path.join(fixtureDir, 'fake.json'), JSON.stringify({ real_provider_call: true }));
  const fixture = makeStagingDoc(root);
  fixture.models[0].trials.job.evidence_paths = ['evidence/v5/routing/fixtures/fake.json'];
  result = check(fixture, root);
  assert.equal(result.ok, false);
  assert.match(errorText(result), /fixtures\/mocks\/examples\/synthetic\/templates are not real trial evidence/);

  fs.writeFileSync(
    path.join(root, 'evidence', 'v5', 'routing', 'trials', 'synthetic.json'),
    JSON.stringify({ synthetic: true, real_provider_call: true }),
  );
  const synthetic = makeStagingDoc(root);
  synthetic.models[0].trials.job.evidence_paths = ['evidence/v5/routing/trials/synthetic.json'];
  result = check(synthetic, root);
  assert.equal(result.ok, false);
  assert.match(errorText(result), /declares itself synthetic\/mock/);
});

test('STAGING_VERIFIED needs at least five real jobs and a price reference for per_generation', (t) => {
  const root = makeRoot(t);
  const doc = makeStagingDoc(root);
  doc.models[0].trials.job.jobs_total = 2;
  doc.models[0].trials.job.jobs_passed = 2;
  doc.models[0].trials.job.pass_rate = 1.0;
  doc.models[0].price_ref = null;
  const result = check(doc, root);
  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /at least 5 real jobs/);
  assert.match(text, /price_ref: per_generation requires a recorded price_ref before STAGING_VERIFIED/);
});

test('job pass_rate must agree with jobs_passed/jobs_total', (t) => {
  const root = makeRoot(t);
  const doc = makeStagingDoc(root);
  doc.models[0].trials.job.jobs_total = 8;
  doc.models[0].trials.job.jobs_passed = 6;
  doc.models[0].trials.job.pass_rate = 0.6;
  const result = check(doc, root);
  assert.equal(result.ok, false);
  assert.match(errorText(result), /pass_rate: must equal jobs_passed \/ jobs_total within 0\.01/);
});

test('per_generation requires gated:true on provider and every model', () => {
  const providerOff = baseDoc();
  providerOff.provider.gated = false;
  let result = validateProviderText(stringifyYaml(providerOff));
  assert.equal(result.ok, false);
  assert.match(errorText(result), /provider\.gated: per_generation billing requires gated:true/);

  const modelOff = baseDoc();
  modelOff.models[0].gated = false;
  result = validateProviderText(stringifyYaml(modelOff));
  assert.equal(result.ok, false);
  assert.match(errorText(result), /models\[0\]\.gated: per_generation billing requires gated:true/);
});

test('plaintext credential values are rejected and never echoed in errors', () => {
  const doc = baseDoc();
  const fakeSecret = ['sk', 'sp', 'TESTSECRETVALUE1234567890'].join('-');
  doc.provider.api_key_env = fakeSecret;
  const result = validateProviderText(stringifyYaml(doc));
  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /SECRET_PATTERN:/);
  assert.equal(text.includes(fakeSecret), false, 'error output must not repeat the secret');
  assert.equal(JSON.stringify(result).includes(fakeSecret), false, 'result must not contain the secret');
});

test('lowercase/hyphenated env names and duplicate aliases are rejected', () => {
  const doc = baseDoc();
  doc.provider.api_key_env = 'qwen-happywan-key';
  let result = validateProviderText(stringifyYaml(doc));
  assert.equal(result.ok, false);
  assert.match(errorText(result), /api_key_env: must be an environment-variable NAME/);

  const alias = baseDoc();
  alias.provider.api_key_env_aliases = ['EXAMPLE_PROVIDER_API_KEY', 'OTHER_PROVIDER_KEY'];
  result = validateProviderText(stringifyYaml(alias));
  assert.equal(result.ok, false);
  assert.match(errorText(result), /duplicate of another primary\/alias credential name/);
});

test('secret-shaped field names are rejected even when the value is short', () => {
  const doc = baseDoc();
  doc.provider.apiKey = 'short';
  const result = validateProviderText(stringifyYaml(doc));
  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /plaintext secret field is not allowed/);
  assert.match(text, /additional property "apiKey"/);
});

test('OpenAI-compatible rules reject http, embedded credentials, wrong protocol and missing compat', (t) => {
  const root = makeRoot(t);

  for (const mutate of [
    (d) => { d.provider.base_url = 'http://api.example.invalid/v1'; },
    (d) => { d.provider.base_url = 'https://user:pass@api.example.invalid/v1'; },
    (d) => { d.provider.api = 'anthropic-messages'; },
    (d) => { delete d.provider.compat; },
    (d) => { d.provider.base_url = 'https://api.example.invalid/'; },
  ]) {
    const doc = makeStagingDoc(root);
    mutate(doc);
    const result = check(doc, root);
    assert.equal(result.ok, false, 'mutation should fail validation');
  }

  const http = makeStagingDoc(root);
  http.provider.base_url = 'http://api.example.invalid/v1';
  assert.match(errorText(check(http, root)), /must use https/);

  const userinfo = makeStagingDoc(root);
  userinfo.provider.base_url = 'https://user:pass@api.example.invalid/v1';
  assert.match(errorText(check(userinfo, root)), /must not embed credentials/);

  const badPath = makeStagingDoc(root);
  badPath.provider.base_url = 'https://api.example.invalid/';
  assert.match(errorText(check(badPath, root)), /must include the endpoint version path/);
});

test('OpenAI-compatible onboarding requires text/vision modality, text capability and token limits at staging', (t) => {
  const root = makeRoot(t);

  const image = baseDoc();
  image.models[0].modality = 'image';
  image.models[0].capabilities = ['image_generation'];
  let result = validateProviderText(stringifyYaml(image));
  assert.equal(result.ok, false);
  assert.match(errorText(result), /openai_compatible onboarding accepts text\/vision models only/);

  const noLimit = makeStagingDoc(root);
  noLimit.models[0].context_tokens = null;
  noLimit.models[0].max_output_tokens = null;
  result = check(noLimit, root);
  assert.equal(result.ok, false);
  assert.match(errorText(result), /must declare a positive context_tokens before STAGING_VERIFIED/);
  assert.match(errorText(result), /must declare a positive max_output_tokens before STAGING_VERIFIED/);
});

test('a happywan-style dsh_plugin DRAFT is accepted and still requires gating', () => {
  const doc = baseDoc();
  doc.provider.kind = 'dsh_plugin';
  delete doc.provider.api;
  delete doc.provider.base_url;
  delete doc.provider.compat;
  doc.provider.id = 'happywan-example';
  doc.provider.display_name = 'HappyWan-style plugin (placeholder)';
  doc.provider.api_key_env = 'QWEN_HAPPYWAN_API_KEY';
  doc.provider.default_model = 'wan2.7-image-pro';
  doc.provider.plugin = {
    name: '@dsh-gis/dsh-qwen-image-generate',
    version: '1.8.0',
    mount: 'insert',
    default_model: 'wan2.7-image-pro',
  };
  doc.models[0] = {
    ...doc.models[0],
    id: 'wan2.7-image-pro',
    display_name: 'Wan 2.7 image pro (placeholder plugin model)',
    modality: 'image',
    capabilities: ['image_generation'],
    context_tokens: null,
    max_output_tokens: null,
    default_model: true,
  };
  let result = validateProviderText(stringifyYaml(doc));
  assert.equal(result.ok, true, errorText(result));
  assert.equal(result.summary.billing_mode, 'per_generation');
  assert.equal(result.summary.gated, true);

  doc.provider.plugin.default_model = 'some-other-model';
  doc.provider.gated = false;
  result = validateProviderText(stringifyYaml(doc));
  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /provider\.plugin\.default_model: must match provider\.default_model/);
  assert.match(text, /provider\.gated: per_generation billing requires gated:true/);
});

test('CONFIRMED cost requires confirmed quota and a model price reference', () => {
  const doc = baseDoc();
  doc.provider.cost_status = 'CONFIRMED';
  doc.models[0].cost_status = 'CONFIRMED';
  const result = validateProviderText(stringifyYaml(doc));
  assert.equal(result.ok, false);
  const text = errorText(result);
  assert.match(text, /provider\.quota\.status: must be CONFIRMED when provider\.cost_status is CONFIRMED/);
  assert.match(text, /models\[0\]\.price_ref: required when cost_status is CONFIRMED/);
});

test('shipped examples stay DRAFT/UNVALIDATED: happywan plugin shape and reserved speech overflow', () => {
  const happywanPath = path.join(EXAMPLES_DIR, 'happywan-plugin.draft.example.yaml');
  const speechPath = path.join(EXAMPLES_DIR, 'speech-overflow-channel.reserved.example.yaml');
  for (const examplePath of [happywanPath, speechPath]) {
    const result = validateProviderFile(examplePath);
    assert.equal(result.ok, true, errorText(result));
    assert.equal(result.summary.status, 'DRAFT');
    assert.equal(result.summary.cost_status, 'NOT_CONFIRMED');
    assert.equal(result.summary.gated, true);
    const doc = parseYaml(fs.readFileSync(examplePath, 'utf8'));
    assert.equal(doc.release_effect, 'NONE');
    assert.equal(doc.models[0].status, 'UNVALIDATED');
    assert.equal(doc.models[0].trials.capability.status, 'NOT_RUN');
    assert.equal(doc.models[0].trials.job.status, 'NOT_RUN');
  }

  const happywan = parseYaml(fs.readFileSync(happywanPath, 'utf8'));
  assert.equal(happywan.provider.kind, 'dsh_plugin');
  assert.equal(happywan.provider.plugin.default_model, 'wan2.7-image-pro');
  assert.equal(happywan.provider.api, undefined);
  assert.equal(happywan.provider.base_url, undefined);
  assert.equal(happywan.models[0].modality, 'image');

  const speech = parseYaml(fs.readFileSync(speechPath, 'utf8'));
  assert.equal(speech.provider.kind, 'dsh_plugin');
  assert.equal(speech.models[0].modality, 'speech');
  assert.deepEqual(speech.models[0].capabilities, ['speech_generation']);
  assert.equal(speech.models[0].price_ref, null);
  assert.equal(speech.models[0].trials.capability.real_provider_call, false);
});

test('CLI returns exit 1 for an invalid request and explains why', (t) => {
  const root = makeRoot(t);
  const doc = makeStagingDoc(root);
  doc.models[0].trials = baseDoc().models[0].trials;
  const requestPath = path.join(root, 'invalid.yaml');
  fs.writeFileSync(requestPath, stringifyYaml(doc));
  const run = spawnSync(process.execPath, [VALIDATOR_PATH, requestPath, '--root', root], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /^INVALID /m);
  assert.match(run.stdout, /STAGING_VERIFIED requires a PASS real capability trial/);
});
