import type { FastifyError, FastifyInstance } from 'fastify';
import { ZodError } from 'zod';

/**
 * Error codes the client handles explicitly (docs/api-contract.md). Anything else is a
 * bug: it is reported as internal_error with a generic message.
 */
export type ApiErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'validation_failed'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'setup_required'
  | 'internal_error';

export interface ApiErrorBody {
  error: { code: ApiErrorCode; message: string };
}

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  constructor(code: ApiErrorCode, message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }

  toBody(): ApiErrorBody {
    return { error: { code: this.code, message: this.message } };
  }
}

export function unauthorized(message = 'Sign in to continue.'): ApiError {
  return new ApiError('unauthorized', message, 401);
}

export function forbidden(message = 'You do not have access to this resource.'): ApiError {
  return new ApiError('forbidden', message, 403);
}

export function notFound(message = 'Not found.'): ApiError {
  return new ApiError('not_found', message, 404);
}

export function conflict(message: string): ApiError {
  return new ApiError('conflict', message, 409);
}

export function validationFailed(message: string): ApiError {
  return new ApiError('validation_failed', message, 422);
}

export function rateLimited(message = 'Too many requests. Please slow down.'): ApiError {
  return new ApiError('rate_limited', message, 429);
}

export function quotaExceeded(message = 'No checks left in this billing period.'): ApiError {
  return new ApiError('quota_exceeded', message, 409);
}

export function setupRequired(feature: string): ApiError {
  return new ApiError(
    'setup_required',
    `${feature} is not configured on this deployment. Ask the operator to finish setup.`,
    503,
  );
}

/** Turns a ZodError into a 422 that names the offending field but never echoes the value. */
export function fromZodError(error: ZodError): ApiError {
  const issue = error.issues[0];
  const where = issue && issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
  return validationFailed(`${where}${issue?.message ?? 'Invalid request.'}`);
}

function isFastifyError(error: unknown): error is FastifyError {
  return typeof error === 'object' && error !== null && 'statusCode' in error;
}

/**
 * Always answers { error: { code, message } }. Stack traces, SQL text and upstream error
 * bodies stay in the server log; they are never part of a response.
 */
export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.status).send(error.toBody());
    }
    if (error instanceof ZodError) {
      const apiError = fromZodError(error);
      return reply.status(apiError.status).send(apiError.toBody());
    }

    const status = isFastifyError(error) ? (error.statusCode ?? 500) : 500;
    if (status === 429) {
      return reply.status(429).send(rateLimited().toBody());
    }
    if (status === 413) {
      return reply
        .status(413)
        .send({ error: { code: 'validation_failed', message: 'Request body is too large.' } });
    }
    if (status === 400) {
      // Body parser / malformed JSON: a client mistake, not a server failure.
      return reply
        .status(400)
        .send({ error: { code: 'validation_failed', message: 'Malformed request body.' } });
    }
    if (status >= 400 && status < 500) {
      return reply
        .status(status)
        .send({ error: { code: 'validation_failed', message: 'Invalid request.' } });
    }

    request.log.error({ err: error, route: request.routeOptions.url }, 'unhandled request error');
    return reply.status(500).send({
      error: { code: 'internal_error', message: 'Something went wrong. Please try again.' },
    });
  });

  app.setNotFoundHandler((_request, reply) => {
    reply.status(404).send(notFound('Route not found.').toBody());
  });
}
