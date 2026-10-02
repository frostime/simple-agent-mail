import type { FastifyInstance } from "fastify";
import { ApiError } from "../core.js";

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send({
        error: { code: error.code, message: error.message },
      });
    }
    if (error instanceof Error && "statusCode" in error && typeof error.statusCode === "number" && error.statusCode < 500) {
      return reply.status(error.statusCode).send({ error: { code: "invalid_request", message: error.message } });
    }
    app.log.error(error);
    return reply.status(500).send({ error: { code: "internal_error", message: "An unexpected error occurred." } });
  });
}
