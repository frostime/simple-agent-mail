import { Type, type Static } from "@sinclair/typebox";

// Addresses are short IDs or names, always within one scope.
export const AddressSchema = Type.Union([Type.Integer({ minimum: 1 }), Type.String({ minLength: 1 })]);
const NameSchema = Type.String({ pattern: "^[a-z][a-z0-9-]*$", maxLength: 64 });

export const CreateScopeSchema = Type.Object({
  name: NameSchema,
  description: Type.Optional(Type.String()),
});
export const RegisterMailboxSchema = Type.Object({
  name: NameSchema,
  description: Type.Optional(Type.String()),
});
export const SendMailSchema = Type.Object({
  to: Type.Array(AddressSchema, { minItems: 1 }),
  subject: Type.Optional(Type.String()),
  body: Type.String({ minLength: 1 }),
  reply_to: Type.Optional(Type.Integer({ minimum: 1 })),
}, { additionalProperties: false });
export const ReplySchema = Type.Object({
  body: Type.String({ minLength: 1 }),
  reply_all: Type.Optional(Type.Boolean()),
}, { additionalProperties: false });
export type Reply = Static<typeof ReplySchema>;

export const MarkReadSchema = Type.Object({
  mail_ids: Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, uniqueItems: true }),
});
export const MailQuerySchema = Type.Object({
  after: Type.Optional(Type.Integer({ minimum: 0 })),
  before: Type.Optional(Type.Integer({ minimum: 1 })),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
  order: Type.Optional(Type.Union([Type.Literal("asc"), Type.Literal("desc")])),
  unread: Type.Optional(Type.Boolean()),
});

export interface Scope {
  name: string;
  description: string;
  created_at: string;
  mailbox_count: number;
  user_unread_count: number;
  unread_count: number;
}
export interface MailboxRef {
  id: number;
  name: string;
}
export interface Mailbox extends MailboxRef {
  scope: string;
  description: string;
  created_at: string;
  unread_count: number;
}
export interface RegisteredMailbox extends Mailbox {
  token: string;
}
export type DirectoryMailbox = Omit<Mailbox, "unread_count">;

export interface Mail {
  id: number;
  scope: string;
  from: MailboxRef;
  to: MailboxRef[];
  subject: string;
  body: string;
  reply_to: number | null;
  created_at: string;
  // Read state belongs to a recipient, not the shared mail. Null outside an inbox.
  read_at: string | null;
}
export interface MailPage {
  items: Mail[];
  next_cursor: number | null;
  has_more: boolean;
}
export type CreateScope = Static<typeof CreateScopeSchema>;
export type RegisterMailbox = Static<typeof RegisterMailboxSchema>;
export type SendMail = Static<typeof SendMailSchema>;
export type MailQuery = Static<typeof MailQuerySchema>;
export type Address = Static<typeof AddressSchema>;
