import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify, { type FastifyInstance } from "fastify";
import { aiRoutes } from "../routes/ai/index.js";
import { chatRoutes } from "../routes/chat/index.js";
import { transcribeRoutes } from "../routes/transcribe/index.js";
import { ttsRoutes } from "../routes/tts/index.js";

const { users, store } = vi.hoisted(() => {
  const users = new Map<string, { id: string; email: string; name: string }>();
  const store = {
    sessions: [] as Array<{
      id: string;
      userId: string;
      title: string;
      createdAt: Date;
      updatedAt: Date;
    }>,
    messages: [] as Array<{
      id: string;
      sessionId: string;
      role: string;
      content: string;
      metadata?: unknown;
      createdAt: Date;
    }>,
  };
  return { users, store };
});

vi.mock("../auth.js", () => ({
  auth: {
    api: {
      getSession: async ({ headers }: { headers: Headers }) => {
        const cookie = headers.get("cookie") ?? "";
        const match = cookie.match(/(?:^|;\s*)test_session=([^;]+)/);
        if (!match?.[1]) return null;
        const user = users.get(decodeURIComponent(match[1]));
        if (!user) return null;
        return { user, session: { id: `session-${user.id}`, userId: user.id } };
      },
    },
  },
}));

vi.mock("@orbit/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@orbit/database")>();
  const tableName = Symbol.for("drizzle:Name");

  function predicates(sql: unknown): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    let column: string | undefined;
    const walk = (node: any) => {
      if (!node || typeof node !== "object") return;
      if (node.constructor?.name === "Param") {
        if (column) result[column] = node.value;
        column = undefined;
        return;
      }
      if (typeof node.name === "string" && node.table) column = node.name;
      if (Array.isArray(node.queryChunks)) {
        for (const chunk of node.queryChunks) walk(chunk);
      }
    };
    walk(sql);
    return result;
  }

  function matches(row: Record<string, unknown>, preds: Record<string, unknown>) {
    if ("id" in preds && row.id !== preds.id) return false;
    if ("user_id" in preds && row.userId !== preds.user_id) return false;
    if ("session_id" in preds && row.sessionId !== preds.session_id) return false;
    return true;
  }

  const db = {
    select(fields?: Record<string, unknown>) {
      let table = "";
      let whereSql: unknown;
      const run = (limit?: number) => {
        const preds = predicates(whereSql);
        let rows: Array<Record<string, unknown>> = [];
        if (table === "chat_session") {
          rows = store.sessions
            .filter((row) => matches(row, preds))
            .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
        } else if (table === "chat_message") {
          rows = store.messages
            .filter((row) => matches(row, preds))
            .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        }
        if (limit !== undefined) rows = rows.slice(0, limit);
        if (!fields) return rows;
        return rows.map((row) => {
          const projected: Record<string, unknown> = {};
          for (const key of Object.keys(fields)) projected[key] = row[key];
          return projected;
        });
      };

      const chain: any = {
        from(tableRef: any) {
          table = tableRef[tableName];
          return chain;
        },
        where(sql: unknown) {
          whereSql = sql;
          return chain;
        },
        orderBy() {
          return chain;
        },
        limit(n: number) {
          return Promise.resolve(run(n));
        },
        then(resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) {
          return Promise.resolve(run()).then(resolve, reject);
        },
      };
      return chain;
    },
    insert(tableRef: any) {
      const name = tableRef[tableName];
      return {
        values(row: any) {
          if (name === "chat_session") store.sessions.push(row);
          if (name === "chat_message") store.messages.push(row);
          return Promise.resolve();
        },
      };
    },
    update(tableRef: any) {
      const name = tableRef[tableName];
      return {
        set(patch: Record<string, unknown>) {
          return {
            where(sql: unknown) {
              if (name === "chat_session") {
                const preds = predicates(sql);
                for (const row of store.sessions) {
                  if (matches(row, preds)) Object.assign(row, patch);
                }
              }
              return Promise.resolve();
            },
          };
        },
      };
    },
    delete(tableRef: any) {
      const name = tableRef[tableName];
      return {
        where(sql: unknown) {
          if (name === "chat_session") {
            const preds = predicates(sql);
            const removed = new Set(
              store.sessions.filter((row) => matches(row, preds)).map((row) => row.id),
            );
            store.sessions = store.sessions.filter((row) => !removed.has(row.id));
            store.messages = store.messages.filter((row) => !removed.has(row.sessionId));
          }
          return Promise.resolve();
        },
      };
    },
  };

  return {
    chatSession: actual.chatSession,
    chatMessage: actual.chatMessage,
    db,
  };
});

const fetchMock = vi.fn();

function cookieFor(userId: string) {
  users.set(userId, {
    id: userId,
    email: `${userId}@example.com`,
    name: userId,
  });
  return { cookie: `test_session=${userId}` };
}

describe("route auth and chat ownership", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify({ logger: false });
    for (const type of ["audio/webm", "audio/mpeg", "audio/ogg", "audio/wav", "audio/mp4", "application/octet-stream"]) {
      app.addContentTypeParser(type, { parseAs: "buffer" }, (_req, body, done) => {
        done(null, body);
      });
    }
    await app.register(aiRoutes, { prefix: "/api/ai" });
    await app.register(chatRoutes, { prefix: "/api/chat" });
    await app.register(transcribeRoutes, { prefix: "/api/transcribe" });
    await app.register(ttsRoutes, { prefix: "/api/tts" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    store.sessions.length = 0;
    store.messages.length = 0;
    users.clear();
    fetchMock.mockReset();
    fetchMock.mockImplementation(async () => {
      throw new Error("unexpected fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.GROQ_API_KEY;
  });

  describe("unauthenticated requests", () => {
    it.each([
      ["POST", "/api/ai/chat", { messages: [{ role: "user", content: "hi" }] }],
      ["POST", "/api/ai/stream", { task: "hi" }],
      ["POST", "/api/ai/autopilot", { mode: "today" }],
      ["GET", "/api/ai/models", null],
    ] as const)("%s %s returns 401", async (method, url, body) => {
      const res = await app.inject({
        method,
        url,
        headers: { "content-type": "application/json" },
        payload: body ? JSON.stringify(body) : undefined,
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "Unauthorized" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POST /api/transcribe returns 401", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/transcribe",
        headers: { "content-type": "audio/webm" },
        payload: Buffer.from("audio"),
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "Unauthorized" });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("POST /api/tts returns 401", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/tts",
        headers: { "content-type": "application/json" },
        payload: JSON.stringify({ text: "hello" }),
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "Unauthorized" });
    });

    it.each([
      ["GET", "/api/chat"],
      ["POST", "/api/chat"],
      ["GET", "/api/chat/some-session/messages"],
      ["POST", "/api/chat/some-session/messages"],
      ["DELETE", "/api/chat/some-session"],
    ] as const)("%s %s returns 401", async (method, url) => {
      const res = await app.inject({
        method,
        url,
        headers: method === "POST" ? { "content-type": "application/json" } : {},
        payload: method === "POST" ? JSON.stringify({ title: "x", content: "hi" }) : undefined,
      });

      expect(res.statusCode).toBe(401);
      expect(res.json()).toEqual({ error: "Unauthorized" });
      expect(store.sessions).toHaveLength(0);
      expect(store.messages).toHaveLength(0);
    });

    it("rejects an unknown session cookie", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/ai/models",
        headers: { cookie: "test_session=nobody" },
      });

      expect(res.statusCode).toBe(401);
    });
  });

  describe("signed-in AI, transcribe, and TTS flows", () => {
    it("GET /api/ai/models returns the model list", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/ai/models",
        headers: cookieFor("user-a"),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json().models.map((model: { id: string }) => model.id)).toContain("gpt-4o");
    });

    it("POST /api/ai/chat proxies the signed-in caller to the agent", async () => {
      fetchMock.mockImplementation(async (input: unknown) => {
        expect(String(input)).toBe("http://localhost:8000/agent/run");
        return { ok: true, json: async () => ({ answer: "planned" }) };
      });

      const res = await app.inject({
        method: "POST",
        url: "/api/ai/chat",
        headers: { ...cookieFor("user-a"), "content-type": "application/json" },
        payload: JSON.stringify({
          messages: [{ role: "user", content: "Plan my week" }],
        }),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ role: "assistant", content: "planned" });
    });

    it("POST /api/ai/stream still reaches the agent for a signed-in caller", async () => {
      fetchMock.mockImplementation(async () => ({ ok: false, body: null }));

      const res = await app.inject({
        method: "POST",
        url: "/api/ai/stream",
        headers: { ...cookieFor("user-a"), "content-type": "application/json" },
        payload: JSON.stringify({ task: "What is due today?" }),
      });

      expect(res.statusCode).not.toBe(401);
      expect(res.body).toContain("Agent unavailable");
      expect(fetchMock).toHaveBeenCalledOnce();
    });

    it("POST /api/transcribe forwards audio for a signed-in caller", async () => {
      process.env.GROQ_API_KEY = "test-key";
      fetchMock.mockImplementation(async (input: unknown) => {
        expect(String(input)).toBe("https://api.groq.com/openai/v1/audio/transcriptions");
        return { ok: true, json: async () => ({ text: "hello world" }) };
      });

      const res = await app.inject({
        method: "POST",
        url: "/api/transcribe",
        headers: { ...cookieFor("user-a"), "content-type": "audio/webm" },
        payload: Buffer.from("fake-audio"),
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ text: "hello world" });
    });

    it("POST /api/tts still validates input for a signed-in caller", async () => {
      const res = await app.inject({
        method: "POST",
        url: "/api/tts",
        headers: { ...cookieFor("user-a"), "content-type": "application/json" },
        payload: JSON.stringify({ text: "   " }),
      });

      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: "No text provided" });
    });
  });

  describe("chat session ownership", () => {
    async function createSession(userId: string, title: string) {
      const res = await app.inject({
        method: "POST",
        url: "/api/chat",
        headers: { ...cookieFor(userId), "content-type": "application/json" },
        payload: JSON.stringify({ title }),
      });
      expect(res.statusCode).toBe(200);
      return res.json() as { id: string; title: string };
    }

    it("lets the owner list, read, send, and delete their session", async () => {
      const session = await createSession("user-a", "Mine");

      const listed = await app.inject({
        method: "GET",
        url: "/api/chat",
        headers: cookieFor("user-a"),
      });
      expect(listed.statusCode).toBe(200);
      expect(listed.json().sessions.map((row: { id: string }) => row.id)).toEqual([session.id]);

      const empty = await app.inject({
        method: "GET",
        url: `/api/chat/${session.id}/messages`,
        headers: cookieFor("user-a"),
      });
      expect(empty.statusCode).toBe(200);
      expect(empty.json()).toEqual({ messages: [] });

      fetchMock.mockImplementation(async () => ({
        ok: true,
        json: async () => ({ answer: "hello", totalSteps: 1 }),
      }));

      const sent = await app.inject({
        method: "POST",
        url: `/api/chat/${session.id}/messages`,
        headers: { ...cookieFor("user-a"), "content-type": "application/json" },
        payload: JSON.stringify({ content: "Hi" }),
      });
      expect(sent.statusCode).toBe(200);
      expect(sent.json().content).toBe("hello");

      const messages = await app.inject({
        method: "GET",
        url: `/api/chat/${session.id}/messages`,
        headers: cookieFor("user-a"),
      });
      expect(messages.statusCode).toBe(200);
      expect(messages.json().messages.map((row: { role: string }) => row.role)).toEqual([
        "user",
        "assistant",
      ]);

      const removed = await app.inject({
        method: "DELETE",
        url: `/api/chat/${session.id}`,
        headers: cookieFor("user-a"),
      });
      expect(removed.statusCode).toBe(200);
      expect(removed.json()).toEqual({ success: true });

      const afterDelete = await app.inject({
        method: "GET",
        url: `/api/chat/${session.id}/messages`,
        headers: cookieFor("user-a"),
      });
      expect(afterDelete.statusCode).toBe(404);
      expect(afterDelete.json()).toEqual({ error: "Chat session not found" });
    });

    it("hides another user's session on read, send, and delete", async () => {
      const session = await createSession("user-a", "Private");
      await createSession("user-b", "Other");

      const listed = await app.inject({
        method: "GET",
        url: "/api/chat",
        headers: cookieFor("user-b"),
      });
      expect(listed.json().sessions.map((row: { title: string }) => row.title)).toEqual(["Other"]);

      const read = await app.inject({
        method: "GET",
        url: `/api/chat/${session.id}/messages`,
        headers: cookieFor("user-b"),
      });
      expect(read.statusCode).toBe(404);
      expect(read.json()).toEqual({ error: "Chat session not found" });

      const sent = await app.inject({
        method: "POST",
        url: `/api/chat/${session.id}/messages`,
        headers: { ...cookieFor("user-b"), "content-type": "application/json" },
        payload: JSON.stringify({ content: "intrusion" }),
      });
      expect(sent.statusCode).toBe(404);
      expect(sent.json()).toEqual({ error: "Chat session not found" });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(store.messages).toHaveLength(0);

      const removed = await app.inject({
        method: "DELETE",
        url: `/api/chat/${session.id}`,
        headers: cookieFor("user-b"),
      });
      expect(removed.statusCode).toBe(404);
      expect(removed.json()).toEqual({ error: "Chat session not found" });

      const stillThere = await app.inject({
        method: "GET",
        url: `/api/chat/${session.id}/messages`,
        headers: cookieFor("user-a"),
      });
      expect(stillThere.statusCode).toBe(200);
    });

    it("returns 404 for a session id that does not exist", async () => {
      const res = await app.inject({
        method: "DELETE",
        url: "/api/chat/missing-session",
        headers: cookieFor("user-a"),
      });

      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: "Chat session not found" });
    });
  });
});
