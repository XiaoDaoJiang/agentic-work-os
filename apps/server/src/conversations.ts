import { placementError } from './conversation-tree.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ApiError } from './contracts.js';

import { checkQuote, version } from './conversation-source.js';
import type { Conversation } from './work-contract.js';

function invalid(): never {
  throw new ApiError(400, 'INVALID_CONVERSATION', '请核对项目和对话要求。');
}

function readConversation(data: unknown): Conversation {
  const chat: Conversation = JSON.parse(String(data));
  for (const quote of chat.draftQuotes ?? []) quote.sourceStatus = checkQuote(quote, chat);
  for (const turn of chat.turns) {
    for (const quote of turn.quotes ?? []) quote.sourceStatus = checkQuote(quote, chat);
  }
  return chat;
}

export class Conversations {
  constructor(readonly db: DatabaseSync) {
    db.exec('CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
  }

  depthLimit(value?: unknown): number {
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS conversation_depth (id INTEGER PRIMARY KEY, depth INTEGER NOT NULL)',
    );
    if (value !== undefined) {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 3) invalid();
      this.db.prepare('INSERT OR REPLACE INTO conversation_depth VALUES (1, ?)').run(value);
    }
    return Number(this.db.prepare('SELECT depth FROM conversation_depth WHERE id=1').get()?.depth ?? 2);
  }

  private place(chat: Conversation, parentId: unknown) {
    if (parentId === undefined) delete chat.parentId;
    else if (typeof parentId === 'string') chat.parentId = parentId;
    else invalid();
    const error = placementError(this.list(), chat, chat.parentId, this.depthLimit());
    if (error) throw new ApiError(400, 'INVALID_PLACEMENT', error);
  }

  list(): Conversation[] {
    return this.db
      .prepare('SELECT data FROM conversations ORDER BY rowid DESC')
      .all()
      .map((row) => readConversation(row.data));
  }

  get(id: string): Conversation {
    const row = this.db.prepare('SELECT data FROM conversations WHERE id=?').get(id);
    if (!row) throw new ApiError(404, 'MISSING_CONVERSATION', '找不到这条对话。');
    return readConversation(row.data);
  }

  change(input: unknown): Conversation {
    if (!input || typeof input !== 'object') invalid();
    const { action, project, id, text, revision, parentId } = input as Record<string, unknown>;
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
      if (parentId !== undefined) this.place(chat, parentId);
      this.db.prepare('INSERT INTO conversations VALUES (?, ?)').run(chat.id, JSON.stringify(chat));
      return chat;
    }
    if (action === 'move' && typeof id === 'string') {
      const chat = this.get(id);
      this.place(chat, parentId);
      this.db.prepare('UPDATE conversations SET data=? WHERE id=?').run(JSON.stringify(chat), id);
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
      const { turnId, start, end, scope } = input as Record<string, unknown>;
      const turn = chat.turns.find((item) => item.id === turnId);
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
      (chat.draftQuotes ??= []).push({
        id: randomUUID(),
        turnId: turn.id,
        sourceId: chat.id,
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
