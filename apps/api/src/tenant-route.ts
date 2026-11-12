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
  body: { error: string; message?: string };
};

export class TenantRouteError extends Error {
  readonly status: number;
  readonly body: { error: string; message?: string };

  constructor(status: number, body: { error: string; message?: string }) {
    super(body.error);
    this.name = 'TenantRouteError';
    this.status = status;
    this.body = body;
  }
}

export type TenantRouteInput<Params, Body, Query> = {
  request: FastifyRequest;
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
  invalid?: string;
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
      const unavailable = definition.feature?.();
      if (unavailable) return reply.code(unavailable.status).send(unavailable.body);
      const actor = await options.resolveActor(request, reply);
      if (!actor) return;
      const blocked = definition.gate?.(actor);
      if (blocked) return reply.code(blocked.status).send(blocked.body);
      const params = parse(definition.params, request.params);
      const body = parse(definition.body, request.body);
      const query = parse(definition.query, request.query);
      if (params === null || body === null || query === null)
        return reply.code(400).send({ error: definition.invalid ?? 'invalid_request' });
      try {
        return await definition.handle({ request, actor, params, body, query });
      } catch (error) {
        const failure =
          error instanceof TenantRouteError
            ? error
            : (options.mapError?.(error) ?? undefined);
        if (!failure) throw error;
        return reply.code(failure.status).send(failure.body);
      }
    };
  };
}
