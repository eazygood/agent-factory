import type { ApiErrorBody } from '@agent-factory/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';

const HTTP_NOT_FOUND = 404;
const ROUTE_NOT_FOUND: ApiErrorBody = { error: { code: 'not_found', message: 'Route not found' } };

export const notFoundHandler = (_request: FastifyRequest, reply: FastifyReply) =>
  reply.status(HTTP_NOT_FOUND).send(ROUTE_NOT_FOUND);
