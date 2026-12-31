import { forgetSource } from './work-contract.js';
import { revisionTerms, selectedReply } from './work-contract.js';
import { steerQueued, demoSteer, type Steer } from './conversation-steer.js';
import { advanceDemo, deleteExcerpt } from './conversation-queue.js';
import { placementError } from './conversation-tree.js';
import { isAbsolute, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ApiError } from './contracts.js';

import { checkQuote, version, wholeQuote } from './conversation-source.js';
import type { Conversation } from './work-contract.js';

// One second of synthetic colour bars, 32 × 24 VP8.
const demoClip =
  'GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwH/////////EU2bdKtNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHWTbuMU6uEElTDZ1OsggEj7AEAAAAAAABoAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsCrXsYMPQkBNgIxMYXZmNjEuNy4xMDBXQYxMYXZmNjEuNy4xMDBEiYhAj0AAAAAAABZUrmvIrgEAAAAAAAA/14EBc8WIZnHOp9LxHxGcgQAitZyDdW5kiIEAhoVWX1ZQOIOBASPjg4QT3kNV4JCwgSC6gRiagQJVsIRVuYEBElTDZ9dzc59jwIBnyJlFo4dFTkNPREVSRIeMTGF2ZjYxLjcuMTAwc3OyY8CLY8WIZnHOp9LxHxFnyKFFo4dFTkNPREVSRIeUTGF2YzYxLjE5LjEwMCBsaWJ2cHgfQ7Z1Q5zngQCjQwqBAACAcBcAnQEqIAAYAABHCIWFiIWEiAICAnW6JMG+K/i7+t38B6HjQXth+u2UE+A/hP8+/F3/AbxF9mfAB/RX+u+zx/Af5z1gP6KeoD/AesB/hn8l9Dn9M/gB/VH+n+4D/C/5L96V4g5HH1A8zPVCfIvyK/ED2M/oB4gP8P/JD8kqAB/tP4zbID/Af7Z/Af2M9kH90/FX+gegD/VfyA+gr+LfxP+mflL/Xf//ykX6xe19fCoDw93xx9pZGrtopVDo74B+H/ZFc9D+//hOeoR/9bne8e//mBb49CxYXX9t3wJOM8K2RtX8/lDFQAYW48dTeS1QfZo9AjLIq1yla3IYd/81w4YUlTg7bY+JymHUiR2ejh3N6ffaOmnmDD3DEPXNxaTzcf7MH/oVKRA+gCOta+zV1//bRg3AwQEyDrP8wLLjQ4KlEW1Ez8h5+pGUVamaGq/1wqV3/6fzE6ukjJLzv5gBTJi/MWMtS8kFC/EdPW59O3/+fwsFelS5MW/a+BXxP8ATLKkUkf/7RcTBawOpBwA9Fb9f7Zz0mALIY2pcf83oOPpImr1i/zZL3q//RIJ4PzhneiIM//dLyCri/8C+qnOZ/9qeldKsF01xoXitP9k9aW49PFf3bqyKP9PuiT/O0yCYL9G6Z//n5mKWdWIQ73nocHhP5ILW2y4sTHYvzz/88AI7h7/UpC8Nw7WR//N0jIo125ufYL0bIZ0mvecVqZ1GJF39DFdEk0UHXkUhIrQsa/9736R2ycO2cR5Z4Rf+qyC1eJEoMmLQvFdOJMwhsm2BMY//7+F1mlRwoGPU5tUkFC+uRUbB91NsUllHFfFeWf/AnFEtr010dIDfEx/r/mzfItnD8aIFhsXApSuXl0Hew2QiMraxXv+ZavLb0o//TdCnJsB0N0FtRdwPVO1WYuJYpW93hHsCilIc+5rdGjgiLpNI1bo0cC+8wFGyNZyP4AvvMBRsjWcj+Af+vkDX7b+KgOETwZRnCmteTWRoyjOFNNP//2L6gp8Q/RaGn//7F9QU+IfotAAAo8uBAU0AUQIABRCsABgIU6r4fTxBAGfmAVmE2envAkAyL081T5H9bi6+//FSs6j2qbHaUu0A/iPhZffov5XHZ9uiKR7Beixb3sAmoACjvYECmwDxAQAJEKwAGAHt/h+QMnNgpWKx3p2/5TvmRwHZZTQMsACXG5nozP0EZZ0aUSpgQ0qcWS/SAsrwyrA=';
function invalid(): never {
  throw new ApiError(400, 'INVALID_CONVERSATION', '请核对项目和对话要求。');
}

function readConversation(
  chat: Conversation,
  retain: boolean,
  redact: boolean,
  lookup: (id: string) => Conversation | undefined,
): Conversation {
  const source = (id?: string) => (id === chat.id ? chat : id ? lookup(id) : undefined);
  for (const quote of chat.draftQuotes ?? []) {
    quote.sourceStatus = retain ? checkQuote(quote, source(quote.sourceId)) : 'unavailable';
    if (redact && (!retain || !source(quote.sourceId))) quote.excerpt = '';
  }
  for (const turn of [...chat.turns, ...(chat.queue ?? [])]) {
    for (const quote of turn.quotes ?? []) {
      if (quote.sourceStatus === 'erased') continue;
      quote.sourceStatus = retain ? checkQuote(quote, source(quote.sourceId)) : 'unavailable';
      if (redact && !retain) quote.excerpt = '';
    }
  }
  return chat;
}

export class Conversations {
  constructor(
    readonly db: DatabaseSync,
    private readonly steer: Steer | null = demoSteer,
  ) {
    db.exec('CREATE TABLE IF NOT EXISTS conversations (id TEXT PRIMARY KEY, data TEXT NOT NULL)');
    db.exec(
      'CREATE TABLE IF NOT EXISTS conversation_revocations (id TEXT, permission TEXT, PRIMARY KEY(id,permission))',
    );
    db.exec('CREATE TABLE IF NOT EXISTS deleted_conversations (id TEXT PRIMARY KEY)');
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

  private allowed(id: string, permission: 'read' | 'retain') {
    return !this.db
      .prepare('SELECT 1 FROM conversation_revocations WHERE id=? AND permission=?')
      .get(id, permission);
  }

  list(): Conversation[] {
    const chats: Conversation[] = this.db
      .prepare('SELECT data FROM conversations ORDER BY rowid DESC')
      .all()
      .map((row) => JSON.parse(String(row.data)))
      .filter((chat) => this.allowed(chat.id, 'read'));
    const byId = new Map(chats.map((chat) => [chat.id, chat]));
    return chats.map((chat) =>
      readConversation(chat, this.allowed(chat.id, 'retain'), true, (id) => byId.get(id)),
    );
  }

  private raw(id: string): Conversation | undefined {
    if (!this.allowed(id, 'read')) return;
    const row = this.db.prepare('SELECT data FROM conversations WHERE id=?').get(id);
    return row && JSON.parse(String(row.data));
  }

  get(id: string): Conversation {
    return this.load(id, true);
  }

  private load(id: string, redact: boolean) {
    const chat = this.raw(id);
    if (!chat && this.db.prepare('SELECT id FROM deleted_conversations WHERE id=?').get(id))
      throw new ApiError(410, 'DELETED_CONVERSATION', '会话已删除。');
    if (!chat) throw new ApiError(404, 'MISSING_CONVERSATION', '找不到这条对话。');
    return readConversation(chat, this.allowed(chat.id, 'retain'), redact, (key) => this.raw(key));
  }

  change(input: unknown): Conversation | { deleted: string } {
    if (!input || typeof input !== 'object') invalid();
    const { action, project, id, text, revision, parentId } = input as Record<string, unknown>;
    if (action === 'delete' && typeof id === 'string') {
      this.db.exec('BEGIN IMMEDIATE');
      try {
        const chat = this.get(id);
        if (!chat.archived) throw new ApiError(409, 'NOT_ARCHIVED', '只能删除已归档会话。');
        if (chat.revision !== revision)
          throw new ApiError(409, 'CONVERSATION_CHANGED', '会话已更新，请刷新后重新核对。');
        this.db.prepare('DELETE FROM conversations WHERE id=?').run(id);
        this.db.prepare('INSERT INTO deleted_conversations VALUES (?)').run(id);
        const update = this.db.prepare('UPDATE conversations SET data=? WHERE id=?');
        for (const row of this.db.prepare('SELECT data FROM conversations').all()) {
          const other: Conversation = JSON.parse(String(row.data));
          if (forgetSource(other, id)) update.run(JSON.stringify(other), other.id);
        }
        this.db.exec('COMMIT');
        return { deleted: id };
      } catch (error) {
        this.db.exec('ROLLBACK');
        throw error;
      }
    }
    if (action === 'branch' && typeof id === 'string') {
      const source = this.get(id);
      if (revision !== source.revision)
        throw new ApiError(409, 'CONVERSATION_CHANGED', '原对话已更新，请刷新后重新核对。');
      const { turnId } = input as Record<string, unknown>;
      const index = source.turns.findIndex((turn) => turn.id === turnId);
      if (index < 0 || typeof turnId !== 'string') invalid();
      if (source.runState && index === source.turns.length - 1)
        throw new ApiError(409, 'TURN_ACTIVE', '这一轮尚未结束。');
      const chat: Conversation = {
        id: randomUUID(),
        project: source.project,
        title: source.title + ' · 第 ' + (index + 1) + ' 轮分支',
        branchFrom: { id, turnId, round: index + 1 },
        revision: 0,
        draft: '',
        turns: source.turns
          .slice(0, index + 1)
          .map(({ text, reply, additionalReplies, previews, interrupted }) => ({
            id: randomUUID(),
            text,
            reply,
            replyIds: additionalReplies && [reply, ...additionalReplies].map(() => randomUUID()),
            additionalReplies,
            previews,
            interrupted,
          })),
      };
      this.db.prepare('INSERT INTO conversations VALUES (?, ?)').run(chat.id, JSON.stringify(chat));
      return chat;
    }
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
      const { directory } = input as Record<string, unknown>;
      if (directory !== undefined && directory !== '') {
        if (
          typeof directory !== 'string' ||
          directory.length > 4096 ||
          directory.includes('\0') ||
          !isAbsolute(directory)
        )
          throw new ApiError(400, 'INVALID_DIRECTORY', '请填写完整目录路径，或留空。');
        chat.directory = resolve(directory);
      }
      if (parentId !== undefined) {
        this.place(chat, parentId);
        chat.directory ??= this.get(chat.parentId!).directory;
      }
      this.db.prepare('INSERT INTO conversations VALUES (?, ?)').run(chat.id, JSON.stringify(chat));
      return chat;
    }
    if ((action === 'move' || action === 'archive' || action === 'restore') && typeof id === 'string') {
      const chat = this.load(id, false);
      if (action === 'move') this.place(chat, parentId);
      else chat.archived = action === 'archive';
      this.db.prepare('UPDATE conversations SET data=? WHERE id=?').run(JSON.stringify(chat), id);
      return this.get(id);
    }
    if (typeof id !== 'string' || typeof text !== 'string' || text.length > 12000) invalid();
    const chat = this.load(id, false);
    const { submissionId } = input as Record<string, unknown>;
    if (action === 'submit' && submissionId !== undefined) {
      if (typeof submissionId !== 'string' || !submissionId || submissionId.length > 128) invalid();
      const queued = chat.queue?.find((item) => item.submissionId === submissionId);
      if (queued) {
        if ((queued.edits[0] ?? queued.text) !== text || queued.submittedRevision !== revision) invalid();
        return this.get(id);
      }
      const original = chat.turns.find((turn) => turn.submissionId === submissionId);
      if (original) {
        if (original.text !== text || original.submittedRevision !== revision) invalid();
        return this.get(id);
      }
    }
    if (chat.revision !== revision)
      throw new ApiError(409, 'CONVERSATION_CHANGED', '对话已在别处更新，请保留输入后刷新核对。');
    if ((action === 'quote' || action === 'queryQuote') && !this.allowed(id, 'retain')) invalid();
    if (action === 'deleteExcerpt') {
      deleteExcerpt(chat, (input as Record<string, unknown>).quoteId);
    } else if (action === 'queryQuote' || action === 'revokeQuery') {
      const { quoteId, turnId } = input as Record<string, unknown>;
      const target = chat.turns.find((t) => t.quotes?.some((q) => q.id === quoteId));
      const entry = target?.quotes?.find((q) => q.id === quoteId);
      if (
        !target?.quotes ||
        entry?.sourceStatus === 'erased' ||
        !entry?.sourceId ||
        entry.scope !== 'conversation'
      )
        invalid();
      if (action === 'revokeQuery') entry.revoked = true;
      else {
        const source = this.raw(entry.sourceId);
        const turn = source?.turns.find((t) => t.id === turnId);
        if (!turn || turn.interrupted || checkQuote(entry, source) !== 'current')
          throw new ApiError(409, 'QUERY_UNAVAILABLE', '查询入口已撤销或来源不可用。');
        target.quotes.push({
          ...wholeQuote(entry.sourceId, turn, 'round'),
          entryId: entry.id,
          targetId: id,
          targetTurnId: target.id,
        });
      }
    } else if (action === 'demoResult') {
      advanceDemo(chat, (input as Record<string, unknown>).result);
    } else if (action === 'steerQueued' || action === 'editQueued' || action === 'withdrawQueued') {
      const { itemId } = input as Record<string, unknown>;
      const item = chat.queue?.find((entry) => entry.id === itemId);
      if (!item || item.state !== 'pending') invalid();
      if (action === 'steerQueued') {
        steerQueued(chat, item, (input as Record<string, unknown>).expectedTurnId, this.steer);
      } else if (action === 'withdrawQueued') item.state = 'withdrawn';
      else {
        if (!text.trim()) invalid();
        item.edits.push(item.text);
        item.text = text;
      }
    } else if (action === 'quote') {
      const { turnId, replyId, start, end, scope, sourceId = id, excerpt } = input as Record<string, unknown>;
      if (typeof sourceId !== 'string') invalid();
      const source = sourceId === id ? chat : this.raw(sourceId);
      const turn = source?.turns.find((item) => item.id === turnId);
      if (turn && !turn.interrupted && (scope === 'round' || scope === 'conversation')) {
        const quote = wholeQuote(sourceId, turn, scope);
        if (quote.excerpt !== excerpt) invalid();
        (chat.draftQuotes ??= []).push(quote);
      } else {
        if (replyId !== undefined && typeof replyId !== 'string') invalid();
        const reply = turn && selectedReply(turn, replyId);
        if (
          !turn ||
          turn.interrupted ||
          !reply ||
          (scope !== 'reply' && scope !== 'selection') ||
          (scope === 'reply' && (start !== 0 || end !== reply.length)) ||
          typeof start !== 'number' ||
          typeof end !== 'number' ||
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < 0 ||
          start >= end ||
          end > reply.length
        )
          invalid();
        if ((sourceId !== id || excerpt !== undefined) && excerpt !== reply.slice(start, end)) invalid();
        (chat.draftQuotes ??= []).push({
          id: randomUUID(),
          turnId: turn.id,
          sourceId,
          replyId,
          version: version(reply),
          selectedBy: 'user',
          sourceStatus: 'current',
          start,
          end,
          scope,
          excerpt: reply.slice(start, end),
        });
      }
    } else if (action === 'removeQuote') {
      const { quoteId } = input as Record<string, unknown>;
      if (!chat.draftQuotes?.some((item) => item.id === quoteId)) invalid();
      chat.draftQuotes = chat.draftQuotes.filter((item) => item.id !== quoteId);
    } else if (action === 'draft') chat.draft = text;
    else if (action === 'submit' && text.trim()) {
      if (!chat.turns.length) chat.title = Array.from(text.trim().split('\n')[0]!).slice(0, 32).join('');
      const demo = (input as Record<string, unknown>).demo;
      const incoming =
        demo === 'audio'
          ? [
              {
                id: randomUUID(),
                name: '静音样本',
                mimeType: 'audio/wav',
                base64:
                  'UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==',
              },
            ]
          : demo === 'web'
            ? [
                {
                  id: randomUUID(),
                  name: '状态页',
                  page: '/api/conversations/demo-page',
                  mimeType: 'text/html',
                  base64: '',
                },
              ]
            : demo === 'media'
              ? [
                  {
                    id: chat.id + '-cover',
                    name: '封面',
                    mimeType: 'image/svg+xml',
                    base64: Buffer.from(
                      '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="teal"/></svg>',
                    ).toString('base64'),
                  },
                  { id: chat.id + '-video', name: '成片', mimeType: 'video/webm', base64: demoClip },
                ]
              : demo === 'html'
                ? [
                    {
                      id: randomUUID(),
                      name: '报价单',
                      mimeType: 'text/html',
                      base64: Buffer.from('<h1>演示报价</h1>').toString('base64'),
                    },
                  ]
                : undefined;
      const previews = incoming?.filter(
        (file) => !chat.turns.some((turn) => turn.previews?.some((existing) => existing.id === file.id)),
      );
      if (
        chat.draftQuotes?.some(
          (quote) => quote.sourceStatus !== 'current' && quote.sourceStatus !== 'updated',
        )
      )
        throw new ApiError(409, 'QUOTE_UNAVAILABLE', '无法核对原选择，请移除或重新选择。');
      const terms = revisionTerms(chat, text, (input as Record<string, unknown>).revise);
      if (!terms) throw new ApiError(409, 'INVALID_REVISION', '请重新核对起稿版本和人数。');
      const turnId = randomUUID();
      const quotes = chat.draftQuotes?.map((quote) => ({
        ...quote,
        targetId: chat.id,
        targetTurnId: turnId,
      }));
      chat.draftQuotes = [];
      const message = {
        id: turnId,
        text,
        quotes,
        submissionId: submissionId as string | undefined,
        submittedRevision: revision,
      };
      if (chat.runState) {
        if (demo) invalid();
        (chat.queue ??= []).push({ ...message, state: 'pending', edits: [] });
      } else {
        if (demo !== 'interrupted' && demo !== 'busy') {
          if (terms.updateDefault || (!terms.baseId && !chat.defaultPeople))
            chat.defaultPeople = terms.people;
        }
        if (demo === 'busy') chat.runState = 'busy';
        chat.turns.push({
          ...message,
          ...terms,
          ...(previews && { previews }),
          replyIds: demo === 'multiple' ? [randomUUID(), randomUUID()] : undefined,
          additionalReplies: demo === 'multiple' ? ['演示 · 已复核'] : undefined,
          interrupted: demo === 'interrupted' || undefined,
          reply: demo === 'interrupted' ? '' : '演示 · 已记下要求，未读取目录、未执行、未发送。',
        });
      }
      chat.draft = '';
    } else invalid();
    chat.revision++;
    this.db.prepare('UPDATE conversations SET data=? WHERE id=?').run(JSON.stringify(chat), id);
    return this.get(id);
  }
}
