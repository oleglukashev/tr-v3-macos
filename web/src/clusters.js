import { registerOverlay } from 'klinecharts';
import { clusterKline } from './cluster-overlay.js';

const CLUSTER_TF = 5;
const MIN_BAR_WIDTH = 25;
const CLUSTER_STEP_MS = CLUSTER_TF * 60_000;

export function initClusters(chart, nativeCall, showError, onChange = () => {}) {
  registerOverlay(clusterKline());
  const byTimestamp = new Map();
  let pairId = 0;
  let timeframe = 0;
  let mode = 'dhm';
  let rangeSize = '';
  let version = 0;
  let frame = 0;

  function draw() {
    frame = 0;
    chart.removeOverlay({ name: 'clusterKline' });
    const barWidth = chart.getBarSpace()?.bar;
    if ((mode === 'dhm' && timeframe !== CLUSTER_TF) || !Number.isFinite(barWidth) || barWidth < MIN_BAR_WIDTH) return;

    const bars = chart.getDataList();
    const range = chart.getVisibleRange();
    if (!bars?.length || !range) return;
    const from = Math.max(0, Math.ceil(Number.isFinite(range.realFrom) ? range.realFrom : range.from));
    const to = Math.min(bars.length, Math.ceil(Number.isFinite(range.realTo) ? range.realTo : range.to));
    for (let index = from; index < to; index += 1) {
      const bar = bars[index];
      const exact = Number(bar.timestamp);
      const bucket = Math.floor(exact / CLUSTER_STEP_MS) * CLUSTER_STEP_MS;
      const data = (byTimestamp.get(exact) ?? (mode === 'dhm' ? byTimestamp.get(bucket) : null))?.data;
      if (!data || typeof data !== 'object' || !Object.keys(data).length) continue;
      chart.createOverlay({
        name: 'clusterKline',
        lock: true,
        extendData: data,
        points: [
          { timestamp: exact, value: Number(bar.high) },
          { timestamp: exact, value: Number(bar.low) },
        ],
      });
    }
  }

  function scheduleDraw() {
    if (!frame) frame = requestAnimationFrame(draw);
  }

  function merge(items) {
    if (!Array.isArray(items)) return;
    const accepted = [];
    for (const item of items) {
      const timestamp = Number(item?.ts);
      if (!Number.isFinite(timestamp)) continue;
      const hasLevels = item.data && typeof item.data === 'object' && Object.keys(item.data).length > 0;
      if (!hasLevels && byTimestamp.get(timestamp)?.data) continue;
      byTimestamp.set(timestamp, item);
      accepted.push(item);
    }
    if (accepted.length) onChange(accepted, mode);
    scheduleDraw();
  }

  for (const action of ['onZoom', 'onScroll', 'onVisibleRangeChange']) {
    chart.subscribeAction(action, scheduleDraw);
  }

  return {
    clear(nextPairId, nextTimeframe, nextMode = 'dhm', nextRange = '') {
      pairId = nextPairId;
      timeframe = nextTimeframe;
      mode = nextMode;
      rangeSize = nextRange;
      version += 1;
      byTimestamp.clear();
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      chart.removeOverlay({ name: 'clusterKline' });
    },
    loadRange(nextPairId, nextTimeframe, startTs, endTs, nextMode = 'dhm', nextRange = '') {
      if (nextMode === 'dhm' && nextTimeframe !== CLUSTER_TF) return;
      if (nextMode === 'xv' && !nextRange) return;
      const requestVersion = version;
      const request = nextMode === 'xv'
        ? nativeCall('xvClusters', { pairId: nextPairId, r: nextRange, startTs, endTs })
        : nativeCall('clusters', { pairId: nextPairId, tf: CLUSTER_TF, startTs, endTs });
      request
        .then((items) => {
          if (requestVersion === version && pairId === nextPairId && mode === nextMode &&
              (nextMode === 'xv' ? rangeSize === nextRange : timeframe === CLUSTER_TF)) merge(items);
        })
        .catch((error) => showError(`Ошибка кластеров: ${error.message}`));
    },
    live(nextPairId, items, nextMode = 'dhm', nextRange = '') {
      if (nextPairId === pairId && mode === nextMode &&
          (nextMode === 'xv' ? rangeSize === nextRange : timeframe === CLUSTER_TF)) merge(items);
    },
    redraw: scheduleDraw,
  };
}
