import test from 'node:test';
import assert from 'node:assert/strict';
import { startTitleAwareMock } from '../integrations/dsh-mock-llm/title-aware.mjs';

function sseText(raw) {
  const pieces = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data: ')) continue;
    try {
      const event = JSON.parse(line.slice(6));
      if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') pieces.push(event.delta.text);
    } catch { /* ignore non-JSON SSE bookkeeping */ }
  }
  return pieces.join('');
}

test('title-aware mock routes concurrent-class traffic by system prefix without consuming the other script', async (t) => {
  const mock = await startTitleAwareMock({
    apiKey: 'unit-test-key',
    mainSequence: ['tool_call_success', 'success'],
    toolName: 'write',
    toolArguments: JSON.stringify({ file_path: '/tmp/test-only', content: 'x\n' }),
  });
  t.after(() => mock.close());
  const post = (system) => fetch(`${mock.baseURL}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'unit-test-key' },
    body: JSON.stringify({ model: 'deepseek-flash', max_tokens: system.startsWith('Create a concise title') ? 4096 : 256000, system, messages: [{ role: 'user', content: [{ type: 'text', text: 'probe' }] }] }),
  }).then((response) => response.text());
  const mainFirst = await post('You are an AI agent powered by DeepSeek Harness.');
  assert.match(mainFirst, /tool_use/);
  const titleOnly = await post('Create a concise title for an AI coding-assistant session.');
  assert.doesNotMatch(titleOnly, /tool_use/);
  assert.equal(sseText(titleOnly), 'ArmyWan model loop');
  const mainSecond = await post('You are an AI agent powered by DeepSeek Harness.');
  assert.doesNotMatch(mainSecond, /tool_use/);
  assert.equal(sseText(mainSecond), 'armywan mock model loop completed');
  const requests = mock.requests;
  assert.deepEqual(requests.map((request) => request.role), ['main', 'title', 'main']);
  assert.deepEqual(requests.map((request) => request.behavior), ['tool_call_success', 'success', 'success']);
  assert.equal(requests[0].upstream_attempt, 1);
  assert.equal(requests[2].upstream_attempt, 2);
});

test('title arriving before main does not shift the main script', async (t) => {
  const mock = await startTitleAwareMock({
    apiKey: 'unit-test-key', mainSequence: ['tool_call_success', 'success'],
    toolName: 'write', toolArguments: '{"file_path":"/tmp/test-only","content":"x\\n"}',
  });
  t.after(() => mock.close());
  const post = (system) => fetch(`${mock.baseURL}/v1/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': 'unit-test-key' },
    body: JSON.stringify({ system, max_tokens: 2560, messages: [{ role: 'user', content: 'probe' }] }),
  }).then((response) => response.text());
  const title = await post('Create a concise title for an AI coding-assistant session.');
  const main = await post('You are an AI agent powered by DeepSeek Harness.');
  assert.equal(sseText(title), 'ArmyWan model loop');
  assert.match(main, /tool_use/);
  assert.deepEqual(mock.requests.map((request) => request.role), ['title', 'main']);
  assert.deepEqual(mock.requests.map((request) => request.behavior), ['success', 'tool_call_success']);
});
