(() => {
  let visible = false;
  let currentLevels = null;
  let currentSession = 1;
  let currentIb = 60;
  let refreshSequence = 0;
  let currentChartTimeframe = null;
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
    const pixelWidth = Math.round(width * ratio), pixelHeight = Math.round(height * ratio);
    if (profileCanvas.width !== pixelWidth || profileCanvas.height !== pixelHeight) {
      profileCanvas.width = pixelWidth;
      profileCanvas.height = pixelHeight;
    }
    const context = profileCanvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (subscribedChart !== chart) {
      subscribedChart = chart;
      chart.timeScale().subscribeVisibleLogicalRangeChange(() => drawTpo());
      window.addEventListener('resize', () => drawTpo());
    }
    if (data.symbol !== selSym || !data.profile_rows?.length) return;
    const timeScale = chart.timeScale();
    const bars = window.ndsChartView?.getDisplayContext()?.bars || [];
    const sessionBar = bars.find(bar => (bar.sourceTime ?? bar.time) >= data.session_start_utc);
    const sessionX = timeScale.timeToCoordinate(data.session_start_utc) ?? (sessionBar ? timeScale.timeToCoordinate(sessionBar.time) : null);
    if (!Number.isFinite(sessionX)) return;
    const rows = data.profile_rows || [];
    if (!rows.length) return;
    const maxCount = Math.max(1, ...rows.map(row => row.count));
    const x = Math.max(8, Math.min(width - 8, sessionX));
    const direction = x > width - 120 ? -1 : 1;
    const profileWidth = 82;
    context.font = 'bold 10px Segoe UI';
    context.fillStyle = '#48c5ee';
    context.textAlign = direction > 0 ? 'left' : 'right';
    const learnedHour = data.session_recommendation?.best_session_start_utc_hour;
    const persian = window.cnnLanguage?.get() === 'fa';
    const hour = String(learnedHour).padStart(2, '0');
    const heading = data.recommendation_available && Number.isInteger(learnedHour)
      ? (persian ? `نامزد AMT ${hour}:00 UTC · ${data.symbol}` : `AMT candidate ${hour}:00 UTC · ${data.symbol}`)
      : (persian ? `نمایهٔ TPO · ${data.symbol} · برای پیشنهاد زمان جلسه، یادگیری AMT را اجرا کنید` : `TPO profile · ${data.symbol} · run AMT learning for a session suggestion`);
    context.fillText(heading, x + direction * 5, 18);
    for (const row of rows) {
      const y = cSeries.priceToCoordinate(row.price);
      if (y === null || y < 22 || y > height) continue;
      const half = Math.abs(cSeries.priceToCoordinate(row.price + data.price_row_size / 2) - cSeries.priceToCoordinate(row.price - data.price_row_size / 2));
      const barHeight = Math.max(2, Math.min(12, Number.isFinite(half) ? half - 1 : 3));
      const barWidth = Math.max(2, profileWidth * row.count / maxCount);
      context.fillStyle = row.is_poc ? 'rgba(255,189,53,.92)' : row.in_value_area ? 'rgba(135,205,235,.72)' : 'rgba(90,110,130,.55)';
      context.fillRect(direction > 0 ? x : x - barWidth, y - barHeight / 2, barWidth, barHeight);
    }
    context.font = 'bold 9px Segoe UI';
    for (const item of data.levels || []) {
      const y = cSeries.priceToCoordinate(item.value);
      if (y === null || y < 12 || y > height - 12) continue;
      let name = item.name.split(' · ')[0];
      if (persian) name = ({'IB HIGH':'IB سقف','IB LOW':'IB کف'})[name] || name;
      const label = `${name} ${item.value.toFixed(Math.max(0, Math.min(8, Math.ceil(-Math.log10(data.price_row_size)))))}`;
      const labelX = direction > 0 ? x + profileWidth + 7 : x - profileWidth - 7;
      context.textAlign = direction > 0 ? 'left' : 'right';
      const labelWidth = context.measureText(label).width + 8;
      context.fillStyle = 'rgba(10,16,24,.9)';
      context.fillRect(direction > 0 ? labelX : labelX - labelWidth, y - 8, labelWidth, 16);
      context.fillStyle = item.color || '#dce6f2';
      context.fillText(label, labelX + (direction > 0 ? 4 : -4), y + 3);
    }
  }

  const style = document.createElement('style');
  style.textContent = `.amt-tpo-canvas{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:8}`;
  document.head.append(style);

  function renderLevels(data) {
    if (!data || typeof cSeries === 'undefined' || !cSeries) return;
    currentLevels = data;
    drawTpo(data);
    button()?.setAttribute('aria-pressed', 'true');
    if (button()) button().textContent = 'Hide AMT';
  }

  async function refresh(session = currentSession, ib = currentIb) {
    if (!visible || !selSym || !selTf) return;
    currentSession = session;
    currentIb = ib;
    const request = ++refreshSequence;
    const requestedSymbol = selSym, requestedTimeframe = selTf;
    try {
      const response = await fetch(`/api/amt-learning/levels?symbol=${encodeURIComponent(selSym)}&timeframe=${encodeURIComponent(selTf)}&session=${session}&ib=${ib}&_=${Date.now()}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'AMT levels are not available');
      if (request !== refreshSequence || !visible || selSym !== requestedSymbol || selTf !== requestedTimeframe) return;
      currentChartTimeframe = requestedTimeframe;
      renderLevels(data);
    } catch (error) {
      if (request === refreshSequence) {
        console.warn('AMT chart refresh:', error);
        if (!currentLevels) {
          visible = false;
          button()?.setAttribute('aria-pressed', 'false');
          if (button()) button().textContent = 'AMT on chart';
        }
      }
    }
  }

  function hide() {
    refreshSequence++;
    visible = false;
    if (profileCanvas) profileCanvas.getContext('2d').clearRect(0, 0, profileCanvas.width, profileCanvas.height);
    button()?.setAttribute('aria-pressed', 'false');
    if (button()) button().textContent = 'AMT on chart';
    return false;
  }

  async function show(session = 1, ib = 60) {
    if (!selSym || !selTf) {
      alert('Select a symbol and timeframe to display the AMT levels.');
      return false;
    }
    visible = true;
    currentLevels = null;
    if (button()) button().disabled = true;
    try { await refresh(session, ib); return !!currentLevels; }
    finally { if (button()) button().disabled = false; }
  }

  async function toggle(session = 1, ib = 60) {
    return visible ? hide() : show(session, ib);
  }

  function update(symbol, timeframe, lastBarTime = null) {
    if (!visible) return;
    if (!timeframe) {
      refreshSequence++;
      visible = false;
      if (profileCanvas) profileCanvas.getContext('2d').clearRect(0, 0, profileCanvas.width, profileCanvas.height);
      button()?.setAttribute('aria-pressed', 'false');
      if (button()) button().textContent = 'AMT on chart';
    } else {
      if (currentLevels?.symbol === symbol && currentChartTimeframe === timeframe) {
        drawTpo(currentLevels);
        if (Number.isFinite(lastBarTime) && lastBarTime > currentLevels.last_closed_bar_utc) refresh(currentSession, currentIb);
        return;
      }
      refreshSequence++;
      if (profileCanvas) profileCanvas.getContext('2d').clearRect(0, 0, profileCanvas.width, profileCanvas.height);
      currentLevels = null;
      refresh(currentSession, currentIb);
    }
  }

  window.amtChart = {show, hide, toggle, refresh, update, current: () => currentLevels};
})();
