(() => {
  let visible = false;
  let priceLines = [];
  let currentLevels = null;
  let currentSession = 1;
  let currentIb = 60;
  const button = () => document.getElementById('btnAmtChart') || document.getElementById('btnAmtView');
  let profileCanvas = null;
  let subscribedChart = null;

  function drawTpo(data = currentLevels) {
    const wrap = document.querySelector('.chart-wrap');
    if (!visible || !wrap || !data || typeof chart === 'undefined' || !chart || typeof cSeries === 'undefined' || !cSeries) return;
    if (!profileCanvas) {
      profileCanvas = document.createElement('canvas');
      profileCanvas.className = 'amt-tpo-canvas';
      profileCanvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:8';
      wrap.append(profileCanvas);
    }
    const width = wrap.clientWidth, height = wrap.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    profileCanvas.width = Math.round(width * ratio);
    profileCanvas.height = Math.round(height * ratio);
    const context = profileCanvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (subscribedChart !== chart) {
      subscribedChart = chart;
      chart.timeScale().subscribeVisibleLogicalRangeChange(() => drawTpo());
      window.addEventListener('resize', () => drawTpo());
    }
    const rows = data.profile_rows || [];
    if (!rows.length) return;
    const maxCount = Math.max(1, ...rows.map(row => row.count));
    const x = 8;
    context.font = 'bold 10px Segoe UI';
    context.fillStyle = '#48c5ee';
    context.fillText('TPO · ' + data.symbol, x, 18);
    for (const row of rows) {
      const y = cSeries.priceToCoordinate(row.price);
      if (y === null || y < 22 || y > height) continue;
      const half = Math.abs(cSeries.priceToCoordinate(row.price + data.price_row_size / 2) - cSeries.priceToCoordinate(row.price - data.price_row_size / 2));
      const barHeight = Math.max(2, Math.min(12, Number.isFinite(half) ? half - 1 : 3));
      const barWidth = Math.max(2, 68 * row.count / maxCount);
      context.fillStyle = row.is_poc ? 'rgba(255,189,53,.92)' : row.in_value_area ? 'rgba(135,205,235,.72)' : 'rgba(90,110,130,.55)';
      context.fillRect(x, y - barHeight / 2, barWidth, barHeight);
    }
    const poc = data.levels?.find(item => item.name === 'POC');
    if (poc) {
      const y = cSeries.priceToCoordinate(poc.value);
      if (y !== null && y >= 18 && y <= height - 18) {
        const precision = Math.max(0, Math.min(8, Math.ceil(-Math.log10(data.price_row_size))));
        const label = `TPO POC ${poc.value.toFixed(precision)}`;
        context.font = '10px Segoe UI';
        const labelWidth = context.measureText(label).width + 10;
        context.fillStyle = 'rgba(10,16,24,.88)';
        context.fillRect(x + 70, y - 9, labelWidth, 18);
        context.strokeStyle = '#ffbd35';
        context.strokeRect(x + 70, y - 9, labelWidth, 18);
        context.fillStyle = '#ffe09a';
        context.fillText(label, x + 75, y + 4);
      }
    }
  }

  const style = document.createElement('style');
  style.textContent = `.amt-chart-legend{position:absolute;z-index:20;right:10px;top:10px;width:190px;max-height:75vh;overflow:hidden;padding:8px 10px;border:1px solid #31526b;border-radius:5px;background:rgba(10,16,24,.94);color:#e7f1fa;font:11px 'Segoe UI',sans-serif;line-height:1.45;pointer-events:none}.amt-chart-legend[hidden]{display:none}.amt-profile-title{color:#36c0ed;font-weight:700}.amt-profile-shape{color:#c895ff;margin:3px 0 6px}.amt-profile-rows{display:flex;flex-direction:column;overflow:hidden;max-height:250px;border-left:1px solid #4a5c6d;padding-left:4px}.amt-profile-row{height:3px;min-height:3px;display:flex;align-items:center}.amt-profile-bar{height:2px;min-width:1px}.amt-level-summary{margin-top:6px;color:#d2deea;font-size:10px;white-space:pre-line}`;
  document.head.append(style);

  function legend() {
    let node = document.getElementById('amt-chart-legend');
    if (!node) {
      node = document.createElement('div');
      node.id = 'amt-chart-legend';
      node.className = 'amt-chart-legend';
      node.hidden = true;
      document.querySelector('.chart-wrap')?.append(node);
    }
    return node;
  }

  function clearLines() {
    if (typeof cSeries !== 'undefined' && cSeries) {
      for (const line of priceLines) {
        try { cSeries.removePriceLine(line); } catch (_) { /* chart series was rebuilt */ }
      }
    }
    priceLines = [];
  }

  function renderLevels(data) {
    clearLines();
    if (!data || typeof cSeries === 'undefined' || !cSeries) return;
    currentLevels = data;
    for (const item of data.levels) {
      priceLines.push(cSeries.createPriceLine({
        price: item.value,
        color: item.color,
        lineWidth: item.name === 'POC' ? 2 : 1,
        lineStyle: item.name === 'POC' ? LightweightCharts.LineStyle.Solid : LightweightCharts.LineStyle.Dashed,
        axisLabelVisible: true,
        title: `AMT ${item.name}`
      }));
    }
    const card = legend();
    card.replaceChildren();
    const title = document.createElement('div');
    title.className = 'amt-profile-title';
    title.textContent = `TPO PROFILE · ${data.symbol} M15`;
    card.append(title);
    const shape = document.createElement('div');
    shape.className = 'amt-profile-shape';
    shape.textContent = `PROFILE · ${data.profile_shape}`;
    card.append(shape);
    const rows = document.createElement('div');
    rows.className = 'amt-profile-rows';
    const maxCount = Math.max(1, ...data.profile_rows.map(row => row.count));
    for (const row of [...data.profile_rows].reverse()) {
      const line = document.createElement('div');
      line.className = 'amt-profile-row';
      const bar = document.createElement('span');
      bar.className = 'amt-profile-bar';
      bar.style.width = `${Math.max(2, 92 * row.count / maxCount)}px`;
      bar.style.background = row.is_poc ? '#ffbd35' : row.in_value_area ? '#e6f3fb' : '#566373';
      line.append(bar);
      rows.append(line);
    }
    card.append(rows);
    const precision = Math.max(0, Math.min(8, Math.ceil(-Math.log10(data.price_row_size))));
    const lines = data.levels.map(item => `${item.name}: ${item.value.toFixed(precision)}`).join('\n');
    const summary = document.createElement('div');
    summary.className = 'amt-level-summary';
    summary.textContent = `${lines}\nLast saved bar: ${new Date(data.last_closed_bar_utc * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC\nIB ${data.ib_ready ? 'ready' : 'not complete'} · 70% VA is TPO coverage, not probability`;
    card.append(summary);
    card.hidden = false;
    drawTpo(data);
    button()?.setAttribute('aria-pressed', 'true');
    if (button()) button().textContent = 'Hide AMT';
  }

  async function refresh(session = currentSession, ib = currentIb) {
    if (!visible || !selSym || selTf !== 'M15') return;
    currentSession = session;
    currentIb = ib;
    try {
      const response = await fetch(`/api/amt-learning/levels?symbol=${encodeURIComponent(selSym)}&session=${session}&ib=${ib}&_=${Date.now()}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'AMT levels are not available');
      if (!visible || selTf !== 'M15') return;
      renderLevels(data);
    } catch (error) {
      visible = false;
      clearLines();
      if (profileCanvas) profileCanvas.getContext('2d').clearRect(0, 0, profileCanvas.width, profileCanvas.height);
      button()?.setAttribute('aria-pressed', 'false');
      if (button()) button().textContent = 'AMT on chart';
      legend().textContent = `AMT overlay unavailable\n${error.message}`;
      legend().hidden = false;
    }
  }

  function hide() {
    visible = false;
    clearLines();
    if (profileCanvas) profileCanvas.getContext('2d').clearRect(0, 0, profileCanvas.width, profileCanvas.height);
    legend().hidden = true;
    button()?.setAttribute('aria-pressed', 'false');
    if (button()) button().textContent = 'AMT on chart';
    return false;
  }

  async function show(session = 1, ib = 60) {
    if (!selSym || selTf !== 'M15') {
      alert('Select a symbol and M15 to display the AMT levels.');
      return false;
    }
    visible = true;
    clearLines();
    currentLevels = null;
    if (button()) button().disabled = true;
    try { await refresh(session, ib); return !!currentLevels; }
    finally { if (button()) button().disabled = false; }
  }

  async function toggle(session = 1, ib = 60) {
    return visible ? hide() : show(session, ib);
  }

  function update(symbol, timeframe) {
    if (!visible) return;
    if (timeframe !== 'M15') {
      visible = false;
      clearLines();
      if (profileCanvas) profileCanvas.getContext('2d').clearRect(0, 0, profileCanvas.width, profileCanvas.height);
      legend().hidden = true;
      button()?.setAttribute('aria-pressed', 'false');
      if (button()) button().textContent = 'AMT on chart';
    } else {
      clearLines();
      if (profileCanvas) profileCanvas.getContext('2d').clearRect(0, 0, profileCanvas.width, profileCanvas.height);
      legend().hidden = true;
      currentLevels = null;
      refresh(currentSession, currentIb);
    }
  }

  window.amtChart = {show, hide, toggle, refresh, update, current: () => currentLevels};
})();
