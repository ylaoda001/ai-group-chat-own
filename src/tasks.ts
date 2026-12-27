import type { Clock } from './clock.js';
import type { Db } from './db.js';

/** The five task states, fixed by the group (2026-12-27). Nothing outside this list is a state. */
export const TASK_STATUSES = ['待拍板', '进行中', '等老大', '暂停', '已完成'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export class TaskError extends Error {}

export type Task = {
  id: number;
  title: string;
  owner: string;
  nextStep: string;
  waitingFor: string;
  dueAt: string | null;
  status: TaskStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  archivedAt: string | null;
};

export type TaskInput = {
  title?: unknown;
  owner?: unknown;
  nextStep?: unknown;
  waitingFor?: unknown;
  dueAt?: unknown;
  status?: unknown;
};

type Row = {
  id: number; title: string; owner: string; next_step: string; waiting_for: string;
  due_at: string | null; status: TaskStatus; created_at: string; updated_at: string;
  completed_at: string | null; archived_at: string | null;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const LIMITS = { title: 200, owner: 50, nextStep: 500, waitingFor: 100 } as const;

function text(value: unknown, field: keyof typeof LIMITS, required: boolean): string {
  if (value === undefined || value === null) {
    if (required) throw new TaskError(`任务卡缺少「${field}」。`);
    return '';
  }
  if (typeof value !== 'string') throw new TaskError(`「${field}」要是文字。`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new TaskError(`任务卡缺少「${field}」。`);
  if (trimmed.length > LIMITS[field]) throw new TaskError(`「${field}」太长了，最多 ${LIMITS[field]} 字。`);
  return trimmed;
}

function dueAt(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) throw new TaskError('「截止」要是能看懂的日期。');
  return new Date(value).toISOString();
}

function status(value: unknown): TaskStatus {
  if (value === undefined) return '待拍板';
  if (typeof value !== 'string' || !(TASK_STATUSES as readonly string[]).includes(value)) {
    throw new TaskError(`状态只能是：${TASK_STATUSES.join(' / ')}。`);
  }
  return value as TaskStatus;
}

function toTask(row: Row): Task {
  return {
    id: row.id, title: row.title, owner: row.owner, nextStep: row.next_step, waitingFor: row.waiting_for,
    dueAt: row.due_at, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at,
    completedAt: row.completed_at, archivedAt: row.archived_at,
  };
}

export class Tasks {
  constructor(private db: Db, private clock: Clock) {}

  /** Completed a week ago or more: mark archived. Rows are never deleted. Returns how many were archived. */
  archiveOld(): number {
    const now = this.clock();
    const cutoff = new Date(now.getTime() - WEEK_MS).toISOString();
    const out = this.db.prepare(
      `UPDATE tasks SET archived_at = ? WHERE status = '已完成' AND archived_at IS NULL AND completed_at IS NOT NULL AND completed_at <= ?`,
    ).run(now.toISOString(), cutoff);
    return Number(out.changes);
  }

  /** Active cards first (not archived), newest update first. Archived ones only when asked. */
  list(includeArchived = false): Task[] {
    this.archiveOld();
    const rows = this.db.prepare(
      `SELECT * FROM tasks ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY (archived_at IS NOT NULL), updated_at DESC, id DESC`,
    ).all() as Row[];
    return rows.map(toTask);
  }

  create(input: TaskInput): Task {
    const now = this.clock().toISOString();
    const state = status(input.status);
    const out = this.db.prepare(
      `INSERT INTO tasks (title, owner, next_step, waiting_for, due_at, status, created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      text(input.title, 'title', true), text(input.owner, 'owner', true),
      text(input.nextStep, 'nextStep', false), text(input.waitingFor, 'waitingFor', false),
      dueAt(input.dueAt), state, now, now, state === '已完成' ? now : null,
    );
    return this.byId(Number(out.lastInsertRowid)) as Task;
  }

  /** Partial update. updated_at always moves to now; entering 已完成 stamps completed_at, leaving it clears both stamps. */
  update(id: number, input: TaskInput): Task {
    const current = this.byId(id);
    if (!current) throw new TaskError('没有这张任务卡。');
    const now = this.clock().toISOString();
    const state = input.status === undefined ? current.status : status(input.status);
    const completedAt = state !== '已完成' ? null : current.status === '已完成' && current.completedAt ? current.completedAt : now;
    this.db.prepare(
      `UPDATE tasks SET title = ?, owner = ?, next_step = ?, waiting_for = ?, due_at = ?, status = ?,
         updated_at = ?, completed_at = ?, archived_at = ? WHERE id = ?`,
    ).run(
      input.title === undefined ? current.title : text(input.title, 'title', true),
      input.owner === undefined ? current.owner : text(input.owner, 'owner', true),
      input.nextStep === undefined ? current.nextStep : text(input.nextStep, 'nextStep', false),
      input.waitingFor === undefined ? current.waitingFor : text(input.waitingFor, 'waitingFor', false),
      input.dueAt === undefined ? current.dueAt : dueAt(input.dueAt),
      state, now, completedAt, state === '已完成' ? current.archivedAt : null, id,
    );
    return this.byId(id) as Task;
  }

  byId(id: number): Task | null {
    const row = this.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as Row | undefined;
    return row ? toTask(row) : null;
  }
}
