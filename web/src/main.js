import { init } from 'klinecharts';
import { initDrawingTools } from './drawing.js';
import { initClusters } from './clusters.js';
import { initIndicators } from './indicators.js';
import './style.css';

const TF = [
  [1, '1'], [5, '5'], [15, '15'], [30, '30'],
  [60, '1H'], [240, '4h'], [1440, '1D'],
];
const STEP_MS = 60_000;
const XV_PAGE_SIZE = 500;
const typeSelect = document.querySelector('#chart-type');
const serviceSelect = document.querySelector('#service');
const pairSelect = document.querySelector('#pair');
const tfSelect = document.querySelector('#timeframe');
const rangeSelect = document.querySelector('#range');
const status = document.querySelector('#status');
const settingsButton = document.querySelector('#chart-settings-button');
const settingsDialog = document.querySelector('#chart-settings');
const settingsForm = document.querySelector('#chart-settings-form');
const volumeCheckbox = document.querySelector('#setting-volume');
const deltaCheckbox = document.querySelector('#setting-delta');
const pending = new Map();
let nextId = 1;
let subscription = null;
let generation = 0;
let hasBars = false;
let allPairs = [];
let chartMode = localStorage.getItem('traken.chart.mode') === 'xv' ? 'xv' : 'dhm';

for (const [value, label] of TF) tfSelect.add(new Option(label, String(value)));
tfSelect.value = localStorage.getItem('traken.tf') || '60';
typeSelect.value = chartMode;

function setStatus(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

function nativeCall(type, params = {}) {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    if (!window.webkit?.messageHandlers?.native) {
      pending.delete(id);
      reject(new Error('Откройте интерфейс через TrakenChart.app'));
      return;
    }
    window.webkit.messageHandlers.native.postMessage({ id, type, params });
  });
}

window.nativeReply = ({ id, data, error }) => {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  if (error) request.reject(new Error(error));
  else request.resolve(data);
};

window.nativeBar = (raw) => {
  if (!subscription || subscription.mode !== 'dhm' ||
      Number(raw.pairId) !== subscription.pairId || Number(raw.tf) !== subscription.tf) return;
  const bar = normalizeBar(raw);
  if (bar) subscription.callback(bar);
};

window.nativeClusters = ({ pairId, items }) => clusters.live(Number(pairId), items);
window.nativeXvClusters = ({ pairId, r, items }) => clusters.live(Number(pairId), items, 'xv', String(r));
window.nativeXvBars = ({ pairId, r, items }) => {
  if (!subscription || subscription.mode !== 'xv' ||
      Number(pairId) !== subscription.pairId || String(r) !== subscription.r) return;
  for (const raw of items ?? []) {
    const bar = normalizeBar(raw);
    if (bar) subscription.callback(bar);
  }
  clusters.redraw();
};

window.nativeConnection = ({ connected, error }) => {
  if (error) setStatus(error, true);
  else if (hasBars) setStatus(connected ? '' : 'Переподключение…');
};

function normalizeBar(raw) {
  const bar = {
    timestamp: Number(raw.ts ?? raw.timestamp),
    open: Number(raw.open), high: Number(raw.high),
    low: Number(raw.low), close: Number(raw.close),
    volume: Number(raw.volume ?? 0),
  };
  return Object.values(bar).every(Number.isFinite) ? bar : null;
}

const chart = init('chart', { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone });
if (!chart) throw new Error('Не удалось создать график');
// KLineCharts 10.1 defaults to 50 px, while the site's 10.0-alpha allows 200 px.
chart.setLayoutOptions({ barSpaceLimit: { min: 1, max: 200 } });
chart.setStyles('light');
chart.setStyles({ separator: { size: 4, color: '#aeb7c2', fill: true, activeBackgroundColor: '#c4cdd5' } });
const drawings = initDrawingTools(chart, nativeCall, (message) => setStatus(message, true));
const indicators = initIndicators(chart, (kind) => {
  const settings = chartSettings();
  if (kind === 'volume') settings.showVolume = false;
  if (kind === 'delta') settings.showDelta = false;
  localStorage.setItem(`traken.chart.settings.${chartMode}`, JSON.stringify(settings));
  volumeCheckbox.checked = settings.showVolume;
  deltaCheckbox.checked = settings.showDelta;
  indicators.setOptions(settings, chartMode);
});
const clusters = initClusters(chart, nativeCall, (message) => setStatus(message, true),
  (items, mode) => indicators.clustersChanged(items, mode));

function chartSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(`traken.chart.settings.${chartMode}`) ?? '{}');
    return { showVolume: saved.showVolume ?? chartMode === 'dhm', showDelta: saved.showDelta ?? false };
  } catch {
    return { showVolume: chartMode === 'dhm', showDelta: false };
  }
}

settingsButton.addEventListener('click', () => {
  const settings = chartSettings();
  volumeCheckbox.checked = settings.showVolume;
  deltaCheckbox.checked = settings.showDelta;
  settingsDialog.showModal();
});
settingsDialog.addEventListener('click', (event) => {
  if (event.target === settingsDialog) settingsDialog.close();
});
settingsForm.addEventListener('submit', () => {
  const settings = { showVolume: volumeCheckbox.checked, showDelta: deltaCheckbox.checked };
  localStorage.setItem(`traken.chart.settings.${chartMode}`, JSON.stringify(settings));
  indicators.setOptions(settings, chartMode);
});

async function getXvBars({ type, timestamp, callback }) {
  const currentGeneration = generation;
  const pairId = Number(pairSelect.value);
  const r = rangeSelect.value;
  const loaded = chart.getDataList();
  const params = { pairId, r };
  if (type === 'init') {
    params.limit = XV_PAGE_SIZE;
  } else if (type === 'forward') {
    const first = Number(loaded[0]?.timestamp ?? timestamp);
    if (!Number.isFinite(first)) { callback([], false); return; }
    params.endTs = first;
    params.limit = XV_PAGE_SIZE;
  } else if (type === 'backward' || type === 'update') {
    const last = Number(loaded[loaded.length - 1]?.timestamp ?? timestamp);
    if (!Number.isFinite(last)) { callback([], false); return; }
    params.startTs = last + 1;
    params.endTs = Date.now() + 1;
  } else {
    callback([], false);
    return;
  }

  try {
    const raw = await nativeCall('xvBars', params);
    if (currentGeneration !== generation) return;
    const bars = (Array.isArray(raw) ? raw : []).map((item) => {
      const bar = normalizeBar(item);
      return bar ? { ...bar, forming: Boolean(item.forming) } : null;
    }).filter(Boolean);
    const lastLoaded = Number(loaded[loaded.length - 1]?.timestamp);
    const accepted = type === 'backward' || type === 'update'
      ? bars.filter((bar) => bar.timestamp > lastLoaded)
      : bars;
    const hasOlder = accepted.filter((bar) => !bar.forming).length >= XV_PAGE_SIZE;
    callback(accepted, type === 'init' || type === 'forward'
      ? { forward: hasOlder, backward: false }
      : { forward: true, backward: false });
    indicators.barsChanged();
    if (accepted.length) {
      clusters.loadRange(pairId, 0, accepted[0].timestamp,
        accepted[accepted.length - 1].timestamp + 1, 'xv', r);
    }
    clusters.redraw();
    if (type === 'init') {
      hasBars = accepted.length > 0;
      setTimeout(() => drawings.restore(pairId), 0);
    }
    setStatus(accepted.length ? '' : 'Нет данных XV');
  } catch (error) {
    if (currentGeneration !== generation) return;
    callback([], false);
    setStatus(`Ошибка загрузки XV: ${error.message}`, true);
  }
}

function currentChartIdentity() {
  const pairId = Number(pairSelect.value);
  const r = rangeSelect.value;
  return {
    ticker: chartMode === 'xv' ? `xv:${pairId}:${r}` : String(pairId),
    span: chartMode === 'xv' ? 1 : Number(tfSelect.value),
  };
}

chart.setDataLoader({
  async getBars({ type, timestamp, symbol, period, callback }) {
    const identity = currentChartIdentity();
    // setSymbol and setPeriod each start an init in KLineCharts 10.1. Ignore
    // the intermediate symbol/old-period request; the period change starts
    // the one request that matches the selected chart.
    if (String(symbol?.ticker) !== identity.ticker ||
        Number(period?.span) !== identity.span || period?.type !== 'minute') return;
    if (chartMode === 'xv') {
      await getXvBars({ type, timestamp, callback });
      return;
    }
    const currentGeneration = generation;
    const pairId = Number(pairSelect.value);
    const tf = Number(tfSelect.value);
    const now = Date.now();
    const pageSize = type === 'init' ? 600 : 300;
    const span = pageSize * tf * STEP_MS;
    const boundary = Number(timestamp);
    let startTs;
    let endTs;
    if (type === 'init') {
      endTs = now;
      startTs = now - span;
    } else if (type === 'forward' && Number.isFinite(boundary)) {
      endTs = boundary;
      startTs = boundary - span;
    } else if ((type === 'backward' || type === 'update') && Number.isFinite(boundary)) {
      startTs = boundary;
      endTs = Math.min(now, boundary + span);
    } else {
      callback([], false);
      return;
    }
    try {
      const raw = await nativeCall('bars', { pairId, tf, startTs, endTs });
      if (currentGeneration !== generation) return;
      const bars = [...new Map((Array.isArray(raw) ? raw : []).map(normalizeBar).filter(Boolean)
        .map((bar) => [bar.timestamp, bar])).values()].sort((a, b) => a.timestamp - b.timestamp)
        .filter((bar) => type === 'forward' ? bar.timestamp < boundary
          : (type === 'backward' || type === 'update') ? bar.timestamp > boundary : true);
      const more = type === 'forward' ? { forward: bars.length > 0, backward: true }
        : type === 'init' ? { forward: bars.length > 0, backward: false }
          : { forward: true, backward: bars.length > 0 && endTs < now };
      callback(bars, more);
      indicators.barsChanged();
      clusters.loadRange(pairId, tf, startTs, endTs);
      clusters.redraw();
      if (type === 'init') hasBars = bars.length > 0;
      setStatus(bars.length ? '' : 'Нет данных');
      if (type === 'init') setTimeout(() => drawings.restore(pairId), 0);
    } catch (error) {
      if (currentGeneration !== generation) return;
      callback([], false);
      setStatus(`Ошибка загрузки: ${error.message}`, true);
    }
  },
  subscribeBar({ callback }) {
    const pairId = Number(pairSelect.value);
    if (chartMode === 'xv') {
      subscription = { mode: 'xv', pairId, r: rangeSelect.value, callback };
      nativeCall('subscribe', { mode: 'xv', pairId, r: subscription.r })
        .catch((error) => setStatus(error.message, true));
    } else {
      subscription = { mode: 'dhm', pairId, tf: Number(tfSelect.value), callback };
      nativeCall('subscribe', { pairId, tf: subscription.tf })
        .catch((error) => setStatus(error.message, true));
    }
  },
  unsubscribeBar() {
    subscription = null;
    nativeCall('unsubscribe').catch(() => {});
  },
});

function selectChart() {
  const pairId = Number(pairSelect.value);
  const tf = Number(tfSelect.value);
  const r = rangeSelect.value;
  if (!pairId || (chartMode === 'dhm' && !TF.some(([value]) => value === tf)) ||
      (chartMode === 'xv' && !r)) return;
  generation += 1;
  hasBars = false;
  drawings.clear(pairId);
  indicators.clearClusters();
  clusters.clear(pairId, tf, chartMode, r);
  indicators.setOptions(chartSettings(), chartMode);
  localStorage.setItem(`traken.chart.pairId.${chartMode}`, String(pairId));
  if (chartMode === 'xv') localStorage.setItem(`traken.xv.r.${pairId}`, r);
  else localStorage.setItem('traken.tf', String(tf));
  setStatus('Загрузка…');
  const identity = currentChartIdentity();
  const symbolChanged = String(chart.getSymbol()?.ticker) !== identity.ticker;
  const currentPeriod = chart.getPeriod();
  const periodChanged = Number(currentPeriod?.span) !== identity.span || currentPeriod?.type !== 'minute';
  if (symbolChanged) chart.setSymbol({ ticker: identity.ticker, pricePrecision: 5 });
  if (periodChanged || !symbolChanged) chart.setPeriod({ span: identity.span, type: 'minute' });
}

function xvRanges(pair) {
  return typeof pair?.xvR === 'string'
    ? pair.xvR.split(',').map((value) => value.trim()).filter(Boolean)
    : [];
}

function availablePairs() {
  return chartMode === 'xv' ? allPairs.filter((pair) => xvRanges(pair).length) : allPairs;
}

function showRanges() {
  const pair = allPairs.find((item) => String(item.id) === pairSelect.value);
  const ranges = xvRanges(pair);
  rangeSelect.replaceChildren(...ranges.map((value) => new Option(`R: ${value}`, value)));
  const saved = localStorage.getItem(`traken.xv.r.${pair?.id}`);
  rangeSelect.value = ranges.includes(saved) ? saved : ranges[0] ?? '';
}

function showPairsForService(preferredPairId) {
  const servicePairs = availablePairs().filter((pair) => String(pair.tradingServiceId ?? '') === serviceSelect.value);
  pairSelect.replaceChildren();
  for (const pair of servicePairs) pairSelect.add(new Option(pair.name, String(pair.id)));
  const preferred = servicePairs.find((pair) => String(pair.id) === String(preferredPairId));
  pairSelect.value = String(preferred?.id ?? servicePairs.find((pair) => pair.isDhm)?.id ?? servicePairs[0]?.id ?? '');
  showRanges();
}

function showChartMenus(previousPair = null) {
  const pool = availablePairs();
  const savedId = localStorage.getItem(`traken.chart.pairId.${chartMode}`)
    ?? (chartMode === 'dhm' ? localStorage.getItem('traken.chart.pairId') : null);
  const sameMarket = (pair) => previousPair && pair.name === previousPair.name &&
    pair.tradingServiceId === previousPair.tradingServiceId;
  const initialPair = pool.find((pair) => String(pair.id) === savedId)
    ?? pool.find((pair) => sameMarket(pair) && (chartMode === 'xv' || pair.isDhm))
    ?? pool.find((pair) => sameMarket(pair))
    ?? pool.find((pair) => pair.name === previousPair?.name)
    ?? pool.find((pair) => chartMode === 'dhm' && pair.id === 49)
    ?? pool.find((pair) => pair.isDhm)
    ?? pool[0];

  const services = new Map();
  for (const pair of pool) {
    const id = String(pair.tradingServiceId ?? '');
    if (!services.has(id)) services.set(id, pair.tradingService?.name || (id ? `#${id}` : 'Другие'));
  }
  serviceSelect.replaceChildren();
  for (const [id, name] of [...services].sort((a, b) => a[1].localeCompare(b[1]))) {
    serviceSelect.add(new Option(name, id));
  }
  serviceSelect.value = String(initialPair?.tradingServiceId ?? '');
  showPairsForService(initialPair?.id);
  tfSelect.hidden = chartMode === 'xv';
  rangeSelect.hidden = chartMode !== 'xv';
}

typeSelect.addEventListener('change', () => {
  const previousPair = allPairs.find((item) => String(item.id) === pairSelect.value);
  chartMode = typeSelect.value;
  localStorage.setItem('traken.chart.mode', chartMode);
  showChartMenus(previousPair);
  selectChart();
});
pairSelect.addEventListener('change', () => { showRanges(); selectChart(); });
tfSelect.addEventListener('change', selectChart);
rangeSelect.addEventListener('change', selectChart);
serviceSelect.addEventListener('change', () => {
  showPairsForService();
  selectChart();
});

async function loadPairs() {
  try {
    const response = await nativeCall('pairs');
    const pairs = Array.isArray(response) ? response : response?.items;
    if (!Array.isArray(pairs) || pairs.length === 0) throw new Error('Список пар пуст');
    allPairs = pairs;
    showChartMenus();
    selectChart();
  } catch (error) {
    setStatus(`Ошибка списка пар: ${error.message}`, true);
    serviceSelect.replaceChildren(new Option('Нет данных', ''));
    pairSelect.replaceChildren(new Option('Нет данных', ''));
  }
}

loadPairs();
