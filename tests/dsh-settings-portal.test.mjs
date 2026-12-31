import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import { createPortalServer } from '../apps/portal/index.mjs';
import { discoverDshBuiltinSkills } from '../apps/portal/dsh-builtin-skills.mjs';

const REPO_ROOT = fileURLToPath(new URL('../', import.meta.url));
const NOW = new Date('2026-12-30T14:00:00.000Z');
const INITIAL_SECRET = 'sk-existing-secret-1234567890';
const SECOND_SECRET = 'sk-other-secret-0987654321';
const NEW_SECRET = 'sk-new-fixture-secret-very-private-4567';
const PROTECTED_MCP_NAME = '@deepseek-ai/dsh-mcp-client';

function initialPatch() {
  return YAML.stringify([
    {
      id: 'llm-pi-ai', name: '@deepseek-ai/dsh-llm-pi-ai',
      config: { providers: {
        existing: {
          baseURL: 'https://existing.example.test/v1', api: 'openai-completions', apiKeyEnv: 'EXISTING_API_KEY',
          models: [{ id: 'existing-model', name: 'Existing Model', contextWindow: 12345, maxTokens: 678 }],
        },
      } },
    },
    { id: 'unrelated-row', name: '@example/keep-me', config: { keep: true, note: '必须保留' } },
    { id: 'protected-mcp', name: PROTECTED_MCP_NAME, config: { serverName: 'builtin', transport: 'stdio', command: 'node' } },
  ]);
}

function writeArchive(dir, rel, text) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, 'utf8');
  return file;
}

function makeFixture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-dsh-settings-'));
  const dshHome = path.join(tmp, 'home');
  const profileDir = path.join(dshHome, 'profiles', 'desktop');
  const archiveRoot = path.join(tmp, 'archive');
  const workOrdersDir = path.join(tmp, 'work-orders');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(archiveRoot, { recursive: true });
  fs.mkdirSync(workOrdersDir, { recursive: true });
  const packagePath = path.join(profileDir, 'package.json');
  const patchPath = path.join(profileDir, 'cordis.patch.yml');
  const credentialsPath = path.join(dshHome, '.credentials.yaml');
  fs.writeFileSync(packagePath, `${JSON.stringify({ name: 'armywan-dsh-fixture', private: true, dependencies: {}, dsh: { profile: { bundles: [] } } }, null, 2)}\n`);
  fs.writeFileSync(patchPath, initialPatch());
  fs.writeFileSync(credentialsPath, YAML.stringify({
    version: 1,
    records: { oauth_fixture: { payload: { kind: 'oauth', note: 'read-only metadata' } } },
    refs: { EXISTING_API_KEY: INITIAL_SECRET, OTHER_KEY: SECOND_SECRET },
  }));

  writeArchive(archiveRoot, 'skills/fixture-skill/SKILL.md', '---\nname: Fixture Skill\ndescription: Fixture skill used by tests.\n---\n\n# Fixture Skill\n');
  writeArchive(archiveRoot, 'skills/fixture-skill/references/guide.md', 'fixture guide\n');
  writeArchive(archiveRoot, 'plugins/fixture-plugin/package.json', `${JSON.stringify({ name: 'fixture-dsh-plugin', version: '1.2.3', description: 'Fixture plugin used by tests.' }, null, 2)}\n`);
  writeArchive(archiveRoot, 'plugins/fixture-plugin/cordis.patch.yml', '[]\n');
  writeArchive(archiveRoot, 'plugins/fixture-plugin/lib/index.js', 'export const fixture = true;\n');
  fs.writeFileSync(path.join(archiveRoot, 'catalog.json'), JSON.stringify({
    skills: [{
      id: 'fixture-skill', name: 'Fixture Skill', description: 'Fixture skill used by tests.', source: 'fixture', source_url: 'https://example.test/fixture-skill', archive_dir: 'corps-archive/skills/fixture-skill',
    }],
    plugins: [{
      id: 'fixture-plugin', package_name: 'fixture-dsh-plugin', name: 'Fixture Plugin', title: 'Fixture DSH Plugin', version: '1.2.3', description: 'Fixture plugin used by tests.', archive_dir: 'corps-archive/plugins/fixture-plugin', has_cordis_patch: true,
    }],
  }, null, 2));
  return { tmp, dshHome, profileDir, archiveRoot, workOrdersDir, packagePath, patchPath, credentialsPath };
}

function request(port, method, route, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port, method, path: route,
      headers: { ...(payload ? { 'Content-Length': payload.length } : {}), ...headers },
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function openPortal(fixture) {
  const portal = createPortalServer({
    root: REPO_ROOT, workOrdersDir: fixture.workOrdersDir, detectRuntime: false, detectGit: false,
    dshHome: fixture.dshHome, dshArchiveRoot: fixture.archiveRoot, now: () => NOW,
    dshInstallDir: Object.hasOwn(fixture, 'dshInstallDir') ? fixture.dshInstallDir : null,
  });
  await new Promise((resolve, reject) => {
    portal.server.once('error', reject);
    portal.server.listen(0, '127.0.0.1', resolve);
  });
  const port = portal.server.address().port;
  const stateResponse = await request(port, 'GET', '/api/state');
  assert.equal(stateResponse.status, 200);
  const csrf = stateResponse.json().csrfToken;
  const origin = `http://127.0.0.1:${port}`;
  const headers = { Origin: origin, 'X-Armywan-CSRF': csrf, 'Content-Type': 'application/json' };
  return {
    port, origin, csrf,
    write: (method, route, body) => request(port, method, route, { headers, body }),
    getState: async () => {
      const response = await request(port, 'GET', '/api/dsh/state');
      assert.equal(response.status, 200);
      return response.json().state;
    },
    close: () => new Promise((resolve) => { portal.server.close(resolve); portal.server.closeAllConnections?.(); }),
  };
}

test('DSH settings API manages credentials and provider routes without exposing secret values', async () => {
  const fixture = makeFixture();
  const portal = await openPortal(fixture);
  try {
    const stateResponse = await request(portal.port, 'GET', '/api/dsh/state');
    assert.equal(stateResponse.status, 200);
    const initial = stateResponse.json();
    assert.equal(initial.state.profile.name, 'armywan-dsh-fixture');
    assert.equal(initial.state.providers.length, 1);
    assert.equal(initial.state.providers[0].id, 'existing');
    assert.equal(initial.state.providers[0].models[0].contextWindow, 12345);
    assert.equal(initial.state.defaultModel.provider, '');
    assert.ok(initial.state.mcp.some((entry) => entry.id === 'protected-mcp' && entry.editable === false));
    assert.ok(initial.state.accountRecords.some((record) => record.name === 'oauth_fixture' && record.kind === 'oauth'));
    assert.ok(initial.state.credentials.some((entry) => entry.name === 'EXISTING_API_KEY' && entry.preview === 'sk-e…7890'));
    assert.equal(stateResponse.text.includes(INITIAL_SECRET), false);
    assert.equal(stateResponse.text.includes(SECOND_SECRET), false);

    const before = fs.readFileSync(fixture.credentialsPath, 'utf8');
    const unsigned = await request(portal.port, 'PUT', '/api/dsh/credentials/NEW_API_KEY', {
      headers: { Origin: portal.origin, 'Content-Type': 'application/json' }, body: { value: NEW_SECRET },
    });
    assert.equal(unsigned.status, 403);
    assert.equal(unsigned.json().error.code, 'CSRF_TOKEN_REJECTED');
    assert.equal(fs.readFileSync(fixture.credentialsPath, 'utf8'), before);

    const saved = await portal.write('PUT', '/api/dsh/credentials/NEW_API_KEY', { value: `  ${NEW_SECRET}  ` });
    assert.equal(saved.status, 200);
    const savedJson = saved.json();
    assert.equal(savedJson.ok, true);
    assert.equal(savedJson.result.preview, 'sk-n…4567');
    assert.equal(saved.text.includes(NEW_SECRET), false);
    assert.ok(savedJson.state.credentials.some((entry) => entry.name === 'NEW_API_KEY'));
    const stored = YAML.parse(fs.readFileSync(fixture.credentialsPath, 'utf8'));
    assert.equal(stored.refs.NEW_API_KEY, NEW_SECRET);
    assert.equal(stored.refs.EXISTING_API_KEY, INITIAL_SECRET);
    assert.equal(stored.refs.OTHER_KEY, SECOND_SECRET);
    assert.ok(stored.records.oauth_fixture, 'existing account records must remain intact');

    for (const [name, payload, code] of [
      ['bad-name', { value: 'too-obvious' }, 'DSH_CREDENTIAL_NAME'],
      ['NEW_API_KEY', { value: '   ' }, 'DSH_CREDENTIAL_VALUE'],
      ['NEW_API_KEY', { value: 'line-one\nline-two' }, 'DSH_CREDENTIAL_VALUE'],
      ['NEW_API_KEY', { value: 123 }, 'DSH_CREDENTIAL_VALUE'],
    ]) {
      const response = await portal.write('PUT', `/api/dsh/credentials/${name}`, payload);
      assert.equal(response.status, 400, code);
      assert.equal(response.json().error.code, code);
    }
    assert.equal(YAML.parse(fs.readFileSync(fixture.credentialsPath, 'utf8')).refs.NEW_API_KEY, NEW_SECRET);

    const removed = await portal.write('DELETE', '/api/dsh/credentials/NEW_API_KEY');
    assert.equal(removed.status, 200);
    assert.equal(removed.json().result.deleted, true);
    assert.equal(removed.json().state.credentials.some((entry) => entry.name === 'NEW_API_KEY'), false);
    const deletedAgain = await portal.write('DELETE', '/api/dsh/credentials/NEW_API_KEY');
    assert.equal(deletedAgain.status, 200);
    assert.equal(deletedAgain.json().result.deleted, false);
    assert.deepEqual(YAML.parse(fs.readFileSync(fixture.credentialsPath, 'utf8')).records, { oauth_fixture: { payload: { kind: 'oauth', note: 'read-only metadata' } } });
    assert.equal(YAML.parse(fs.readFileSync(fixture.credentialsPath, 'utf8')).refs.OTHER_KEY, SECOND_SECRET);

    const created = await portal.write('POST', '/api/dsh/providers', {
      id: 'army-test', api: 'openai-completions', baseURL: 'https://gateway.example.test/v1///', apiKeyEnv: 'NEW_API_KEY',
      models: ['gpt-test', { id: 'gpt-test' }, 'gpt-mini'],
    });
    assert.equal(created.status, 201);
    assert.equal(created.text.includes(NEW_SECRET), false);
    assert.equal(created.json().result.created, true);
    let state = created.json().state;
    let army = state.providers.find((entry) => entry.id === 'army-test');
    assert.equal(army.baseURL, 'https://gateway.example.test/v1');
    assert.equal(army.apiKeyEnv, 'NEW_API_KEY');
    assert.deepEqual(army.models.map((model) => model.id), ['gpt-test', 'gpt-mini']);
    assert.deepEqual(army.models[0], { id: 'gpt-test', name: '', contextWindow: null, maxTokens: null });
    let patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    assert.ok(patch.some((row) => row.id === 'unrelated-row' && row.config.keep === true));
    assert.deepEqual(patch.find((row) => row.id === 'llm-pi-ai').config.providers.existing.models[0], {
      id: 'existing-model', name: 'Existing Model', contextWindow: 12345, maxTokens: 678,
    });
    assert.ok(fs.readdirSync(path.join(fixture.profileDir, '.armywan-backups')).some((name) => /^providers-.*\.yml$/.test(name)));

    const edited = await portal.write('PUT', '/api/dsh/providers/existing', {
      api: 'openai-responses', baseURL: 'https://api.existing.test/v1/', apiKeyEnv: '', models: ['existing-model', 'second-model'],
    });
    assert.equal(edited.status, 200);
    assert.equal(edited.json().result.created, false);
    state = edited.json().state;
    const existing = state.providers.find((entry) => entry.id === 'existing');
    assert.equal(existing.api, 'openai-responses');
    assert.equal(existing.baseURL, 'https://api.existing.test/v1');
    assert.equal(existing.apiKeyEnv, '');
    assert.deepEqual(existing.models, [
      { id: 'existing-model', name: 'Existing Model', contextWindow: 12345, maxTokens: 678 },
      { id: 'second-model', name: '', contextWindow: null, maxTokens: null },
    ]);
    patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    const existingNode = patch.find((row) => row.id === 'llm-pi-ai').config.providers.existing;
    assert.equal(Object.hasOwn(existingNode, 'apiKeyEnv'), false);
    assert.equal(existingNode.models[0].contextWindow, 12345);
    assert.equal(patch.find((row) => row.id === 'unrelated-row').config.note, '必须保留');

    for (const [body, code] of [
      [{ id: 'Bad_ID', api: 'openai-completions', baseURL: 'https://x.test', models: ['m'] }, 'DSH_PROVIDER_ID'],
      [{ id: 'bad-api', api: 'not-a-protocol', baseURL: 'https://x.test', models: ['m'] }, 'DSH_PROVIDER_API'],
      [{ id: 'bad-url', api: 'openai-completions', baseURL: 'ftp://x.test', models: ['m'] }, 'DSH_PROVIDER_URL'],
      [{ id: 'bad-url', api: 'openai-completions', baseURL: 'https://user:pass@x.test', models: ['m'] }, 'DSH_PROVIDER_URL'],
      [{ id: 'bad-models', api: 'openai-completions', baseURL: 'https://x.test', models: [] }, 'DSH_PROVIDER_MODELS'],
      [{ id: 'bad-models', api: 'openai-completions', baseURL: 'https://x.test', models: ['has space'] }, 'DSH_PROVIDER_MODELS'],
      [{ id: 'bad-env', api: 'openai-completions', baseURL: 'https://x.test', apiKeyEnv: 'lowercase', models: ['m'] }, 'DSH_PROVIDER_KEY_ENV'],
    ]) {
      const response = await portal.write('POST', '/api/dsh/providers', body);
      assert.equal(response.status, 400, code);
      assert.equal(response.json().error.code, code);
    }

    const selected = await portal.write('PUT', '/api/dsh/default-model', { provider: 'army-test', model: 'gpt-mini' });
    assert.equal(selected.status, 200);
    assert.deepEqual(selected.json().state.defaultModel, { provider: 'army-test', model: 'gpt-mini' });
    const currentDefault = await portal.write('PUT', '/api/dsh/default-model', { provider: 'army-test', model: 'not-a-model' });
    assert.equal(currentDefault.status, 400);
    assert.equal(currentDefault.json().error.code, 'DSH_DEFAULT_MODEL_NOT_FOUND');
    const unknownProvider = await portal.write('PUT', '/api/dsh/default-model', { provider: 'missing', model: 'gpt-mini' });
    assert.equal(unknownProvider.status, 400);
    assert.equal(unknownProvider.json().error.code, 'DSH_DEFAULT_PROVIDER');
    const inUse = await portal.write('DELETE', '/api/dsh/providers/army-test');
    assert.equal(inUse.status, 409);
    assert.equal(inUse.json().error.code, 'DSH_PROVIDER_IN_USE');
    assert.ok((await portal.getState()).providers.some((entry) => entry.id === 'army-test'));

    const retargeted = await portal.write('PUT', '/api/dsh/default-model', { provider: 'existing', model: 'second-model' });
    assert.equal(retargeted.status, 200);
    assert.deepEqual(retargeted.json().state.defaultModel, { provider: 'existing', model: 'second-model' });
    const removedProvider = await portal.write('DELETE', '/api/dsh/providers/army-test');
    assert.equal(removedProvider.status, 200);
    state = removedProvider.json().state;
    assert.equal(state.providers.some((entry) => entry.id === 'army-test'), false);
    assert.equal(state.providers.some((entry) => entry.id === 'existing'), true);
    const removedAgain = await portal.write('DELETE', '/api/dsh/providers/army-test');
    assert.equal(removedAgain.status, 404);
    assert.equal(removedAgain.json().error.code, 'DSH_PROVIDER_NOT_FOUND');
    assert.ok(fs.readdirSync(path.join(fixture.profileDir, '.armywan-backups')).some((name) => /^default-model-.*\.yml$/.test(name)));
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});

test('DSH settings API adds, edits, toggles and removes custom MCP entries while protecting built-ins', async () => {
  const fixture = makeFixture();
  const portal = await openPortal(fixture);
  try {
    const envSecret = 'fixture-mcp-env-secret-value';
    const created = await portal.write('POST', '/api/dsh/mcp', {
      serverName: 'fixture_stdio', transport: 'stdio', command: 'node', args: ['server.js', '--flag'], cwd: 'E:\\fixture\\work',
      envPairs: `FIXTURE_TOKEN=${envSecret}\nDEBUG_FLAG=1`,
    });
    assert.equal(created.status, 201);
    assert.equal(created.text.includes(envSecret), false);
    assert.equal(created.json().result.id, 'custom-mcp-fixture-stdio');
    const id = created.json().result.id;
    let state = created.json().state;
    let entry = state.mcp.find((item) => item.id === id);
    assert.equal(entry.isCustom, true);
    assert.equal(entry.editable, true);
    assert.equal(entry.enabled, true);
    assert.equal(entry.transport, 'stdio');
    assert.equal(entry.serverName, 'fixture_stdio');
    assert.equal(entry.command, 'node');
    assert.deepEqual(entry.args, ['server.js', '--flag']);
    assert.equal(entry.cwd, 'E:\\fixture\\work');
    assert.deepEqual(entry.envKeys.slice().sort(), ['DEBUG_FLAG', 'FIXTURE_TOKEN']);
    let patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    let row = patch.find((item) => item.id === id);
    assert.equal(row.name, PROTECTED_MCP_NAME);
    assert.equal(row.config.env.FIXTURE_TOKEN, envSecret);
    assert.equal(row.config.failOnStartupError, false);
    assert.deepEqual(row.config.reconnect, { enabled: true });

    const duplicate = await portal.write('POST', '/api/dsh/mcp', { serverName: 'fixture_stdio', transport: 'stdio', command: 'node' });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.json().error.code, 'DSH_MCP_NAME_CONFLICT');
    for (const [payload, code] of [
      [{ serverName: 'bad name', transport: 'stdio', command: 'node' }, 'DSH_MCP_NAME'],
      [{ serverName: 'bad_transport', transport: 'sse', command: 'node' }, 'DSH_MCP_TRANSPORT'],
      [{ serverName: 'no_command', transport: 'stdio', command: '   ' }, 'DSH_MCP_COMMAND'],
      [{ serverName: 'bad_args', transport: 'stdio', command: 'node', args: ['ok', 'two\nlines'] }, 'DSH_MCP_ARGS'],
      [{ serverName: 'bad_env', transport: 'stdio', command: 'node', envPairs: ['NOT_AN_ASSIGNMENT'] }, 'DSH_MCP_ENV'],
      [{ serverName: 'bad_env_name', transport: 'stdio', command: 'node', envPairs: ['1BAD=x'] }, 'DSH_MCP_ENV'],
      [{ serverName: 'bad_url', transport: 'streamable-http', url: 'ftp://example.test' }, 'DSH_MCP_URL'],
      [{ serverName: 'bad_url', transport: 'streamable-http', url: 'https://user:pass@example.test' }, 'DSH_MCP_URL'],
    ]) {
      const response = await portal.write('POST', '/api/dsh/mcp', payload);
      assert.equal(response.status, 400, code);
      assert.equal(response.json().error.code, code);
    }

    const edited = await portal.write('PUT', `/api/dsh/mcp/${id}`, {
      serverName: 'fixture_stdio', transport: 'stdio', command: 'node-v2', args: 'server-v2.js\n--port\n9001', cwd: '', envPairs: '',
    });
    assert.equal(edited.status, 200);
    state = edited.json().state;
    entry = state.mcp.find((item) => item.id === id);
    assert.equal(entry.command, 'node-v2');
    assert.deepEqual(entry.args, ['server-v2.js', '--port', '9001']);
    assert.equal(entry.cwd, '');
    assert.deepEqual(entry.envKeys.slice().sort(), ['DEBUG_FLAG', 'FIXTURE_TOKEN'], 'empty envPairs keeps existing env when editing');
    assert.equal(edited.text.includes(envSecret), false);

    const newEnvSecret = 'fixture-mcp-new-secret-value';
    const editedEnv = await portal.write('PUT', `/api/dsh/mcp/${id}`, {
      serverName: 'fixture_stdio', transport: 'stdio', command: 'node-v2', args: ['server-v2.js'], envPairs: [`FIXTURE_TOKEN=${newEnvSecret}`, 'NEW_MODE=on'],
    });
    assert.equal(editedEnv.status, 200);
    assert.equal(editedEnv.text.includes(newEnvSecret), false);
    entry = editedEnv.json().state.mcp.find((item) => item.id === id);
    assert.deepEqual(entry.envKeys.slice().sort(), ['FIXTURE_TOKEN', 'NEW_MODE']);
    patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    row = patch.find((item) => item.id === id);
    assert.deepEqual(row.config.env, { FIXTURE_TOKEN: newEnvSecret, NEW_MODE: 'on' });

    const disabled = await portal.write('PATCH', `/api/dsh/mcp/${id}/enabled`, { enabled: false });
    assert.equal(disabled.status, 200);
    assert.equal(disabled.json().state.mcp.find((item) => item.id === id).enabled, false);
    const enabled = await portal.write('PATCH', `/api/dsh/mcp/${id}/enabled`, { enabled: true });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.json().state.mcp.find((item) => item.id === id).enabled, true);

    const httpMcp = await portal.write('POST', '/api/dsh/mcp', { serverName: 'fixture_remote', transport: 'streamable-http', url: 'https://mcp.example.test/endpoint?x=1' });
    assert.equal(httpMcp.status, 201);
    const httpEntry = httpMcp.json().state.mcp.find((item) => item.id === httpMcp.json().result.id);
    assert.equal(httpEntry.transport, 'streamable-http');
    assert.equal(httpEntry.url, 'https://mcp.example.test/endpoint?x=1');
    assert.equal(httpEntry.enabled, true);

    const protectedToggle = await portal.write('PATCH', '/api/dsh/mcp/protected-mcp/enabled', { enabled: false });
    assert.equal(protectedToggle.status, 200);
    assert.equal(protectedToggle.json().state.mcp.find((item) => item.id === 'protected-mcp').enabled, false);
    const protectedDelete = await portal.write('DELETE', '/api/dsh/mcp/protected-mcp');
    assert.equal(protectedDelete.status, 403);
    assert.equal(protectedDelete.json().error.code, 'DSH_MCP_PROTECTED');
    const protectedEdit = await portal.write('PUT', '/api/dsh/mcp/protected-mcp', { serverName: 'renamed', transport: 'stdio', command: 'node' });
    assert.equal(protectedEdit.status, 403);
    assert.equal(protectedEdit.json().error.code, 'DSH_MCP_PROTECTED');
    const unknown = await portal.write('PUT', '/api/dsh/mcp/custom-mcp-missing', { serverName: 'missing', transport: 'stdio', command: 'node' });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json().error.code, 'DSH_MCP_NOT_FOUND');

    const removed = await portal.write('DELETE', `/api/dsh/mcp/${id}`);
    assert.equal(removed.status, 200);
    state = removed.json().state;
    assert.equal(state.mcp.some((item) => item.id === id), false);
    assert.equal(state.mcp.some((item) => item.id === 'protected-mcp'), true);
    assert.equal((await portal.write('DELETE', `/api/dsh/mcp/${id}`)).status, 404);
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});

test('DSH settings API installs local Skill and plugin archives without overwriting differences', async () => {
  const fixture = makeFixture();
  const portal = await openPortal(fixture);
  try {
    let state = await portal.getState();
    let skill = state.skills.find((entry) => entry.key === 'archive:fixture-skill');
    assert.ok(skill);
    assert.equal(skill.installable, true);
    assert.equal(skill.status, 'not-installed');
    let plugin = state.plugins.archived.find((entry) => entry.id === 'fixture-plugin');
    assert.ok(plugin);
    assert.equal(plugin.installable, true);
    assert.equal(plugin.status, 'missing');

    const installedSkill = await portal.write('POST', '/api/dsh/skills/fixture-skill/install');
    assert.equal(installedSkill.status, 200);
    assert.equal(installedSkill.json().result.changed, true);
    assert.match(installedSkill.json().result.target, /fixture-skill\/SKILL\.md$/);
    skill = installedSkill.json().state.skills.find((entry) => entry.key === 'archive:fixture-skill');
    assert.equal(skill.status, 'installed');
    assert.equal(skill.installable, false);
    const installedSkillFile = path.join(fixture.dshHome, 'skills', 'fixture-skill', 'SKILL.md');
    assert.equal(fs.readFileSync(installedSkillFile, 'utf8'), '---\nname: Fixture Skill\ndescription: Fixture skill used by tests.\n---\n\n# Fixture Skill\n');
    assert.equal(fs.readFileSync(path.join(fixture.dshHome, 'skills', 'fixture-skill', 'references', 'guide.md'), 'utf8'), 'fixture guide\n');
    const repeatedSkill = await portal.write('POST', '/api/dsh/skills/fixture-skill/install');
    assert.equal(repeatedSkill.status, 200);
    assert.equal(repeatedSkill.json().result.changed, false);
    fs.appendFileSync(installedSkillFile, '\nlocal edit\n');
    assert.equal((await portal.getState()).skills.find((entry) => entry.key === 'archive:fixture-skill').status, 'modified');
    const conflict = await portal.write('POST', '/api/dsh/skills/fixture-skill/install');
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json().error.code, 'DSH_SKILL_CONFLICT');
    assert.match(fs.readFileSync(installedSkillFile, 'utf8'), /local edit/);
    const missingSkill = await portal.write('POST', '/api/dsh/skills/no-such-skill/install');
    assert.equal(missingSkill.status, 404);
    assert.equal(missingSkill.json().error.code, 'DSH_SKILL_NOT_FOUND');

    const originalPackage = fs.readFileSync(fixture.packagePath, 'utf8');
    const installedPlugin = await portal.write('POST', '/api/dsh/plugins/fixture-plugin/install');
    assert.equal(installedPlugin.status, 200);
    assert.equal(installedPlugin.json().result.changed, true);
    assert.equal(installedPlugin.json().result.restartRequired, true);
    state = installedPlugin.json().state;
    plugin = state.plugins.archived.find((entry) => entry.id === 'fixture-plugin');
    assert.equal(plugin.installed, true);
    assert.equal(plugin.enabled, true);
    assert.equal(plugin.installable, false);
    assert.equal(plugin.status, 'same');
    assert.ok(state.plugins.installed.some((entry) => entry.name === 'fixture-dsh-plugin' && entry.kind === '第三方' && entry.enabled && entry.version === '1.2.3'));
    const profilePackage = JSON.parse(fs.readFileSync(fixture.packagePath, 'utf8'));
    assert.equal(profilePackage.dependencies['fixture-dsh-plugin'], '1.2.3');
    assert.ok(profilePackage.dsh.profile.bundles.includes('fixture-dsh-plugin'));
    assert.ok(fs.existsSync(path.join(fixture.profileDir, 'node_modules', 'fixture-dsh-plugin', 'lib', 'index.js')));
    const backups = fs.readdirSync(path.join(fixture.profileDir, '.armywan-backups')).filter((name) => name.startsWith('package-'));
    assert.equal(backups.length, 1);
    assert.equal(fs.readFileSync(path.join(fixture.profileDir, '.armywan-backups', backups[0]), 'utf8'), originalPackage);

    const repeatedPlugin = await portal.write('POST', '/api/dsh/plugins/fixture-plugin/install');
    assert.equal(repeatedPlugin.status, 200);
    assert.equal(repeatedPlugin.json().result.changed, false);
    assert.equal(fs.readdirSync(path.join(fixture.profileDir, '.armywan-backups')).filter((name) => name.startsWith('package-')).length, 1);
    fs.appendFileSync(path.join(fixture.profileDir, 'node_modules', 'fixture-dsh-plugin', 'lib', 'index.js'), '\n// local edit\n');
    plugin = (await portal.getState()).plugins.archived.find((entry) => entry.id === 'fixture-plugin');
    assert.equal(plugin.status, 'modified');
    assert.equal(plugin.installable, false);
    const invalidId = await portal.write('POST', '/api/dsh/plugins/..%2Fescape/install');
    assert.equal(invalidId.status, 400);
    assert.equal(invalidId.json().error.code, 'DSH_PLUGIN_ID');
    const missingPlugin = await portal.write('POST', '/api/dsh/plugins/no-such-plugin/install');
    assert.equal(missingPlugin.status, 404);
    assert.equal(missingPlugin.json().error.code, 'DSH_PLUGIN_NOT_FOUND');
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});

test('DSH settings reads DSH grant records, maps credential consumers, and allows catalog-inherited Provider fields', async () => {
  const fixture = makeFixture();
  const portal = await openPortal(fixture);
  try {
    const grantPayload = 'grant-payload-must-stay-private-987654321';
    fs.writeFileSync(fixture.credentialsPath, YAML.stringify({
      version: 1,
      records: {
        oauth_fixture: { payload: { kind: 'oauth', note: 'legacy fixture metadata only' } },
        grant_fixture: { kind: 'grant', payload: { token: grantPayload } },
      },
      refs: { EXISTING_API_KEY: INITIAL_SECRET },
    }));
    let state = await portal.getState();
    assert.equal(state.accountRecords.find((entry) => entry.name === 'grant_fixture').kind, 'grant');
    assert.equal(state.accountRecords.find((entry) => entry.name === 'oauth_fixture').kind, 'oauth');
    assert.equal(JSON.stringify(state).includes(grantPayload), false, 'grant payloads must never be serialized into state');
    assert.deepEqual(state.credentials.find((entry) => entry.name === 'EXISTING_API_KEY').usedBy, [{ kind: 'provider', id: 'existing' }]);

    const created = await portal.write('POST', '/api/dsh/providers', {
      id: 'catalog-route', apiKeyEnv: 'CATALOG_ROUTE_KEY', models: ['catalog-model'],
    });
    assert.equal(created.status, 201);
    let provider = created.json().state.providers.find((entry) => entry.id === 'catalog-route');
    assert.equal(provider.api, '');
    assert.equal(provider.baseURL, '');
    assert.equal(provider.apiInherited, true);
    assert.equal(provider.baseURLInherited, true);
    let patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    const providerNode = patch.find((row) => row.id === 'llm-pi-ai').config.providers['catalog-route'];
    assert.equal(Object.hasOwn(providerNode, 'api'), false);
    assert.equal(Object.hasOwn(providerNode, 'baseURL'), false);
    assert.equal(providerNode.models[0].id, 'catalog-model');

    const advancedInput = {
      api: 'openai-completions', baseURL: 'https://advanced.example.test/v1', apiKeyEnv: 'EXISTING_API_KEY',
      headers: { 'X-Fixture': 'kept' }, routing: { mode: 'ordered' },
      models: [{ id: 'advanced-model', idAlias: 'must-not-replace-id', name: 'Advanced', contextWindow: 77777, maxTokens: 4321, input: ['text', 'image'], extra: { enabled: true } }],
    };
    patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    patch.find((row) => row.id === 'llm-pi-ai').config.providers.advanced = advancedInput;
    fs.writeFileSync(fixture.patchPath, YAML.stringify(patch));
    state = await portal.getState();
    provider = state.providers.find((entry) => entry.id === 'advanced');
    assert.deepEqual(provider.extraKeys.sort(), ['headers', 'routing']);
    assert.equal(provider.apiInherited, false);

    const edited = await portal.write('PUT', '/api/dsh/providers/advanced', {
      api: '', baseURL: '', apiKeyEnv: 'EXISTING_API_KEY', models: ['advanced-model', 'new-model'],
    });
    assert.equal(edited.status, 200);
    patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    const advancedNode = patch.find((row) => row.id === 'llm-pi-ai').config.providers.advanced;
    assert.equal(Object.hasOwn(advancedNode, 'api'), false);
    assert.equal(Object.hasOwn(advancedNode, 'baseURL'), false);
    assert.deepEqual(advancedNode.headers, { 'X-Fixture': 'kept' });
    assert.deepEqual(advancedNode.routing, { mode: 'ordered' });
    assert.deepEqual(advancedNode.models[0], {
      ...advancedInput.models[0],
    });
    assert.deepEqual(advancedNode.models[1], { id: 'new-model' });
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});

test('DSH settings inventories profile-insert presets and the complete media model catalog', async () => {
  const fixture = makeFixture();
  const portal = await openPortal(fixture);
  try {
    writeArchive(fixture.profileDir, 'node_modules/@dsh-gis/dsh-qwen-image-generate/package.json', JSON.stringify({
      name: '@dsh-gis/dsh-qwen-image-generate', version: '9.9.9-fixture', description: 'Fixture media catalog.',
    }));
    writeArchive(fixture.profileDir, 'node_modules/@dsh-gis/dsh-qwen-image-generate/src/config.js', [
      "export const KNOWN_MODELS = ['fixture-img-a', 'fixture-img-b'];",
      "export const KNOWN_VIDEO_MODELS = ['happywan', 'happywan-prime', 'other-video'];",
      "export const VIDEO_RESOLUTIONS = ['480P', '720P'];",
      "export const VIDEO_MODEL_RESOLUTIONS = { happywan: ['480P'], 'happywan-prime': ['480P', '720P', '4K'] };",
      "export const VIDEO_MODEL_DURATION_RANGE = { happywan: [2, 45], 'happywan-prime': [2, 25] };",
      "export const DEFAULT_MODEL = 'fixture-img-a';",
      "export const DEFAULT_VIDEO_MODEL = 'happywan';",
      "export const DEFAULT_VIDEO_RESOLUTION = '480P';",
      "export const DEFAULT_VIDEO_RATIO = '9:16';",
      "export const DEFAULT_VIDEO_DURATION = 7;",
      "export const DEFAULT_API_KEY_ENV = 'FALLBACK_QWEN_KEY';",
      "export const DEFAULT_SIZE = '1024*1024';",
      "export const DEFAULT_BASE_URL = 'https://image.fallback.test/v1';",
      "export const DEFAULT_VIDEO_BASE_URL = 'https://video.fallback.test/v1';",
    ].join('\n'));
    const patch = YAML.parse(fs.readFileSync(fixture.patchPath, 'utf8'));
    patch.push({
      insert: [
        {
          id: 'preset-role-z', name: '@deepseek-ai/dsh-agent-preset',
          config: { id: 'role-z', name: '第二岗位', description: '第二说明', order: 20, plugins: [{ config: { prefix: 'PRESET-PRIVATE-PROMPT' } }] },
        },
        {
          id: 'preset-role-a', name: '@deepseek-ai/dsh-agent-preset',
          config: { id: 'role-a', name: '第一岗位', description: '第一说明', order: 3 },
        },
        {
          id: 'preset-role-off', name: '@deepseek-ai/dsh-agent-preset', disabled: true,
          config: { id: 'role-off', name: '停用岗位', description: '停用说明', order: 1 },
        },
        {
          id: 'dsh-qwen-image-generate', name: '@dsh-gis/dsh-qwen-image-generate',
          config: {
            apiKeyEnv: 'FIXTURE_QWEN_KEY', defaultModel: 'fixture-img-a', defaultVideoModel: 'happywan',
            baseUrl: 'https://image.fixture.test/v1', videoBaseUrl: 'https://dashscope.aliyuncs.com/video',
          },
        },
      ],
    });
    fs.writeFileSync(fixture.patchPath, YAML.stringify(patch));
    let state = await portal.getState();
    assert.deepEqual(state.presets.map((preset) => preset.id), ['preset-role-off', 'preset-role-a', 'preset-role-z']);
    assert.equal(state.presets.find((preset) => preset.id === 'preset-role-a').name, '第一岗位');
    assert.equal(state.presets.find((preset) => preset.id === 'preset-role-off').enabled, false);
    assert.equal(JSON.stringify(state).includes('PRESET-PRIVATE-PROMPT'), false, 'preset prompts must not enter the inventory response');

    assert.equal(state.media.plugins.length, 1);
    const media = state.media.plugins[0];
    assert.equal(media.id, 'dsh-qwen-image-generate');
    assert.equal(media.version, '9.9.9-fixture');
    assert.equal(media.installed, true);
    assert.equal(media.enabled, true);
    assert.equal(media.catalogSource, 'installed-source');
    assert.equal(media.apiKeyEnv, 'FIXTURE_QWEN_KEY');
    assert.equal(media.credentialStatus, 'reference-missing');
    assert.equal(media.defaultImageModel, 'fixture-img-a');
    assert.equal(media.defaultVideoModel, 'happywan');
    assert.equal(media.imageSize, '1024*1024');
    assert.deepEqual(media.videoDefaults, { resolution: '480P', ratio: '9:16', duration: 7 });
    assert.deepEqual(media.counts, { image: 2, video: 3, total: 5 });
    assert.deepEqual(state.media.models.filter((model) => model.category === 'image').map((model) => model.id), ['fixture-img-a', 'fixture-img-b']);
    const videoModels = state.media.models.filter((model) => model.category === 'video');
    assert.deepEqual(videoModels.map((model) => model.id), ['happywan', 'happywan-prime', 'other-video']);
    assert.equal(videoModels.find((model) => model.id === 'happywan').default, true);
    assert.equal(videoModels.find((model) => model.id === 'happywan').endpointStatus, 'current-endpoint');
    assert.deepEqual(videoModels.find((model) => model.id === 'happywan-prime').resolutions, ['480P', '720P', '4K']);
    assert.deepEqual(videoModels.find((model) => model.id === 'happywan-prime').durationRange, [2, 25]);
    assert.equal(videoModels.find((model) => model.id === 'other-video').endpointStatus, 'needs-other-endpoint');
    assert.ok(state.media.warnings.some((warning) => warning.includes('FIXTURE_QWEN_KEY')));
    assert.ok(state.media.warnings.some((warning) => warning.includes('1 个视频模型')));
    assert.ok(state.warnings.some((warning) => warning.includes('FIXTURE_QWEN_KEY')));
    assert.equal(state.media.models.some((model) => model.category === 'image' && model.id === 'qwen-image-3.0-pro'), false, 'installed plugin catalog overrides the fallback list');

    const updated = await portal.write('PUT', '/api/dsh/credentials/FIXTURE_QWEN_KEY', { value: SECOND_SECRET });
    assert.equal(updated.status, 200);
    state = updated.json().state;
    assert.equal(state.media.plugins[0].credentialStatus, 'configured');
    assert.ok(state.credentials.find((entry) => entry.name === 'FIXTURE_QWEN_KEY').usedBy.some((entry) => entry.kind === 'media' && entry.id === 'dsh-qwen-image-generate'));
    assert.equal(state.media.warnings.some((warning) => warning.includes('FIXTURE_QWEN_KEY')), false);
    assert.equal(updated.text.includes(SECOND_SECRET), false);
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});

test('portal exposes live corps inventory and keeps historical staging MCP content collapsed', () => {
  const root = REPO_ROOT.replaceAll('\\', '/');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const dshJs = fs.readFileSync(path.join(root, 'portal', 'dsh.js'), 'utf8');
  const dshCss = fs.readFileSync(path.join(root, 'portal', 'dsh.css'), 'utf8');
  const corpsSection = html.slice(html.indexOf('id="corps-live"'), html.indexOf('id="mcp-heading"'));
  for (const id of [
    'corps-live-summary', 'corps-live-mcp', 'corps-live-skills-live', 'corps-live-skills-archive',
    'corps-live-models', 'corps-live-presets', 'corps-live-plugins-installed', 'corps-live-plugins-archive', 'corps-live-coverage',
  ]) assert.match(corpsSection, new RegExp(`id="${id}"`), `${id} must be in the live corps section`);
  assert.match(html, /id="dsh-media"/);
  assert.match(corpsSection, /图像与视频生成/);
  assert.match(html, /<details class="corps-legacy">[\s\S]*?id="mcp-status"[\s\S]*?<\/details>/);
  assert.match(html, /历史 staging 登记（仅供审计）/);
  assert.match(dshJs, /function renderCorpsLive\(/);
  assert.match(dshJs, /function renderMedia\(/);
  assert.match(dshJs, /function renderCorpsModels\(/);
  assert.match(dshJs, /function renderCorpsPresets\(/);
  assert.match(dshJs, /if \(\['#dsh', '#corps'\]\.includes\(window\.location\.hash\)\) ensureLoaded\(\);/);
  assert.match(dshJs, /\(skill\) => skill\.origin === 'bundled'/);
  assert.match(dshJs, /Git 归档一致/);
  assert.match(dshJs, /skill\.origin === 'builtin'/);
  assert.match(dshJs, /skill\.installed && skill\.origin !== 'codex'/);
  assert.match(dshJs, /DSH 安装包内置\/运行时/);
  assert.match(dshJs, /data-dsh-action="snapshot-export"/);
  assert.match(dshJs, /api\('POST', '\/api\/dsh\/profile-snapshot'\)/);
  assert.match(dshCss, /\.corps-inv-row/);
});

test('DSH settings marks placeholder-bearing archived plugins as non-installable and refuses installing unresolved paths', async () => {
  const fixture = makeFixture();
  writeArchive(fixture.archiveRoot, 'plugins/fixture-plugin/lib/paths.js', "export const CORPS_HOME = '<CORPS_HOME>';\n");
  const portal = await openPortal(fixture);
  try {
    let state = await portal.getState();
    const archived = state.plugins.archived.find((plugin) => plugin.id === 'fixture-plugin');
    assert.equal(archived.status, 'missing');
    assert.equal(archived.installable, false);
    assert.equal(archived.requiresMaterialization, true);
    assert.equal(archived.placeholderFiles, 1);
    assert.deepEqual(archived.placeholderPaths, ['lib/paths.js']);

    const rejected = await portal.write('POST', '/api/dsh/plugins/fixture-plugin/install');
    assert.equal(rejected.status, 409);
    assert.equal(rejected.json().error.code, 'DSH_PLUGIN_PLACEHOLDER_PATHS');
    assert.match(rejected.json().error.message, /没有安装、也没有改动 profile/);
    assert.equal(fs.existsSync(path.join(fixture.profileDir, 'node_modules', 'fixture-dsh-plugin')), false);
    const pkg = JSON.parse(fs.readFileSync(fixture.packagePath, 'utf8'));
    assert.deepEqual(pkg.dependencies, {});
    assert.deepEqual(pkg.dsh.profile.bundles, []);
    state = await portal.getState();
    assert.equal(state.plugins.archived.find((plugin) => plugin.id === 'fixture-plugin').requiresMaterialization, true);
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});

test('builtin skills include packaged skills and statically registered dshmarket skill', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'armywan-builtin-skills-'));
  try {
    const installDir = path.join(tmp, 'app', 'node_modules', '@deepseek-ai', 'dsh');
    writeArchive(installDir, 'package.json', '{}\n');
    const packaged = [
      ['@deepseek-ai/dsh-agent-preset', 'skills/dsh-doc/SKILL.md', '---\nname: dsh-doc\ndescription: Read DSH docs.\n---\n'],
      ['@deepseek-ai/dsh-agent-preset', 'skills/dsh-upgrade-plugin/SKILL.md', '---\nname: dsh-upgrade-plugin\ndescription: Fix plugins.\n---\n'],
      ['@deepseek-ai/dsh-skill-office', 'assets/office/SKILL.md', '---\nname: office\ndescription: Office files.\n---\n'],
      ['@deepseek-ai/dsh-sandbox-windows-acl', 'assets/diagnose-windows-sandbox-acl/SKILL.md', '---\nname: diagnose-windows-sandbox-acl\ndescription: Diagnose ACL.\n---\n'],
      ['@deepseek-ai/dsh-cua', 'assets/computer-use.md', '**Mandatory prerequisite:** read this.\n'],
    ];
    for (const [packageName, rel, text] of packaged) writeArchive(path.join(tmp, 'app', 'node_modules'), `${packageName}/${rel}`, text);
    const nodeModulesDir = path.join(tmp, 'profile', 'node_modules');
    writeArchive(nodeModulesDir, 'dshmarket/lib/action-cards.js', [
      'export const MARKET_ACTION_CARD_SKILL_CANDIDATE = {',
      "  name: 'dsh-market-install-card',",
      "  description: 'Offer an install card.',",
      '};',
      'export function registerMarketActionCards(actionCards, deps) {',
      '  if (!deps.skillProvider) return;',
      '  registerMarketActionCardSkill(actionCards, deps.skills);',
      '}',
    ].join('\n'));
    const profilePackage = { dsh: { profile: { bundles: ['dshmarket'] } } };

    let result = discoverDshBuiltinSkills({ installDir, profilePackage, nodeModulesDir });
    assert.equal(result.entries.length, 6);
    assert.equal(result.warnings.length, 0);
    assert.ok(result.entries.some((entry) => entry.fallbackName === 'dsh-doc'));
    assert.ok(result.entries.some((entry) => entry.fallbackName === 'computer-use'));
    const market = result.entries.find((entry) => entry.sourceKind === 'runtime-market');
    assert.equal(market.id, 'dsh-market-install-card');
    assert.equal(market.description, 'Offer an install card.');

    result = discoverDshBuiltinSkills({ installDir, profilePackage: { dsh: { profile: { bundles: [] } } }, nodeModulesDir });
    assert.equal(result.entries.length, 5, 'disabled marketplace plugin must not register a skill');
    assert.equal(result.entries.some((entry) => entry.sourceKind === 'runtime-market'), false);
    assert.deepEqual(discoverDshBuiltinSkills({ installDir: null }), { entries: [], warnings: [] });

    const asarPath = path.join(tmp, 'app.asar');
    const skillText = Buffer.from('---\nname: dsh-doc\ndescription: Packaged asar skill.\n---\n');
    const header = { files: { dsh: { files: { node_modules: { files: { '@deepseek-ai': { files: { 'dsh-agent-preset': { files: { skills: { files: { 'dsh-doc': { files: { 'SKILL.md': { size: skillText.length, offset: '0' } } } } } } } } } } } } } } };
    const headerJson = Buffer.from(JSON.stringify(header));
    const prefix = Buffer.alloc(16);
    prefix.writeUInt32LE(headerJson.length + 8, 4);
    prefix.writeUInt32LE(headerJson.length, 12);
    fs.writeFileSync(asarPath, Buffer.concat([prefix, headerJson, skillText]));
    const fromAsar = discoverDshBuiltinSkills({ installDir: `${asarPath}/dsh/node_modules/@deepseek-ai/dsh` });
    assert.ok(fromAsar.entries.some((entry) => entry.fallbackName === 'dsh-doc'));
    assert.equal(fromAsar.entries.length, 1);
    assert.ok(fromAsar.warnings.every((warning) => warning.includes('未提供')));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('DSH settings state reports builtin skills without counting them as installable archive items', async () => {
  const fixture = makeFixture();
  const installDir = path.join(fixture.tmp, 'app', 'node_modules', '@deepseek-ai', 'dsh');
  writeArchive(installDir, 'package.json', '{}\n');
  writeArchive(path.join(fixture.tmp, 'app', 'node_modules'), '@deepseek-ai/dsh-cua/assets/computer-use.md', '**Mandatory prerequisite:**\n');
  writeArchive(path.join(fixture.tmp, 'app', 'node_modules'), '@deepseek-ai/dsh-skill-office/assets/office/SKILL.md', '---\nname: office\ndescription: Office files.\n---\n');
  fixture.dshInstallDir = installDir;
  const portal = await openPortal(fixture);
  try {
    const state = await portal.getState();
    const builtin = state.skills.filter((skill) => skill.origin === 'builtin');
    assert.equal(builtin.length, 2);
    assert.ok(builtin.every((skill) => skill.installed && !skill.installable && skill.status === 'builtin'));
    assert.ok(builtin.some((skill) => skill.id === 'computer-use' && skill.source.includes('dsh-cua')));
    assert.equal(state.skills.some((skill) => skill.id === 'dsh-doc'), false, 'missing packaged file is warned, not fabricated');
    assert.ok(state.warnings.some((warning) => warning.includes('dsh-doc/SKILL.md')));
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});

test('profile snapshot exports non-secret config to Git archive and refuses suspected secret values', async () => {
  const fixture = makeFixture();
  const portal = await openPortal(fixture);
  try {
    let state = await portal.getState();
    assert.equal(state.snapshot.exists, false, 'fresh repo has no profile snapshot yet');

    const syntheticOldRoot = 'E:/' + '\u6570\u5b57\u519b\u56e2' + '/ArmyWan/org/knowledge/test.md';
    fs.appendFileSync(fixture.patchPath, "\n# local tooling lives under C:\\Users\\Alice\\AppData\\Local\\Tools\n# knowledge " + syntheticOldRoot + "\n");
    const exported = await portal.write('POST', '/api/dsh/profile-snapshot');
    assert.equal(exported.status, 200);
    const result = exported.json().result;
    assert.deepEqual(result.written.sort(), ['cordis.patch.yml', 'credentials.refs.txt', 'package.json']);
    assert.equal(result.refCount, 2);
    const snapshotDir = path.join(fixture.archiveRoot, 'profile-snapshot');
    const manifestText = fs.readFileSync(path.join(snapshotDir, 'MANIFEST.md'), 'utf8');
    const snapshotPatch = fs.readFileSync(path.join(snapshotDir, 'cordis.patch.yml'), 'utf8');
    assert.match(manifestText, /不含任何密钥值|非密钥/);
    assert.ok(!/C:[\\/]+Users[\\/]+Alice/i.test(manifestText), 'manifest must not persist a local username path');
    assert.ok(snapshotPatch.includes('<USER_HOME>'), 'personal home path should be replaced with a placeholder');
    assert.ok(!/C:[\\/]+Users[\\/]+Alice/i.test(snapshotPatch), 'snapshot config must not persist a local username path');
    assert.ok(snapshotPatch.includes('<CORPS_HOME>/org/knowledge/test.md'), 'old development root should be replaced with a placeholder');
    assert.equal(snapshotPatch.toLowerCase().includes(syntheticOldRoot.toLowerCase()), false, 'snapshot config must not persist the old development root');
    const refsText = fs.readFileSync(path.join(snapshotDir, 'credentials.refs.txt'), 'utf8');
    assert.ok(refsText.includes('EXISTING_API_KEY') && refsText.includes('OTHER_KEY'));
    assert.equal(refsText.includes(INITIAL_SECRET), false, 'secret value must never reach the snapshot');
    assert.equal(JSON.stringify(result).includes(INITIAL_SECRET), false);

    state = exported.json().state;
    assert.equal(state.snapshot.exists, true);
    assert.equal(state.snapshot.changed.length + state.snapshot.added.length, 0, 'right after export everything matches');

    // Local drift shows up as changed until the next export.
    fs.appendFileSync(fixture.patchPath, '\n# local drift\n');
    state = await portal.getState();
    assert.deepEqual(state.snapshot.changed, ['cordis.patch.yml']);

    // A credential-shaped value inside patch must block the export, not leak into Git.
    fs.writeFileSync(fixture.patchPath, `${initialPatch()}# sk-ant-abcdefghijklmnop1234567890\n`);
    const blocked = await portal.write('POST', '/api/dsh/profile-snapshot');
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json().error.code, 'SNAPSHOT_SECRET_SUSPECTED');
    assert.match(blocked.json().error.message, /疑似出现密钥形态/);
    assert.equal(fs.readFileSync(path.join(snapshotDir, 'cordis.patch.yml'), 'utf8').includes('sk-ant-'), false, 'blocked export leaves old snapshot untouched');
  } finally {
    await portal.close();
    fs.rmSync(fixture.tmp, { recursive: true, force: true });
  }
});
