import type { PrismaClient } from "@prisma/client";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import type { JSONRPCMessage } from "@modelcontextprotocol/sdk/types.js";
import { createMcpServer } from "./server";
import { logger } from "@/lib/logger";

export interface CustomTransport extends Transport {
  start: () => Promise<void>;
  close: () => Promise<void>;
  send: (message: JSONRPCMessage) => Promise<void>;
  onmessage?: (message: JSONRPCMessage) => void;
  onclose?: () => void;
  onerror?: (error: Error) => void;
}

export interface ActiveSession {
  id: string;
  userId: string;
  userEmail: string;
  controller: ReadableStreamDefaultController<Uint8Array>;
  server: ReturnType<typeof createMcpServer>;
  transport: CustomTransport;
  createdAt: Date;
}

const sessions = new Map<string, ActiveSession>();

export async function createSession(
  sessionId: string,
  userId: string,
  userEmail: string,
  controller: ReadableStreamDefaultController<Uint8Array>,
  db: PrismaClient,
): Promise<ActiveSession> {
  const server = createMcpServer(db, userId);
  const encoder = new TextEncoder();

  const transport: CustomTransport = {
    start: async () => {},
    close: async () => {
      sessions.delete(sessionId);
    },
    send: async (message: JSONRPCMessage) => {
      try {
        const payload = `event: message\ndata: ${JSON.stringify(message)}\n\n`;
        controller.enqueue(encoder.encode(payload));
      } catch {
        logger.error({ event: "mcp_send_failed", outcome: "failed" });
      }
    },
  };

  await server.connect(transport);

  const session: ActiveSession = {
    id: sessionId,
    userId,
    userEmail,
    controller,
    server,
    transport,
    createdAt: new Date(),
  };

  sessions.set(sessionId, session);
  return session;
}

export function getSession(sessionId: string): ActiveSession | undefined {
  return sessions.get(sessionId);
}

export function removeSession(sessionId: string): void {
  const session = sessions.get(sessionId);
  if (session) {
    session.transport.onclose?.();
    sessions.delete(sessionId);
  }
}
