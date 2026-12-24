import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import type { IncomingMessage, Server } from "node:http";
import type { Duplex } from "node:stream";
import type { Store } from "./db.js";
import { now } from "./db.js";

type ClientSocket = {
  readyState: number;
  send(data: string): void;
  close(): void;
  on(event: "close", listener: () => void): void;
};
type UpgradeRequest = IncomingMessage & { blizuUserId?: string };
type WebSocketServerLike = {
  on(event: "connection", listener: (socket: ClientSocket, request: UpgradeRequest) => void): void;
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer, callback: (socket: ClientSocket) => void): void;
  emit(event: string, ...args: unknown[]): void;
};
const require = createRequire(import.meta.url);
const { WebSocketServer } = require("ws") as {
  WebSocketServer: new (options: { noServer: true }) => WebSocketServerLike;
};
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

function sessionToken(request: IncomingMessage) {
  const cookie = request.headers.cookie ?? "";
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 0) continue;
    if (part.slice(0, separator).trim() !== "blizu_session") continue;
    try {
      return decodeURIComponent(part.slice(separator + 1).trim());
    } catch {
      return "";
    }
  }
  return "";
}

export function attachRealtimeNotifications(server: Server, store: Store, appOrigin: string) {
  const sockets = new Map<string, Set<ClientSocket>>();
  const wss = new WebSocketServer({ noServer: true });
  wss.on("connection", (socket, request) => {
    const userId = request.blizuUserId;
    if (!userId) {
      socket.close();
      return;
    }
    const clients = sockets.get(userId) ?? new Set<ClientSocket>();
    clients.add(socket);
    sockets.set(userId, clients);
    socket.on("close", () => {
      clients.delete(socket);
      if (!clients.size) sockets.delete(userId);
    });
  });

  const onUpgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    let pathname = "";
    try {
      pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (pathname !== "/api/realtime") {
      socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      return;
    }
    const origin = request.headers.origin;
    if (!origin || origin !== appOrigin) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const token = sessionToken(request);
    const user = token
      ? store.get<{ id: string }>(
          "SELECT u.id FROM sessions s JOIN users u ON u.id=s.userId WHERE s.token=? AND s.expiresAt>? AND NOT EXISTS(SELECT 1 FROM account_restrictions ar WHERE ar.userId=u.id)",
          digest(token),
          now(),
        )
      : undefined;
    if (!user) {
      socket.end("HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n");
      return;
    }
    const upgradeRequest = request as UpgradeRequest;
    upgradeRequest.blizuUserId = user.id;
    wss.handleUpgrade(request, socket, head, (client) => {
      wss.emit("connection", client, upgradeRequest);
    });
  };
  server.on("upgrade", onUpgrade);
  const refreshUser = (userId: string) => {
    const clients = sockets.get(userId);
    if (!clients?.size) {
      store.log({ action: "site.refresh", result: "skipped", userId, reason: "У пользователя не открыт сайт" });
      return;
    }
    const event = JSON.stringify({ type: "refresh" });
    let tabs = 0;
    for (const client of clients) {
      if (client.readyState === 1) {
        try {
          client.send(event);
          tabs++;
        } catch (error) {
          store.logError(error, { action: "site.refresh", userId });
          client.close();
        }
      }
    }
    store.log({ action: "site.refresh", result: tabs ? "ok" : "skipped", userId, details: { tabs } });
  };
  const unsubscribe = store.subscribeNotifications((userId) => refreshUser(userId));
  const unsubscribeRefresh = store.subscribeRefresh(refreshUser);
  return () => {
    unsubscribe();
    unsubscribeRefresh();
    server.off("upgrade", onUpgrade);
    for (const clients of sockets.values())
      for (const client of clients) client.close();
    sockets.clear();
  };
}
