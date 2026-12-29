import { randomUUID } from "node:crypto";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import multer from "multer";
import sharp from "sharp";
import type { Express, NextFunction, Response } from "express";
import { z } from "zod";
import type { ListingConversation, ListingDeal, ListingMessage } from "../shared/types.js";
import type { AuthRequest } from "./app.js";
import { now, type Store } from "./db.js";
import { HttpError } from "./errors.js";
import { recordPm104ConversationMessage } from "./pm104-response-timeout.js";
import { isBlocked } from "./moderation.js";
import { logRecipient, sendTelegramConversationMessage, sendTelegramConversationPhoto } from "./telegram-bridge.js";

type Thread = ListingConversation & { customerId: string; providerId: string };
export type ListingChat = {
  /** Чат заказчика с автором объявления; если его ещё нет, создаёт. */
  openThread: (listingId: string, customerId: string) => Thread;
  writeMessage: (thread: Thread, userId: string, text: string, notice?: string) => string;
};
const message = z.object({ text: z.string().trim().min(1).max(2000) });
const conversationMessage = z.object({ text: z.string().trim().max(2000).optional() });
const receiveConversationImage = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 2 } }).single("image");

export function registerConversationRoutes(
  app: Express,
  store: Store,
  requireUser: (req: AuthRequest, res: Response, next: NextFunction) => void,
  publicListings: string,
  telegramBotToken = "",
  uploadDir = "",
): ListingChat {
  const conversationUploadDir = resolve(uploadDir || process.env.DATA_DIR || ".", "conversations");
  mkdirSync(conversationUploadDir, { recursive: true });
  store.db.exec(`CREATE TABLE IF NOT EXISTS conversation_message_attachments (
    messageId TEXT PRIMARY KEY REFERENCES conversation_messages(id) ON DELETE CASCADE,
    fileName TEXT NOT NULL UNIQUE,
    mimeType TEXT NOT NULL,
    createdAt TEXT NOT NULL
  )`);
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
  const writeMessage = (thread: Thread, userId: string, text: string, notice = `Новое сообщение: ${thread.listingTitle}`) => {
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
    recordPm104ConversationMessage(store, thread.id, userId);
    store.log({ ...about, action: "message.saved" });
    logRecipient(store, recipient, thread.id, id);
    store.notify(recipient,notice,`/dashboard/messages/${thread.id}`);
    void sendTelegramConversationMessage(store, telegramBotToken, recipient, id, thread.id, text);
    return id;
  };
  /** Объявление, автору которого можно написать: оно видно в каталоге и не перенесено из Telegram. */
  const openListing = (listingId: string) => store.get<{id:string;providerId:string}>(
    `SELECT l.id,l.providerId FROM listings l JOIN users u ON u.id=l.providerId
     WHERE l.id=? AND ${publicListings} AND NOT EXISTS(SELECT 1 FROM listing_sources WHERE listingId=l.id)`,
    listingId,
  );
  const openThread = (listingId: string, userId: string) => {
    const listing=openListing(listingId);
    if(!listing) throw new HttpError(404,"Предложение не найдено.");
    if(listing.providerId===userId) throw new HttpError(400,"Это ваше объявление.");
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
    return getThread(threadId,userId);
  };
  app.post("/api/listings/:id/conversations",requireUser,(req:AuthRequest,res)=>{
    const {text}=message.parse(req.body),userId=req.user!.id;
    const id=store.transaction(()=>{
      const thread=openThread(String(req.params.id),userId);
      writeMessage(thread,userId,text);
      return thread.id;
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
    const messages=store.all<ListingMessage & { attachmentUrl?: string | null }>(
      `SELECT m.id,m.authorId,u.name authorName,m.text,m.createdAt,
        (SELECT '/api/conversations/' || m.conversationId || '/attachments/' || a.fileName
         FROM conversation_message_attachments a WHERE a.messageId=m.id) attachmentUrl
       FROM conversation_messages m JOIN users u ON u.id=m.authorId
       WHERE m.conversationId=? ORDER BY m.createdAt,m.id LIMIT 150`,id,
    );
    const deals=store.all<ListingDeal>(
      `SELECT id,listingId,conversationId,messageId,customerId,providerId,description,price,eta,status,orderId
       FROM listing_deals WHERE conversationId=? ORDER BY createdAt,id`,id,
    );
    const pending=deals.some((deal)=>deal.status==="pending");
    const canOfferDeal=thread.customerId===userId&&!pending&&!!openListing(thread.listingId);
    res.json({thread,messages,deals,canOfferDeal});
  });
  app.post("/api/conversations/:id/messages",requireUser,(req:AuthRequest,res,next)=>{
    receiveConversationImage(req,res,async (error)=>{
      if(error) return next(error);
      let fileName:string|undefined;
      try {
      const parsed=conversationMessage.parse(req.body),text=parsed.text??"",id=String(req.params.id),userId=req.user!.id;
      const image=req.file;
      if(!text&&!image) throw new HttpError(400,"Напишите сообщение или прикрепите изображение.");
      if(image){
        if(!["image/jpeg","image/png","image/webp"].includes(image.mimetype))
          throw new HttpError(415,"Поддерживаются изображения JPG, PNG и WebP.");
        const imageBuffer=await sharp(image.buffer,{limitInputPixels:20_000_000}).rotate().jpeg({quality:82}).toBuffer();
        fileName=`${randomUUID()}.jpg`;
        writeFileSync(resolve(conversationUploadDir,fileName),imageBuffer,{flag:"wx"});
      }
      try{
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
          if(fileName) store.run(
            "INSERT INTO conversation_message_attachments (messageId,fileName,mimeType,createdAt) VALUES (?,?,?,?)",
            messageId,fileName,"image/jpeg",at,
          );
          store.run("UPDATE conversations SET updatedAt=? WHERE id=?",at,id);
          recordPm104ConversationMessage(store, id, userId);
          store.log({...about,action:"message.saved"});
          logRecipient(store,recipient,id,messageId);
          store.notify(recipient,`Новое сообщение: ${thread.listingTitle}`,`/dashboard/messages/${id}`);
          if(fileName)
            void sendTelegramConversationPhoto(store,telegramBotToken,recipient,messageId,id,resolve(conversationUploadDir,fileName),text);
          else
            void sendTelegramConversationMessage(store,telegramBotToken,recipient,messageId,id,text);
        });
        res.status(201).json({ok:true});
      } catch(error) {
        throw error;
      }
      } catch(failure) {
        if(fileName) {
          try { unlinkSync(resolve(conversationUploadDir,fileName)); } catch {}
        }
        next(failure);
      }
    });
  });
  app.get("/api/conversations/:id/attachments/:fileName",requireUser,(req:AuthRequest,res)=>{
    const id=String(req.params.id),fileName=String(req.params.fileName);
    if(!/^[0-9a-f-]{36}\.jpg$/i.test(fileName)) throw new HttpError(404,"Изображение не найдено.");
    const allowed=store.get<{id:string}>(
      "SELECT c.id FROM conversations c JOIN conversation_participants cp ON cp.conversationId=c.id WHERE c.id=? AND cp.userId=?",
      id,req.user!.id,
    );
    const attachment=store.get<{fileName:string}>(
      "SELECT a.fileName FROM conversation_message_attachments a JOIN conversation_messages m ON m.id=a.messageId WHERE m.conversationId=? AND a.fileName=?",
      id,fileName,
    );
    if(!allowed||!attachment) throw new HttpError(404,"Изображение не найдено.");
    res.set("Cache-Control","private, no-store").type("image/jpeg").sendFile(resolve(conversationUploadDir,fileName));
  });
  return { openThread, writeMessage };
}
