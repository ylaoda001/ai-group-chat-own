import { api } from './api.js';
import { el } from './lib.js';

/** The five fixed states, same words the server enforces. */
export const TASK_STATUSES = ['待拍板', '进行中', '等老大', '暂停', '已完成'];

let showArchived = false;
let lastKey = '';

function when(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function field(label, value) {
  const row = el('p', 'task-field');
  row.append(el('span', 'task-label', label), document.createTextNode(value || '—'));
  return row;
}

function card(task) {
  const li = el('li', `task-card${task.archivedAt ? ' archived' : ''}`);
  const head = el('div', 'task-head');
  head.append(el('strong', 'task-title', task.title), el('span', 'task-status', task.archivedAt ? '已归档' : task.status));
  li.append(head);
  li.append(field('负责人', task.owner));
  li.append(field('下一步', task.nextStep));
  li.append(field('等谁拍板', task.waitingFor));
  li.append(field('截止', task.dueAt ? when(task.dueAt) : ''));
  li.append(field('更新时间', when(task.updatedAt)));

  const controls = el('div', 'task-controls');
  const select = el('select', 'task-state');
  select.setAttribute('aria-label', `「${task.title}」的状态`);
  for (const state of TASK_STATUSES) {
    const option = el('option', '', state);
    option.value = state;
    option.selected = state === task.status;
    select.append(option);
  }
  select.onchange = () => update(task.id, { status: select.value });
  const next = el('input', 'task-next');
  next.placeholder = '下一步';
  next.value = task.nextStep;
  next.setAttribute('aria-label', `「${task.title}」的下一步`);
  const save = el('button', '', '更新');
  save.type = 'button';
  save.onclick = () => update(task.id, { nextStep: next.value });
  controls.append(select, next, save);
  li.append(controls);
  return li;
}

async function update(id, patch) {
  const error = document.getElementById('tasks-error');
  try {
    await api('POST', `/api/tasks/${id}`, patch);
    error.textContent = '';
    lastKey = '';
    await loadTasks(true);
  } catch (e) {
    error.textContent = e.message;
  }
}

/** Loads the one task panel. Skips the redraw when nothing changed, so typing in a card isn't wiped by polling. */
export async function loadTasks(force = false) {
  const screen = document.getElementById('tasks');
  if (!force && screen.hidden) return;
  const { tasks } = await api('GET', `/api/tasks${showArchived ? '?archived=1' : ''}`);
  const key = JSON.stringify(tasks) + showArchived;
  if (!force && key === lastKey) return;
  lastKey = key;
  const list = document.getElementById('task-list');
  list.replaceChildren(...tasks.map(card));
  document.getElementById('tasks-empty').hidden = tasks.length > 0;
  document.getElementById('toggle-archived').textContent = showArchived ? '只看没归档的' : '看已归档的';
}

export function wireTasks() {
  document.getElementById('toggle-archived').onclick = () => {
    showArchived = !showArchived;
    loadTasks(true).catch((e) => { document.getElementById('tasks-error').textContent = e.message; });
  };
  document.getElementById('add-task').onsubmit = async (event) => {
    event.preventDefault();
    const value = (id) => document.getElementById(id).value.trim();
    const error = document.getElementById('tasks-error');
    try {
      await api('POST', '/api/tasks', {
        title: value('task-title'), owner: value('task-owner'), nextStep: value('task-next'),
        waitingFor: value('task-waiting'), dueAt: value('task-due') || null, status: value('task-status'),
      });
      error.textContent = '';
      event.target.reset();
      await loadTasks(true);
    } catch (e) {
      error.textContent = e.message;
    }
  };
}
