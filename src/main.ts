import { type CorePlayer } from '@modplayjs/core';
import { TrackerAudio, type AudioReport, type Cue } from './audio';
import { openModule, formatCell, hex } from './module';
import { setIcon } from './icons';
import './style.css';

function el<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

const player = document.querySelector<HTMLElement>('.player')!;
const openButton = el<HTMLButtonElement>('open-file');
const fileInput = el<HTMLInputElement>('file-input');
const dropZone = el<HTMLButtonElement>('drop-zone');
const playButton = el<HTMLButtonElement>('play');
const previous = el<HTMLButtonElement>('previous');
const next = el<HTMLButtonElement>('next');
const stopButton = el<HTMLButtonElement>('stop');
const repeatButton = el<HTMLButtonElement>('repeat');
const volumeButton = el<HTMLButtonElement>('volume-toggle');
const volumeSlider = el<HTMLInputElement>('volume');
const seek = el<HTMLInputElement>('seek');
const orders = el('orders');
const orderScroll = el<HTMLButtonElement>('order-scroll');
const followButton = el<HTMLButtonElement>('follow');
const tracker = el('tracker');
const grid = el('pattern-grid');
const canvas = el<HTMLCanvasElement>('scope');
const context2D = canvas.getContext('2d');
const scopePoints = 82;
const scopePreview = new Float32Array(scopePoints);
const scopeInput = new Float32Array(2048);
const colors = ['#d4ee81', '#78d9c0', '#e3b57e', '#b9a2ec', '#e79eb3', '#93bce5', '#d2d495', '#a5beaa'];
const controls = document.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-module]');

for (const icon of document.querySelectorAll<HTMLElement>('[data-icon]')) setIcon(icon, icon.dataset.icon!);

let core: CorePlayer | undefined;
let source: Uint8Array | undefined;
let id = 0;
let inputVersion = 0;
let loadedAudioId = 0;
let order = 0;
let row = 0;
let viewedOrder = -1;
let shownRow = -1;
let playable: number[] = [];
let sequence = 0;
let duration = 0;
let time = 0;
let playing = false;
let starting = false;
let finished = false;
let repeat = false;
let follow = true;
let scrubbing = false;
let cue: Cue | undefined;
let muted: boolean[] = [];
let volume = 75;
let savedVolume = 75;
let orderButtons = new Map<number, HTMLButtonElement>();
let patternMutes: HTMLButtonElement[] = [];
let mixerMutes: HTMLButtonElement[] = [];
let meters: HTMLElement[][] = [];
const audio = new TrackerAudio(onAudioReport);

function formatTime(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
}

function rangeFill(control: HTMLInputElement) {
  control.style.setProperty('--progress', `${100 * Number(control.value) / (Number(control.max) || 1)}%`);
}

function showError(message = '') {
  const field = el('error');
  field.textContent = message;
  field.hidden = !message;
}

function updateTransport() {
  player.classList.toggle('is-playing', playing);
  el('status').textContent = playing ? 'PLAYING' : starting ? 'STARTING' : finished ? 'ENDED' : time > 0 ? 'PAUSED' : core ? 'MODULE READY' : 'NO MODULE';
  setIcon(playButton, playing ? 'pause' : 'play');
  playButton.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  playButton.title = playing ? 'Pause (Space)' : 'Play (Space)';
  playButton.disabled = !core || starting;
  const position = playable.indexOf(order);
  previous.disabled = position <= 0;
  next.disabled = position < 0 || position >= playable.length - 1;
  el('scope-mode').textContent = playing ? 'STEREO / LIVE' : 'STEREO';
}

function updateTime() {
  if (scrubbing) return;
  el('elapsed').textContent = formatTime(time);
  seek.value = String(Math.round(1000 * time / (duration || 1)));
  seek.setAttribute('aria-valuetext', `${formatTime(time)} of ${formatTime(duration)}`);
  rangeFill(seek);
}

function updateSequence(targetOrder: number) {
  if (!core?.module) return;
  const index = core.getSequence(targetOrder);
  const target = core.module.sequences[index];
  if (!target) return;
  sequence = index;
  duration = target.duration;
  el('duration').textContent = formatTime(duration);
  seek.disabled = !duration;
}

function setVolume(value: number) {
  volume = value;
  if (volume > 0) savedVolume = volume;
  volumeSlider.value = String(volume);
  volumeSlider.setAttribute('aria-valuetext', `${volume}%`);
  rangeFill(volumeSlider);
  audio.setVolume(volume / 100);
  const silent = volume === 0;
  setIcon(volumeButton, silent ? 'muted' : 'volume');
  volumeButton.setAttribute('aria-pressed', String(silent));
  volumeButton.setAttribute('aria-label', silent ? 'Unmute output' : 'Mute output');
  volumeButton.title = silent ? 'Unmute output' : 'Mute output';
}

function channelColor(channel: number) {
  return colors[channel % colors.length];
}

function channelLabel(channel: number) {
  return `CH ${String(channel + 1).padStart(2, '0')}`;
}

function channelDot() {
  const dot = document.createElement('i');
  dot.className = 'channel-dot';
  dot.setAttribute('aria-hidden', 'true');
  return dot;
}

function syncMute(channel: number) {
  const value = muted[channel];
  const action = value ? 'Unmute' : 'Mute';
  for (const button of [patternMutes[channel], mixerMutes[channel]]) {
    if (!button) continue;
    button.setAttribute('aria-pressed', String(value));
    button.setAttribute('aria-label', `${action} channel ${channel + 1}`);
    button.title = `${action} channel ${channel + 1}`;
  }
  mixerMutes[channel]?.parentElement?.classList.toggle('muted', value);
}

function toggleMute(channel: number) {
  muted[channel] = !muted[channel];
  syncMute(channel);
  audio.send({ type: 'mute', id, channel, muted: muted[channel] });
  if (muted[channel]) meters[channel].forEach(segment => segment.classList.remove('on'));
}

function renderMixer() {
  const holder = el('channels');
  holder.replaceChildren();
  mixerMutes = [];
  meters = [];
  muted.forEach((_, channel) => {
    const line = document.createElement('div');
    line.className = 'channel';
    line.style.setProperty('--channel', channelColor(channel));
    const name = document.createElement('span');
    name.className = 'channel-name';
    name.append(channelDot(), channelLabel(channel));
    const meter = document.createElement('div');
    meter.className = 'meter';
    meter.setAttribute('aria-hidden', 'true');
    const segments = Array.from({ length: 14 }, () => document.createElement('i'));
    meter.append(...segments);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'mute';
    button.textContent = 'M';
    button.onclick = () => toggleMute(channel);
    line.append(name, meter, button);
    holder.append(line);
    mixerMutes.push(button);
    meters.push(segments);
    syncMute(channel);
  });
}

function setMeters(levels: number[] = []) {
  meters.forEach((segments, channel) => {
    const level = muted[channel] ? 0 : (levels[channel] || 0) * segments.length;
    segments.forEach((segment, index) => segment.classList.toggle('on', index < level));
  });
}

function cellToken(className: string, value: string, blank: string) {
  const span = document.createElement('span');
  span.className = value ? className : `${className} empty`;
  span.textContent = value || blank;
  return span;
}

function renderPattern(targetOrder: number) {
  const module = core?.module;
  if (!module || !core || targetOrder === viewedOrder) return;
  const patternIndex = module.xxo[targetOrder];
  const pattern = module.patterns[patternIndex];
  if (!pattern) return;
  viewedOrder = targetOrder;
  shownRow = -1;
  const header = document.createElement('div');
  header.className = 'tracker-header';
  const label = document.createElement('span');
  label.className = 'row-heading';
  label.textContent = 'ROW';
  header.append(label);
  patternMutes = [];
  for (let channel = 0; channel < module.chn; channel++) {
    const button = document.createElement('button');
    button.type = 'button';
    button.style.setProperty('--channel', channelColor(channel));
    button.append(channelDot(), channelLabel(channel));
    button.onclick = () => toggleMute(channel);
    header.append(button);
    patternMutes.push(button);
    syncMute(channel);
  }
  const fragment = document.createDocumentFragment();
  fragment.append(header);
  const impulse = module.format === 'it';
  for (let index = 0; index < pattern.rows; index++) {
    const line = document.createElement('div');
    line.className = index % 4 === 0 ? 'tracker-row beat' : 'tracker-row';
    const rowIndex = document.createElement('button');
    rowIndex.type = 'button';
    rowIndex.className = 'row-index';
    rowIndex.textContent = hex(index);
    rowIndex.title = `Cue row ${hex(index)}`;
    rowIndex.tabIndex = -1;
    rowIndex.onclick = () => cueOrder(targetOrder, index);
    line.append(rowIndex);
    for (let channel = 0; channel < module.chn; channel++) {
      const event = core.readEventAt(patternIndex, channel, index);
      const data = formatCell(event, impulse);
      const cell = document.createElement('span');
      cell.className = 'tracker-cell';
      cell.style.setProperty('--channel', channelColor(channel));
      cell.append(cellToken('note', data.note, '···'), cellToken('instrument', data.instrument, '··'));
      if (impulse) cell.append(cellToken('volume', data.volume, '··'));
      cell.append(cellToken('effect', data.effect, '···'));
      line.append(cell);
    }
    fragment.append(line);
  }
  grid.style.setProperty('--channels', String(module.chn));
  grid.classList.toggle('impulse', impulse);
  grid.replaceChildren(fragment);
  tracker.scrollTop = 0;
  el('pattern-number').textContent = hex(patternIndex);
}

function updatePattern(force = false) {
  if (force || (follow && viewedOrder !== order)) renderPattern(order);
  const active = viewedOrder === order ? row : -1;
  el('row-number').textContent = active < 0 ? '—' : hex(active);
  if (active !== shownRow || force) {
    grid.children[shownRow + 1]?.classList.remove('active');
    shownRow = active;
    const line = active >= 0 ? grid.children[active + 1] as HTMLElement | undefined : undefined;
    line?.classList.add('active');
    if (line && (follow || force)) {
      const header = (grid.firstElementChild as HTMLElement).offsetHeight;
      const offset = line.getBoundingClientRect().top - tracker.getBoundingClientRect().top + tracker.scrollTop;
      const nextTop = offset - header - (tracker.clientHeight - header) * 0.38;
      tracker.scrollTop = Math.max(0, nextTop);
    }
  }
  const current = orders.querySelector('[aria-current="true"]');
  const selected = orderButtons.get(order);
  if (selected && current !== selected) {
    current?.removeAttribute('aria-current');
    selected.setAttribute('aria-current', 'true');
    if (force || follow) {
      const outer = orders.getBoundingClientRect();
      const inner = selected.getBoundingClientRect();
      if (inner.left < outer.left) orders.scrollLeft += inner.left - outer.left;
      if (inner.right > outer.right) orders.scrollLeft += inner.right - outer.right;
    }
  }
}

function updatePosition(force = false, bpm?: number, speed?: number) {
  if (!core?.module) return;
  el('bpm').textContent = String(bpm ?? core.ordInfo[order]?.bpm ?? core.module.bpm);
  el('speed').textContent = String(speed ?? core.ordInfo[order]?.speed ?? core.module.speed);
  previous.disabled = playable.indexOf(order) <= 0;
  next.disabled = playable.indexOf(order) >= playable.length - 1;
  updateTime();
  updatePattern(force);
}

function cueOrder(target: number, targetRow = 0) {
  if (!core?.module || !playable.includes(target)) return;
  updateSequence(target);
  order = target;
  row = targetRow;
  const timing = core.ordInfo[order];
  const bpm = timing?.bpm || core.module.bpm || 125;
  const speed = timing?.speed || core.module.speed || 6;
  const rowDuration = speed * core.module.time_factor * core.module.rrate / bpm;
  time = Math.min(duration, (timing?.time ?? 0) + Math.max(0, row - (timing?.start_row ?? 0)) * rowDuration);
  cue = { order, row };
  finished = false;
  audio.send({ type: 'seek', id, cue });
  updatePosition(true, bpm, speed);
  updateTransport();
}

function cueTime(value: number) {
  if (!core?.module) return;
  time = Math.min(Math.max(0, value), Math.max(0, duration - 1));
  order = core.module.sequences[sequence]?.entry_point ?? playable[0];
  for (const candidate of playable) {
    const start = core.ordInfo[candidate]?.time;
    if (core.getSequence(candidate) === sequence && start !== undefined && start <= time && start >= (core.ordInfo[order]?.time ?? 0)) order = candidate;
  }
  const timing = core.ordInfo[order];
  const bpm = timing?.bpm || core.module.bpm || 125;
  const speed = timing?.speed || core.module.speed || 6;
  const rowDuration = speed * core.module.time_factor * core.module.rrate / bpm;
  row = Math.min(core.module.patterns[core.module.xxo[order]].rows - 1,
    (timing?.start_row ?? 0) + Math.floor(Math.max(0, time - (timing?.time ?? 0)) / rowDuration));
  cue = { timeMs: time, anchor: order };
  finished = false;
  audio.send({ type: 'seek', id, cue });
  updatePosition(true, bpm, speed);
  updateTransport();
}

function onAudioReport(report: AudioReport) {
  if (report.id !== id) return;
  if (report.type === 'error') {
    playing = false;
    loadedAudioId = 0;
    showError(report.message);
    setMeters();
    updateTransport();
  } else if (report.type === 'ended' && playing) {
    playing = false;
    finished = true;
    time = duration;
    setMeters();
    updateTime();
    updateTransport();
  } else if (report.type === 'position' && playing) {
    if (report.order !== order) updateSequence(report.order);
    order = report.order;
    row = report.row;
    time = Math.min(duration || Infinity, report.timeMs);
    updatePosition(false, report.bpm, report.speed);
    setMeters(report.levels);
  }
}

function stopPlayback() {
  audio.send({ type: 'stop', id });
  playing = false;
  starting = false;
  finished = false;
  cue = undefined;
  order = playable[0] ?? 0;
  updateSequence(order);
  row = 0;
  time = 0;
  setMeters();
  updatePosition(true);
  updateTransport();
}

async function togglePlayback() {
  if (!core || !source || starting) return;
  if (playing) {
    playing = false;
    audio.send({ type: 'pause', id });
    setMeters();
    updateTransport();
    return;
  }
  if (finished) stopPlayback();
  const requestedId = id;
  starting = true;
  showError();
  updateTransport();
  try {
    await audio.ready();
    if (requestedId !== id || !starting) return;
    if (loadedAudioId !== id) {
      audio.send({ type: 'load', id, bytes: source, muted, repeat });
      loadedAudioId = id;
      if (cue) audio.send({ type: 'seek', id, cue });
    }
    playing = true;
    audio.send({ type: 'play', id });
  } catch (error) {
    if (requestedId === id) showError(error instanceof Error ? error.message : 'Audio could not start.');
  } finally {
    if (requestedId === id) {
      starting = false;
      updateTransport();
      if (playing) requestAnimationFrame(animateScope);
    }
  }
}

function drawScope(points: Float32Array, live: boolean) {
  if (!context2D) return;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const scale = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
  }
  context2D.setTransform(scale, 0, 0, scale, 0, 0);
  context2D.clearRect(0, 0, w, h);
  const center = Math.round(h / 2) + 0.5;
  context2D.fillStyle = '#4f6641';
  context2D.fillRect(0, center, w, 1);
  const gap = (w - 20) / points.length;
  const gradient = context2D.createLinearGradient(0, 0, 0, h);
  gradient.addColorStop(0, live ? '#d9fa83' : '#9ebc68');
  gradient.addColorStop(0.5, live ? '#a7cf60' : '#779c49');
  gradient.addColorStop(1, live ? '#d9fa83' : '#9ebc68');
  context2D.fillStyle = gradient;
  points.forEach((point, index) => {
    const height = Math.min(center - 4, Math.max(0.8, point * (center - 3)));
    context2D.fillRect(10 + index * gap, center - height, Math.max(1, gap - 1.35), 2 * height);
  });
}

let scopeLoop = false;
const livePoints = new Float32Array(scopePoints);
function animateScope() {
  if (scopeLoop) return;
  scopeLoop = true;
  const tick = () => {
    if (!playing || !audio.analyser) {
      scopeLoop = false;
      drawScope(scopePreview, false);
      return;
    }
    audio.analyser.getFloatTimeDomainData(scopeInput);
    for (let index = 0; index < scopePoints; index++) {
      let peak = 0;
      const start = Math.floor(index * scopeInput.length / scopePoints);
      const end = Math.floor((index + 1) * scopeInput.length / scopePoints);
      for (let point = start; point < end; point++) peak = Math.max(peak, Math.abs(scopeInput[point]));
      livePoints[index] = Math.max(peak ** 0.72, livePoints[index] * 0.7);
    }
    drawScope(livePoints, true);
    requestAnimationFrame(tick);
  };
  tick();
}

function buildPreview(moduleCore: CorePlayer) {
  const scratch = new Float32Array(1024);
  scopePreview.fill(0);
  moduleCore.startPlayer();
  for (let index = 0; index < scopePoints; index++) {
    if (moduleCore.playBuffer(scratch, scratch.length, 1) < 0) break;
    for (const sample of scratch) scopePreview[index] = Math.max(scopePreview[index], Math.abs(sample));
  }
  moduleCore.stopPlayer();
  const peak = Math.max(0.15, ...scopePreview);
  scopePreview.forEach((sample, index) => { scopePreview[index] = 0.93 * (sample / peak) ** 0.76; });
}

function sampleSize(bytes: number) {
  return bytes >= 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${bytes} B`;
}

function installModule(bytes: Uint8Array, name: string) {
  const moduleCore = openModule(bytes);
  const module = moduleCore.module!;
  buildPreview(moduleCore);
  audio.send({ type: 'pause', id });
  core?.destroy();
  core = moduleCore;
  source = bytes;
  id++;
  duration = module.sequences[0]?.duration ?? 0;
  sequence = 0;
  playable = module.xxo.flatMap((pattern, index) => module.patterns[pattern]?.rows ? [index] : []);
  order = playable[0];
  row = 0;
  time = 0;
  cue = undefined;
  viewedOrder = -1;
  finished = playing = starting = false;
  muted = Array.from({ length: module.chn }, (_, channel) => Boolean((module.channels[channel]?.flg ?? 0) & 4));
  patternMutes = [];
  el('module-title').textContent = module.title.trim() || name.replace(/\.[^.]*$/, '');
  el('file-name').textContent = name;
  el('format').textContent = module.format === 'it' ? 'Impulse Tracker' : 'ProTracker MOD';
  el('track-meta').hidden = false;
  el('duration').textContent = formatTime(duration);
  el('channel-count').textContent = `${module.chn} CH`;
  orderButtons = new Map(playable.map(target => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'order';
    button.textContent = hex(module.xxo[target]);
    button.title = `Order ${hex(target)} · Pattern ${hex(module.xxo[target])}`;
    button.setAttribute('aria-label', `Order ${hex(target)}, pattern ${hex(module.xxo[target])}`);
    button.onclick = () => cueOrder(target, core?.ordInfo[target]?.start_row ?? 0);
    return [target, button];
  }));
  orders.replaceChildren(...orderButtons.values());
  orders.scrollLeft = 0;
  const samples = module.samples.flatMap((_, index) => {
    const sample = moduleCore.getSample(index);
    if (!sample.length) return [];
    const line = document.createElement('div');
    line.className = 'sample-row';
    const label = sample.name.trim() || `Sample ${hex(index + 1)}`;
    const labelSpan = cellToken('sample-name', label, '');
    labelSpan.title = label;
    line.append(cellToken('sample-number', hex(index + 1), ''), labelSpan,
      cellToken('sample-size', sampleSize(sample.data.length * (sample.flags & 1 ? 2 : 1)), ''));
    return [line];
  });
  el('samples').replaceChildren(...samples);
  el('samples').scrollTop = 0;
  el('sample-count').textContent = String(samples.length).padStart(2, '0');
  renderMixer();
  for (const control of controls) control.disabled = false;
  updateSequence(order);
  updateTransport();
  updatePosition(true);
  drawScope(scopePreview, false);
  showError();
}

async function loadFile(file: File) {
  const version = ++inputVersion;
  showError();
  try {
    if (file.size > 64 * 1024 ** 2) throw new Error('Choose a module smaller than 64 MB.');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (version === inputVersion) installModule(bytes, file.name);
  } catch (error) {
    if (version === inputVersion) {
      showError(`${file.name} could not be opened. Choose a valid MOD or IT file.`);
      if (!core) updateTransport();
      console.warn('Module load failed', error);
    }
  }
}

openButton.onclick = dropZone.onclick = () => fileInput.click();
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void loadFile(file);
  fileInput.value = '';
});
playButton.onclick = () => { void togglePlayback(); };
stopButton.onclick = stopPlayback;
previous.onclick = () => {
  const target = playable[playable.indexOf(order) - 1];
  if (target !== undefined) cueOrder(target, core?.ordInfo[target]?.start_row ?? 0);
};
next.onclick = () => {
  const target = playable[playable.indexOf(order) + 1];
  if (target !== undefined) cueOrder(target, core?.ordInfo[target]?.start_row ?? 0);
};
repeatButton.onclick = () => {
  repeat = !repeat;
  repeatButton.setAttribute('aria-pressed', String(repeat));
  audio.send({ type: 'repeat', id, repeat });
};
followButton.onclick = () => {
  follow = !follow;
  followButton.setAttribute('aria-pressed', String(follow));
  if (follow) updatePattern(true);
};
orderScroll.onclick = () => {
  const atEnd = orders.scrollLeft + orders.clientWidth >= orders.scrollWidth - 2;
  orders.scrollTo({ left: atEnd ? 0 : orders.scrollLeft + orders.clientWidth * 0.82, behavior: 'smooth' });
};
volumeSlider.oninput = () => setVolume(Number(volumeSlider.value));
volumeButton.onclick = () => setVolume(volume > 0 ? 0 : savedVolume);
seek.oninput = () => {
  scrubbing = true;
  const selected = formatTime(duration * Number(seek.value) / 1000);
  el('elapsed').textContent = selected;
  seek.setAttribute('aria-valuetext', `${selected} of ${formatTime(duration)}`);
  rangeFill(seek);
};
seek.onchange = () => {
  scrubbing = false;
  cueTime(duration * Number(seek.value) / 1000);
};
seek.addEventListener('pointercancel', () => { scrubbing = false; updateTime(); });

let dragDepth = 0;
window.addEventListener('dragenter', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dragDepth++;
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', () => {
  if (dragDepth > 0 && --dragDepth === 0) document.body.classList.remove('dragging');
});
window.addEventListener('dragover', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('drop', event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const file = event.dataTransfer.files[0];
  if (file) void loadFile(file);
});
window.addEventListener('keydown', event => {
  if (event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  const target = event.target instanceof HTMLElement ? event.target : null;
  const interactive = target?.closest('button, input, textarea, select, [contenteditable]');
  if (event.code === 'Space' && !interactive && core) {
    event.preventDefault();
    void togglePlayback();
  }
  if (event.key.toLowerCase() === 'o' && !target?.closest('input, textarea, select, [contenteditable]')) {
    event.preventDefault();
    fileInput.click();
  }
});

new ResizeObserver(() => {
  if (!playing) drawScope(scopePreview, false);
}).observe(canvas);
setVolume(75);
