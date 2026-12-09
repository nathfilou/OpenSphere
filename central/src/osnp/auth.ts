import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { pool } from '../db.js';

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export type AgentIdentity = {
  id: string;
  agent_type: 'python' | 'docker' | 'node';
  status: 'online' | 'offline' | 'disabled';
};

declare module 'fastify' {
  interface FastifyRequest {
    agent?: AgentIdentity;
  }
}

export async function authenticateAgent(req: FastifyRequest): Promise<AgentIdentity> {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    throw Object.assign(new Error('missing bearer token'), { statusCode: 401, code: 'AUTH_FAILED' });
  }
  const token = auth.slice(7);
  const { rows } = await pool.query<AgentIdentity>(
    `SELECT a.id, a.agent_type, a.status
     FROM agents a
     JOIN agent_credentials c ON c.agent_id = a.id
     WHERE c.token_hash = $1`,
    [hashToken(token)],
  );
  if (rows.length === 0) {
    throw Object.assign(new Error('invalid token'), { statusCode: 401, code: 'AUTH_FAILED' });
  }
  if (rows[0].status === 'disabled') {
    throw Object.assign(new Error('agent disabled'), { statusCode: 403, code: 'AUTH_FAILED' });
  }
  return rows[0];
}