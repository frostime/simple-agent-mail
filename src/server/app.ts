import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import Fastify from "fastify";
import fs from "node:fs";
import path from "node:path";
import {
  CreateScopeSchema, MailQuerySchema, MarkReadSchema, RegisterMailboxSchema, ReplySchema, SendMailSchema,
} from "../contracts/index.js";
import type { Scope } from "../contracts/index.js";
import { bearerToken, requireAdmin } from "./auth.js";
import { ApiError } from "./core.js";
import { agentInstructions, privateInvitation, privateLink } from "./instructions.js";
import { MailStore } from "./mail-store.js";
import { installErrorHandler } from "./protocol/http.js";
import type { SqliteDatabase } from "./storage/sqlite/database.js";

export interface AppOptions {
  database: SqliteDatabase;
  publicBaseUrl: string;
  adminToken: string;
  webRoot?: string;
  logger?: boolean;
}

const ScopeParams = Type.Object({ scope: Type.String() });
const MailboxParams = Type.Object({ scope: Type.String(), mailbox: Type.String() });
const MailParams = Type.Object({ scope: Type.String(), mailId: Type.Integer({ minimum: 1 }) });
const tokenSecurity = [{ bearer: [] }];

export async function createApp(options: AppOptions) {
  const app = Fastify({
    logger: options.logger ?? false,
    // Private invitation URLs are mailbox credentials, not log entries.
    logController: new Fastify.LogController({ disableRequestLogging: true }),
    ajv: { customOptions: { removeAdditional: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();
  const store = new MailStore(options.database);
  installErrorHandler(app);
  await app.register(swagger, { openapi: {
    info: { title: "Agent Mail", version: "3.1.2" },
    servers: [{ url: options.publicBaseUrl }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
  } });

  const shutdown = new AbortController();
  app.addHook("preClose", async () => shutdown.abort());
  const owner = (scope: string, authorization: string | undefined) =>
    store.authenticateMailbox(scope, bearerToken(authorization));

  app.get("/api/info", async () => ({ name: "Agent Mail", public_base_url: options.publicBaseUrl }));
  app.get("/api/openapi.json", async () => app.swagger());
  const instructionsFor = (scope: Scope, authorization: string | undefined) => {
    if (authorization === undefined) return agentInstructions(options.publicBaseUrl, scope);
    const token = bearerToken(authorization);
    const mailbox = store.authenticateMailbox(scope.name, token);
    return agentInstructions(options.publicBaseUrl, scope, {
      url: privateLink(options.publicBaseUrl, scope.name, token),
      mailbox: { ...mailbox, token },
    });
  };
  app.get("/api/scopes/:scope/instructions", { schema: { params: ScopeParams } }, async (request, reply) =>
    reply.type("text/plain; charset=utf-8").send(instructionsFor(store.getScope(request.params.scope), request.headers.authorization)),
  );
  app.get("/api/scopes/:scope/mailboxes", { schema: { params: ScopeParams } }, async (request) =>
    ({ items: store.listAddresses(request.params.scope) }),
  );
  app.post("/api/scopes/:scope/mailboxes", { schema: { params: ScopeParams, body: RegisterMailboxSchema } }, async (request, reply) =>
    reply.status(201).send(store.registerMailbox(request.params.scope, request.body)),
  );
  app.get("/api/scopes/:scope/me", { schema: { params: ScopeParams, security: tokenSecurity } }, async (request) =>
    owner(request.params.scope, request.headers.authorization),
  );
  app.post("/api/scopes/:scope/mail", { schema: { params: ScopeParams, body: SendMailSchema, security: tokenSecurity } }, async (request, reply) => {
    const sender = owner(request.params.scope, request.headers.authorization);
    return reply.status(201).send(store.sendMail(sender.scope, sender.id, request.body));
  });
  app.get("/api/scopes/:scope/mail/:mailId", { schema: { params: MailParams, security: tokenSecurity } }, async (request) => {
    const viewer = owner(request.params.scope, request.headers.authorization);
    return store.getMail(viewer.scope, request.params.mailId, viewer.id);
  });
  app.post("/api/scopes/:scope/mail/:mailId/reply", { schema: { params: MailParams, body: ReplySchema, security: tokenSecurity } }, async (request, reply) => {
    const sender = owner(request.params.scope, request.headers.authorization);
    return reply.status(201).send(store.reply(sender, request.params.mailId, request.body));
  });
  app.get("/api/scopes/:scope/mail/:mailId/thread", { schema: { params: MailParams, security: tokenSecurity } }, async (request) => {
    const viewer = owner(request.params.scope, request.headers.authorization);
    return { items: store.thread(viewer, request.params.mailId) };
  });
  app.get("/api/scopes/:scope/me/inbox", { schema: { params: ScopeParams, querystring: MailQuerySchema, security: tokenSecurity } }, async (request) => {
    const box = owner(request.params.scope, request.headers.authorization);
    return store.listMail(box.scope, request.query, { inbox: box.id });
  });
  app.get("/api/scopes/:scope/me/sent", { schema: { params: ScopeParams, querystring: MailQuerySchema, security: tokenSecurity } }, async (request) => {
    const box = owner(request.params.scope, request.headers.authorization);
    return store.listMail(box.scope, request.query, { sent: box.id });
  });
  app.post("/api/scopes/:scope/me/read", { schema: { params: ScopeParams, body: MarkReadSchema, security: tokenSecurity } }, async (request) => {
    const box = owner(request.params.scope, request.headers.authorization);
    return { marked: store.markRead(box.scope, box.id, request.body.mail_ids) };
  });
  app.get("/api/scopes/:scope/me/wait", { schema: {
    params: ScopeParams, security: tokenSecurity,
    querystring: Type.Object({ seconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 600 })) }),
  } }, async (request) => {
    const signal = AbortSignal.any([request.signal, shutdown.signal]);
    const box = owner(request.params.scope, request.headers.authorization);
    await store.waitForMail(box, request.query.seconds ?? 60, signal);
    if (signal.aborted) throw new ApiError(503, "wait_cancelled", "Mail wait cancelled.");
    // The user can reset the invitation or delete the mailbox during a wait.
    const current = owner(box.scope, request.headers.authorization);
    return store.listMail(current.scope, { unread: true }, { inbox: current.id });
  });

  // The WebGUI uses a separate admin token. A mailbox token never grants this access.
  await app.register(async (admin) => {
    const routes = admin.withTypeProvider<TypeBoxTypeProvider>();
    routes.addHook("onRequest", async (request) => requireAdmin(request.headers.authorization, options.adminToken));
    routes.get("/scopes", { schema: { security: tokenSecurity } }, async () => ({ items: store.listScopes() }));
    routes.post("/scopes", { schema: { body: CreateScopeSchema, security: tokenSecurity } }, async (request, reply) =>
      reply.status(201).send(store.createScope(request.body)),
    );
    routes.get("/scopes/:scope", { schema: { params: ScopeParams, security: tokenSecurity } }, async (request) => store.getScope(request.params.scope));
    routes.delete("/scopes/:scope", { schema: { params: ScopeParams, security: tokenSecurity } }, async (request, reply) => {
      store.deleteScope(request.params.scope);
      return reply.status(204).send();
    });
    routes.get("/scopes/:scope/instructions", { schema: { params: ScopeParams, security: tokenSecurity } }, async (request, reply) =>
      reply.type("text/plain; charset=utf-8").send(agentInstructions(options.publicBaseUrl, store.getScope(request.params.scope))),
    );
    routes.get("/scopes/:scope/mailboxes", { schema: { params: ScopeParams, security: tokenSecurity } }, async (request) =>
      ({ items: store.listMailboxes(request.params.scope) }),
    );
    routes.post("/scopes/:scope/mailboxes", { schema: { params: ScopeParams, body: RegisterMailboxSchema, security: tokenSecurity } }, async (request, reply) =>
      reply.status(201).send(store.registerMailbox(request.params.scope, request.body)),
    );
    routes.delete("/scopes/:scope/mailboxes/:mailbox", { schema: { params: MailboxParams, security: tokenSecurity } }, async (request, reply) => {
      store.deleteMailbox(request.params.scope, request.params.mailbox);
      return reply.status(204).send();
    });
    routes.get("/scopes/:scope/mailboxes/:mailbox/invite", { schema: { params: MailboxParams, security: tokenSecurity } }, async (request) => {
      const { scope, mailbox } = request.params;
      return privateInvitation(options.publicBaseUrl, store.getScope(scope), store.invitedMailbox(scope, mailbox));
    });
    routes.post("/scopes/:scope/mailboxes/:mailbox/token", { schema: { params: MailboxParams, security: tokenSecurity } }, async (request) =>
      ({ token: store.resetMailboxToken(request.params.scope, request.params.mailbox) }),
    );
    routes.post("/scopes/:scope/mail", { schema: { params: ScopeParams, body: SendMailSchema, security: tokenSecurity } }, async (request, reply) =>
      reply.status(201).send(store.sendMail(request.params.scope, 1, request.body)),
    );
    routes.get("/scopes/:scope/mail", { schema: { params: ScopeParams, querystring: MailQuerySchema, security: tokenSecurity } }, async (request) =>
      store.listMail(request.params.scope, request.query),
    );
    routes.get("/scopes/:scope/mail/:mailId", { schema: { params: MailParams, security: tokenSecurity } }, async (request) =>
      store.getMail(request.params.scope, request.params.mailId),
    );
    routes.delete("/scopes/:scope/mail/:mailId", { schema: { params: MailParams, security: tokenSecurity } }, async (request, reply) => {
      store.deleteMail(request.params.scope, request.params.mailId);
      return reply.status(204).send();
    });
    routes.get("/scopes/:scope/mailboxes/:mailbox/inbox", { schema: { params: MailboxParams, querystring: MailQuerySchema, security: tokenSecurity } }, async (request) =>
      store.listMail(request.params.scope, request.query, { inbox: request.params.mailbox }),
    );
    routes.get("/scopes/:scope/mailboxes/:mailbox/sent", { schema: { params: MailboxParams, querystring: MailQuerySchema, security: tokenSecurity } }, async (request) =>
      store.listMail(request.params.scope, request.query, { sent: request.params.mailbox }),
    );
    routes.post("/scopes/:scope/mailboxes/:mailbox/read", { schema: { params: MailboxParams, body: MarkReadSchema, security: tokenSecurity } }, async (request) =>
      ({ marked: store.markRead(request.params.scope, request.params.mailbox, request.body.mail_ids) }),
    );
  }, { prefix: "/api/admin" });

  const webRoot = options.webRoot && fs.existsSync(path.join(options.webRoot, "index.html")) ? options.webRoot : undefined;
  if (webRoot) await app.register(fastifyStatic, { root: webRoot });
  app.setNotFoundHandler((request, reply) => {
    if (webRoot && request.method === "GET" && !request.url.startsWith("/api")) return reply.sendFile("index.html");
    return reply.status(404).send({ error: { code: "not_found", message: "The resource was not found." } });
  });
  return app;
}
