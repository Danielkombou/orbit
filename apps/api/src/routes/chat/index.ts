import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db, chatSession, chatMessage } from "@orbit/database";
import { requireAuth } from "../../middleware/auth.js";
import { and, eq, desc } from "drizzle-orm";

async function assertOwnsSession(
  request: FastifyRequest,
  reply: FastifyReply,
  sessionId: string,
) {
  const user = (request as any).user;
  const [row] = await db
    .select({ id: chatSession.id })
    .from(chatSession)
    .where(and(eq(chatSession.id, sessionId), eq(chatSession.userId, user.id)))
    .limit(1);

  if (!row) {
    await reply.status(404).send({ error: "Chat session not found" });
    return false;
  }

  return true;
}

export async function chatRoutes(app: FastifyInstance) {
  // List chat sessions
  app.get("/", { preHandler: [requireAuth] }, async (request) => {
    const user = (request as any).user;
    const sessions = await db
      .select()
      .from(chatSession)
      .where(eq(chatSession.userId, user.id))
      .orderBy(desc(chatSession.updatedAt));
    return { sessions };
  });

  // Create chat session
  app.post("/", { preHandler: [requireAuth] }, async (request) => {
    const user = (request as any).user;
    const { title } = request.body as { title?: string };
    const id = crypto.randomUUID();
    const now = new Date();

    await db.insert(chatSession).values({
      id,
      userId: user.id,
      title: title || "New Chat",
      createdAt: now,
      updatedAt: now,
    });

    return { id, title: title || "New Chat" };
  });

  // Get messages for a session
  app.get("/:sessionId/messages", { preHandler: [requireAuth] }, async (request, reply) => {
    const { sessionId } = request.params as { sessionId: string };
    if (!(await assertOwnsSession(request, reply, sessionId))) return;

    const messages = await db
      .select()
      .from(chatMessage)
      .where(eq(chatMessage.sessionId, sessionId))
      .orderBy(chatMessage.createdAt);
    return { messages };
  });

  // Send message in a session
  app.post("/:sessionId/messages", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = (request as any).user;
    const { sessionId } = request.params as { sessionId: string };
    const { content } = request.body as { content: string };
    if (!(await assertOwnsSession(request, reply, sessionId))) return;

    const AGENT_URL = process.env.AGENT_URL || "http://localhost:8000";

    // Save user message
    const userMsgId = crypto.randomUUID();
    await db.insert(chatMessage).values({
      id: userMsgId,
      sessionId,
      role: "user",
      content,
      createdAt: new Date(),
    });

    // Call agent
    try {
      const res = await fetch(`${AGENT_URL}/agent/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task: content }),
      });

      if (!res.ok) {
        return reply.status(502).send({ error: "Agent unavailable" });
      }

      const data = await res.json() as { answer: string; totalSteps: number };

      // Save assistant message
      const assistantMsgId = crypto.randomUUID();
      await db.insert(chatMessage).values({
        id: assistantMsgId,
        sessionId,
        role: "assistant",
        content: data.answer,
        metadata: { totalSteps: data.totalSteps },
        createdAt: new Date(),
      });

      // Update session timestamp
      await db
        .update(chatSession)
        .set({ updatedAt: new Date() })
        .where(and(eq(chatSession.id, sessionId), eq(chatSession.userId, user.id)));

      return { id: assistantMsgId, content: data.answer };
    } catch {
      return reply.status(502).send({ error: "Agent connection failed" });
    }
  });

  // Delete chat session
  app.delete("/:sessionId", { preHandler: [requireAuth] }, async (request, reply) => {
    const user = (request as any).user;
    const { sessionId } = request.params as { sessionId: string };
    if (!(await assertOwnsSession(request, reply, sessionId))) return;

    await db
      .delete(chatSession)
      .where(and(eq(chatSession.id, sessionId), eq(chatSession.userId, user.id)));
    return { success: true };
  });
}
