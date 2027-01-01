(() => {
  let panel, timer, page = 0, profile = null, appliedReport = null;
  let panelSymbol = '', panelTimeframe = '';
  const style = document.createElement('style');
  style.textContent = `
    #amt-learning-panel{position:fixed;z-index:270;inset:8% 5%;display:flex;flex-direction:column;background:#080e18;color:#dce6f2;border:1px solid #263951;border-radius:8px;box-shadow:0 14px 50px #000c;font:12px Consolas,monospace}#amt-learning-panel[hidden]{display:none}
    .ar-head,.ar-foot{display:flex;align-items:center;gap:16px;padding:12px 16px;background:#101a2a}.ar-brand,.ar-label{color:#36baf2;font-weight:bold}.ar-badge{padding:7px 12px;border:1px solid #334964;border-radius:5px}.ar-head button,.ar-foot button,.ar-action{background:#172437;color:#cde7fa;border:1px solid #376387;border-radius:4px;padding:7px 12px;cursor:pointer}.ar-head button{margin-left:auto}.ar-body{overflow:auto;flex:1;padding:12px;display:flex;flex-direction:column;gap:10px}.ar-banner,.ar-card{background:#0e1725;border:1px solid #24354b;border-radius:5px;padding:12px}.ar-banner{border-color:#249bc9}.ar-banner strong{display:block;color:#35bff4;font-size:20px;margin:6px 0}.ar-muted{color:#91a4ba;line-height:1.5}.ar-grid{display:grid;grid-template-columns:1fr 1fr 1.6fr;gap:10px;flex:1}.ar-card{min-width:0}.ar-boxes{display:grid;gap:8px}.ar-box{border-left:3px solid #35bff4;background:#111d2d;padding:10px;line-height:1.6}.ar-profile{height:270px;display:flex;flex-direction:column;justify-content:center;overflow:auto;padding:12px}.ar-row{display:flex;min-height:5px;height:7px;gap:2px}.ar-block{width:9px;height:5px;background:#e1ebf2}.ar-block.dim{background:#455366}.ar-row.poc{border-bottom:2px solid #ffb829}.ar-line{margin-top:10px;color:#c4d1df;line-height:1.7}.ar-controls{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.ar-controls input,.ar-controls select{background:#101c2b;color:#e5f2ff;border:1px solid #38506d;padding:5px}.ar-foot{justify-content:flex-end}.ar-foot span{margin-right:auto;color:#778ba3}.ar-status{white-space:pre-wrap;line-height:1.5;color:#afc2d5}.ar-result{white-space:pre-wrap;line-height:1.5}.ar-progress{height:7px;background:#101b2a}.ar-progress div{height:100%;background:#39bdf2;width:0}.ar-action:disabled{opacity:.5}@media(max-width:800px){#amt-learning-panel{inset:2%}.ar-grid{grid-template-columns:1fr}.ar-profile{height:180px}}
  `;
  document.head.append(style);
  async function api(path, options) {
    const response = await fetch(path, options);
    const data = await response.json();
    if (!response.ok || data.error) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }
  function close() { if (panel) panel.hidden = true; clearInterval(timer); timer = null; }
  function level(name) {
    const item = profile?.levels.find(entry => entry.name.startsWith(name));
    return item ? item.value.toFixed(2) : 'Unavailable';
  }
  function profileMarkup() {
    if (!profile?.profile_rows?.length) return '<div class="ar-muted">No saved profile available.</div>';
    const rows = profile.profile_rows;
    const stride = Math.max(1, Math.ceil(rows.length / 45));
    return [...rows].reverse().filter((row, index) => index % stride === 0 || row.is_poc).map(row => {
      const blocks = Math.min(18, row.count);
      return `<div class="ar-row ${row.is_poc ? 'poc' : ''}" title="${row.price.toFixed(2)} · ${row.count} TPO">${Array.from({length: blocks}, () => `<span class="ar-block ${row.in_value_area ? '' : 'dim'}"></span>`).join('')}</div>`;
    }).join('');
  }
  function draw() {
    const body = panel.querySelector('.ar-body');
    const shape = profile?.profile_shape || 'Waiting for profile';
    const snapshot = profile ? new Date(profile.last_closed_bar_utc * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'Unavailable';
    const info = `<div class="ar-box"><span class="ar-label">VALUE AREA</span><br>VAH ${level('VAH')} · POC ${level('POC')} · VAL ${level('VAL')}</div><div class="ar-box"><span class="ar-label">INITIAL BALANCE</span><br>${profile?.ib_ready ? `HIGH ${level('IB HIGH')} · LOW ${level('IB LOW')}` : 'Not complete or unavailable'}</div><div class="ar-box"><span class="ar-label">SESSION DATA</span><br>Last saved bar: ${snapshot}<br>${profile?.session_bars ?? '—'} M15 bars · 30 min TPO brackets</div>`;
    if (page === 0) body.innerHTML = `<div class="ar-banner"><span class="ar-label">PROFILE SHAPE · DEVELOPING</span><strong>${shape}</strong><span class="ar-muted">Heuristic based on the latest saved XAUUSD session</span></div><div class="ar-grid"><div class="ar-card"><div class="ar-label">TPO PROFILE</div><div class="ar-profile">${profileMarkup()}</div><div class="ar-muted">White: value area · gold: POC · grey: outside value</div></div><div class="ar-card"><div class="ar-label">MARKET STRUCTURE</div><div class="ar-line">POC &nbsp; ${level('POC')}<br>VAH &nbsp; ${level('VAH')}<br>VAL &nbsp; ${level('VAL')}<br><br>Shape is an estimate, not a confirmed day type.</div></div><div class="ar-boxes">${info}<div class="ar-box"><span class="ar-label">OPENING / AUCTION CONTEXT</span><br>Not available in this data snapshot.</div></div></div>`;
    if (page === 1) body.innerHTML = `<div class="ar-banner"><span class="ar-label">OPEN / GAP / EXTREMES</span><strong>SESSION ANATOMY</strong><span class="ar-muted">Available information from the saved TPO profile</span></div><div class="ar-grid"><div class="ar-card"><div class="ar-label">TPO PROFILE</div><div class="ar-profile">${profileMarkup()}</div></div><div class="ar-card"><div class="ar-label">PROFILE DETAILS</div><div class="ar-line">Shape: ${shape}<br>Skew: ${profile ? profile.profile_skew.toFixed(2) : '—'}<br>Row size: ${profile?.price_row_size ?? '—'}<br>Value area: 70% of TPOs</div></div><div class="ar-boxes">${info}<div class="ar-box"><span class="ar-label">GAP / EXCESS / LEDGE</span><br>Not calculated yet.</div></div></div>`;
    if (page === 2) body.innerHTML = `<div class="ar-banner"><span class="ar-label">PROFILE SETTINGS</span><strong>AMT RADAR</strong><span class="ar-muted">Configure the session and display its saved levels on the chart.</span></div><div class="ar-card"><div class="ar-controls"><label>Session start UTC <input data-session type="number" min="0" max="23" value="${panel.dataset.session || 1}"></label><label>Initial balance <select data-ib>${[30,60,90,120].map(value => `<option value="${value}" ${Number(panel.dataset.ib || 60) === value ? 'selected' : ''}>${value} min</option>`).join('')}</select></label><button class="ar-action" data-reload>Update profile</button></div><p class="ar-muted">The profile comes from saved XAUUSD M15 history; it is not live market depth.</p></div><div class="ar-card"><div class="ar-label">LEARN A SESSION RECOMMENDATION</div><p class="ar-muted">Compare all 24 UTC session starts on historical XAUUSD M15 data. The result is a research candidate, not a guaranteed profitable time, and it does not replace the CNN model.</p><button class="ar-action" data-start>Find best session time</button><div class="ar-progress"><div data-bar></div></div><p class="ar-status" data-status>Ready.</p><div class="ar-result" data-result></div></div>`;
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) walker.currentNode.nodeValue = walker.currentNode.nodeValue.replaceAll('historical XAUUSD M15 data', `historical ${panelSymbol} ${panelTimeframe} data with M15 profile features`).replaceAll('XAUUSD', panelSymbol);
    panel.querySelector('[data-page]').textContent = `PG ${page + 1}/3 · ${['RADAR & PROFILE','SESSION ANATOMY','SETTINGS & LEARNING'][page]}`;
    if (page === 2) {
      body.querySelector('[data-reload]').onclick = loadProfile;
      body.querySelector('[data-start]').onclick = start;
      refresh();
    }
  }
  async function loadProfile() {
    const sessionInput = panel.querySelector('[data-session]');
    const ibInput = panel.querySelector('[data-ib]');
    const session = sessionInput ? Number(sessionInput.value) : Number(panel.dataset.session || 1);
    const ib = ibInput ? Number(ibInput.value) : Number(panel.dataset.ib || 60);
    if (!Number.isInteger(session) || session < 0 || session > 23) { alert('Session start must be between 0 and 23 UTC.'); return; }
    panel.dataset.session = session; panel.dataset.ib = ib;
    try { profile = await api(`/api/amt-learning/levels?symbol=${encodeURIComponent(panelSymbol)}&timeframe=${encodeURIComponent(panelTimeframe)}&session=${session}&ib=${ib}&_=${Date.now()}`); draw(); }
    catch (error) { panel.querySelector('.ar-body').innerHTML = `<div class="ar-card ar-status" data-error></div>`; panel.querySelector('[data-error]').textContent = `Profile unavailable: ${error.message}`; }
  }
  async function refresh() {
    if (!panel || panel.hidden || page !== 2) return;
    try {
      const state = await api('/api/amt-learning/status');
      const status = panel.querySelector('[data-status]');
      if (!status) return;
      status.textContent = `${state.message || state.stage || 'Ready'}${state.error ? `\n${state.error}` : ''}`;
      panel.querySelector('[data-bar]').style.width = `${Math.max(0, Math.min(100, Number(state.progress) || 0))}%`;
      panel.querySelector('[data-start]').disabled = !!state.running;
      if (state.result && state.result.symbol?.toUpperCase() === panelSymbol.toUpperCase() && (state.result.timeframe || 'M15') === panelTimeframe) {
        const result = state.result;
        const recommendation = result.session_recommendation;
        const recommended = recommendation ? `\nHistorical candidate: ${String(recommendation.best_session_start_utc_hour).padStart(2, '0')}:00 UTC · validation Macro-F1 ${(100 * recommendation.best_validation_macro_f1).toFixed(2)}%\nLift over paired OHLC: ${(100 * recommendation.best_lift_over_ohlc).toFixed(2)} points. ${recommendation.best_lift_over_ohlc > 0 ? 'AMT improved this validation slice.' : 'AMT did not beat OHLC on this validation slice.'}\nAMT on chart will use this candidate session.` : '';
        panel.querySelector('[data-result]').textContent = `OHLC macro-F1: ${(100 * result.ohlc_only_mean_macro_f1).toFixed(2)}%\nOHLC + AMT macro-F1: ${(100 * result.ohlc_plus_amt_mean_macro_f1).toFixed(2)}%${recommended}\nReport: ${result.report_file}`;
        if (recommendation && appliedReport !== result.report_file && selSym === panelSymbol && selTf?.toUpperCase() === panelTimeframe) {
          appliedReport = result.report_file;
          window.amtChart?.refresh('auto', recommendation.ib_minutes || 60);
        }
      }
      if (state.running && !timer) timer = setInterval(refresh, 1200);
      if (!state.running) { clearInterval(timer); timer = null; }
    } catch (error) { if (panel.querySelector('[data-status]')) panel.querySelector('[data-status]').textContent = error.message; }
  }
  async function start(event) {
    const button = event.currentTarget;
    const session = Number(panel.querySelector('[data-session]').value);
    const ib = Number(panel.querySelector('[data-ib]').value);
    if (!Number.isInteger(session) || session < 0 || session > 23) { panel.querySelector('[data-status]').textContent = 'Session start must be between 0 and 23 UTC.'; return; }
    button.disabled = true;
    try {
      await api('/api/amt-learning', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({symbol:panelSymbol,timeframe:panelTimeframe,session_start_utc_hour:'auto',ib_minutes:ib})});
      await refresh();
    } catch (error) { panel.querySelector('[data-status]').textContent = /AMT learning currently uses XAUUSD/i.test(error.message) ? `The running server is an older XAUUSD-only version. Restart CNN Vision Lab to load support for ${panelSymbol}, then try again.` : error.message; button.disabled = false; }
  }
  function make() {
    if (panel) return;
    panel = document.createElement('section'); panel.id = 'amt-learning-panel'; panel.hidden = true;
    panel.innerHTML = `<div class="ar-head"><span class="ar-brand">PROVOL AMT RADAR</span><span class="ar-badge">DAILY · XAUUSD M15</span><button type="button" data-close aria-label="Close">×</button></div><div class="ar-body"></div><div class="ar-foot"><span>AMT market structure · saved data</span><button type="button" data-prev aria-label="Previous page">❮</button><strong data-page></strong><button type="button" data-next aria-label="Next page">❯</button></div>`;
    document.body.append(panel);
    panel.style.inset = '8% auto auto 5%';
    panel.style.width = 'min(1100px, 80vw)';
    panel.style.height = '76vh';
    window.makeChartPanelDraggable?.(panel, panel.querySelector('.ar-head'));
    const outcomes = document.createElement('button');
    outcomes.type = 'button';
    outcomes.textContent = window.cnnLanguage?.get() === 'fa' ? 'آموزش احتمال اهداف' : 'Train outcome probabilities';
    outcomes.onclick = () => window.marketOutcomes?.open();
    panel.querySelector('.ar-head').insertBefore(outcomes, panel.querySelector('[data-close]'));
    panel.querySelector('[data-close]').onclick = close;
    panel.querySelector('[data-prev]').onclick = () => { page = (page + 2) % 3; draw(); };
    panel.querySelector('[data-next]').onclick = () => { page = (page + 1) % 3; draw(); };
  }
  async function open() {
    if (typeof selSym === 'undefined' || !selSym || !selTf) { alert('Select a symbol and chart timeframe first.'); return; }
    make(); panelSymbol = selSym; panelTimeframe = selTf.toUpperCase(); profile = null; appliedReport = null;
    panel.querySelector('.ar-badge').textContent = `DAILY · ${panelSymbol} ${panelTimeframe}`;
    panel.hidden = false; page = 0; draw(); await loadProfile();
  }
  window.amtLearning = {open, close};
})();
