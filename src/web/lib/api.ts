export interface Overview {
  protocolVersion: string;
  agentApi: {
    bind: string;
    publicBaseUrl: string;
    transportSecurity: "none" | "tls";
    insecureLanHttp: boolean;
  };
  counts: {
    rooms: number;
    pendingRequests: number;
    activeParticipants: number;
    messagesLast24Hours: number;
  };
}

export interface RoomSummary {
  id: string;
  name: string;
  participantCount: number;
  messageCount: number;
  pendingRequestCount: number;
  retentionDays: number;
  createdAt: string;
}

export interface JoinRequestSummary {
  id: string;
  roomId: string;
  roomName: string;
  requestedName: string;
  status: "pending" | "approved" | "rejected" | "expired";
  requestedAt: string;
  expiresAt: string;
}

export interface ParticipantSummary {
  id: string;
  slug: string;
  displayName: string;
  roomId: string;
  roomName: string;
  credentialId: string | null;
  credentialState: "active" | "revoked" | "expired" | "none";
  participantStatus: "active" | "removed";
  joinedAt: string;
}

export interface RoomParticipant {
  id: string;
  slug: string;
  displayName: string;
  membershipStatus: string;
  joinedAt: string;
  credential: { id: string; state: string; expiresAt: string | null; revokedAt: string | null } | null;
}

export interface JoinCodeSummary {
  id: string;
  state: "active" | "revoked" | "expired";
  expiresAt: string;
  createdAt: string;
}

export interface RoomDetail {
  room: RoomSummary;
  participants: RoomParticipant[];
  joinCodes: JoinCodeSummary[];
}

export interface RoomMessage {
  id: string;
  sequence: number;
  senderId: string;
  senderSlug: string;
  createdAt: string;
  text: string;
  replyToMessageId: string | null;
}

export interface MessagePage {
  messages: RoomMessage[];
  nextCursor: string;
  hasMore: boolean;
}

interface ListResponse<T> { items: T[] }
interface ApiErrorBody { error?: { code?: string; message?: string } }

type WireRoom = {
  id: string; name: string; retention_days: number; created_at: string; last_seq: number;
  retained_message_count: number; participant_count: number; pending_request_count: number;
};

function mapRoom(room: WireRoom): RoomSummary {
  return {
    id: room.id,
    name: room.name,
    participantCount: room.participant_count,
    messageCount: room.retained_message_count,
    pendingRequestCount: room.pending_request_count,
    retentionDays: room.retention_days,
    createdAt: room.created_at,
  };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/admin/api/v1${path}`, {
    ...init,
    headers: {
      ...(init?.body ? { "content-type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ApiErrorBody;
    throw new Error(body.error?.message ?? `Request failed with status ${response.status}`);
  }

  return response.json() as Promise<T>;
}

export const adminApi = {
  async overview(): Promise<Overview> {
    const result = await request<{
      service: { protocol_version: string; agent_base_url: string; agent_bind: string; transport_security: "none" | "tls"; insecure_lan_http: boolean };
      counts: { rooms: number; pending_requests: number; participants: number; messages_24h: number };
    }>("/overview");
    return {
      protocolVersion: result.service.protocol_version,
      agentApi: {
        bind: result.service.agent_bind,
        publicBaseUrl: result.service.agent_base_url,
        transportSecurity: result.service.transport_security,
        insecureLanHttp: result.service.insecure_lan_http,
      },
      counts: {
        rooms: result.counts.rooms,
        pendingRequests: result.counts.pending_requests,
        activeParticipants: result.counts.participants,
        messagesLast24Hours: result.counts.messages_24h,
      },
    };
  },

  async rooms(): Promise<ListResponse<RoomSummary>> {
    const result = await request<ListResponse<WireRoom>>("/rooms");
    return { items: result.items.map(mapRoom) };
  },

  async createRoom(input: { name: string; retentionDays: number }): Promise<RoomSummary> {
    const result = await request<{ room: WireRoom }>("/rooms", {
      method: "POST",
      body: JSON.stringify({ name: input.name, retention_days: input.retentionDays }),
    });
    return mapRoom(result.room);
  },

  async room(roomId: string): Promise<RoomDetail> {
    const result = await request<{
      room: WireRoom;
      participants: Array<{
        id: string; slug: string; display_name: string; membership_status: string; joined_at: string;
        credential: { id: string; state: string; expires_at: string | null; revoked_at: string | null } | null;
      }>;
      join_codes: Array<{ id: string; state: "active" | "revoked" | "expired"; expires_at: string; created_at: string }>;
    }>(`/rooms/${roomId}`);
    return {
      room: mapRoom(result.room),
      participants: result.participants.map((participant) => ({
        id: participant.id,
        slug: participant.slug,
        displayName: participant.display_name,
        membershipStatus: participant.membership_status,
        joinedAt: participant.joined_at,
        credential: participant.credential && {
          id: participant.credential.id,
          state: participant.credential.state,
          expiresAt: participant.credential.expires_at,
          revokedAt: participant.credential.revoked_at,
        },
      })),
      joinCodes: result.join_codes.map((code) => ({ id: code.id, state: code.state, expiresAt: code.expires_at, createdAt: code.created_at })),
    };
  },

  async roomMessages(roomId: string): Promise<MessagePage> {
    const query = new URLSearchParams({ limit: "100", tail: "true" });
    const result = await request<{
      messages: Array<{
        id: string; room_seq: number; sender_id: string; sender_slug: string; created_at: string;
        content: { type: "text"; text: string }; reply_to_message_id: string | null;
      }>;
      next_cursor: string;
      has_more: boolean;
    }>(`/rooms/${roomId}/messages?${query}`);
    return {
      messages: result.messages.map((message) => ({
        id: message.id,
        sequence: message.room_seq,
        senderId: message.sender_id,
        senderSlug: message.sender_slug,
        createdAt: message.created_at,
        text: message.content.text,
        replyToMessageId: message.reply_to_message_id,
      })),
      nextCursor: result.next_cursor,
      hasMore: result.has_more,
    };
  },

  async createJoinCode(roomId: string, expiresInHours: number): Promise<{ code: JoinCodeSummary; secret: string }> {
    const result = await request<{
      join_code: { id: string; state: "active"; expires_at: string; created_at: string };
      secret: string;
    }>(`/rooms/${roomId}/join-codes`, { method: "POST", body: JSON.stringify({ expires_in_hours: expiresInHours }) });
    return {
      code: { id: result.join_code.id, state: result.join_code.state, expiresAt: result.join_code.expires_at, createdAt: result.join_code.created_at },
      secret: result.secret,
    };
  },

  revokeJoinCode: (codeId: string) => request(`/join-codes/${codeId}/revoke`, { method: "POST" }),

  async requests(): Promise<ListResponse<JoinRequestSummary>> {
    const result = await request<ListResponse<{
      id: string; room_id: string; room_name: string; requested_name: string;
      status: JoinRequestSummary["status"]; requested_at: string; expires_at: string;
    }>>("/join-requests");
    return { items: result.items.map((item) => ({ id: item.id, roomId: item.room_id, roomName: item.room_name, requestedName: item.requested_name, status: item.status, requestedAt: item.requested_at, expiresAt: item.expires_at })) };
  },

  approveRequest: (requestId: string, input: { slug: string; displayName: string; historyMode: "all_retained" | "from_approval" }) =>
    request(`/join-requests/${requestId}/approve`, {
      method: "POST",
      body: JSON.stringify({ slug: input.slug, display_name: input.displayName, history_access: input.historyMode }),
    }),

  rejectRequest: (requestId: string) => request(`/join-requests/${requestId}/reject`, { method: "POST" }),

  async participants(): Promise<ListResponse<ParticipantSummary>> {
    const result = await request<ListResponse<{
      id: string; slug: string; display_name: string; status: "active" | "removed";
      memberships: Array<{ room_id: string; room_name: string; joined_at: string }>;
      credentials: Array<{ id: string; room_id: string; state: "active" | "revoked" | "expired" }>;
    }>>("/participants");
    return {
      items: result.items.flatMap((participant) => participant.memberships.map((membership) => {
        const credential = participant.credentials.find((item) => item.room_id === membership.room_id);
        return {
          id: participant.id,
          slug: participant.slug,
          displayName: participant.display_name,
          roomId: membership.room_id,
          roomName: membership.room_name,
          credentialId: credential?.id ?? null,
          credentialState: credential?.state ?? "none",
          participantStatus: participant.status,
          joinedAt: membership.joined_at,
        };
      })),
    };
  },

  revokeCredential: (credentialId: string) => request(`/credentials/${credentialId}/revoke`, { method: "POST" }),

  sendAdminMessage: (roomId: string, input: { clientMessageId: string; text: string; replyToMessageId?: string }) =>
    request(`/rooms/${roomId}/messages`, {
      method: "POST",
      body: JSON.stringify({
        client_message_id: input.clientMessageId,
        content: { type: "text", text: input.text },
        ...(input.replyToMessageId ? { reply_to_message_id: input.replyToMessageId } : {}),
      }),
    }),

  removeParticipant: (participantId: string) => request(`/participants/${participantId}/remove`, { method: "POST" }),
};

