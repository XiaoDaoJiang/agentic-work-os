import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ApiError } from './contracts.js';

import { checkQuote, version } from './conversation-source.js';
import type { Conversation } from './work-contract.js';

function invalid(): never {
  throw new ApiError(400, 'INVALID_CONVERSATION', '请核对项目和对话要求。');
}

function readConversation(
  chat: Conversation,
  lookup: (id: string) => Conversation | undefined,
): Conversation {
  const source = (id?: string) => (id === chat.id ? chat : id ? lookup(id) : undefined);
  for (const quote of chat.draftQuotes ?? []) quote.sourceStatus = checkQuote(quote, source(quote.sourceId));
  for (const turn of chat.turns) {
    for (const quote of turn.quotes ?? []) quote.sourceStatus = checkQuote(quote, source(quote.sourceId));
  }
  return chat;
}

export class Conversations {
  constructor(readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  }

  list(): Conversation[] {
    const chats: Conversation[] = this.db
      .prepare('SELECT data FROM conversations ORDER BY rowid DESC')
      .all()
      .map((row) => JSON.parse(String(row.data)));
    const byId = new Map(chats.map((chat) => [chat.id, chat]));
    return chats.map((chat) => readConversation(chat, (id) => byId.get(id)));
  }

  private raw(id: string): Conversation | undefined {
    const row = this.db.prepare('SELECT data FROM conversations WHERE id=?').get(id);
    return row && JSON.parse(String(row.data));
  }

  get(id: string): Conversation {
    const chat = this.raw(id);
    if (!chat) throw new ApiError(404, 'MISSING_CONVERSATION', '找不到这条对话。');
    return readConversation(chat, (key) => this.raw(key));
  }

  change(input: unknown): Conversation {
    if (!input || typeof input !== 'object') invalid();
    const { action, project, id, text, revision } = input as Record<string, unknown>;
    if (action === 'create') {
      if (typeof project !== 'string' || project.includes('\0') || project.length > 120) invalid();
      const chat: Conversation = {
        id: randomUUID(),
        project: project.trim(),
        title: '新对话',
        revision: 0,
        draft: '',
        turns: [],
      };
      this.db.prepare('INSERT INTO conversations VALUES (?, ?)').run(chat.id, JSON.stringify(chat));
      return chat;
    }
    if (typeof id !== 'string' || typeof text !== 'string' || text.length > 12000) invalid();
    const chat = this.get(id);
    const { submissionId } = input as Record<string, unknown>;
    if (action === 'submit' && submissionId !== undefined) {
      if (typeof submissionId !== 'string' || !submissionId || submissionId.length > 128) invalid();
      const original = chat.turns.find((turn) => turn.submissionId === submissionId);
      if (original) {
        if (original.text !== text || original.submittedRevision !== revision) invalid();
        return chat;
      }
    }
    if (chat.revision !== revision)
      throw new ApiError(409, 'CONVERSATION_CHANGED', '对话已在别处更新，请保留输入后刷新核对。');
    if (action === 'quote') {
      const { turnId, start, end, scope, sourceId = id, excerpt } = input as Record<string, unknown>;
      if (typeof sourceId !== 'string') invalid();
      const source = sourceId === id ? chat : this.raw(sourceId);
      const turn = source?.turns.find((item) => item.id === turnId);
      if (
        !turn ||
        (scope !== 'reply' && scope !== 'selection') ||
        (scope === 'reply' && (start !== 0 || end !== turn.reply.length)) ||
        typeof start !== 'number' ||
        typeof end !== 'number' ||
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        start >= end ||
        end > turn.reply.length
      )
        invalid();
      if (sourceId !== id && excerpt !== turn.reply.slice(start, end)) invalid();
      (chat.draftQuotes ??= []).push({
        id: randomUUID(),
        turnId: turn.id,
        sourceId,
        version: version(turn.reply),
        selectedBy: 'user',
        sourceStatus: 'current',
        start,
        end,
        scope,
        excerpt: turn.reply.slice(start, end),
      });
    } else if (action === 'removeQuote') {
      const { quoteId } = input as Record<string, unknown>;
      if (!chat.draftQuotes?.some((item) => item.id === quoteId)) invalid();
      chat.draftQuotes = chat.draftQuotes.filter((item) => item.id !== quoteId);
    } else if (action === 'draft') chat.draft = text;
    else if (action === 'submit' && text.trim()) {
      if (!chat.turns.length) chat.title = Array.from(text.trim().split('\n')[0]!).slice(0, 32).join('');
      if (
        chat.draftQuotes?.some(
          (quote) => quote.sourceStatus !== 'current' && quote.sourceStatus !== 'updated',
        )
      )
        throw new ApiError(409, 'QUOTE_UNAVAILABLE', '无法核对原选择，请移除或重新选择。');
      const turnId = randomUUID();
      const quotes = chat.draftQuotes?.map((quote) => ({
        ...quote,
        targetId: chat.id,
        targetTurnId: turnId,
      }));
      chat.draftQuotes = [];
      chat.turns.push({
        id: turnId,
        text,
        quotes,
        submissionId: submissionId as string | undefined,
        submittedRevision: revision,
        reply: '演示 · 已记下要求，未读取目录、未执行、未发送。',
      });
      chat.draft = '';
    } else invalid();
    chat.revision++;
    this.db.prepare('UPDATE conversations SET data=? WHERE id=?').run(JSON.stringify(chat), id);
    return chat;
  }
}
