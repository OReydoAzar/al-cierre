// Envoltorios de TradingView Lightweight Charts (v4) con el tema del juego.

const PALETTES = {
  dark: { text: "#8f9aad", grid: "#182131", border: "#222c3d", up: "#22c55e", down: "#f05252", zero: "#3a4864", track: "#1b2434" },
  light: { text: "#586377", grid: "#edf0f5", border: "#d5dbe6", up: "#16a34a", down: "#dc2626", zero: "#aab4c6", track: "#e6eaf2" },
};
let THEME = PALETTES.dark;
function syncTheme() {
  THEME = PALETTES[document.documentElement.dataset.theme] || PALETTES.dark;
}

function LWC() {
  if (!window.LightweightCharts) throw new Error("No se cargó la librería de gráficos");
  return window.LightweightCharts;
}

function baseOptions(extra = {}) {
  syncTheme();
  return {
    autoSize: true,
    layout: { background: { type: "solid", color: "transparent" }, textColor: THEME.text, fontSize: 11,
      fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif' },
    grid: { vertLines: { color: THEME.grid }, horzLines: { color: THEME.grid } },
    rightPriceScale: { borderColor: THEME.border },
    timeScale: { borderColor: THEME.border, rightOffset: 4, fixLeftEdge: true },
    crosshair: { mode: 0 },
    localization: { locale: "es-AR" },
    handleScroll: { vertTouchDrag: false },
    ...extra,
  };
}

export function sma(values, n) {
  const out = [];
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= n) sum -= values[i - n];
    out.push(i >= n - 1 ? sum / n : null);
  }
  return out;
}

/**
 * Gráfico de velas diarias con volumen, medias móviles opcionales y marcadores de operaciones.
 * Devuelve { setRange(days), setSMA(on), destroy() }.
 */
export function candleChart(el, A, { markers = [], showSMA = true } = {}) {
  const L = LWC();
  const chart = L.createChart(el, baseOptions());
  const candles = A.d.map((d, i) => ({ time: d, open: A.o[i], high: A.h[i], low: A.l[i], close: A.c[i] }));
  const precision = A.c[A.c.length - 1] < 10 ? 4 : 2;
  const series = chart.addCandlestickSeries({
    upColor: THEME.up, downColor: THEME.down, borderUpColor: THEME.up, borderDownColor: THEME.down,
    wickUpColor: THEME.up, wickDownColor: THEME.down,
    priceFormat: { type: "price", precision, minMove: 1 / 10 ** precision },
  });
  series.setData(candles);
  series.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } });

  const hasVol = A.v.some((v) => v > 0);
  if (hasVol) {
    const vol = chart.addHistogramSeries({ priceFormat: { type: "volume" }, priceScaleId: "vol", lastValueVisible: false, priceLineVisible: false });
    vol.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });
    vol.setData(A.d.map((d, i) => ({ time: d, value: A.v[i], color: A.c[i] >= A.o[i] ? "rgba(34,197,94,.28)" : "rgba(240,82,82,.28)" })));
  }

  const closes = A.c;
  const mk = (n, color) => {
    const s = chart.addLineSeries({ color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
    const vals = sma(closes, n);
    s.setData(A.d.map((d, i) => (vals[i] == null ? { time: d } : { time: d, value: vals[i] })));
    return s;
  };
  const sma20 = mk(20, "#5aa9ff");
  const sma50 = mk(50, "#c084fc");
  const setSMA = (on) => {
    sma20.applyOptions({ visible: on });
    sma50.applyOptions({ visible: on });
  };
  setSMA(showSMA);

  if (markers.length) series.setMarkers(markers);

  const setRange = (days) => {
    const n = candles.length;
    if (!n) return;
    if (!days) { chart.timeScale().fitContent(); return; }
    const last = new Date(candles[n - 1].time + "T00:00:00Z").getTime();
    const from = new Date(last - days * 86400000).toISOString().slice(0, 10);
    chart.timeScale().setVisibleRange({ from, to: candles[n - 1].time });
  };

  return { chart, setRange, setSMA, destroy: () => chart.remove() };
}

/** Gráfico de líneas (porcentajes). series: [{name, color, data:[{time, value}]}] */
export function lineChart(el, seriesList, { percent = true, baseline = true } = {}) {
  const L = LWC();
  const chart = L.createChart(el, baseOptions({ timeScale: { borderColor: THEME.border, fixLeftEdge: true, fixRightEdge: true } }));
  const fmt = percent
    ? { type: "custom", formatter: (v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`, minMove: 0.01 }
    : { type: "price", precision: 2, minMove: 0.01 };
  seriesList.forEach((s, idx) => {
    const ls = chart.addLineSeries({ color: s.color, lineWidth: idx === 0 ? 2.5 : 1.5, priceFormat: fmt, title: s.name, priceLineVisible: false });
    ls.setData(s.data);
    if (baseline && idx === 0) {
      ls.createPriceLine({ price: 0, color: THEME.zero, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    }
  });
  chart.timeScale().fitContent();
  return { chart, destroy: () => chart.remove() };
}

/** Mini gráfico de línea en SVG para la lista de activos. */
export function sparkline(values, { w = 56, h = 22 } = {}) {
  syncTheme();
  if (!values.length) return "";
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const step = w / Math.max(1, values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - ((v - min) / span) * (h - 4)).toFixed(1)}`).join(" ");
  const color = values[values.length - 1] >= values[0] ? THEME.up : THEME.down;
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline fill="none" stroke="${color}" stroke-width="1.5" points="${pts}"/></svg>`;
}

/** Gráfico de torta (dona) en SVG. parts: [{label, value, color}] */
export function donut(parts, { size = 150, thickness = 22 } = {}) {
  syncTheme();
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let off = 0;
  const arcs = parts.map((p) => {
    const len = (p.value / total) * c;
    const seg = `<circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${p.color}" stroke-width="${thickness}"
      stroke-dasharray="${Math.max(0, len - 1.5)} ${c}" stroke-dashoffset="${-off}" transform="rotate(-90 ${size / 2} ${size / 2})"><title>${p.label}</title></circle>`;
    off += len;
    return seg;
  });
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Composición de la cartera">
    <circle r="${r}" cx="${size / 2}" cy="${size / 2}" fill="none" stroke="${THEME.track}" stroke-width="${thickness}"/>${arcs.join("")}</svg>`;
}
