import Fastify, { LogController, type FastifyInstance, type FastifyServerOptions } from 'fastify';

import { API_PREFIX } from './api-prefix.ts';
import { DEFAULT_APP_LIMITS } from './app-limits.ts';
import type { AppConfig } from './config/index.ts';
import {
  crossSiteGuardPlugin,
  hostGuardPlugin,
  jsonOnlyBodiesPlugin,
  notFoundHandler,
  postgresPlugin,
  runLogPlugin,
  securityHeadersPlugin,
  zodValidatorCompiler,
} from './plugins/index.ts';
import { errorHandler } from './routes/error-handlers/error-handler.ts';
import { registerRoutes } from './routes/index.ts';

export const buildApp = async ({
  config,
  logger,
}: {
  config: AppConfig;
  logger: FastifyServerOptions['logger'];
}): Promise<FastifyInstance> => {
  const app = Fastify({
    logger,
    // The dashboard polls with GETs every couple of seconds; failures still log from the error handler.
    logController: new LogController({
      disableRequestLogging: (request) => request.method === 'GET',
    }),
    requestTimeout: DEFAULT_APP_LIMITS.requestTimeoutMs,
    bodyLimit: DEFAULT_APP_LIMITS.bodyLimitBytes,
    // Refusals before routing (a malformed URL) get the same envelope as everything else.
    frameworkErrors: (error, request, reply) => {
      void errorHandler(error, request, reply);
    },
  });

  await app.register(postgresPlugin, { config });
  await app.register(runLogPlugin, { config });
  await app.register(securityHeadersPlugin);
  // Ahead of every other guard and route plugin, the webhook scope included.
  await app.register(hostGuardPlugin);
  await app.register(crossSiteGuardPlugin);
  await app.register(jsonOnlyBodiesPlugin);
  app.setValidatorCompiler(zodValidatorCompiler);
  app.setErrorHandler(errorHandler);
  app.setNotFoundHandler(notFoundHandler);
  await app.register(registerRoutes, {
    prefix: API_PREFIX,
    github: config.github,
    apiToken: config.apiToken,
    traceLinks: config.traceLinks,
  });

  return app;
};
