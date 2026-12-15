import { registerIndicator } from 'klinecharts';

const DELTA_NAME = 'TRAKEN_DELTA';
const DELTA_PANE = 'traken_delta_pane';
const VOLUME_PANE = 'traken_volume_pane';

export function initIndicators(chart, onClose) {
  const deltas = new Map();
  let showVolume = false;
  let showDelta = false;
  let mode = 'dhm';
  let refreshTimer = 0;

  function paneHeight(kind, fallback) {
    const stored = Number(localStorage.getItem(`traken.pane.height.${mode}.${kind}`));
    return Number.isFinite(stored) && stored >= 48 ? stored : fallback;
  }

  function addCloseButton(paneId, kind, label) {
    const pane = chart.getDom(paneId, 'main');
    if (!pane || pane.querySelector('.pane-close')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'pane-close';
    button.setAttribute('aria-label', `Закрыть ${label}`);
    button.title = `Закрыть ${label}`;
    button.textContent = '×';
    button.addEventListener('pointerdown', (event) => event.stopPropagation());
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      onClose(kind);
    });
    pane.append(button);
  }

  chart.subscribeAction('onPaneDrag', () => {
    for (const [kind, paneId] of [['volume', VOLUME_PANE], ['delta', DELTA_PANE]]) {
      const height = chart.getPaneOptions(paneId)?.height;
      if (Number.isFinite(height)) localStorage.setItem(`traken.pane.height.${mode}.${kind}`, String(height));
    }
  });

  registerIndicator({
    name: DELTA_NAME,
    shortName: 'Delta',
    shouldUpdate: () => true,
    calc: (bars) => {
      let cumulative = 0;
      return bars.map((bar) => {
        const delta = deltas.get(bar.timestamp) ?? 0;
        cumulative += delta;
        return { delta, cum: cumulative };
      });
    },
    figures: [
      { key: 'delta', title: 'Δ: ', type: 'bar' },
      { key: 'cum', title: 'ΣΔ: ', type: 'line' },
    ],
    draw: ({ ctx, chart: currentChart, indicator, xAxis, yAxis, bounding }) => {
      const values = indicator.result ?? [];
      const visible = currentChart.getVisibleRange();
      const width = Math.max(1, currentChart.getBarSpace().bar * 0.7);
      const zero = yAxis.convertToPixel(0);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(150,150,150,0.45)';
      ctx.beginPath();
      ctx.moveTo(0, zero);
      ctx.lineTo(bounding.width, zero);
      ctx.stroke();
      ctx.setLineDash([]);
      for (let index = Math.max(0, Math.floor(visible.from)); index < Math.min(values.length, Math.ceil(visible.to)); index++) {
        const value = values[index];
        const x = xAxis.convertToPixel(index);
        const y = yAxis.convertToPixel(value.delta);
        ctx.fillStyle = value.delta >= 0 ? '#26a69a' : '#ef5350';
        ctx.fillRect(x - width / 2, Math.min(zero, y), width, Math.max(1, Math.abs(y - zero)));
      }
      ctx.beginPath();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#2962ff';
      let started = false;
      for (let index = Math.max(0, Math.floor(visible.from)); index < Math.min(values.length, Math.ceil(visible.to)); index++) {
        const x = xAxis.convertToPixel(index);
        const y = yAxis.convertToPixel(values[index].cum);
        if (started) ctx.lineTo(x, y);
        else { ctx.moveTo(x, y); started = true; }
      }
      if (started) ctx.stroke();
      ctx.restore();
      return true;
    },
  });

  function apply() {
    if (showVolume && chart.getDataList().length) {
      if (!chart.getIndicators({ paneId: VOLUME_PANE, name: 'VOL' }).length) {
        chart.createIndicator({ name: 'VOL', paneId: VOLUME_PANE });
        chart.setPaneOptions({ id: VOLUME_PANE, height: paneHeight('volume', 80), minHeight: 48, dragEnabled: true });
      }
      addCloseButton(VOLUME_PANE, 'volume', 'объём');
    } else {
      chart.removeIndicator({ paneId: VOLUME_PANE, name: 'VOL' });
    }
    if (showDelta && chart.getDataList().length) {
      if (!chart.getIndicators({ paneId: DELTA_PANE, name: DELTA_NAME }).length) {
        chart.createIndicator({ name: DELTA_NAME, paneId: DELTA_PANE });
        chart.setPaneOptions({ id: DELTA_PANE, height: paneHeight('delta', 100), minHeight: 48, dragEnabled: true });
      }
      addCloseButton(DELTA_PANE, 'delta', 'дельту');
      chart.overrideIndicator({ name: DELTA_NAME, paneId: DELTA_PANE });
    } else {
      chart.removeIndicator({ paneId: DELTA_PANE, name: DELTA_NAME });
    }
  }

  function scheduleRefresh() {
    if (!showDelta || refreshTimer) return;
    refreshTimer = window.setTimeout(() => {
      refreshTimer = 0;
      if (showDelta) chart.overrideIndicator({ name: DELTA_NAME, paneId: DELTA_PANE });
    }, 700);
  }

  return {
    setOptions(options, nextMode = mode) {
      mode = nextMode;
      showVolume = Boolean(options.showVolume);
      showDelta = Boolean(options.showDelta);
      apply();
    },
    barsChanged() { window.setTimeout(apply, 0); },
    clearClusters() {
      deltas.clear();
      scheduleRefresh();
    },
    clustersChanged(items, mode) {
      let changed = false;
      for (const item of items) {
        const levels = item?.data;
        if (!levels || typeof levels !== 'object' || !Object.keys(levels).length) continue;
        let bid = 0;
        let ask = 0;
        for (const level of Object.values(levels)) {
          bid += Number(level?.bv) || 0;
          ask += Number(level?.sv) || 0;
        }
        const timestamp = Number(item.ts);
        const key = mode === 'dhm' ? Math.floor(timestamp / 300_000) * 300_000 : timestamp;
        if (Number.isFinite(key)) { deltas.set(key, bid - ask); changed = true; }
      }
      if (changed) scheduleRefresh();
    },
  };
}
