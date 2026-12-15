import { registerOverlay } from 'klinecharts';
import fibonacciLine2 from './overlays/fibo.js';
import longPosition from './overlays/long.js';
import shortPosition from './overlays/short.js';
import rect from './overlays/rect.js';
import rectIcon from './icons/rect.svg?raw';
import fiboIcon from './icons/fibo.svg?raw';
import segmentIcon from './icons/segment.svg?raw';
import priceLineIcon from './icons/price-line.svg?raw';
import horLineIcon from './icons/hor-line.svg?raw';
import rayIcon from './icons/ray.svg?raw';
import parLineIcon from './icons/par-line.svg?raw';
import parChannelIcon from './icons/par-channel.svg?raw';
import longIcon from './icons/long-icon.svg?raw';
import shortIcon from './icons/short-icon.svg?raw';
import weakMagnetIcon from './icons/weak-magnet.svg?raw';
import strongMagnetIcon from './icons/strong-magnet.svg?raw';
import eyeIcon from './icons/eye.svg?raw';

const DRAWING_TYPES = new Set([
  'rect', 'fibonacciLine2', 'longPosition', 'shortPosition',
  'parallelStraightLine', 'priceChannelLine', 'segment',
  'priceLine', 'horizontalStraightLine', 'rayLine',
]);
const ICONS = {
  rect: rectIcon,
  fibonacciLine2: fiboIcon,
  longPosition: longIcon,
  shortPosition: shortIcon,
  parallelStraightLine: parLineIcon,
  priceChannelLine: parChannelIcon,
  segment: segmentIcon,
  priceLine: priceLineIcon,
  horizontalStraightLine: horLineIcon,
  rayLine: rayIcon,
  weakMagnet: weakMagnetIcon,
  strongMagnet: strongMagnetIcon,
  eye: eyeIcon,
};
const GROUPS = [
  [{ name: 'rect', label: 'Прямоугольник' }],
  [{ name: 'fibonacciLine2', label: 'Фибоначчи' }],
  [
    { name: 'segment', label: 'Сегмент' },
    { name: 'priceLine', label: 'Ценовая линия' },
    { name: 'horizontalStraightLine', label: 'Горизонтальная линия' },
    { name: 'rayLine', label: 'Луч' },
  ],
  [
    { name: 'parallelStraightLine', label: 'Параллельные линии' },
    { name: 'priceChannelLine', label: 'Ценовой канал' },
  ],
  [
    { name: 'longPosition', label: 'Long' },
    { name: 'shortPosition', label: 'Short' },
  ],
];

function button(icon, label) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'draw-button';
  element.setAttribute('aria-label', label);
  element.title = label;
  element.innerHTML = ICONS[icon];
  return element;
}

function pointsOf(overlay) {
  return (overlay?.points ?? []).map((point) => ({
    timestamp: Number.isFinite(Number(point.timestamp)) ? Number(point.timestamp) : null,
    value: Number(point.value),
  })).filter((point) => Number.isFinite(point.value));
}

export function initDrawingTools(chart, nativeCall, showError) {
  for (const definition of [fibonacciLine2, longPosition, shortPosition, rect]) registerOverlay(definition);

  const toolbar = document.querySelector('#drawing-tools');
  const toggle = document.querySelector('#drawing-toggle');
  const owned = new Map();
  const clearing = new Set();
  let pairId = 0;
  let restoreVersion = 0;
  let selectedId = null;
  let visible = localStorage.getItem('traken.drawings.visible') !== '0';
  let mode = localStorage.getItem('traken.drawings.magnet') || 'normal';
  if (!['normal', 'weak_magnet', 'strong_magnet'].includes(mode)) mode = 'normal';
  chart.overrideOverlay({ mode });

  const fail = (error) => showError(`Ошибка рисунков: ${error.message}`);
  const closeMenus = () => {
    for (const menu of toolbar.querySelectorAll('.draw-submenu')) menu.hidden = true;
  };
  const closeToolbar = () => {
    toolbar.hidden = true;
    toggle.setAttribute('aria-expanded', 'false');
    closeMenus();
  };
  toggle.addEventListener('click', () => {
    toolbar.hidden = !toolbar.hidden;
    toggle.setAttribute('aria-expanded', String(!toolbar.hidden));
    if (toolbar.hidden) closeMenus();
  });
  document.addEventListener('pointerdown', (event) => {
    if (!event.target.closest('#drawing-toolbar')) closeMenus();
  });

  function removeOverlay(overlay) {
    const id = overlay?.id;
    if (!id) return;
    const dbId = owned.get(id);
    owned.delete(id);
    if (selectedId === id) selectedId = null;
    if (clearing.delete(id)) return;
    if (dbId) nativeCall('drawingDelete', { id: dbId }).catch(fail);
  }

  function callbacks() {
    return {
      onSelected: ({ overlay }) => { selectedId = overlay.id; return false; },
      onDeselected: ({ overlay }) => {
        if (selectedId === overlay.id) selectedId = null;
        return false;
      },
      onPressedMoveEnd: ({ overlay }) => {
        const dbId = owned.get(overlay.id);
        if (dbId) nativeCall('drawingUpdate', { id: dbId, values: { data: { points: pointsOf(overlay) } } }).catch(fail);
        return false;
      },
      onRemoved: ({ overlay }) => { removeOverlay(overlay); return false; },
    };
  }

  function startDrawing(name) {
    closeToolbar();
    chart.createOverlay({
      name,
      mode,
      visible,
      styles: { line: { size: 2 } },
      ...callbacks(),
      onDrawEnd: ({ overlay }) => {
        const points = pointsOf(overlay);
        if (points.length) {
          owned.set(overlay.id, null);
          nativeCall('drawingCreate', { values: { type: name, pairId, data: { points } } })
            .then((saved) => {
              if (saved?.id && owned.has(overlay.id)) owned.set(overlay.id, saved.id);
              else if (saved?.id) nativeCall('drawingDelete', { id: saved.id }).catch(fail);
            }).catch(fail);
        }
        return false;
      },
    });
  }

  for (const group of GROUPS) {
    if (group.length === 1) {
      const tool = group[0];
      const item = button(tool.name, tool.label);
      item.addEventListener('click', () => startDrawing(tool.name));
      toolbar.append(item);
      continue;
    }
    const wrapper = document.createElement('div');
    wrapper.className = 'draw-group';
    if (group[0].name === 'segment') wrapper.classList.add('draw-lines');
    const main = button(group[0].name, group.map((tool) => tool.label).join(' / '));
    main.setAttribute('aria-haspopup', 'true');
    const menu = document.createElement('div');
    menu.className = 'draw-submenu';
    menu.hidden = true;
    main.addEventListener('click', () => {
      const wasHidden = menu.hidden;
      closeMenus();
      menu.hidden = !wasHidden;
    });
    for (const tool of group) {
      const item = button(tool.name, tool.label);
      item.addEventListener('click', () => {
        main.innerHTML = ICONS[tool.name];
        startDrawing(tool.name);
      });
      menu.append(item);
    }
    wrapper.append(main, menu);
    toolbar.append(wrapper);
  }

  const magnetGroup = document.createElement('div');
  magnetGroup.className = 'draw-group';
  const magnet = button(mode === 'strong_magnet' ? 'strongMagnet' : 'weakMagnet', 'Режим магнита, открыть варианты');
  magnet.setAttribute('aria-haspopup', 'true');
  const magnetMenu = document.createElement('div');
  magnetMenu.className = 'draw-submenu';
  magnetMenu.hidden = true;
  magnet.addEventListener('click', () => {
    const wasHidden = magnetMenu.hidden;
    closeMenus();
    magnetMenu.hidden = !wasHidden;
  });
  const setMode = (nextMode) => {
    mode = mode === nextMode ? 'normal' : nextMode;
    localStorage.setItem('traken.drawings.magnet', mode);
    chart.overrideOverlay({ mode });
    magnet.innerHTML = ICONS[mode === 'strong_magnet' ? 'strongMagnet' : 'weakMagnet'];
    magnet.classList.toggle('active', mode !== 'normal');
    weak.classList.toggle('active', mode === 'weak_magnet');
    strong.classList.toggle('active', mode === 'strong_magnet');
    magnetMenu.hidden = true;
  };
  const weak = button('weakMagnet', 'Слабый магнит');
  const strong = button('strongMagnet', 'Сильный магнит');
  weak.addEventListener('click', () => setMode('weak_magnet'));
  strong.addEventListener('click', () => setMode('strong_magnet'));
  weak.classList.toggle('active', mode === 'weak_magnet');
  strong.classList.toggle('active', mode === 'strong_magnet');
  magnetMenu.append(weak, strong);
  magnetGroup.append(magnet, magnetMenu);
  magnet.classList.toggle('active', mode !== 'normal');
  toolbar.append(magnetGroup);

  const eye = button('eye', visible ? 'Скрыть фигуры' : 'Показать фигуры');
  eye.classList.toggle('muted', !visible);
  eye.addEventListener('click', () => {
    visible = !visible;
    localStorage.setItem('traken.drawings.visible', visible ? '1' : '0');
    eye.classList.toggle('muted', !visible);
    eye.setAttribute('aria-label', visible ? 'Скрыть фигуры' : 'Показать фигуры');
    eye.title = visible ? 'Скрыть фигуры' : 'Показать фигуры';
    for (const overlay of chart.getOverlays({}) ?? []) {
      if (DRAWING_TYPES.has(overlay.name)) chart.overrideOverlay({ id: overlay.id, visible });
    }
  });
  toolbar.append(eye);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { closeMenus(); closeToolbar(); return; }
    if (event.key !== 'Backspace' && event.key !== 'Delete') return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    const store = chart.getChartStore?.();
    const id = selectedId ?? store?.getProgressOverlayInfo?.()?.overlay?.id ?? store?.getClickOverlayInfo?.()?.overlay?.id;
    if (!id || !DRAWING_TYPES.has(chart.getOverlays({ id })?.[0]?.name)) return;
    event.preventDefault();
    chart.removeOverlay({ id });
  }, true);

  return {
    clear(nextPairId) {
      pairId = nextPairId;
      restoreVersion += 1;
      for (const overlay of chart.getOverlays({}) ?? []) {
        if (!DRAWING_TYPES.has(overlay.name)) continue;
        clearing.add(overlay.id);
        chart.removeOverlay({ id: overlay.id });
      }
      owned.clear();
      selectedId = null;
    },
    async restore(nextPairId) {
      pairId = nextPairId;
      const version = restoreVersion;
      try {
        const elements = await nativeCall('drawingList', { pairId });
        if (pairId !== nextPairId || version !== restoreVersion || !Array.isArray(elements)) return;
        for (const element of elements) {
          if (!DRAWING_TYPES.has(element.type)) continue;
          const id = String(element.id);
          if (owned.has(id)) continue;
          clearing.delete(id);
          chart.createOverlay({
            id, name: element.type, points: pointsOf(element.data),
            mode, visible, styles: { line: { size: 2 } }, ...callbacks(),
          });
          owned.set(id, element.id);
        }
      } catch (error) { fail(error); }
    },
  };
}
