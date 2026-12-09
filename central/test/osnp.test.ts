import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateMessage } from '../src/osnp/schemas.js';

const base = () => ({
  osnp_version: '1.0',
  message_id: randomUUID(),
  timestamp: new Date().toISOString(),
});

test('rejects unknown type', () => {
  const r = validateMessage({ ...base(), type: 'nope' });
  assert.equal(r.ok, false);
});

test('accepts valid register', () => {
  const r = validateMessage({
    ...base(),
    type: 'register',
    payload: {
      agent_type: 'node',
      agent_version: '0.1.0',
      osnp_version: '1.0',
      capabilities: {
        cpu_count: 2,
        ram_mb: 1024,
        disk_mb: 10_000,
        concurrency_max: 4,
        task_types: ['fetch_url'],
      },
    },
  });
  assert.equal(r.ok, true);
});

test('rejects register missing capabilities', () => {
  const r = validateMessage({
    ...base(),
    type: 'register',
    payload: { agent_type: 'node', agent_version: '0.1.0', osnp_version: '1.0' },
  });
  assert.equal(r.ok, false);
});

test('rejects task_result without attempt', () => {
  const r = validateMessage({
    ...base(),
    type: 'task_result',
    agent_id: 'a',
    task_id: 't',
    payload: { status: 'success', data: {} },
  });
  assert.equal(r.ok, false);
});

test('accepts valid task_error', () => {
  const r = validateMessage({
    ...base(),
    type: 'task_error',
    agent_id: 'a',
    task_id: 't',
    attempt: 1,
    payload: { code: 'FETCH_TIMEOUT', retryable: true },
  });
  assert.equal(r.ok, true);
});