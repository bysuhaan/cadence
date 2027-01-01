'use strict';

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const $ = (id) => document.getElementById(id);
const island = $('island');
const icons = {
  play: 'M8 5v14l12-7z', pause: 'M9 5v14m6-14v14', check: 'm4 12 5 5L20 6',
  clock: 'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  expand: 'm8 9 4-4 4 4m-8 6 4 4 4-4', collapse: 'm8 13 4-4 4 4',
  more: 'M5 12h.01m7-.01h.01m7-.01h.01', close: 'm6 6 12 12M18 6 6 18',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  web: 'M13 5h6v6m0-6-9 9m7-1v6H5V7h6', ghost: 'M5 20V10a7 7 0 1 1 14 0v10l-3-2-4 2-4-2zm4-9h.01m6 0h.01',
  pin: 'm9 9 1-5h4l1 5 3 3v2H6v-2zm3 5v7', position: 'M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5',
  device: 'M5 5h14v11H5zm-2 14h18', sync: 'M20 8a8 8 0 1 0 0 8m0-12v5h-5',
  settings: 'M5 7h14M5 17h14m-9-13v6m4 4v6', hide: 'M4 12h16', quit: 'M12 3v9M6 6a9 9 0 1 0 12 0',
};
function icon(element, name) {
  if (element.dataset.renderedIcon === name) return;
  element.dataset.renderedIcon = name;
  element.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + icons[name] + '"/></svg>';
}
for (const element of document.querySelectorAll('[data-icon]')) icon(element, element.dataset.icon);

const state = {
  stage: 'collapsed', paired: false, online: false, active: null, paused: null, next: null,
  tasks: [], room: null, busy: false, hidden: false, source: null, verdict: null,
  prefs: {}, api: 'http://localhost:4000', web: 'http://localhost:3000',
};
let stageQueue = Promise.resolve();
let hoverIntent, leaveIntent, quietTimer, errorTimer, tickTimer, roomTimer, completionTimer;
let priorStage = 'collapsed';
let roomPending = false;
let boardPending;
let retiredTask;
let retiredSession;
let lastShape;
let lastControlKey;
let lastAvatarKey;
let lastSelectedPage = 0;
let hoverSuppressedUntil = 0;
let clockOffset = 0;
let initialized = false;
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

function setText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}
function showError(error) {
  const element = $('error');
  if (!error) { element.hidden = true; return; }
  setText(element, String(error).replace(/^Error:\s*/, ''));
  element.hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { element.hidden = true; }, 4200);
}
function now() { return Date.now() + clockOffset; }
function elapsed(task) {
  if (!task) return 0;
  return Math.max(0, Number(task.actual_seconds ?? 0) +
    (task.started_at ? Math.floor((now() - Date.parse(task.started_at)) / 1000) : 0));
}
function timerText(seconds) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((part) => String(part).padStart(2, '0')).join(':');
}
function updateDigits(element, text, animated) {
  const previous = element.dataset.value;
  if (previous === text) return;
  element.dataset.value = text;
  if (!text) { element.replaceChildren(); return; }
  if (!previous || element.children.length !== text.length) {
    element.replaceChildren(...Array.from(text, (char) => {
      const digit = document.createElement('span');
      digit.className = char === ':' ? 'separator' : 'digit';
      digit.textContent = char;
      return digit;
    }));
    return;
  }
  for (let index = 0; index < text.length; index++) {
    if (text[index] === previous[index]) continue;
    const digit = element.children[index];
    if (!animated || reduceMotion.matches || text[index] === ':') {
      digit.textContent = text[index];
      continue;
    }
    const outgoing = document.createElement('span');
    outgoing.className = 'outgoing';
    outgoing.textContent = previous[index];
    const incoming = document.createElement('span');
    incoming.className = 'incoming';
    incoming.textContent = text[index];
    outgoing.addEventListener('animationend', () => outgoing.remove(), { once: true });
    digit.replaceChildren(outgoing, incoming);
  }
}
function currentTask() { return state.active ?? state.paused; }
function sessionType() {
  if (!state.paired) return 'unpaired';
  if (state.room && !state.room.started_at) return 'room';
  if (state.room?.started_at) return 'together';
  if (state.active) return 'active';
  if (state.paused) return 'paused';
  return state.online || !initialized ? 'idle' : 'offline';
}
function refreshClock(animated = true) {
  const task = currentTask();
  const seconds = elapsed(task);
  const expected = Math.max(1, Number(task?.expected_minutes ?? 1) * 60);
  island.style.setProperty('--progress', String(Math.min(1, seconds / expected)));
  if (state.hidden || state.stage === 'ghost' || state.stage === 'completed') return;
  if (['collapsed', 'hover'].includes(state.stage)) {
    const shared = state.room?.started_at ? Math.max(0, Math.floor((now() - Date.parse(state.room.started_at)) / 1000)) : null;
    updateDigits($('clock'), shared !== null ? timerText(shared) : task && !state.room ? timerText(seconds) : '', animated);
    $('glance').setAttribute('aria-label', shared !== null ? 'Shared time ' + timerText(shared) : state.room?.label ?? (task ? 'Open task, ' + timerText(seconds) : 'Expand Focus Island'));
  }
  if (state.stage === 'expanded') {
    const shared = !task && state.room?.started_at ? Math.max(0, Math.floor((now() - Date.parse(state.room.started_at)) / 1000)) : null;
    updateDigits($('detail-clock'), task ? timerText(seconds) : shared !== null ? timerText(shared) : '', animated);
    setText($('estimate'), task ? Math.floor(seconds / 60) + ' min of ' + task.expected_minutes + ' min' : '');
  }
}
function scheduleTick() {
  clearTimeout(tickTimer);
  if (state.hidden || state.stage === 'completed' || !state.active && !state.room?.started_at) return;
  tickTimer = setTimeout(() => { refreshClock(); scheduleTick(); }, 1000 - now() % 1000 + 6);
}
function action(label, symbol, handler, primary = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = primary ? 'action primary' : 'action';
  const visual = document.createElement('i');
  visual.dataset.icon = symbol;
  icon(visual, symbol);
  button.append(visual, document.createTextNode(label));
  button.addEventListener('click', handler);
  return button;
}
function render() {
  const task = currentTask();
  const session = sessionType();
  const status = state.busy ? 'Saving…' : state.room?.label ?? (state.active ? (state.verdict === 'distracting' ? 'Distracted' : 'Focusing') : state.paused ? 'Paused' : state.online ? 'Focus Island' : 'Offline');
  island.dataset.session = session;
  island.dataset.tone = state.verdict === 'distracting' ? 'distraction' : 'normal';
  island.style.setProperty('--ghost-opacity', String((state.prefs.ghost_opacity_pct || 12) / 100));
  setText($('start').querySelector('span'), !state.paired ? 'Connect' : state.online || !initialized ? 'Start task' : 'Reconnect');
  setText($('hover-title'), task?.title ?? state.room?.label ?? '');
  setText($('status'), status);
  setText($('task-title'), task?.title ?? (session === 'room' ? state.room.compact_label : state.next?.title ?? 'Start a task'));
  setText($('readiness'), state.room && !state.room.started_at ? state.room.compact_label : '');
  const avatarKey = state.room?.avatars?.join('/') ?? '';
  if (avatarKey !== lastAvatarKey) {
    lastAvatarKey = avatarKey;
    $('avatars').replaceChildren(...(state.room?.avatars ?? []).map((initials) => {
      const avatar = document.createElement('span');
      avatar.className = 'avatar';
      avatar.textContent = initials;
      return avatar;
    }));
  }
  setText($('focus'), task?.focus_score != null && task?.focus_status !== 'insufficient_data' && task?.focus_status !== 'unverified' ? task.focus_score + '% focus' : '');
  const toggle = $('hover-toggle');
  toggle.hidden = !task;
  toggle.disabled = state.busy;
  toggle.setAttribute('aria-label', state.active ? 'Pause' : 'Resume');
  icon(toggle.querySelector('i'), state.active ? 'pause' : 'play');
  $('hover-complete').hidden = !task;
  $('hover-complete').disabled = state.busy;
  const key = [state.stage,task?.id,state.active?.id, state.room?.id, state.room?.status, state.room?.is_host, state.room?.ready, state.room?.avatars?.length, state.room?.invite_status, state.paired, state.online, state.busy].join('/');
  if (key !== lastControlKey && state.stage === 'expanded') {
    lastControlKey = key;
    const buttons = [];
    if (task) {
      buttons.push(action(state.active ? 'Pause' : 'Resume',state.active ? 'pause' : 'play',toggleTask));
      buttons.push(action(task.require_proof ? 'Add proof' : 'Complete','check',completeCurrent,true));
    } else if (state.room) {
      const room = state.room;
      const waiting = room.status === 'waiting' || room.status === 'ready';
      if (waiting && room.is_host) {
        const start = action(room.ready === room.avatars.length ? 'Start together' : 'Start with ' + Math.max(2, room.ready),'play',()=>roomAction('start'),true);
        start.dataset.unavailable = String(room.ready < 2);
        buttons.push(start);
      } else if (waiting && room.invite_status === 'invited') {
        buttons.push(action('Accept','check',()=>roomAction('accept'),true));
      } else if (waiting && room.ready >= 2) {
        buttons.push(action('Suggest start','play',()=>roomAction('suggest'),true));
      } else if (room.started_at && room.invite_status === 'invited') {
        buttons.push(action('Join ongoing','play',()=>roomAction('join'),true));
      }
      buttons.push(action(waiting ? 'Waiting room' : 'Open session','web',openRoom,!buttons.length));
    } else {
      buttons.push(action(state.paired ? 'Start task' : 'Connect','play',startRecommended,true));
    }
    for (const button of buttons) button.disabled = state.busy || button.dataset.unavailable === "true";
    $('detail-actions').replaceChildren(...buttons);
  }
  refreshClock(false);
}
async function readEdge() {
  try {
    const win = window.__TAURI__.window.getCurrentWindow();
    const [position,size,monitor] = await Promise.all([win.outerPosition(),win.outerSize(),window.__TAURI__.window.currentMonitor()]);
    const work = monitor?.workArea ?? monitor;
    if (work) island.dataset.edge = position.x + size.width / 2 > work.position.x + work.size.width / 2 ? 'right' : 'left';
  } catch { /* Default docking remains on the right until native geometry is available. */ }
}
function setStage(next, native = true) {
  clearTimeout(hoverIntent);
  clearTimeout(leaveIntent);
  stageQueue = stageQueue.catch(() => {}).then(async () => {
    if (next !== state.stage && native) await invoke('set_island_mode', { mode: next });
    state.stage = next;
    island.dataset.stage = next;
    if (next === 'hover' || next === 'collapsed') void readEdge();
    render();
    scheduleTick();
    armInactivity();
  }).catch(showError);
  return stageQueue;
}
function armInactivity() {
  clearTimeout(quietTimer);
  if (state.hidden || document.hidden || state.busy) return;
  if (state.stage === 'expanded') {
    quietTimer = setTimeout(() => { if (!island.matches(':hover') && !island.contains(document.activeElement)) void setStage('collapsed'); }, (state.prefs.auto_collapse_delay_sec ?? 17) * 1000);
  } else if (state.stage === 'collapsed' && state.prefs.auto_ghost_enabled && (state.active || state.room)) {
    quietTimer = setTimeout(() => { if (!island.matches(':hover')) void setStage('ghost'); }, (state.prefs.auto_ghost_delay_sec ?? 4) * 1000);
  }
}
function beginHover() {
  clearTimeout(leaveIntent);
  clearTimeout(quietTimer);
  if (state.stage === 'collapsed' && performance.now() > hoverSuppressedUntil && currentTask()) {
    clearTimeout(hoverIntent);
    hoverIntent = setTimeout(() => { if (island.matches(':hover') && state.stage === 'collapsed' && !state.busy) void setStage('hover'); }, 185);
  }
}
island.addEventListener('pointerenter', beginHover);
island.addEventListener('pointermove', () => { if (state.stage === 'expanded') armInactivity(); });
island.addEventListener('pointerleave', () => {
  clearTimeout(hoverIntent);
  if (state.stage === 'hover') leaveIntent = setTimeout(() => { if (!island.matches(':hover') && !state.busy) void setStage('collapsed'); }, 200);
  armInactivity();
});

const drag = { point: null, starting: false };
island.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || event.target.closest('button,input,select') || ['ghost','menu'].includes(state.stage)) return;
  drag.point = [event.screenX,event.screenY];
});
window.addEventListener('pointermove', (event) => {
  if (!drag.point || drag.starting || event.buttons !== 1 || Math.hypot(event.screenX - drag.point[0],event.screenY - drag.point[1]) < 5) return;
  drag.point = null;
  drag.starting = true;
  clearTimeout(hoverIntent);
  invoke('start_dragging_window').catch(showError).finally(() => { drag.starting = false; });
});
window.addEventListener('pointerup', () => { drag.point = null; });
window.addEventListener('pointercancel', () => { drag.point = null; });

function openWeb(path = '') { return invoke('open_external_url', { url: state.web.replace(/\/$/, '') + path }).catch(showError); }
function openRoom() { if (state.room) return openWeb('/today?open=focus-together&room=' + encodeURIComponent(state.room.id)); }
async function roomAction(name) {
  if (!state.room || state.busy) return;
  state.busy = true;
  render();
  try {
    await invoke('control_focus_room',{roomId:state.room.id,action:name,readyCount:state.room.ready});
    await pollRoom();
  } catch (error) { showError(error); }
  finally { state.busy = false; if (boardPending) { applyBoard(boardPending); boardPending=null; } render(); }
}
async function pollRoom() {
  if (!state.paired || state.hidden || document.hidden || roomPending) return;
  roomPending = true;
  try { state.room = await invoke('read_focus_waiting_room'); }
  catch { state.room = null; }
  finally { roomPending = false; render(); scheduleTick(); }
}
function scheduleRoomPoll() {
  clearInterval(roomTimer);
  if (state.hidden || document.hidden || !state.paired) return;
  void pollRoom();
  roomTimer = setInterval(pollRoom, 3200);
}
function applyBoard(payload) {
  state.paired = Boolean(payload.paired);
  state.online = Boolean(payload.online);
  if (!state.paired) state.room = null;
  state.next = payload.next_task ?? null;
  const nextActive = payload.active_task;
  const candidate = nextActive && nextActive.id !== retiredTask && nextActive.session_id !== retiredSession ? nextActive : null;
  if (payload.server_time) clockOffset = Date.parse(payload.server_time) - Date.now();
  if (candidate) {
    if (state.active?.id !== candidate.id) state.verdict = null;
    state.active = candidate;
    state.paused = null;
  }
  else if (state.active) {
    const previous = state.active;
    const persisted = (payload.eligible_tasks ?? []).find((item) => item.id === previous.id && item.needs_continue);
    if (persisted) state.paused = { ...persisted, started_at: null, focus_score: previous.focus_score, focus_status: previous.focus_status };
    state.active = null;
  } else if (!state.paused) {
    state.paused = (payload.eligible_tasks ?? []).find((item) => item.needs_continue && item.id !== retiredTask) ?? null;
  }
  state.tasks = payload.eligible_tasks ?? [];
  if (payload.error_message && ['expanded','settings','pair'].includes(state.stage)) showError(payload.error_message);
  render();
  scheduleTick();
}
function hydrateCompanion(data) {
  const previous = state.paired;
  state.paired = Boolean(data.paired);
  state.hidden = Boolean(data.hidden);
  state.prefs = data.preferences ?? {};
  state.api = data.api_url || state.api;
  state.web = data.web_url || state.web;
  if (!state.paired) { state.active = state.paused = state.room = null; state.tasks = []; }
  render();
  if (state.paired !== previous || state.hidden) scheduleRoomPoll();
  scheduleTick();
}

function celebrate(task, result) {
  const proof = result.task?.status === 'pending_signoff';
  island.dataset.result = proof ? 'review' : 'done';
  setText($('celebration-title'), proof ? 'Submitted for review' : result.allDailyCompleted ? 'All done for today' : 'Nicely done');
  const duration = Number(result.task?.actualSeconds ?? elapsed(task));
  setText($('celebration-duration'), duration > 0 ? timerText(duration) + ' on this task' : '');
  const particles = Array.from({length:10}, (_, index) => {
    const mote = document.createElement('span');
    mote.className = 'particle';
    const angle = index / 10 * Math.PI * 2;
    mote.style.setProperty('--dx', Math.round(Math.cos(angle) * (38 + index % 3 * 7)) + 'px');
    mote.style.setProperty('--dy', Math.round(Math.sin(angle) * 40) + 'px');
    mote.style.setProperty('--particle', ['#a4e8c6','#e7c99f','#f6f2e8'][index % 3]);
    return mote;
  });
  $('particles').replaceChildren(...particles);
  return setStage('completed').then(() => new Promise((resolve) => {
    clearTimeout(completionTimer);
    completionTimer = setTimeout(resolve, reduceMotion.matches ? 230 : 1380);
  })).then(() => setStage('collapsed'));
}

async function runTaskAction(taskId, actionName) {
  if (state.busy || !taskId) return;
  const task = currentTask()?.id === taskId ? currentTask() : state.tasks.find((item) => item.id === taskId);
  if (actionName === 'complete' && task?.require_proof) return openWeb('/today?task=' + encodeURIComponent(taskId));
  state.busy = true;
  showError(null);
  render();
  try {
    const result = await invoke('control_active_task', { taskId, action: actionName });
    if (actionName === 'complete') {
      retiredTask = taskId;
      state.active = state.paused = null;
      await celebrate(task, result);
    } else if (actionName === 'pause' && task) {
      retiredSession = task.session_id;
      state.paused = { ...task, actual_seconds: result.task?.actualSeconds ?? elapsed(task), started_at: null };
      state.active = null;
    } else {
      retiredTask = retiredSession = null;
      state.paused = null;
      if (result.session?.id) {
        state.active = { ...task, id: taskId, session_id: result.session.id,
          title: result.task?.title ?? task?.title ?? 'Current task', started_at: result.session.startedAt,
          actual_seconds: result.task?.actualSeconds ?? task?.actual_seconds,
          expected_minutes: result.task?.expectedMinutes ?? task?.expected_minutes };
      }
      if (state.stage === 'tasks') await setStage('collapsed');
    }
    void invoke('trigger_sync_now');
  } catch (error) { showError(error); }
  finally {
    state.busy = false;
    if (boardPending) { applyBoard(boardPending); boardPending = null; }
    render();
    scheduleTick();
    armInactivity();
  }
}
function toggleTask() {
  const task = currentTask();
  if (!task) return startRecommended();
  return runTaskAction(task.id, state.active ? 'pause' : 'continue');
}
function completeCurrent() {
  const task = currentTask();
  if (task) return runTaskAction(task.id, 'complete');
}
function startRecommended() {
  if (!state.paired) return openSheet('pair');
  if (!state.online) return invoke('trigger_sync_now').catch(showError);
  const task = state.tasks.find((item) => item.id === state.next?.id) ?? state.next;
  if (!task) return openSheet('tasks');
  return runTaskAction(task.id, task.needs_continue ? 'continue' : 'start');
}

const menu = [
  ['Choose another task','list','',()=>openSheet('tasks')],['Open Cadence','web','',()=>openWeb()],null,
  ['Ghost mode','ghost','Ctrl Alt G',()=>setStage('ghost')],['Always on top','pin','',async()=>savePrefs({alwaysOnTop:!state.prefs.always_on_top})],
  ['Position preferences','position','',()=>openSheet('settings')],null,
  ['Device connection','device','',()=>openSheet('pair')],['Sync now','sync','',()=>invoke('trigger_sync_now')],
  ['Settings','settings','',()=>openSheet('settings')],null,
  ['Hide','hide','Ctrl Alt H',()=>invoke('set_presentation_mode',{hidden:true})],['Quit','quit','',()=>invoke('quit_island')],
];
async function openMenu() {
  if (state.busy || state.stage === 'ghost' || state.stage === 'menu') return;
  priorStage = state.stage === 'hover' ? 'collapsed' : state.stage;
  const rows = menu.map((entry) => {
    if (!entry) return document.createElement('hr');
    const [label,symbol,key,handler] = entry;
    const button = action(label,symbol,async () => {
      hoverSuppressedUntil = performance.now() + 420;
      try { await setStage(priorStage); await handler(); } catch (error) { showError(error); }
    });
    button.className = 'menu-item';
    if (key) { const shortcut = document.createElement('kbd'); shortcut.textContent = key; button.append(shortcut); }
    if (symbol === 'pin') button.setAttribute('aria-pressed',String(Boolean(state.prefs.always_on_top)));
    return button;
  });
  $('menu').replaceChildren(...rows);
  await setStage('menu');
  $('menu').querySelector('button')?.focus({preventScroll:true});
}
async function savePrefs(preferences) {
  hydrateCompanion(await invoke('save_preferences',preferences));
}
function field(label, value, type = 'text') {
  const container = document.createElement('label');
  container.className = 'field';
  container.append(document.createTextNode(label));
  const input = document.createElement('input');
  input.value = value;
  input.type = type;
  container.append(input);
  return {container,input};
}
function pref(label, checked, change) {
  const row = document.createElement('label');
  row.className = 'pref';
  row.textContent = label;
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.checked = checked;
  input.addEventListener('change', () => change(input.checked).catch(showError));
  row.append(input);
  return row;
}
function meta(value) {
  const label = document.createElement('p');
  label.className = 'meta';
  label.textContent = value;
  return label;
}
async function openSheet(stage) {
  if (!state.paired && stage === 'tasks') stage = 'pair';
  const body = $('sheet-content');
  body.replaceChildren();
  if (stage === 'pair') {
    setText($('sheet-title'), state.paired ? 'Connected device' : 'Connect Focus Island');
    if (state.paired) {
      body.append(meta('Paired with ' + state.web), action('Open device settings','web',()=>openWeb('/settings'),true),
        action('Disconnect','close',async (event) => {
          event.currentTarget.disabled = true;
          try { hydrateCompanion(await invoke('unpair_device')); await openSheet('pair'); }
          catch (error) { showError(error); event.currentTarget.disabled = false; }
        }));
    } else {
      const server = field('Cadence server',state.api,'url');
      const code = field('Pairing code','');
      code.input.maxLength = 16;
      const notice = document.createElement('label');
      const consent = document.createElement('input');
      notice.className = 'meta';
      consent.type = 'checkbox';
      consent.style.width = 'auto';
      notice.append(consent, ' I agree to share the foreground app, idle time and a cursor activity score with this workspace during tasks. Queued samples may sync later.');
      const submit = action('Pair device','device',async () => {
        if (!consent.checked) { showError('Review the activity sharing notice first.'); return; }
        submit.disabled = true;
        try {
          hydrateCompanion(await invoke('pair_device',{apiUrl:server.input.value.trim(),code:code.input.value.trim()}));
          await setStage('collapsed');
        } catch (error) { showError(error); submit.disabled=false; }
      },true);
      body.append(server.container,code.container,notice,submit,action('Get a pairing code','web',()=>openWeb('/settings')));
    }
  } else if (stage === 'settings') {
    setText($('sheet-title'),'Island preferences');
    const delay = field('Seconds before Ghost',String(state.prefs.auto_ghost_delay_sec ?? 4),'number');
    delay.input.min = '2'; delay.input.max = '30';
    delay.input.addEventListener('change',()=>savePrefs({autoGhostDelaySec:Number(delay.input.value)}).catch(showError));
    const collapseDelay = field('Seconds before collapsing',String(state.prefs.auto_collapse_delay_sec ?? 17),'number');
    collapseDelay.input.min='5'; collapseDelay.input.max='120';
    collapseDelay.input.addEventListener('change',()=>savePrefs({autoCollapseDelaySec:Number(collapseDelay.input.value)}).catch(showError));
    body.append(pref('Auto Ghost',Boolean(state.prefs.auto_ghost_enabled),(value)=>savePrefs({autoGhostEnabled:value})),
      pref('Always on top',Boolean(state.prefs.always_on_top),(value)=>savePrefs({alwaysOnTop:value})),
      pref('Magnetic edge snapping',Boolean(state.prefs.magnetic_snap),(value)=>savePrefs({magneticSnap:value})),
      delay.container,collapseDelay.container,meta('Restore interaction · Ctrl + Alt + Space'),
      action('Reset position','position',()=>invoke('reset_window_position')));
  } else {
    setText($('sheet-title'),'Choose a task');
    const options = state.tasks.filter((task)=>task.id !== state.active?.id);
    const pages = Math.max(1,Math.ceil(options.length / 4));
    lastSelectedPage = Math.min(lastSelectedPage,pages - 1);
    if (!options.length) body.append(meta('No eligible tasks in Cadence.'));
    for (const task of options.slice(lastSelectedPage*4,lastSelectedPage*4+4)) {
      const button = action(task.title,'play',()=> {
        if(state.active) { showError('Pause the current task before switching.'); return; }
        void runTaskAction(task.id,task.needs_continue?'continue':'start');
      });
      button.style.justifyContent='start';
      button.style.overflow='hidden';
      button.style.whiteSpace='nowrap';
      button.style.paddingInline='9px';
      body.append(button);
    }
    if (pages > 1) body.append(action('Next page · ' + (lastSelectedPage+1) + '/' + pages,'list',()=>{lastSelectedPage=(lastSelectedPage+1)%pages;void openSheet('tasks');}));
    else body.append(action('Open My Tasks','web',()=>openWeb('/tasks')));
  }
  await setStage(stage);
}

$('start').addEventListener('click', startRecommended);
$('glance').addEventListener('click',()=>void setStage('expanded'));
$('hover-toggle').addEventListener('click',toggleTask);
$('hover-complete').addEventListener('click',completeCurrent);
$('hover-expand').addEventListener('click',()=>void setStage('expanded'));
$('overflow').addEventListener('click',()=>void openMenu());
$('collapse').addEventListener('click',()=>{hoverSuppressedUntil=performance.now()+450;void setStage('collapsed');});
$('sheet-close').addEventListener('click',()=>void setStage('collapsed'));
island.addEventListener('contextmenu',(event)=>{event.preventDefault();void openMenu();});
window.addEventListener('keydown',(event)=>{
  if(event.key==='Escape' && state.stage!=='collapsed') {
    event.preventDefault();
    void setStage(state.stage==='menu'?priorStage:'collapsed');
  }
  if (state.stage==='menu' && ['ArrowDown','ArrowUp'].includes(event.key)){
    event.preventDefault();
    const options=[...$('menu').querySelectorAll('button')];
    const index=options.indexOf(document.activeElement);
    options[(options.length+index+(event.key==='ArrowDown'?1:-1))%options.length]?.focus({preventScroll:true});
  }
});
window.addEventListener('blur',()=>{if(state.stage==='menu')void setStage(priorStage);});
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden) { void invoke('trigger_sync_now'); refreshClock(false); }
  scheduleRoomPoll();
  scheduleTick();
});

async function boot() {
  island.dataset.edge = 'right';
  await Promise.all([
    listen('companion-state',({payload})=>hydrateCompanion(payload)),
    listen('board-sync',({payload})=>{if(state.busy)boardPending=payload;else applyBoard(payload);}),
    listen('native-activity',({payload})=>{state.source=payload;}),
    listen('telemetry-ack',({payload})=>{
      if(!state.active || state.busy) return;
      state.active.focus_score=payload.focusScore;
      state.active.focus_status=payload.focusStatus;
      state.verdict=payload.liveVerdict ?? state.verdict;
      render();
    }),
    listen('ghost-mode-changed',({payload})=>{
      if(payload.enabled && state.stage!=='ghost')void setStage('ghost',false);
      else if(!payload.enabled && state.stage==='ghost')void setStage('collapsed',false);
    }),
    listen('island-toggle-expand',()=>void setStage(state.stage==='expanded'?'collapsed':'expanded')),
    listen('island-open-settings',()=>void openSheet('settings')),
    listen('island-toggle-task',()=>void toggleTask()),
    listen('island-restore',()=>{state.hidden=false;void setStage('collapsed');scheduleRoomPoll();}),
  ]);
  hydrateCompanion(await invoke('get_companion_state'));
  initialized = true;
  render();
  await readEdge();
  armInactivity();
}
boot().catch(showError);

