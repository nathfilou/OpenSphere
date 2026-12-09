import Ajv, { type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

const capabilitiesSchema = {
  type: 'object',
  required: ['cpu_count', 'ram_mb', 'disk_mb', 'concurrency_max', 'task_types'],
  properties: {
    cpu_count: { type: 'integer', minimum: 1 },
    ram_mb: { type: 'integer', minimum: 1 },
    disk_mb: { type: 'integer', minimum: 1 },
    network_mbps: { type: 'number', minimum: 0 },
    concurrency_max: { type: 'integer', minimum: 1 },
    task_types: { type: 'array', items: { type: 'string' }, uniqueItems: true },
    os: { type: 'string' },
    agent_version: { type: 'string' },
  },
  additionalProperties: false,
};

const envelopeSchema = {
  type: 'object',
  required: ['osnp_version', 'message_id', 'type', 'timestamp'],
  properties: {
    osnp_version: { type: 'string', pattern: '^1\\.\\d+$' },
    message_id: { type: 'string', format: 'uuid' },
    type: { type: 'string' },
    agent_id: { type: 'string' },
    task_id: { type: 'string' },
    attempt: { type: 'integer', minimum: 1 },
    timestamp: { type: 'string', format: 'date-time' },
    payload: { type: 'object' },
    error: { type: ['object', 'null'] },
  },
  additionalProperties: false,
};

const schemas: Record<string, object> = {
  register: {
    allOf: [
      envelopeSchema,
      {
        required: ['payload'],
        properties: {
          type: { const: 'register' },
          payload: {
            type: 'object',
            required: ['agent_type', 'agent_version', 'osnp_version', 'capabilities'],
            properties: {
              agent_type: { enum: ['python', 'docker', 'node'] },
              agent_version: { type: 'string' },
              osnp_version: { type: 'string' },
              capabilities: capabilitiesSchema,
              location_hint: { type: 'string' },
            },
            additionalProperties: false,
          },
        },
      },
    ],
  },

  heartbeat: {
    allOf: [
      envelopeSchema,
      {
        required: ['agent_id', 'payload'],
        properties: {
          type: { const: 'heartbeat' },
          payload: {
            type: 'object',
            properties: {
              load: { type: 'object' },
              tasks_in_progress: { type: 'integer', minimum: 0 },
            },
            additionalProperties: true,
          },
        },
      },
    ],
  },

  task_accept: {
    allOf: [
      envelopeSchema,
      {
        required: ['agent_id', 'task_id', 'attempt'],
        properties: { type: { const: 'task_accept' } },
      },
    ],
  },

  task_progress: {
    allOf: [
      envelopeSchema,
      {
        required: ['agent_id', 'task_id', 'attempt', 'payload'],
        properties: {
          type: { const: 'task_progress' },
          payload: {
            type: 'object',
            required: ['progress'],
            properties: { progress: { type: 'number', minimum: 0, maximum: 100 } },
          },
        },
      },
    ],
  },

  task_result: {
    allOf: [
      envelopeSchema,
      {
        required: ['agent_id', 'task_id', 'attempt', 'payload'],
        properties: {
          type: { const: 'task_result' },
          payload: {
            type: 'object',
            required: ['status', 'data'],
            properties: {
              status: { enum: ['success', 'partial', 'failure'] },
              data: { type: 'object' },
              metrics: { type: 'object' },
            },
          },
        },
      },
    ],
  },

  task_error: {
    allOf: [
      envelopeSchema,
      {
        required: ['agent_id', 'task_id', 'attempt', 'payload'],
        properties: {
          type: { const: 'task_error' },
          payload: {
            type: 'object',
            required: ['code', 'retryable'],
            properties: {
              code: { type: 'string' },
              retryable: { type: 'boolean' },
              detail: { type: 'string' },
            },
          },
        },
      },
    ],
  },
};

const validators: Record<string, ValidateFunction> = {};
for (const [name, schema] of Object.entries(schemas)) {
  validators[name] = ajv.compile(schema);
}

export type OSNPMessage = {
  osnp_version: string;
  message_id: string;
  type: string;
  agent_id?: string;
  task_id?: string;
  attempt?: number;
  timestamp: string;
  payload?: Record<string, unknown>;
  error?: Record<string, unknown> | null;
};

export function validateMessage(
  msg: unknown,
): { ok: true; value: OSNPMessage } | { ok: false; errors: string[] } {
  if (typeof msg !== 'object' || msg === null) {
    return { ok: false, errors: ['body must be an object'] };
  }
  const type = (msg as { type?: unknown }).type;
  if (typeof type !== 'string' || !(type in validators)) {
    return { ok: false, errors: [`unknown type: ${String(type)}`] };
  }
  const v = validators[type];
  if (!v(msg)) {
    const errors = (v.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message}`);
    return { ok: false, errors };
  }
  return { ok: true, value: msg as OSNPMessage };
}

export const OSNP_ERROR_CODES = [
  'AUTH_FAILED',
  'VERSION_UNSUPPORTED',
  'INVALID_MESSAGE',
  'RATE_LIMITED',
  'LEASE_EXPIRED',
  'SSRF_BLOCKED',
  'DNS_FAILED',
  'TLS_FAILED',
  'FETCH_TIMEOUT',
  'FETCH_TOO_LARGE',
  'ROBOTS_DISALLOWED',
  'PARSE_ERROR',
  'INTERNAL',
] as const;