import fastifyStatic from "@fastify/static";
import swagger from "@fastify/swagger";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import { Type } from "@sinclair/typebox";
import Fastify from "fastify";
import fs from "node:fs";
import path from "node:path";
import {
  CreateScopeSchema, MailQuerySchema, MarkReadSchema, RegisterMailboxSchema, SendMailSchema,
} from "../contracts/index.js";
import { bearerToken, requireAdmin } from "./auth.js";
import { ApiError } from "./core.js";
import { agentInstructions } from "./instructions.js";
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
    ajv: { customOptions: { removeAdditional: false } },
  }).withTypeProvider<TypeBoxTypeProvider>();
  const store = new MailStore(options.database);
  installErrorHandler(app);
  await app.register(swagger, { openapi: {
    info: { title: "Agent Mail", version: "2.0.0" },
    servers: [{ url: options.publicBaseUrl }],
    components: { securitySchemes: { bearer: { type: "http", scheme: "bearer" } } },
  } });

  const instructions = (scope: string) => agentInstructions(options.publicBaseUrl, store.getScope(scope).name);
  function ownMailbox(scope: string, address: string, authorization: string | undefined) {
    const owner = store.authenticateMailbox(scope, bearerToken(authorization));
    const target = store.getMailbox(scope, address);
    if (owner.id !== target.id) throw new ApiError(403, "mailbox_forbidden", "You can only access your own mailbox.");
    return owner;
  }

  app.get("/api/info", async () => ({ name: "Agent Mail", public_base_url: options.publicBaseUrl }));
  app.get("/api/openapi.json", async () => app.swagger());
  app.get("/api/scopes/:scope/instructions", { schema: { params: ScopeParams } }, async (request, reply) =>
    reply.type("text/plain; charset=utf-8").send(instructions(request.params.scope)),
  );
  app.get("/api/scopes/:scope/mailboxes", { schema: { params: ScopeParams } }, async (request) =>
    ({ items: store.listAddresses(request.params.scope) }),
  );
  app.post("/api/scopes/:scope/mailboxes", { schema: { params: ScopeParams, body: RegisterMailboxSchema } }, async (request, reply) =>
    reply.status(201).send(store.registerMailbox(request.params.scope, request.body)),
  );
  app.get("/api/scopes/:scope/me", { schema: { params: ScopeParams, security: tokenSecurity } }, async (request) =>
    store.authenticateMailbox(request.params.scope, bearerToken(request.headers.authorization)),
  );
  app.post("/api/scopes/:scope/mail", { schema: { params: ScopeParams, body: SendMailSchema, security: tokenSecurity } }, async (request, reply) => {
    const sender = store.authenticateMailbox(request.params.scope, bearerToken(request.headers.authorization));
    if (request.body.reply_to !== undefined) store.getMail(sender.scope, request.body.reply_to, sender.id);
    return reply.status(201).send(store.sendMail(sender.scope, sender.id, request.body));
  });
  app.get("/api/scopes/:scope/mail/:mailId", { schema: { params: MailParams, security: tokenSecurity } }, async (request) => {
    const viewer = store.authenticateMailbox(request.params.scope, bearerToken(request.headers.authorization));
    return store.getMail(viewer.scope, request.params.mailId, viewer.id);
  });
  app.get("/api/scopes/:scope/mailboxes/:mailbox/inbox", { schema: { params: MailboxParams, querystring: MailQuerySchema, security: tokenSecurity } }, async (request) => {
    const owner = ownMailbox(request.params.scope, request.params.mailbox, request.headers.authorization);
    return store.listMail(owner.scope, request.query, { inbox: owner.id });
  });
  app.get("/api/scopes/:scope/mailboxes/:mailbox/sent", { schema: { params: MailboxParams, querystring: MailQuerySchema, security: tokenSecurity } }, async (request) => {
    const owner = ownMailbox(request.params.scope, request.params.mailbox, request.headers.authorization);
    return store.listMail(owner.scope, request.query, { sent: owner.id });
  });
  app.post("/api/scopes/:scope/mailboxes/:mailbox/read", { schema: { params: MailboxParams, body: MarkReadSchema, security: tokenSecurity } }, async (request) => {
    const owner = ownMailbox(request.params.scope, request.params.mailbox, request.headers.authorization);
    return { marked: store.markRead(owner.scope, owner.id, request.body.mail_ids) };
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
      reply.type("text/plain; charset=utf-8").send(instructions(request.params.scope)),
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
