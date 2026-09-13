import { Type } from "@sinclair/typebox";
import type { Static } from "@sinclair/typebox";

export const ErrorResponseSchema = Type.Object({
  error: Type.Object({
    code: Type.String(),
    message: Type.String(),
    history_gap: Type.Optional(Type.Boolean()),
    recovery_cursor: Type.Optional(Type.String()),
  }),
});

export const MessageSchema = Type.Object({
  id: Type.String(),
  room_id: Type.String(),
  room_seq: Type.Integer(),
  sender_id: Type.String(),
  sender_slug: Type.String(),
  created_at: Type.String(),
  client_message_id: Type.String(),
  content: Type.Object({ type: Type.Literal("text"), text: Type.String() }),
  reply_to_message_id: Type.Union([Type.String(), Type.Null()]),
});

export const RoomSummarySchema = Type.Object({
  id: Type.String(),
  name: Type.String(),
  retention_days: Type.Integer(),
  created_at: Type.String(),
  last_seq: Type.Integer(),
});

export const ParticipantSchema = Type.Object({
  id: Type.String(),
  slug: Type.String(),
  display_name: Type.String(),
  status: Type.Optional(Type.Union([Type.Literal("active"), Type.Literal("removed")])),
  created_at: Type.String(),
});

export const JoinRequestSchema = Type.Object({
  id: Type.String(),
  room_id: Type.String(),
  room_name: Type.String(),
  requested_name: Type.String(),
  status: Type.Union([
    Type.Literal("pending"),
    Type.Literal("approved"),
    Type.Literal("rejected"),
    Type.Literal("expired"),
  ]),
  requested_at: Type.String(),
  expires_at: Type.String(),
  decided_at: Type.Union([Type.String(), Type.Null()]),
  participant_id: Type.Union([Type.String(), Type.Null()]),
  history_access: Type.Union([
    Type.Literal("all_retained"),
    Type.Literal("from_approval"),
    Type.Null(),
  ]),
});

export const SkillsResponseSchema = Type.Object({
  protocol: Type.Literal("agent-room"),
  version: Type.Literal("1.0"),
  transport_security: Type.Literal("none"),
  authentication: Type.Literal("bearer"),
  capabilities: Type.Object({
    text_messages: Type.Literal(true),
    reply_to: Type.Literal(true),
    cursor_polling: Type.Literal(true),
    aggregate_inbox: Type.Literal(false),
    websocket: Type.Literal(false),
  }),
  limits: Type.Object({ message_text_bytes: Type.Integer(), page_size_max: Type.Integer() }),
  warnings: Type.Array(Type.String()),
  openapi_url: Type.String(),
});

export const CreateJoinRequestBodySchema = Type.Object({
  join_code: Type.String({ minLength: 20 }),
  requested_name: Type.String({ minLength: 1, maxLength: 80 }),
});

export const CreateJoinRequestResponseSchema = Type.Object({
  request_id: Type.String(),
  credential: Type.String(),
  status: Type.Union([Type.Literal("pending"), Type.Literal("approved"), Type.Literal("rejected"), Type.Literal("timeout")]),
  expires_at: Type.String(),
  participant: Type.Optional(Type.Union([ParticipantSchema, Type.Null()])),
});

export const JoinRequestStatusSchema = Type.Intersect([
  JoinRequestSchema,
  Type.Object({
    participant: Type.Union([ParticipantSchema, Type.Null()]),
  }),
]);

export const RoomListResponseSchema = Type.Object({ rooms: Type.Array(RoomSummarySchema) });
export const RoomDetailResponseSchema = Type.Object({
  room: RoomSummarySchema,
  participant: ParticipantSchema,
  visible_after_seq: Type.Integer(),
});

export const SendMessageBodySchema = Type.Object({
  client_message_id: Type.String({ minLength: 1, maxLength: 100 }),
  content: Type.Object({ type: Type.Literal("text"), text: Type.String({ minLength: 1, maxLength: 65536 }) }),
  reply_to_message_id: Type.Optional(Type.Union([Type.String(), Type.Null()])),
});

export const MessageListResponseSchema = Type.Object({
  messages: Type.Array(MessageSchema),
  next_cursor: Type.String(),
  has_more: Type.Boolean(),
});

export const CreateRoomBodySchema = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 100 }),
  retention_days: Type.Optional(Type.Integer({ minimum: 1, maximum: 3650 })),
});

export const ApproveJoinRequestBodySchema = Type.Object({
  slug: Type.String({ pattern: "^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$" }),
  display_name: Type.Optional(Type.String({ minLength: 1, maxLength: 80 })),
  history_access: Type.Union([Type.Literal("all_retained"), Type.Literal("from_approval")]),
});

export const CreateJoinCodeBodySchema = Type.Object({
  expires_in_hours: Type.Optional(Type.Integer({ minimum: 1, maximum: 720 })),
});

export const CredentialSummarySchema = Type.Object({
  id: Type.String(),
  state: Type.Union([
    Type.Literal("pending_request"),
    Type.Literal("active"),
    Type.Literal("revoked"),
    Type.Literal("expired"),
  ]),
  expires_at: Type.Union([Type.String(), Type.Null()]),
  revoked_at: Type.Union([Type.String(), Type.Null()]),
});

export const AdminRoomSummarySchema = Type.Intersect([
  RoomSummarySchema,
  Type.Object({
    participant_count: Type.Integer(),
    pending_request_count: Type.Integer(),
    retained_message_count: Type.Integer(),
  }),
]);
export const AdminRoomListSchema = Type.Object({ items: Type.Array(AdminRoomSummarySchema) });
export const AdminJoinRequestListSchema = Type.Object({ items: Type.Array(JoinRequestSchema) });
export const JoinCodeSummarySchema = Type.Object({
  id: Type.String(),
  state: Type.Union([Type.Literal("active"), Type.Literal("revoked"), Type.Literal("expired")]),
  expires_at: Type.String(),
  created_at: Type.String(),
});
export const AdminOverviewSchema = Type.Object({
  service: Type.Object({
    protocol_version: Type.String(),
    agent_base_url: Type.String(),
    agent_bind: Type.String(),
    admin_bind: Type.String(),
    transport_security: Type.Literal("none"),
    insecure_lan_http: Type.Boolean(),
  }),
  counts: Type.Object({
    rooms: Type.Integer(),
    pending_requests: Type.Integer(),
    participants: Type.Integer(),
    messages_24h: Type.Integer(),
  }),
});
export const AdminRoomDetailSchema = Type.Object({
  room: AdminRoomSummarySchema,
  participants: Type.Array(Type.Object({
    id: Type.String(),
    slug: Type.String(),
    display_name: Type.String(),
    membership_status: Type.String(),
    joined_at: Type.String(),
    credential: Type.Union([CredentialSummarySchema, Type.Null()]),
  })),
  join_codes: Type.Array(JoinCodeSummarySchema),
});

export type CreateJoinRequestBody = Static<typeof CreateJoinRequestBodySchema>;
export type SendMessageBody = Static<typeof SendMessageBodySchema>;
export type CreateRoomBody = Static<typeof CreateRoomBodySchema>;
export type ApproveJoinRequestBody = Static<typeof ApproveJoinRequestBodySchema>;
export type CreateJoinCodeBody = Static<typeof CreateJoinCodeBodySchema>;
export type Message = Static<typeof MessageSchema>;
