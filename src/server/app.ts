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
import { agentInstructions } from "./instructions.js";
import { MailStore } from "./mail-store.js";
import { installErrorHandler } from "./protocol/http.js";
import type { SqliteDatabase } from "./storage/sqlite/database.js";

export interface AppOptions {
  database: SqliteDatabase;
  publicBaseUrl: string;
  webRoot?: string;
  logger?: boolean;
}

const ScopeParams = Type.Object({ scope: Type.String() });
const MailboxParams = Type.Object({ scope: Type.String(), mailbox: Type.String() });
const MailParams = Type.Object({ scope: Type.String(), mailId: Type.Integer({ minimum: 1 }) });

export async function createApp(options: AppOptions) {
  const app = Fastify({ logger: options.logger ?? false }).withTypeProvider<TypeBoxTypeProvider>();
  const store = new MailStore(options.database);
  installErrorHandler(app);
  await app.register(swagger, { openapi: {
    info: { title: "Agent Mail", version: "2.0.0" },
    servers: [{ url: options.publicBaseUrl }],
  } });

  app.get("/api/info", async () => ({ name: "Agent Mail", public_base_url: options.publicBaseUrl }));
  app.get("/api/openapi.json", async () => app.swagger());
  app.get("/api/scopes", async () => ({ items: store.listScopes() }));
  app.post("/api/scopes", { schema: { body: CreateScopeSchema } }, async (request, reply) =>
    reply.status(201).send(store.createScope(request.body)),
  );
  app.get("/api/scopes/:scope", { schema: { params: ScopeParams } }, async (request) =>
    store.getScope(request.params.scope),
  );
  app.get("/api/scopes/:scope/instructions", { schema: { params: ScopeParams } }, async (request, reply) => {
    const scope = store.getScope(request.params.scope);
    return reply.type("text/plain; charset=utf-8").send(agentInstructions(options.publicBaseUrl, scope.name));
  });
  app.get("/api/scopes/:scope/mailboxes", { schema: { params: ScopeParams } }, async (request) =>
    ({ items: store.listMailboxes(request.params.scope) }),
  );
  app.post("/api/scopes/:scope/mailboxes", { schema: { params: ScopeParams, body: RegisterMailboxSchema } }, async (request, reply) =>
    reply.status(201).send(store.registerMailbox(request.params.scope, request.body)),
  );
  app.post("/api/scopes/:scope/mail", { schema: { params: ScopeParams, body: SendMailSchema } }, async (request, reply) =>
    reply.status(201).send(store.sendMail(request.params.scope, request.body)),
  );
  app.get("/api/scopes/:scope/mail", { schema: { params: ScopeParams, querystring: MailQuerySchema } }, async (request) =>
    store.listMail(request.params.scope, request.query),
  );
  app.get("/api/scopes/:scope/mail/:mailId", { schema: { params: MailParams } }, async (request) =>
    store.getMail(request.params.scope, request.params.mailId),
  );
  app.get("/api/scopes/:scope/mailboxes/:mailbox/inbox", { schema: { params: MailboxParams, querystring: MailQuerySchema } }, async (request) =>
    store.listMail(request.params.scope, request.query, { inbox: request.params.mailbox }),
  );
  app.get("/api/scopes/:scope/mailboxes/:mailbox/sent", { schema: { params: MailboxParams, querystring: MailQuerySchema } }, async (request) =>
    store.listMail(request.params.scope, request.query, { sent: request.params.mailbox }),
  );
  app.post("/api/scopes/:scope/mailboxes/:mailbox/read", { schema: { params: MailboxParams, body: MarkReadSchema } }, async (request) =>
    ({ marked: store.markRead(request.params.scope, request.params.mailbox, request.body.mail_ids) }),
  );

  const webRoot = options.webRoot && fs.existsSync(path.join(options.webRoot, "index.html")) ? options.webRoot : undefined;
  if (webRoot) await app.register(fastifyStatic, { root: webRoot });
  app.setNotFoundHandler((request, reply) => {
    if (webRoot && request.method === "GET" && !request.url.startsWith("/api")) {
      return reply.sendFile("index.html");
    }
    return reply.status(404).send({ error: { code: "not_found", message: "The resource was not found." } });
  });
  return app;
}
