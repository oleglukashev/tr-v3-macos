const greenColors = [
  '#e0f2f1',
  '#b2dfdb',
  '#80cbc4',
  '#4db6ac',
  '#26a69a',
  '#009688',
  '#00897b',
  '#00796b',
  '#00695c',
  '#004d40',
]

const redColors = [
  '#ffebee',
  '#ffcdd2',
  '#ef9a9a',
  '#e57373',
  '#ef5350',
  '#f44336',
  '#e53935',
  '#d32f2f',
  '#c62828',
  '#b71c1c',
]

export function clusterKline(data) {
  const closureData = data;
  return {
    name: 'clusterKline',
    lock: true,
    createPointFigures: ({ chart, coordinates, overlay }) => {
      const extData = overlay?.extendData ?? closureData;
      let data;
      let showSpike = false;
      let spikeMultiplier = 3;

      if (extData && typeof extData === 'object' && 'levels' in extData) {
        data = extData.levels;
        showSpike = !!extData.showSpike;
        spikeMultiplier = Number(extData.spikeMultiplier) || 3;
      } else {
        data = extData;
      }

      if (!data || typeof data !== 'object') {
        return [];
      }
      const keyCount = Object.keys(data).length;
      if (!keyCount) {
        return [];
      }
      const sortedData = sortByPrice(Object.values(data), false);
      const result = [];
      const height = coordinates[1].y - coordinates[0].y;
      const clusterLevelHeight = height / keyCount;
      // Keep old visual ratio at bar=25 (~63px) and scale with zoom.
      const barSpace = chart?.getBarSpace?.();
      const barWidth = Number(barSpace?.bar);
      const halfBar = Number.isFinite(Number(barSpace?.halfBar))
        ? Number(barSpace.halfBar)
        : (Number.isFinite(barWidth) ? barWidth / 2 : 0);
      // Keep 20% left inset and 10% right inset relative to candle width.
      const leftInset = Number.isFinite(barWidth) ? barWidth * 0.20 : 0;
      const rightInset = Number.isFinite(barWidth) ? barWidth * 0.10 : 0;
      const blockWidth = Number.isFinite(barWidth)
        ? Math.max(1, barWidth - leftInset - rightInset)
        : 63;
      const frameWidth = blockWidth;
      const candleLeftX = coordinates[0].x - halfBar;
      const blockX = candleLeftX + leftInset;
      const frameX = candleLeftX + leftInset;
      const showClusterText = Number.isFinite(barWidth) ? barWidth > 80 : true;
      const cellTextSize = Math.max(10, Math.min(20, Math.floor(clusterLevelHeight * 0.70)));
      const cellTextPaddingLeft = Math.max(2, Math.floor(blockWidth * 0.04));
      //const maxVolume = 0;
      let i = 0;
      const poc = pocFromCluster(data);
      result.push({
        type: 'rect',
        attrs: {
          x: frameX,
          y: coordinates[0].y - 1,
          width: frameWidth,
          height: height + 2,
        },
        styles: {
          style: 'stroke_fill',
          color: '#fff',
          padding: 1,
          borderColor: '#009688',
          borderStyle: 'solid',
          borderSize: 1,
        }
      });
      let maxDelta = 0;
      for (const item of sortedData) {
        const absDeltaValue = Math.abs(parseFloat(delta(item)));
        if (absDeltaValue > maxDelta) {
          maxDelta = absDeltaValue;
        }
      }
      for (const [index, item] of sortedData.entries()) {
        // if data[price].
        const priceDelta = sortedData.length >= 2 ? parseFloat(sortedData[1].p) - parseFloat(sortedData[0].p) : null;
        const bv = parseFloat(item.bv);
        const sv = parseFloat(item.sv);
        const v = parseFloat(item.v);
        const deltaValue = parseFloat(delta(item));
        const absDeltaValue = Math.abs(deltaValue);
        const delimeter = absDeltaValue >= 1000 ? absDeltaValue >= 1000000 ? 1000000 : 1000 : 1;
        const deltaText = `${Math.round(deltaValue / delimeter)}${delimeter === 1000000 ? 'm' : delimeter === 1000 ? 'k' : ''}`;
        const buyValueText = `${Math.round(bv / delimeter)}${delimeter === 1000000 ? 'm' : delimeter === 1000 ? 'k' : ''}`;
        const sellValueText = `${Math.round(sv / delimeter)}${delimeter === 1000000 ? 'm' : delimeter === 1000 ? 'k' : ''}`;
        const text = `${deltaText} (${sellValueText}x${buyValueText})`;
        const bgColorIndex = getColorIndex(0, maxDelta, absDeltaValue);
        result.push({
          type: 'rect',
          attrs: {
            x: blockX,
            y: coordinates[0].y + (i * clusterLevelHeight),
            width: blockWidth,
            height: clusterLevelHeight,
          },
          styles: {
            style: 'stroke_fill',
            color: bv > sv ? greenColors[bgColorIndex] : redColors[bgColorIndex],
            backgroundColor: bv > sv ? greenColors[bgColorIndex] : redColors[bgColorIndex],
            //borderColor: '#fff',
            //borderStyle: 'solid',
            borderSize: 0,
          }
        })
        if (showClusterText) {
          result.push({
            type: 'text',
            attrs: {
              x: blockX,
              y: coordinates[0].y + (i * clusterLevelHeight) + (clusterLevelHeight / 2),
              text,
              width: blockWidth,
              height: clusterLevelHeight - 1,
              baseline: 'middle',
            },
            styles: {
              backgroundColor: 'transparent',
              color: poc.v === v ? '#000' : bgColorIndex > 3 ? '#fff' : '#757575',
              size: cellTextSize,
              weight: 'bold',
              borderColor: '#fff',
              //borderStyle: 'solid',
              borderSize: 0,
              paddingTop: 0,
              paddingBottom: 0,
              paddingLeft: cellTextPaddingLeft,
              paddingRight: 0,
            }
          })
        }

        if (priceDelta && sortedData[index + 1] && parseFloat(item.p) < (priceDelta + parseFloat(sortedData[index + 1].p))) {
          result.push({
            type: 'rect',
            attrs: {
              x: blockX,
              y: coordinates[0].y + (i * clusterLevelHeight) + 1,
              width: blockWidth,
              height: clusterLevelHeight,
            },
            styles: {
              style: 'stroke_fill',
              color: '#fff',
              backgroundColor: '#fff',
              //borderColor: '#fff',
              //borderStyle: 'solid',
              borderSize: 0,
            }
          })
          if (showClusterText) {
            result.push({
              type: 'text',
              attrs: {
                x: blockX,
                y: coordinates[0].y + (i * clusterLevelHeight) + 1 + (clusterLevelHeight / 2),
                text,
                width: blockWidth,
                height: clusterLevelHeight - 1,
                baseline: 'middle',
              },
              styles: {
                backgroundColor: 'transparent',
                color: '#757575',
                size: cellTextSize,
                weight: 'bold',
                borderColor: '#fff',
                //borderStyle: 'solid',
                borderSize: 0,
                paddingTop: 0,
                paddingBottom: 0,
                paddingLeft: cellTextPaddingLeft,
                paddingRight: 0,
              }
            })
          }
        }

        i++;
      }

      // Spike circles — drawn last so they render on top of cluster bars
      if (showSpike && sortedData.length >= 2) {
        const volumes = sortedData.map((l) => parseFloat(l.v)).filter((v) => Number.isFinite(v) && v > 0);
        if (volumes.length >= 2) {
          const vSorted = [...volumes].sort((a, b) => a - b);
          const mid = Math.floor(vSorted.length / 2);
          const median = vSorted.length % 2 !== 0 ? vSorted[mid] : (vSorted[mid - 1] + vSorted[mid]) / 2;
          if (median > 0) {
            const threshold = median * spikeMultiplier;
            for (let idx = 0; idx < sortedData.length; idx++) {
              const levelItem = sortedData[idx];
              const lv = parseFloat(levelItem.v);
              if (!Number.isFinite(lv) || lv < threshold) continue;
              const ratio = lv / median;
              const norm = Math.min(Math.max((ratio - 1) / 5, 0), 1);
              const alpha = 0.25 + norm * 0.70;
              const r = 5 + norm * 4;
              const circleY = coordinates[0].y + (idx + 0.5) * clusterLevelHeight;
              result.push({
                type: 'circle',
                attrs: { x: coordinates[0].x, y: circleY, r },
                styles: { color: `rgba(180, 0, 220, ${alpha})`, style: 'fill' },
                ignoreEvent: true,
              });
            }
          }
        }
      }

      return result;
    }
  }
}

function sortByPrice(array, asc = true) {
  return [...array].sort((a, b) => {
    return asc
      ? parseFloat(a.p) - parseFloat(b.p)
      : parseFloat(b.p) - parseFloat(a.p);
  });
}

function delta(clusterPrice) {
  return (parseFloat(clusterPrice.bv) - parseFloat(clusterPrice.sv)).toString();
}

function pocFromCluster(data) {
  return Object.entries(data).reduce((max, entry) => {
    const [, current] = entry;
    const [, maxValue] = max;
    return parseFloat(current.v) > parseFloat(maxValue.v) ? entry : max;
  })[1];
}

function getColorIndex(min, max, current) {
  if (max === min) return 0 // чтобы не делить на 0
  const clamped = Math.max(min, Math.min(max, current)) // ограничиваем в пределах min-max
  const ratio = (clamped - min) / (max - min)           // нормализуем в диапазон [0,1]
  return Math.floor(ratio * 9)                          // масштабируем в [0–9]
}


