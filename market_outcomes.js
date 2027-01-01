(() => {
  let panel, timer, liveTimer, liveResult, savedResult, lineSeries, chartLines = [], liveBusy = false, chartBadge;
  const fa = () => window.cnnLanguage?.get() === 'fa';
  const text = (english, persian) => fa() ? persian : english;
  const percent = value => value == null ? '—' : `${(100 * value).toFixed(1)}%`;
  const date = value => new Date(value * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const isStale = result => result.age_seconds > 2 * ({M1:60, M3:180, M5:300, M10:600, M12:720, M15:900, M30:1800, H1:3600, H4:14400}[result.timeframe] || 900);

  function clearChart() {
    if (lineSeries) chartLines.forEach(line => { try { lineSeries.removePriceLine(line); } catch (_) {} });
    chartLines = [];
    lineSeries = null;
    if (chartBadge) chartBadge.hidden = true;
  }

  function chartUpdate() {
    clearChart();
    if (!liveResult || typeof selSym === 'undefined' || selSym?.toUpperCase() !== liveResult.symbol?.toUpperCase() || selTf?.toUpperCase() !== liveResult.timeframe || window.ndsChartView?.getDisplayContext()?.style !== 'candles' || !cSeries) return;
    lineSeries = cSeries;
    const host = document.getElementById('tvchart');
    if (!host) return;
    if (!chartBadge) {
      chartBadge = document.createElement('div');
      chartBadge.style.cssText = 'position:absolute;left:14px;bottom:36px;z-index:20;pointer-events:none;padding:10px 13px;border:1px solid #7e8ec4;border-radius:10px;background:#101a2eea;color:#e8efff;font:12px sans-serif;box-shadow:0 5px 24px #0009;line-height:1.6;max-width:min(360px,calc(100% - 20px))';
      host.append(chartBadge);
    }
    const stale = isStale(liveResult);
    chartBadge.hidden = false;
    chartBadge.innerHTML = `<strong style="color:${stale ? '#ffc67b' : '#b8a3ff'}">${stale ? text('STALE BROKER DATA', 'دادهٔ قدیمی بروکر') : text('AMT LIVE · CLOSED CANDLE', 'AMT زنده · کندل بسته')}</strong><br><span style="color:#67e4bc">BUY ${percent(liveResult.events.buy_target.model_probability)} · ${liveResult.levels.buy_target}</span> &nbsp; <span style="color:#ff879a">SELL ${percent(liveResult.events.sell_target.model_probability)} · ${liveResult.levels.sell_target}</span><br><span style="color:#ffd075">POC ${percent(liveResult.events.poc_touch.model_probability)}</span> &nbsp; IB ↑ ${percent(liveResult.events.ib_high_touch.model_probability)} ↓ ${percent(liveResult.events.ib_low_touch.model_probability)}<br><span style="color:#a3b1cb">${date(liveResult.latest_time)} · ${text('estimates, not profit', 'تخمین، نه سود')}</span>`;
    const x = chart.timeScale().timeToCoordinate(liveResult.latest_time);
    const y = cSeries.priceToCoordinate(liveResult.latest_close);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      chartBadge.style.bottom = 'auto';
      chartBadge.style.left = `${Math.max(8, Math.min(host.clientWidth - chartBadge.offsetWidth - 8, x + 12))}px`;
      chartBadge.style.top = `${Math.max(8, Math.min(host.clientHeight - chartBadge.offsetHeight - 8, y - chartBadge.offsetHeight / 2))}px`;
    }
  }

  function stopLive() {
    clearInterval(liveTimer); liveTimer = null; liveResult = null; clearChart();
    const button = panel?.querySelector('[data-live]');
    if (button) { button.textContent = text('Live on chart: Off', 'نمایش زنده روی چارت: خاموش'); button.setAttribute('aria-pressed', 'false'); }
  }

  async function refreshLive() {
    if (liveBusy || !liveTimer) return;
    if (typeof selSym === 'undefined' || !savedResult || selSym?.toUpperCase() !== savedResult.symbol?.toUpperCase() || selTf?.toUpperCase() !== savedResult.timeframe || window.ndsChartView?.getDisplayContext()?.style !== 'candles') {
      clearChart();
      if (panel) panel.querySelector('[data-live-status]').textContent = text('Select the trained symbol and timeframe on a standard-candle chart.', 'نماد و تایم‌فریم آموزش‌دیده را در چارت کندل معمولی انتخاب کنید.');
      return;
    }
    liveBusy = true;
    try {
      const response = await fetch('/api/market-outcomes/live?' + new URLSearchParams({symbol: selSym, timeframe: selTf}), {cache: 'no-store'});
      if (response.status === 404) throw new Error(text('Live analysis is unavailable. Restart the application to load the latest server.', 'تحلیل زنده در دسترس نیست. برنامه را برای بارگذاری سرور جدید دوباره اجرا کنید.'));
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Live analysis unavailable');
      if (!liveTimer) return;
      liveResult = result;
      chartUpdate();
      if (panel) {
        panel.querySelector('[data-live-status]').textContent = `${isStale(result) ? text('Broker data is stale', 'دادهٔ بروکر قدیمی است') : text('Latest closed broker candle', 'آخرین کندل بستهٔ بروکر')}: ${date(result.latest_time)} · ${text('Scores are not calibrated or profit.', 'امتیازها کالیبره‌شده یا سود نیستند.')}`;
        render(result, true);
      }
    } catch (error) {
      liveResult = null; clearChart();
      if (panel) panel.querySelector('[data-live-status]').textContent = error.message;
    } finally { liveBusy = false; }
  }

  function render(result, live = false) {
    const labels = {
      buy_target: text('Buy target reached', 'رسیدن Buy به هدف'),
      sell_target: text('Sell target reached', 'رسیدن Sell به هدف'),
      poc_touch: text('Touch frozen POC', 'برخورد با POC ثابت‌شده'),
      ib_high_touch: text('Touch IB high', 'برخورد با سقف IB'),
      ib_low_touch: text('Touch IB low', 'برخورد با کف IB'),
      buy_then_sell: text('Buy target, then Sell target', 'هدف Buy، سپس هدف Sell'),
      sell_then_buy: text('Sell target, then Buy target', 'هدف Sell، سپس هدف Buy'),
      both_same_bar: text('Both targets in one candle; order unknown', 'هر دو هدف در یک کندل؛ ترتیب نامشخص'),
    };
    const rows = Object.entries(labels).map(([key, label]) => {
      const event = result.events[key];
      return `<tr><td>${label}</td><td>${percent(event.model_probability)}</td><td>${percent(event.regime_test_rate)}</td><td>${percent(event.test_base_rate)}</td><td>${event.test_brier.toFixed(3)}</td></tr>`;
    }).join('');
    const resultBox = panel.querySelector('[data-result]');
    resultBox.innerHTML = `<p>${text('Latest saved observation', 'آخرین دادهٔ ذخیره‌شده')}: ${date(result.latest_time)} · ${result.latest_close} · XAUUSD M15${result.latest_is_last_row ? '' : ` · ${text('latest usable row is older than the last saved row', 'آخرین ردیف قابل استفاده قدیمی‌تر از آخرین داده است')}`}</p><p>${text('Result settings', 'تنظیمات این نتیجه')}: ${result.config.target_pips} ${text('target pips', 'پیپ هدف')} · ${result.config.pip_size} ${text('per pip', 'قیمت هر پیپ')} · ${result.config.spread_pips + result.config.commission_pips + result.config.slippage_pips} ${text('cost pips', 'پیپ هزینه')} · ${result.config.horizon} ${text('candles', 'کندل')} · IB ${result.config.ib} · K ${result.config.k}</p><p>${text('Train / independent test samples', 'نمونه‌های آموزش / آزمون مستقل')}: ${result.train_samples.toLocaleString()} / ${result.test_samples.toLocaleString()} · ${text('matching regime samples in test', 'نمونه‌های گروه مشابه در آزمون')}: ${result.matching_test_samples.toLocaleString()}</p><p>${text('Test period', 'بازهٔ آزمون')}: ${date(result.test_start)} — ${date(result.test_end)}</p><table><thead><tr><th>${text('Event', 'رویداد')}</th><th>${text('Model estimate', 'تخمین مدل')}</th><th>${text('Similar regime history', 'تاریخچهٔ گروه مشابه')}</th><th>${text('Test base rate', 'نرخ کل آزمون')}</th><th>Brier ↓</th></tr></thead><tbody>${rows}</tbody></table><p>${text('Regime history is an observed test-set frequency, not a second prediction. Estimates are not calibrated; Brier measures probability error on the independent test (lower is better).', 'تاریخچهٔ گروه، فراوانی مشاهده‌شده در آزمون است، نه پیش‌بینی دوم. تخمین‌ها کالیبره نشده‌اند؛ Brier خطای احتمال در آزمون مستقل است و مقدار کمتر بهتر است.')}</p>`;
    const graphic = document.createElement('section');
    graphic.className = 'outcome-graphic';
    graphic.innerHTML = `<div class="outcome-graphic-head"><div><strong>${live ? text('LIVE MODEL ESTIMATES', 'تخمین زندهٔ مدل') : text('LATEST SAVED MODEL ESTIMATES', 'تخمین آخرین دادهٔ ذخیره‌شده')}</strong><div>${date(result.latest_time)} · XAUUSD M15 · ${text('Cluster', 'گروه')} ${result.cluster}</div></div><span>${text('Historical test comparison', 'مقایسه با آزمون تاریخی')}</span></div><div class="outcome-legend"><span>● ${text('Model', 'مدل')}</span><span>● ${text('Similar regime', 'گروه مشابه')}</span><span>● ${text('Test base rate', 'کل آزمون')}</span></div><div class="outcome-grid">${Object.entries(labels).map(([key, label], index) => {
      const event = result.events[key], color = ['#6ce3b5','#ff899a','#ffd27a','#86c8ff','#b7a2ff','#e8a4dd','#ffbb91','#b8c4d9'][index];
      const bar = (name, value, tint) => `<div class="outcome-bar"><span>${name}</span><div class="outcome-track"><i style="width:${value == null ? 0 : Math.max(0, Math.min(100, value * 100))}%;background:${tint}"></i></div><b>${percent(value)}</b></div>`;
      return `<article class="outcome-card" style="--accent:${color}"><div class="outcome-card-title"><span>${label}</span><strong>${percent(event.model_probability)}</strong></div><div class="outcome-caption">${text('MODEL ESTIMATE', 'تخمین مدل')}</div>${bar(text('Model', 'مدل'), event.model_probability, color)}${bar(text('Similar', 'مشابه'), event.regime_test_rate, '#a397d5')}${bar(text('Test', 'آزمون'), event.test_base_rate, '#7698b8')}<div class="outcome-sub">Brier ${event.test_brier.toFixed(3)} <span>↓ ${text('test error', 'خطای آزمون')}</span></div></article>`;
    }).join('')}</div></section>`;
    resultBox.prepend(graphic);
    const walker = document.createTreeWalker(resultBox, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) walker.currentNode.nodeValue = walker.currentNode.nodeValue.replaceAll('XAUUSD M15', result.symbol + ' ' + result.timeframe);
    const first = resultBox.querySelector('p');
    if (live && first) first.textContent = `${text('Latest closed broker candle', 'آخرین کندل بستهٔ بروکر')}: ${date(result.latest_time)} · ${result.latest_close} · ${result.symbol} ${result.timeframe}`;
  }

  async function update() {
    if (!panel || panel.hidden) return;
    try {
      const response = await fetch('/api/market-outcomes/status', {cache: 'no-store'});
      const state = await response.json();
      if (!response.ok) throw new Error(state.error || 'Status unavailable');
      panel.querySelector('[data-status]').textContent = `${state.message} · ${state.progress}%${state.error ? ` · ${state.error}` : ''}`;
      panel.querySelector('[data-run]').disabled = state.running;
      if (state.result && typeof selSym !== 'undefined' && state.result.symbol?.toUpperCase() === selSym?.toUpperCase() && state.result.timeframe === selTf?.toUpperCase()) { savedResult = state.result; if (!liveResult) render(state.result); }
      else if (state.result && !state.running) { savedResult = null; panel.querySelector('[data-result]').replaceChildren(); }
      if (state.running && !timer) timer = setInterval(update, 2000);
      if (!state.running && timer) { clearInterval(timer); timer = null; }
    } catch (error) { panel.querySelector('[data-status]').textContent = error.message; }
  }

  function open() {
    if (!panel) {
      panel = document.createElement('section');
      panel.id = 'market-outcome-research';
      panel.style.cssText = 'position:fixed;z-index:1500;left:7%;top:6%;width:min(1100px,80vw);height:76vh;box-sizing:border-box;overflow:auto;background:#101b2b;color:#e0eafa;border:1px solid #7f9ab5;border-radius:10px;box-shadow:0 12px 50px #000b;padding:18px;font:13px sans-serif';
      document.body.append(panel);
    }
    panel.hidden = false;
    // Keep the panel's existing layout; the language switch changes copy only.
    panel.dir = 'ltr';
    panel.innerHTML = `<style>#market-outcome-research input,#market-outcome-research select{width:95px;padding:5px;background:#14243b;color:white;border:1px solid #617a98;border-radius:4px}#market-outcome-research label{display:grid;gap:4px}#market-outcome-research .outcome-controls{display:flex;flex-wrap:wrap;gap:14px;margin:15px 0}#market-outcome-research button{padding:7px 12px;color:#e8e2f8;background:#37344d;border:1px solid #9487a7;border-radius:6px;cursor:pointer}#market-outcome-research table{border-collapse:collapse;width:100%;margin:12px 0}#market-outcome-research th,#market-outcome-research td{padding:7px;text-align:start;border-bottom:1px solid #354761}#market-outcome-research p{line-height:1.6;margin:9px 0}</style><div style="display:flex;justify-content:space-between;align-items:center"><h2>${text('AMT + K-means · Historical outcomes', 'AMT و K-means · نتایج تاریخی')}</h2><button type="button" data-close>×</button></div><p>${text('Train on saved XAUUSD M15 history and test on a later period. POC and IB levels are frozen at the observation time.', 'آموزش با تاریخچهٔ ذخیره‌شدهٔ XAUUSD M15 و آزمون روی دورهٔ بعدی. سطح POC و IB در زمان مشاهده ثابت می‌شود.')}</p><div class="outcome-controls"><label>${text('Target (pips)', 'هدف (پیپ)')}<input data-target type="number" min="0.001" step="any" value="100"></label><label>${text('Price per pip', 'ارزش هر پیپ به قیمت')}<input data-pip type="number" min="0.000001" step="any" placeholder="${text('Required', 'لازم')}"></label><label>${text('Spread (pips)', 'اسپرد (پیپ)')}<input data-spread type="number" min="0" step="any" value="0"></label><label>${text('Round-trip commission (pips)', 'کمیسیون رفت‌وبرگشت (پیپ)')}<input data-commission type="number" min="0" step="any" value="0"></label><label>${text('Round-trip slippage (pips)', 'اسلیپیج رفت‌وبرگشت (پیپ)')}<input data-slippage type="number" min="0" step="any" value="0"></label><label>${text('Future candles', 'کندل‌های آینده')}<input data-horizon type="number" min="1" max="100" value="20"></label><label>${text('Session start UTC', 'شروع سشن UTC')}<input data-session type="number" min="0" max="23" value="1"></label><label>IB (${text('minutes', 'دقیقه')})<select data-ib><option>30</option><option selected>60</option><option>90</option><option>120</option></select></label><label>K<select data-k><option>2</option><option>3</option><option selected>4</option><option>5</option><option>6</option><option>7</option><option>8</option></select></label></div><p>${text('Target hits use candle highs/lows after the reference close; the required move includes the entered costs. There is no stop-loss, and both Buy and Sell targets can be hit in the same window. These are target-hit estimates, not realized profit or trade recommendations.', 'برخورد به هدف با سقف و کف کندل‌های پس از بسته‌شدن مرجع محاسبه و هزینه‌های واردشده به فاصلهٔ هدف اضافه می‌شود. حد ضرر لحاظ نشده و هر دو هدف Buy و Sell ممکن است در یک بازه لمس شوند. این اعداد احتمال رسیدن به هدف‌اند، نه سود تحقق‌یافته یا توصیهٔ معامله.')}</p><button type="button" data-run>${text('Train and test', 'آموزش و آزمون')}</button><p data-status role="status"></p><div data-result></div>`;
    const graphicStyle = document.createElement('style');
    window.makeChartPanelDraggable?.(panel, panel.querySelector('div'));
    panel.querySelectorAll('select option').forEach(option => { option.value = option.textContent; });
    graphicStyle.textContent = '#market-outcome-research .outcome-graphic{margin:16px 0;padding:16px;border:1px solid #667caa;border-radius:12px;background:linear-gradient(135deg,#182541,#101c30)}#market-outcome-research .outcome-graphic-head{display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;color:#afc4e7}#market-outcome-research .outcome-graphic-head strong{color:#cbbaff;letter-spacing:.08em}#market-outcome-research .outcome-legend{display:flex;gap:16px;margin:13px 0;color:#aebfd8;font-size:11px}#market-outcome-research .outcome-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:10px}#market-outcome-research .outcome-card{padding:12px;border:1px solid #354766;border-top:2px solid var(--accent);border-radius:9px;background:#0e192b}#market-outcome-research .outcome-card-title{display:flex;justify-content:space-between;gap:8px;min-height:30px;color:#dce7f7}#market-outcome-research .outcome-card-title strong{font-size:20px;color:var(--accent)}#market-outcome-research .outcome-track{height:5px;margin:6px 0;background:#293951;border-radius:5px;overflow:hidden}#market-outcome-research .outcome-track i{height:100%;display:block;border-radius:5px}#market-outcome-research .outcome-sub{display:flex;justify-content:space-between;gap:5px;color:#aabbd2;font-size:10px}';
    graphicStyle.textContent += '#market-outcome-research .outcome-graphic{background:linear-gradient(145deg,#172943,#101a30);border-color:#405c7d;box-shadow:0 10px 28px #050d1b80}#market-outcome-research .outcome-graphic-head{align-items:center;padding-bottom:12px;border-bottom:1px solid #334c68}#market-outcome-research .outcome-graphic-head strong{font-size:15px}#market-outcome-research .outcome-graphic-head>span{padding:7px 11px;border:1px solid #435d79;border-radius:20px;background:#17283e;font-size:11px}#market-outcome-research .outcome-grid{grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px}#market-outcome-research .outcome-card{padding:15px;background:linear-gradient(145deg,#16263c,#101b2d);box-shadow:0 5px 16px #0003}#market-outcome-research .outcome-card-title{align-items:start;min-height:30px;font-weight:600}#market-outcome-research .outcome-card-title strong{font-size:23px;white-space:nowrap}#market-outcome-research .outcome-caption{font-size:10px;color:#9eacc4;letter-spacing:.06em;margin:0 0 12px}#market-outcome-research .outcome-bar{display:grid;grid-template-columns:55px minmax(45px,1fr) 48px;align-items:center;gap:8px;margin:7px 0;color:#bccce0;font-size:11px}#market-outcome-research .outcome-bar b{text-align:end;color:#e4edfa;font-variant-numeric:tabular-nums}#market-outcome-research .outcome-track{height:7px;margin:0;background:#30445e}#market-outcome-research .outcome-sub{justify-content:flex-start;margin-top:12px;padding-top:8px;border-top:1px solid #30415a}#market-outcome-research .outcome-sub span{color:#8399b5}';
    panel.append(graphicStyle);
    const liveButton = document.createElement('button');
    liveButton.type = 'button'; liveButton.dataset.live = ''; liveButton.setAttribute('aria-pressed', String(!!liveTimer));
    liveButton.textContent = liveTimer ? text('Live on chart: On', 'نمایش زنده روی چارت: روشن') : text('Live on chart: Off', 'نمایش زنده روی چارت: خاموش');
    panel.querySelector('[data-run]').after(liveButton);
    const liveStatus = document.createElement('p'); liveStatus.dataset.liveStatus = ''; liveStatus.setAttribute('role', 'status');
    liveButton.after(liveStatus);
    liveButton.onclick = () => {
      if (liveTimer) { stopLive(); if (savedResult) render(savedResult); return; }
      if (!savedResult) { liveStatus.textContent = text('Train and test the model first.', 'ابتدا مدل را آموزش و آزمون کنید.'); return; }
      liveButton.textContent = text('Live on chart: On', 'نمایش زنده روی چارت: روشن'); liveButton.setAttribute('aria-pressed', 'true');
      liveTimer = setInterval(refreshLive, 20000); refreshLive();
    };
    const lotLabel = document.createElement('label');
    lotLabel.innerHTML = `${text('Position size (lots)', 'حجم (لات)')}<input data-lots type="number" min="0.001" step="any" value="1">`;
    panel.querySelector('.outcome-controls').append(lotLabel);
    const commissionLabel = document.createElement('label');
    commissionLabel.innerHTML = `${text('Commission per lot (account currency)', 'کمیسیون هر لات (ارز حساب)')}<input data-commission-money type="number" min="0" step="any" placeholder="${text('Optional', 'اختیاری')}">`;
    panel.querySelector('.outcome-controls').append(commissionLabel);
    const specLine = document.createElement('p');
    panel.querySelector('.outcome-controls').after(specLine);
    let spec = null;
    function updateSpec() {
      if (!spec) return;
      const pip = Number(panel.querySelector('[data-pip]').value);
      const target = Number(panel.querySelector('[data-target]').value);
      const lots = Number(panel.querySelector('[data-lots]').value);
      const money = spec.tick_size > 0 && spec.tick_value > 0 ? target * pip / spec.tick_size * spec.tick_value * lots : null;
      const currency = spec.currency || text('account currency (not confirmed)', 'ارز حساب (تأیید نشده)');
      specLine.textContent = `${text('Source', 'منبع')}: ${spec.source === 'broker' ? text('connected broker', 'بروکر متصل') : text('saved broker specifications', 'مشخصات ذخیره‌شدهٔ بروکر')} · ${text('Point', 'پوینت')}: ${spec.point} · ${text('Suggested pip', 'پیپ پیشنهادی')}: ${spec.suggested_pip_size} · ${target} ${text('pips', 'پیپ')} = ${(target * pip).toFixed(4)} ${text('price units', 'واحد قیمت')}${money == null ? '' : ` ≈ ${money.toFixed(2)} ${currency} / ${lots} ${text('lots before costs', 'لات قبل از هزینه')}`}. ${text('Pip convention and tick value can vary; check and edit the pip size.', 'تعریف پیپ و ارزش تیک ممکن است متفاوت باشد؛ مقدار پیپ را بررسی و در صورت نیاز تغییر دهید.')}`;
    }
    panel.querySelectorAll('[data-pip],[data-target],[data-lots]').forEach(input => input.addEventListener('input', updateSpec));
    function convertCommission() {
      const amount = panel.querySelector('[data-commission-money]').value;
      const pip = Number(panel.querySelector('[data-pip]').value);
      if (amount !== '' && spec?.tick_value > 0 && spec?.tick_size > 0 && pip > 0) {
        panel.querySelector('[data-commission]').value = (Number(amount) * spec.tick_size / spec.tick_value / pip).toFixed(4);
      }
    }
    panel.querySelector('[data-commission-money]').addEventListener('input', convertCommission);
    panel.querySelector('[data-pip]').addEventListener('input', convertCommission);
    const selectedSymbol = typeof selSym === 'undefined' ? '' : selSym, selectedTimeframe = typeof selTf === 'undefined' ? '' : selTf.toUpperCase();
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) walker.currentNode.nodeValue = walker.currentNode.nodeValue.replaceAll('XAUUSD M15', (selectedSymbol || '—') + ' ' + (selectedTimeframe || '—'));
    fetch('/api/market-outcomes/spec?' + new URLSearchParams({symbol: selectedSymbol}), {cache:'no-store'}).then(response => { if (!response.ok) throw new Error('unavailable'); return response.json(); }).then(data => {
      spec = data;
      const pipInput = panel.querySelector('[data-pip]');
      if (!pipInput.value) pipInput.value = data.suggested_pip_size;
      convertCommission();
      updateSpec();
    }).catch(() => { specLine.textContent = text('Broker specifications unavailable; enter the pip size manually.', 'مشخصات بروکر در دسترس نیست؛ ارزش هر پیپ را دستی وارد کنید.'); });
    panel.querySelector('[data-close]').onclick = () => { panel.hidden = true; clearInterval(timer); timer = null; };
    panel.querySelector('[data-run]').onclick = async () => {
      stopLive(); savedResult = null;
      const field = name => panel.querySelector(`[data-${name}]`).value;
      if (!field('pip')) { panel.querySelector('[data-status]').textContent = text('Enter the broker’s price per pip.', 'ارزش هر پیپ در بروکر را وارد کنید.'); return; }
      if (!selectedSymbol || selectedSymbol !== selSym || selectedTimeframe !== selTf?.toUpperCase()) { panel.querySelector('[data-status]').textContent = text('Reopen this panel on the intended symbol and timeframe.', 'پنل را در چارت نماد و تایم‌فریم مورد نظر دوباره باز کنید.'); return; }
      const payload = {symbol:selectedSymbol,timeframe:selectedTimeframe,target_pips:Number(field('target')),pip_size:Number(field('pip')),spread_pips:Number(field('spread')),commission_pips:Number(field('commission')),slippage_pips:Number(field('slippage')),horizon:Number(field('horizon')),session:Number(field('session')),ib:Number(field('ib')),k:Number(field('k'))};
      panel.querySelector('[data-run]').disabled = true;
      panel.querySelector('[data-result]').replaceChildren();
      try {
        const response = await fetch('/api/market-outcomes', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Training failed');
        await update();
      } catch (error) { panel.querySelector('[data-status]').textContent = error.message; panel.querySelector('[data-run]').disabled = false; }
    };
    update();
  }
  window.marketOutcomes = {open, update: chartUpdate};
})();
