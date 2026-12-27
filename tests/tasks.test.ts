import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db.js';
import { TASK_STATUSES, TaskError, Tasks } from '../src/tasks.js';
import { shouldRedrawTasks } from '../public/tasks.js';

function setup(start = '2026-12-27T11:00:00.000Z') {
  let now = new Date(start);
  const db = openDb(':memory:');
  const tasks = new Tasks(db, () => now);
  return { db, tasks, advance: (ms: number) => { now = new Date(now.getTime() + ms); }, now: () => now };
}
const DAY = 24 * 60 * 60 * 1000;

describe('task cards', () => {
  it('keeps every field from the construction order, with an automatic update time', () => {
    const { tasks, advance } = setup();
    const card = tasks.create({
      title: '借鉴施工第一项：任务卡', owner: '小M', nextStep: '落代码跑测试',
      waitingFor: 'D哥验收', dueAt: '2026-12-28T12:00:00+08:00', status: '进行中',
    });
    expect(card).toMatchObject({
      title: '借鉴施工第一项：任务卡', owner: '小M', nextStep: '落代码跑测试', waitingFor: 'D哥验收',
      status: '进行中', archivedAt: null, completedAt: null,
    });
    expect(card.dueAt).toBe('2026-12-28T04:00:00.000Z');
    advance(60_000);
    const moved = tasks.update(card.id, { status: '等老大', nextStep: '等老大验收' });
    expect(moved.status).toBe('等老大');
    expect(moved.nextStep).toBe('等老大验收');
    expect(moved.updatedAt > card.updatedAt).toBe(true);
    expect(moved.createdAt).toBe(card.createdAt);
  });

  it('allows exactly the five fixed states and no others', () => {
    const { tasks, db } = setup();
    expect(TASK_STATUSES).toEqual(['待拍板', '进行中', '等老大', '暂停', '已完成']);
    for (const status of TASK_STATUSES) {
      expect(tasks.create({ title: status, owner: '小M', status }).status).toBe(status);
    }
    expect(() => tasks.create({ title: 'x', owner: '小M', status: '准备中' })).toThrow(TaskError);
    expect(() => tasks.create({ title: 'x', owner: '小M', status: '待验收' })).toThrow(TaskError);
    // The database itself refuses a sixth state, even bypassing the service.
    expect(() => db.prepare(
      `INSERT INTO tasks (title, owner, status, created_at, updated_at) VALUES ('x', 'y', '阻塞', 't', 't')`,
    ).run()).toThrow(/CHECK/);
    expect(tasks.create({ title: '默认', owner: 'D哥' }).status).toBe('待拍板');
  });

  it('requires a title and an owner, and a readable due date', () => {
    const { tasks } = setup();
    expect(() => tasks.create({ owner: '小M' })).toThrow(TaskError);
    expect(() => tasks.create({ title: '  ', owner: '小M' })).toThrow(TaskError);
    expect(() => tasks.create({ title: 'x' })).toThrow(TaskError);
    expect(() => tasks.create({ title: 'x', owner: '小M', dueAt: '明天' })).toThrow(TaskError);
    expect(() => tasks.update(999, { status: '暂停' })).toThrow(TaskError);
  });

  it('archives a card completed a week ago, keeps the row, and hides it from the active list', () => {
    const { tasks, advance, db } = setup();
    const done = tasks.create({ title: '做完的', owner: '小M', status: '已完成' });
    const open = tasks.create({ title: '还在做的', owner: 'D哥', status: '进行中' });
    advance(6 * DAY);
    expect(tasks.list().map((t) => t.id)).toContain(done.id);
    advance(DAY - 1000); // one second short of a full week: still active
    expect(tasks.list().map((t) => t.id)).toContain(done.id);
    advance(1000); // exactly seven days after completion: archived
    expect(tasks.list().map((t) => t.id)).toEqual([open.id]);
    const all = tasks.list(true);
    expect(all.map((t) => t.id).sort()).toEqual([done.id, open.id].sort());
    expect(all.find((t) => t.id === done.id)?.archivedAt).not.toBeNull();
    // Archived, never deleted.
    expect((db.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n).toBe(2);
    // Archiving again changes nothing.
    expect(tasks.archiveOld()).toBe(0);
  });

  it('stamps completion on entering 已完成 and clears it when reopened', () => {
    const { tasks, advance } = setup();
    const card = tasks.create({ title: 'x', owner: '小M', status: '进行中' });
    advance(DAY);
    const done = tasks.update(card.id, { status: '已完成' });
    expect(done.completedAt).toBe(done.updatedAt);
    advance(8 * DAY);
    tasks.list();
    expect(tasks.byId(card.id)?.archivedAt).not.toBeNull();
    const reopened = tasks.update(card.id, { status: '进行中' });
    expect(reopened.completedAt).toBeNull();
    expect(reopened.archivedAt).toBeNull();
    expect(tasks.list().map((t) => t.id)).toContain(card.id);
  });

  it('polling never redraws over typing in a card, even when someone else changed a card', () => {
    // Nothing changed: no redraw, editing or not.
    expect(shouldRedrawTasks({ force: false, changed: false, editing: false })).toBe(false);
    expect(shouldRedrawTasks({ force: false, changed: false, editing: true })).toBe(false);
    // Changed while editing: deferred, so the typing survives; the next poll after saving redraws.
    expect(shouldRedrawTasks({ force: false, changed: true, editing: true })).toBe(false);
    expect(shouldRedrawTasks({ force: false, changed: true, editing: false })).toBe(true);
    // Your own save / toggling archived forces a redraw.
    expect(shouldRedrawTasks({ force: true, changed: false, editing: true })).toBe(true);
  });
});
