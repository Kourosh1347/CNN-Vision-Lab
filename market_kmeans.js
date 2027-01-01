(() => {
  const button = document.getElementById('btnMarketKmeans');
  if (!button) return;

  const panel = document.createElement('section');
  panel.id = 'marketKmeansPanel';
  panel.hidden = true;
  panel.style.cssText = 'position:fixed;right:18px;bottom:76px;z-index:1200;width:min(430px,calc(100vw - 28px));max-height:75vh;overflow:auto;background:#142238;color:#e7efff;border:1px solid #6c8bb3;border-radius:9px;box-shadow:0 10px 32px #0009;font:13px sans-serif';
  panel.innerHTML = '<div style="position:sticky;top:0;background:#24334a;padding:9px;display:flex;justify-content:space-between;align-items:center"><strong>K-means · Market Regimes</strong><button type="button" class="settings-btn" data-close>×</button></div><div style="padding:10px;display:grid;gap:9px"><div style="color:#b8c9de">Groups recent candles by Cubic slope, return, range, candle body and relative tick volume.</div><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><label>K <select data-k><option>2</option><option>3</option><option selected>4</option><option>5</option><option>6</option><option>7</option><option>8</option></select></label><label>Lookback <input data-lookback type="number" min="100" max="3000" step="50" value="500" style="width:76px"></label><button type="button" class="settings-btn" data-run>Cluster candles</button></div><div data-status role="status" style="color:#b8c9de">Choose a symbol and timeframe, then run clustering.</div><div data-results></div><div style="color:#aebdd0;font-size:11px;line-height:1.45">Cluster IDs are recalculated each run. They describe similarity and are not buy/sell signals. Cubic slope is fitted using closed candles only.</div></div>';
  document.body.append(panel);
  window.makeChartPanelDraggable?.(panel, panel.firstElementChild);
  panel.querySelectorAll('select option').forEach(option => { option.value = option.textContent; });
  const outcomes = document.createElement('button');
  outcomes.type = 'button';
  outcomes.className = 'settings-btn';
  outcomes.textContent = window.cnnLanguage?.get() === 'fa' ? 'آموزش و نتایج تاریخی' : 'Train historical outcomes';
  outcomes.addEventListener('click', () => window.marketOutcomes?.open());
  panel.querySelector('[data-run]').after(outcomes);

  const kInput = panel.querySelector('[data-k]');
  const lookbackInput = panel.querySelector('[data-lookback]');
  const status = panel.querySelector('[data-status]');
  const results = panel.querySelector('[data-results]');
  let symbol = '', timeframe = '', requestId = 0;

  function close() {
    panel.hidden = true;
    button.setAttribute('aria-pressed', 'false');
  }

  function render(result) {
    const colors = ['#76c7ff', '#78dfb2', '#ffd166', '#ff8f8f', '#c59aff', '#74dedf', '#f5a65b', '#d4e07b'];
    const latest = document.createElement('div');
    latest.style.cssText = 'padding:8px;margin:4px 0 8px;border:1px solid #405a7a;border-radius:6px;background:#1b2b43';
    latest.textContent = `${result.symbol} ${result.timeframe} · latest candle: Cluster ${result.latest_cluster} · ${result.samples} usable candles`;
    results.replaceChildren(latest);

    const table = document.createElement('table');
    table.style.cssText = 'width:100%;border-collapse:collapse;text-align:left;font-size:11px';
    const header = document.createElement('tr');
    for (const title of ['Cluster', 'Bars', 'Share', 'Cubic slope / ATR', 'Return %', 'Range %', 'Body ratio', 'Vol. relative']) {
      const th = document.createElement('th');
      th.textContent = title;
      th.style.cssText = 'padding:5px 3px;border-bottom:1px solid #405a7a;color:#aecdff';
      header.append(th);
    }
    table.append(header);
    for (const cluster of result.clusters) {
      const row = document.createElement('tr');
      const values = [
        `Cluster ${cluster.id}`,
        String(cluster.count),
        `${cluster.share_pct}%`,
        cluster.centroid.cubic_slope_atr.toFixed(3),
        cluster.centroid.return_pct.toFixed(4),
        cluster.centroid.range_pct.toFixed(4),
        cluster.centroid.body_ratio.toFixed(3),
        cluster.centroid.volume_relative.toFixed(3),
      ];
      values.forEach((value, index) => {
        const cell = document.createElement(index === 0 ? 'th' : 'td');
        cell.textContent = value;
        cell.style.cssText = `padding:5px 3px;border-bottom:1px solid #2b3b52;color:${index === 0 ? colors[(cluster.id - 1) % colors.length] : '#d7e3f5'};font-weight:${index === 0 ? '600' : '400'}`;
        row.append(cell);
      });
      table.append(row);
    }
    results.append(table);

    const sequenceTitle = document.createElement('div');
    sequenceTitle.textContent = 'Recent 80-candle cluster sequence';
    sequenceTitle.style.cssText = 'margin:10px 0 5px;color:#aecdff';
    results.append(sequenceTitle);
    const sequence = document.createElement('div');
    sequence.style.cssText = 'display:flex;gap:2px;align-items:flex-end;height:28px';
    for (const item of result.recent) {
      const mark = document.createElement('span');
      mark.title = `Cluster ${item.cluster} · ${new Date(item.time * 1000).toISOString()}`;
      mark.style.cssText = `flex:1;min-width:2px;height:100%;border-radius:2px;background:${colors[(item.cluster - 1) % colors.length]}`;
      sequence.append(mark);
    }
    results.append(sequence);
  }

  async function run() {
    const currentRequest = ++requestId;
    if (!symbol || !timeframe) {
      status.textContent = 'Select a chart symbol and timeframe first.';
      return;
    }
    const lookback = Number(lookbackInput.value);
    if (!Number.isInteger(lookback) || lookback < 100 || lookback > 3000) {
      status.textContent = 'Lookback must be from 100 to 3000 candles.';
      return;
    }
    status.textContent = `Clustering ${symbol} ${timeframe} candles...`;
    results.replaceChildren();
    try {
      const query = new URLSearchParams({symbol, timeframe, k: kInput.value, lookback: String(lookback)});
      const response = await fetch('/api/market-kmeans?' + query);
      const result = await response.json();
      if (currentRequest !== requestId) return;
      if (!response.ok) throw new Error(result.error || 'Clustering failed.');
      render(result);
      status.textContent = `K-means completed · ${result.k} clusters · fixed random seed for repeatable results.`;
    } catch (error) {
      if (currentRequest === requestId) status.textContent = 'K-means error: ' + error.message;
    }
  }

  panel.querySelector('[data-close]').addEventListener('click', close);
  panel.querySelector('[data-run]').addEventListener('click', run);
  button.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-pressed', String(!panel.hidden));
  });

  window.marketKmeans = {
    update(nextSymbol, nextTimeframe) {
      symbol = nextSymbol || '';
      timeframe = nextTimeframe || '';
      if (!panel.hidden) status.textContent = `Ready to cluster ${symbol} ${timeframe}. Press Cluster candles to recalculate.`;
    },
  };
})();
