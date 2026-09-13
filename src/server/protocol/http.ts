import type { FastifyInstance } from "fastify";
import { ApiError } from "../core.js";

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.statusCode).send({
        error: { code: error.code, message: error.message, ...error.details },
      });
    }
    if (typeof error === "object" && error !== null && "validation" in error && error.validation) {
      const message = "message" in error && typeof error.message === "string" ? error.message : "The request is invalid.";
      return reply.status(400).send({ error: { code: "invalid_request", message } });
    }
    app.log.error(error);
    return reply.status(500).send({ error: { code: "internal_error", message: "An unexpected error occurred." } });
  });
}
