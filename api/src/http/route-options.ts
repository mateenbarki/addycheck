import type { preHandlerHookHandler } from 'fastify';

/**
 * Route plugins receive the authentication hook from buildApp, so tests can inject a fake
 * session without weakening the production path (the default is Clerk's requireAuth).
 */
export interface AuthedRouteOptions {
  auth: preHandlerHookHandler;
}
