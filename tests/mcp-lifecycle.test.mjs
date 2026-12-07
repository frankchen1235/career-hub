import test from 'node:test';
import assert from 'node:assert/strict';
import {localApi} from '../local/router.mjs';

const origin = 'http://127.0.0.1:5174';
const headers = {origin, 'content-type': 'application/json', 'oai-authenticated-user-id': 'local-owner', 'oai-authenticated-user-email': 'owner@example.test'};
// Negotiation and tool discovery must not read or modify candidate records.
const env = {DB: new Proxy({}, {get() {throw Error('Unexpected workspace access during MCP negotiation');}})};
const call = message => localApi(new Request(origin + '/mcp', {method: 'POST', headers, body: JSON.stringify(message)}), env);

test('a modern discovery probe falls back to the supported initialize handshake and exposes agent tools', async () => {
  const probe = await call({jsonrpc: '2.0', id: 0, method: 'server/discover', params: {_meta: {'io.modelcontextprotocol/protocolVersion': '2026-07-28'}}});
  assert.equal(probe.status, 200);
  const discovery = await probe.json();
  assert.equal(discovery.id, 0);
  assert.equal(discovery.error?.code, -32601);
  assert.equal(discovery.result, undefined);

  for (const protocolVersion of ['2025-03-26', '2025-11-25']) {
    const initialized = await (await call({jsonrpc: '2.0', id: 1, method: 'initialize', params: {protocolVersion, capabilities: {}, clientInfo: {name: 'demo-test-host', version: '1'}}})).json();
    assert.equal(initialized.id, 1);
    assert.equal(initialized.error, undefined);
    assert.equal(initialized.result.protocolVersion, '2025-03-26');
    assert.equal(typeof initialized.result.serverInfo.name, 'string');
    assert.equal(typeof initialized.result.serverInfo.version, 'string');
    assert.deepEqual(initialized.result.capabilities, {tools: {}});
  }
  const ready = await call({jsonrpc: '2.0', method: 'notifications/initialized'});
  assert.equal(ready.status, 202);
  assert.equal(await ready.text(), '');
  const tools = await (await call({jsonrpc: '2.0', id: 2, method: 'tools/list'})).json();
  for (const name of ['get_agent_context', 'get_agent_workflow', 'report_agent_capabilities']) assert.ok(tools.result.tools.some(tool => tool.name === name));
});

test('MCP ping returns an empty result and unknown methods remain JSON-RPC errors', async () => {
  assert.deepEqual(await (await call({jsonrpc: '2.0', id: 'health', method: 'ping'})).json(), {jsonrpc: '2.0', id: 'health', result: {}});
  const unknown = await (await call({jsonrpc: '2.0', id: 3, method: 'unsupported/demo'})).json();
  assert.equal(unknown.id, 3);
  assert.equal(unknown.error.code, -32601);
});
