import type { FastifyInstance } from 'fastify';

import { TEST_API_TOKEN, bearer } from './api-token.ts';

export const DASHBOARD_HOST = 'localhost:5173';
export const DASHBOARD_ORIGIN = `http://${DASHBOARD_HOST}`;

// What a browser sends from the dashboard: its own origin, and no credential.
export const DASHBOARD_HEADERS = { host: DASHBOARD_HOST, origin: DASHBOARD_ORIGIN };

export const TOKEN_HEADERS = { authorization: bearer({ token: TEST_API_TOKEN }) };

export const postRetry = ({
  app,
  ticketId,
  headers = {},
}: {
  app: FastifyInstance;
  ticketId: number | string;
  headers?: Record<string, string>;
}) => app.inject({ method: 'POST', url: `/api/tickets/${ticketId}/retry`, headers });
