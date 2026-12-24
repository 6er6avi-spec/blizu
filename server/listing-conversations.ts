import { randomUUID } from "node:crypto";
import type { Express, NextFunction, Response } from "express";
import { z } from "zod";
import type { ListingConversation, ListingMessage } from "../shared/types.js";
import type { AuthRequest } from "./app.js";
import { now, type Store } from "./db.js";
import { HttpError } from "./errors.js";
import { isBlocked } from "./moderation.js";
import { logRecipient, sendTelegramConversationMessage } from "./telegram-bridge.js";

type Thread = ListingConversation & { customerId: string; providerId: string };
const message = z.object({ text: z.string().trim().min(1).max(2000) });

export function registerConversationRoutes(
  app: Express,
  store: Store,
  requireUser: (req: AuthRequest, res: Response, next: NextFunction) => void,
  publicListings: string,
  telegramBotToken = "",
) {
  const getThread = (id: string, userId: string) => {
    const thread = store.get<Thread>(
      `SELECT c.id,c.kind,c.contextId,c.contextId listingId,c.customerId,c.providerId,c.updatedAt,
        l.title listingTitle,
        CASE WHEN c.customerId=? THEN p.name ELSE b.name END participantName
       FROM conversations c
       JOIN conversation_contexts cx ON cx.conversationId=c.id AND cx.contextType='listing'
       JOIN listings l ON l.id=cx.contextId
       JOIN users b ON b.id=c.customerId JOIN users p ON p.id=c.providerId
       WHERE c.id=? AND c.kind='listing' AND (c.customerId=? OR c.providerId=?)`,
      userId,id,userId,userId,
    );
    if (!thread) throw new HttpError(404, "Диалог не найден.");
    return thread;
  };
  const writeMessage = (thread: Thread, userId: string, text: string) => {
    const recipient = thread.customerId === userId ? thread.providerId : thread.customerId;
    if (isBlocked(store, recipient)) throw new HttpError(409, "Участник диалога недоступен.");
    const at=now(), id=randomUUID();
    const about = { userId, messageId: id, conversationId: thread.id };
    store.log({ ...about, action: "message.received", details: { source: "site" } });
    store.run(
      "INSERT INTO conversation_messages (id,conversationId,authorId,text,createdAt,sourceType,sourceId) VALUES (?,?,?,?,?,'internal',?)",
      id,thread.id,userId,text,at,id,
    );
    store.run("UPDATE conversations SET updatedAt=? WHERE id=?",at,thread.id);
    store.log({ ...about, action: "message.saved" });
    logRecipient(store, recipient, thread.id, id);
    store.notify(recipient,`Новое сообщение: ${thread.listingTitle}`,`/dashboard/messages/${thread.id}`);
    void sendTelegramConversationMessage(store, telegramBotToken, recipient, id, thread.id, text);
  };
  app.post("/api/listings/:id/conversations",requireUser,(req:AuthRequest,res)=>{
    const {text}=message.parse(req.body),userId=req.user!.id;
    const listing=store.get<{id:string;providerId:string}>(
      `SELECT l.id,l.providerId FROM listings l JOIN users u ON u.id=l.providerId
       WHERE l.id=? AND ${publicListings} AND NOT EXISTS(SELECT 1 FROM listing_sources WHERE listingId=l.id)`,
      String(req.params.id),
    );
    if(!listing) throw new HttpError(404,"Предложение не найдено.");
    if(listing.providerId===userId) throw new HttpError(400,"Это ваше объявление.");
    const id=store.transaction(()=>{
      const existing=store.get<{id:string}>(
        "SELECT id FROM conversations WHERE kind='listing' AND contextId=? AND customerId=? AND providerId=?",
        listing.id,userId,listing.providerId,
      );
      const threadId=existing?.id??randomUUID(),at=now();
      if(!existing){
        store.run("INSERT INTO conversations (id,kind,contextId,customerId,providerId,createdAt,updatedAt) VALUES (?,'listing',?,?,?,?,?)",
          threadId,listing.id,userId,listing.providerId,at,at);
        store.run("INSERT INTO conversation_participants VALUES (?,?,?),(?,?,?)",
          threadId,userId,at,threadId,listing.providerId,at);
        store.run("INSERT INTO conversation_contexts VALUES (?,'listing',?)",threadId,listing.id);
      }
      writeMessage(getThread(threadId,userId),userId,text);
      return threadId;
    });
    res.status(201).json({id});
  });
  app.get("/api/listings/:id/conversation",requireUser,(req:AuthRequest,res)=>{
    const thread=store.get<{id:string}>(
      `SELECT c.id FROM conversations c JOIN listings l ON l.id=c.contextId AND l.providerId=c.providerId
       WHERE c.kind='listing' AND c.contextId=? AND c.customerId=?`,
      String(req.params.id),req.user!.id,
    );
    res.json({id:thread?.id??null});
  });
  app.get("/api/conversations",requireUser,(req:AuthRequest,res)=>{
    const id=req.user!.id;
    const items=store.all<ListingConversation>(
      `SELECT c.id,c.kind,c.contextId,c.contextId listingId,c.customerId,c.providerId,c.updatedAt,
        COALESCE(l.title,r.title,o.title,'Переписка') listingTitle,
        CASE WHEN c.customerId=? THEN p.name ELSE b.name END participantName
       FROM conversations c
       JOIN conversation_participants cp ON cp.conversationId=c.id AND cp.userId=?
       JOIN users b ON b.id=c.customerId JOIN users p ON p.id=c.providerId
       LEFT JOIN listings l ON c.kind='listing' AND l.id=c.contextId
       LEFT JOIN requests r ON c.kind='request' AND r.id=c.contextId
       LEFT JOIN orders o ON c.kind='order' AND o.id=c.contextId
       ORDER BY c.updatedAt DESC,c.id DESC LIMIT 100`,
      id,id,
    );
    res.json({items});
  });
  app.get("/api/conversations/:id",requireUser,(req:AuthRequest,res)=>{
    const id=String(req.params.id),userId=req.user!.id;
    const thread=store.get<Thread>(
      `SELECT c.id,c.kind,c.contextId,c.contextId listingId,c.customerId,c.providerId,c.updatedAt,
        COALESCE(l.title,r.title,o.title,'Переписка') listingTitle,
        CASE WHEN c.customerId=? THEN p.name ELSE b.name END participantName
       FROM conversations c JOIN conversation_participants cp
         ON cp.conversationId=c.id AND cp.userId=?
       JOIN users b ON b.id=c.customerId JOIN users p ON p.id=c.providerId
       LEFT JOIN listings l ON c.kind='listing' AND l.id=c.contextId
       LEFT JOIN requests r ON c.kind='request' AND r.id=c.contextId
       LEFT JOIN orders o ON c.kind='order' AND o.id=c.contextId
       WHERE c.id=?`,
      userId,userId,id,
    );
    if(!thread) throw new HttpError(404,"Диалог не найден.");
    const messages=store.all<ListingMessage>(
      `SELECT m.id,m.authorId,u.name authorName,m.text,m.createdAt
       FROM conversation_messages m JOIN users u ON u.id=m.authorId
       WHERE m.conversationId=? ORDER BY m.createdAt,m.id LIMIT 150`,id,
    );
    res.json({thread,messages});
  });
  app.post("/api/conversations/:id/messages",requireUser,(req:AuthRequest,res)=>{
    const {text}=message.parse(req.body),id=String(req.params.id),userId=req.user!.id;
    store.transaction(()=>{
      const thread=store.get<{id:string;customerId:string;providerId:string;listingTitle:string}>(
        `SELECT c.id,c.customerId,c.providerId,COALESCE(l.title,r.title,o.title,'Переписка') listingTitle
         FROM conversations c JOIN conversation_participants cp
          ON cp.conversationId=c.id AND cp.userId=?
         LEFT JOIN listings l ON c.kind='listing' AND l.id=c.contextId
         LEFT JOIN requests r ON c.kind='request' AND r.id=c.contextId
         LEFT JOIN orders o ON c.kind='order' AND o.id=c.contextId WHERE c.id=?`,
        userId,id,
      );
      if(!thread) throw new HttpError(404,"Диалог не найден.");
      const recipient=thread.customerId===userId?thread.providerId:thread.customerId;
      if(isBlocked(store,recipient)) throw new HttpError(409,"Участник диалога недоступен.");
      const at=now(),messageId=randomUUID();
      const about={userId,messageId,conversationId:id};
      store.log({...about,action:"message.received",details:{source:"site"}});
      store.run("INSERT INTO conversation_messages (id,conversationId,authorId,text,createdAt,sourceType,sourceId) VALUES (?,?,?,?,?,'internal',?)",
        messageId,id,userId,text,at,messageId);
      store.run("UPDATE conversations SET updatedAt=? WHERE id=?",at,id);
      store.log({...about,action:"message.saved"});
      logRecipient(store,recipient,id,messageId);
      store.notify(recipient,`Новое сообщение: ${thread.listingTitle}`,`/dashboard/messages/${id}`);
      void sendTelegramConversationMessage(store, telegramBotToken, recipient, messageId, id, text);
    });
    res.status(201).json({ok:true});
  });
}
