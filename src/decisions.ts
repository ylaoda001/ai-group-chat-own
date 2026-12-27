import type { Clock } from './clock.js';
import type { Db } from './db.js';

/**
 * The decision ledger (决策台账), agreed 2026-12-27 (message 406, option A): every time the owner
 * settles something, one row records what was decided, in what order, and the message id it came
 * from, so anyone can jump back to the original words instead of relying on memory.
 */
export const DECISION_STATUSES = ['已拍板', '进行中', '已完成', '已作废'] as const;
export type DecisionStatus = (typeof DECISION_STATUSES)[number];

export class DecisionError extends Error {}

export type Decision = {
  id: number;
  title: string;
  seq: string;
  status: DecisionStatus;
  messageId: number | null;
  note: string;
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
};

export type DecisionInput = {
  title?: unknown;
  seq?: unknown;
  status?: unknown;
  messageId?: unknown;
  note?: unknown;
  recordedBy?: unknown;
};

type Row = {
  id: number; title: string; seq: string; status: DecisionStatus; message_id: number | null;
  note: string; recorded_by: string; created_at: string; updated_at: string;
};

const LIMITS = { title: 200, seq: 100, note: 500, recordedBy: 50 } as const;

function text(value: unknown, field: keyof typeof LIMITS, required: boolean): string {
  if (value === undefined || value === null) {
    if (required) throw new DecisionError(`决策台账缺少「${field}」。`);
    return '';
  }
  if (typeof value !== 'string') throw new DecisionError(`「${field}」要是文字。`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new DecisionError(`决策台账缺少「${field}」。`);
  if (trimmed.length > LIMITS[field]) throw new DecisionError(`「${field}」太长了，最多 ${LIMITS[field]} 字。`);
  return trimmed;
}

function status(value: unknown): DecisionStatus {
  if (value === undefined) return '已拍板';
  if (typeof value !== 'string' || !(DECISION_STATUSES as readonly string[]).includes(value)) {
    throw new DecisionError(`状态只能是：${DECISION_STATUSES.join(' / ')}。`);
  }
  return value as DecisionStatus;
}

function messageId(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const n = typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isInteger(n) || n <= 0) {
    throw new DecisionError('「消息号」要是正整数。');
  }
  return n;
}

function toDecision(row: Row): Decision {
  return {
    id: row.id, title: row.title, seq: row.seq, status: row.status, messageId: row.message_id,
    note: row.note, recordedBy: row.recorded_by, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

export class Decisions {
  constructor(private db: Db, private clock: Clock) {}

  /** Newest first, so the latest ruling is at the top of the ledger. Rows are never deleted. */
  list(limit = 200): Decision[] {
    const capped = Math.min(Math.max(Math.trunc(limit) || 200, 1), 500);
    const rows = this.db.prepare(
      'SELECT * FROM decisions ORDER BY id DESC LIMIT ?',
    ).all(capped) as unknown as Row[];
    return rows.map(toDecision);
  }

  create(input: DecisionInput): Decision {
    const now = this.clock().toISOString();
    const out = this.db.prepare(
      `INSERT INTO decisions (title, seq, status, message_id, note, recorded_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      text(input.title, 'title', true), text(input.seq, 'seq', false), status(input.status),
      messageId(input.messageId), text(input.note, 'note', false),
      text(input.recordedBy, 'recordedBy', false), now, now,
    );
    return this.byId(Number(out.lastInsertRowid)) as Decision;
  }

  /** Partial update; updated_at always moves to now. */
  update(id: number, input: DecisionInput): Decision {
    const current = this.byId(id);
    if (!current) throw new DecisionError('台账里没有这一条。');
    const now = this.clock().toISOString();
    this.db.prepare(
      `UPDATE decisions SET title = ?, seq = ?, status = ?, message_id = ?, note = ?, recorded_by = ?,
         updated_at = ? WHERE id = ?`,
    ).run(
      input.title === undefined ? current.title : text(input.title, 'title', true),
      input.seq === undefined ? current.seq : text(input.seq, 'seq', false),
      input.status === undefined ? current.status : status(input.status),
      input.messageId === undefined ? current.messageId : messageId(input.messageId),
      input.note === undefined ? current.note : text(input.note, 'note', false),
      input.recordedBy === undefined ? current.recordedBy : text(input.recordedBy, 'recordedBy', false),
      now, id,
    );
    return this.byId(id) as Decision;
  }

  byId(id: number): Decision | null {
    const row = this.db.prepare('SELECT * FROM decisions WHERE id = ?').get(id) as Row | undefined;
    return row ? toDecision(row) : null;
  }
}
