import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';
import { DECISION_STATUSES, DecisionError, Decisions } from '../src/decisions.js';

function setup(start = '2026-12-27T14:40:00.000Z') {
  let now = new Date(start);
  const db = openDb(':memory:');
  const decisions = new Decisions(db, () => now);
  return { db, decisions, advance: (ms: number) => { now = new Date(now.getTime() + ms); } };
}

describe('decision ledger', () => {
  it('records what was decided, its order and the message it came from', () => {
    const { decisions } = setup();
    const row = decisions.create({
      title: '按 A 施工：加载更早消息 + 决策台账', seq: '任务卡之后、资料卡之前',
      messageId: 406, recordedBy: 'Muse', note: 'D哥上下文先不动',
    });
    expect(row).toMatchObject({
      title: '按 A 施工：加载更早消息 + 决策台账', seq: '任务卡之后、资料卡之前',
      status: '已拍板', messageId: 406, recordedBy: 'Muse', note: 'D哥上下文先不动',
    });
    expect(row.createdAt).toBe('2026-12-27T14:40:00.000Z');
  });

  it('lists newest first and never deletes: a dead ruling is marked 已作废', () => {
    const { decisions, advance } = setup();
    const first = decisions.create({ title: '先做资料卡', messageId: 371 });
    advance(60_000);
    decisions.create({ title: '资料卡暂停，先做看更多记录', messageId: 390 });
    expect(decisions.list().map((d) => d.title)).toEqual(['资料卡暂停，先做看更多记录', '先做资料卡']);
    const dead = decisions.update(first.id, { status: '已作废' });
    expect(dead.status).toBe('已作废');
    expect(dead.updatedAt > dead.createdAt).toBe(true);
    expect(decisions.list()).toHaveLength(2);
  });

  it('allows exactly the four fixed states, in the service and in the database', () => {
    const { decisions, db } = setup();
    expect(DECISION_STATUSES).toEqual(['已拍板', '进行中', '已完成', '已作废']);
    for (const status of DECISION_STATUSES) {
      expect(decisions.create({ title: status, status }).status).toBe(status);
    }
    expect(() => decisions.create({ title: 'x', status: '讨论中' })).toThrow(DecisionError);
    expect(() => db.prepare(
      `INSERT INTO decisions (title, status, created_at, updated_at) VALUES ('x', '待定', 't', 't')`,
    ).run()).toThrow(/CHECK/);
  });

  it('requires a title and a sane message id', () => {
    const { decisions } = setup();
    expect(() => decisions.create({})).toThrow(DecisionError);
    expect(() => decisions.create({ title: '  ' })).toThrow(DecisionError);
    expect(() => decisions.create({ title: 'x', messageId: 0 })).toThrow(DecisionError);
    expect(() => decisions.create({ title: 'x', messageId: 1.5 })).toThrow(DecisionError);
    expect(() => decisions.update(999, { status: '已完成' })).toThrow(DecisionError);
    // A message id typed into a form arrives as text and is accepted.
    expect(decisions.create({ title: 'x', messageId: '406' }).messageId).toBe(406);
  });
});
