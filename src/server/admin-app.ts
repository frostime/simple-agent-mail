import fastifyStatic from "@fastify/static";
import type { TypeBoxTypeProvider } from "@fastify/type-provider-typebox";
import Fastify from "fastify";
import fs from "node:fs";
import path from "node:path";
import { Type } from "@sinclair/typebox";
import {
  ApproveJoinRequestBodySchema,
  CreateJoinCodeBodySchema,
  CreateRoomBodySchema,
  SendMessageBodySchema,
} from "../contracts/index.js";
import { ApiError } from "./core.js";
import {
  approveJoinRequest,
  createJoinCode,
  listJoinRequests,
  refreshExpiredJoinState,
  rejectJoinRequest,
  revokeJoinCode,
} from "./join-requests/join-requests.js";
import { installErrorHandler } from "./protocol/http.js";
import {
  createRoom,
  getAdminRoomDetail,
  listAdminTailMessages,
  listMessages,
  listParticipants,
  listRooms,
  overview,
  removeParticipant,
  revokeCredential,
  sendAdminMessage,
} from "./rooms-messages/rooms-messages.js";
import type { SqliteDatabase } from "./storage/sqlite/database.js";

export interface AdminAppOptions {
  database: SqliteDatabase;
  serviceInfo: {
    protocol_version: string;
    agent_base_url: string;
    agent_bind: string;
    admin_bind: string;
    transport_security: "none";
    insecure_lan_http: boolean;
  };
  webRoot?: string;
  logger?: boolean;
}

const IdParams = Type.Object({ id: Type.String() });
const RoomParams = Type.Object({ roomId: Type.String() });

export async function createAdminApp(options: AdminAppOptions) {
  const app = Fastify({ logger: options.logger ?? false }).withTypeProvider<TypeBoxTypeProvider>();
  installErrorHandler(app);

  app.addHook("onRequest", async (request) => {
    if (!isLoopbackAuthority(request.headers.host)) {
      throw new ApiError(403, "admin_host_forbidden", "The Admin API is available only through a loopback host.");
    }
    if (request.url.startsWith("/admin/api/")) refreshExpiredJoinState(options.database);
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method) && request.headers.origin) {
      let originHost: string;
      try {
        originHost = new URL(request.headers.origin).hostname;
      } catch {
        throw new ApiError(403, "admin_origin_forbidden", "The request Origin is invalid.");
      }
      if (!isLoopbackHostname(originHost)) {
        throw new ApiError(403, "admin_origin_forbidden", "Admin mutations require a loopback Origin.");
      }
    }
  });

  app.get("/admin/api/v1/overview", async () => overview(options.database, options.serviceInfo));

  app.get("/admin/api/v1/rooms", async () => ({ items: listRooms(options.database) }));
  app.post("/admin/api/v1/rooms", { schema: { body: CreateRoomBodySchema } }, async (request, reply) =>
    reply.status(201).send(createRoom(options.database, request.body)),
  );
  app.get("/admin/api/v1/rooms/:roomId", { schema: { params: RoomParams } }, async (request) =>
    getAdminRoomDetail(options.database, request.params.roomId),
  );
  app.get(
    "/admin/api/v1/rooms/:roomId/messages",
    {
      schema: {
        params: RoomParams,
        querystring: Type.Object({
          after: Type.Optional(Type.Integer({ minimum: 0 })),
          limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
          tail: Type.Optional(Type.Boolean()),
        }),
      },
    },
    async (request) => {
      if (request.query.tail) {
        if (request.query.after) {
          throw new ApiError(400, "invalid_pagination", "The tail and after parameters cannot be combined.");
        }
        return listAdminTailMessages(options.database, request.params.roomId, request.query.limit);
      }
      return listMessages(options.database, null, request.params.roomId, request.query.after, request.query.limit);
    },
  );

  app.post(
    "/admin/api/v1/rooms/:roomId/messages",
    { schema: { params: RoomParams, body: SendMessageBodySchema } },
    async (request, reply) => reply.status(201).send(sendAdminMessage(options.database, request.params.roomId, request.body)),
  );

  app.get("/admin/api/v1/join-requests", async () => ({ items: listJoinRequests(options.database) }));
  app.post(
    "/admin/api/v1/join-requests/:id/approve",
    { schema: { params: IdParams, body: ApproveJoinRequestBodySchema } },
    async (request) => approveJoinRequest(options.database, request.params.id, request.body),
  );
  app.post(
    "/admin/api/v1/join-requests/:id/reject",
    { schema: { params: IdParams } },
    async (request) => rejectJoinRequest(options.database, request.params.id),
  );

  app.get("/admin/api/v1/participants", async () => ({ items: listParticipants(options.database) }));
  app.post(
    "/admin/api/v1/participants/:id/remove",
    { schema: { params: IdParams } },
    async (request) => removeParticipant(options.database, request.params.id),
  );
  app.post(
    "/admin/api/v1/credentials/:id/revoke",
    { schema: { params: IdParams } },
    async (request) => revokeCredential(options.database, request.params.id),
  );

  app.post(
    "/admin/api/v1/rooms/:roomId/join-codes",
    { schema: { params: RoomParams, body: CreateJoinCodeBodySchema } },
    async (request, reply) =>
      reply
        .status(201)
        .send(createJoinCode(options.database, request.params.roomId, request.body.expires_in_hours)),
  );
  app.post(
    "/admin/api/v1/join-codes/:id/revoke",
    { schema: { params: IdParams } },
    async (request) => revokeJoinCode(options.database, request.params.id),
  );

  if (options.webRoot && fs.existsSync(path.join(options.webRoot, "index.html"))) {
    await app.register(fastifyStatic, { root: options.webRoot });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === "GET" && !request.url.startsWith("/admin/api/")) return reply.sendFile("index.html");
      return reply.status(404).send({ error: { code: "not_found", message: "The resource was not found." } });
    });
  }

  return app;
}

function isLoopbackAuthority(authority: string | undefined): boolean {
  if (!authority) return false;
  try {
    return isLoopbackHostname(new URL(`http://${authority}`).hostname);
  } catch {
    return false;
  }
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1";
}
