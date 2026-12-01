import type { FastifyReply, FastifyRequest, RouteHandlerMethod } from 'fastify';
import type { z } from 'zod';

export type TenantActor = {
  user: { id: string; name: string | null; email: string };
  authSubject: string;
  tenant: {
    id: string;
    slug: string;
    name: string;
    role: 'OWNER' | 'MEMBER' | 'PLATFORM_ADMIN';
    operationalStatus: 'ACTIVE' | 'SUSPENDED';
  };
  scope: 'TENANT' | 'PLATFORM_SUPPORT';
};

export type TenantRouteFailure = {
  status: number;
  body: { error: string; message?: string; [key: string]: unknown };
  headers?: Record<string, string>;
};

export class TenantRouteError extends Error {
  readonly status: number;
  readonly body: { error: string; message?: string; [key: string]: unknown };
  readonly headers: Record<string, string> | undefined;

  constructor(
    status: number,
    body: { error: string; message?: string; [key: string]: unknown },
    headers?: Record<string, string>,
  ) {
    super(body.error);
    this.name = 'TenantRouteError';
    this.status = status;
    this.body = body;
    this.headers = headers;
  }
}

export type TenantRouteInput<Params, Body, Query> = {
  request: FastifyRequest;
  reply: FastifyReply;
  actor: TenantActor;
  params: Params;
  body: Body;
  query: Query;
};

export type TenantRouteDefinition<Params, Body, Query> = {
  // Runs before authentication for feature flags that must answer the same way to anonymous callers.
  feature?: () => TenantRouteFailure | null;
  gate?: (actor: TenantActor) => TenantRouteFailure | null;
  params?: z.ZodType<Params>;
  body?: z.ZodType<Body>;
  query?: z.ZodType<Query>;
  // A string keeps the previous `{ error }` response; an object preserves a message.
  invalid?: string | { error: string; message?: string };
  handle: (input: TenantRouteInput<Params, Body, Query>) => unknown;
};

export type TenantRoute = <Params = unknown, Body = unknown, Query = unknown>(
  definition: TenantRouteDefinition<Params, Body, Query>,
) => RouteHandlerMethod;

function parse<T>(schema: z.ZodType<T> | undefined, value: unknown): T | null {
  if (!schema) return value as T;
  const result = schema.safeParse(value);
  return result.success ? result.data : null;
}

export function createTenantRoute(options: {
  resolveActor: (request: FastifyRequest, reply: FastifyReply) => Promise<TenantActor | null>;
  mapError?: (error: unknown) => TenantRouteFailure | null;
}): TenantRoute {
  return function tenantRoute(definition) {
    return async (request, reply) => {
      reply.header('Cache-Control', 'no-store');
      const sendFailure = (failure: TenantRouteFailure) => {
        for (const [name, value] of Object.entries(failure.headers ?? {}))
          reply.header(name, value);
        return reply.code(failure.status).send(failure.body);
      };
      const unavailable = definition.feature?.();
      if (unavailable) return sendFailure(unavailable);
      const actor = await options.resolveActor(request, reply);
      if (!actor) return;
      const blocked = definition.gate?.(actor);
      if (blocked) return sendFailure(blocked);
      const params = parse(definition.params, request.params);
      const body = parse(definition.body, request.body);
      const query = parse(definition.query, request.query);
      if (params === null || body === null || query === null)
        return reply
          .code(400)
          .send(
            typeof definition.invalid === 'string' || definition.invalid === undefined
              ? { error: definition.invalid ?? 'invalid_request' }
              : definition.invalid,
          );
      try {
        return await definition.handle({ request, reply, actor, params, body, query });
      } catch (error) {
        const failure: TenantRouteFailure | undefined =
          error instanceof TenantRouteError
            ? {
                status: error.status,
                body: error.body,
                ...(error.headers ? { headers: error.headers } : {}),
              }
            : (options.mapError?.(error) ?? undefined);
        if (!failure) throw error;
        return sendFailure(failure);
      }
    };
  };
}
