import fp from "fastify-plugin";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { getUserFromRequest, type AuthedUser } from "./session.js";
import { getUserFromApiToken, isApiTokenHeader } from "./apiTokens.js";

declare module "fastify" {
  interface FastifyRequest {
    user: AuthedUser | null;
    /** True when `user` came from a personal API token, not the session cookie. */
    viaApiToken: boolean;
  }
}

export default fp(async function authPlugin(app: FastifyInstance) {
  app.decorateRequest("user", null);
  app.decorateRequest("viaApiToken", false);

  app.addHook("onRequest", async (request: FastifyRequest, reply: FastifyReply) => {
    const authorization = request.headers.authorization;
    if (isApiTokenHeader(authorization)) {
      // Decided here, before any route runs, so no route can forget the
      // check: a token works only where the route opted in (custom cards),
      // and a bad token is refused rather than quietly falling back to a
      // cookie the same client might also be sending.
      if (request.routeOptions.config.apiToken !== true) {
        return reply.code(403).send({
          error: "API_TOKEN_NOT_ALLOWED",
          message: "API tokens can only be used for /questions/custom endpoints",
        });
      }
      const user = await getUserFromApiToken(authorization);
      if (!user) return reply.code(401).send({ error: "INVALID_TOKEN", message: "Unknown or revoked API token" });
      request.user = user;
      request.viaApiToken = true;
      return;
    }
    request.user = await getUserFromRequest(request);
  });
});

// Must be async (or take a `done` callback): Fastify's hook runner treats a
// plain synchronous 2-arg hook's return value as "should be a promise" and
// otherwise never advances — a non-async version of this function hangs
// every request through it forever, whether or not the check even fails.
export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.user) {
    await reply.code(401).send({ error: "UNAUTHENTICATED" });
  }
}
