/* Exploratory research panel; the downloaded notebook runs separately in Colab. */
const goaPanel = (() => {
  let panel;
  const style = document.createElement('style');
  style.textContent = `
    #goaResearch { position:fixed; z-index:9000; top:7%; left:50%; transform:translateX(-50%); width:min(940px,96vw); max-height:88vh; overflow:auto; direction:rtl; color:#eaf5ff; background:#0d1b30; border:1px solid #42c8c0; border-radius:14px; box-shadow:0 16px 70px #000b; font:14px/1.55 Tahoma,Arial,sans-serif; }
    #goaResearch * { box-sizing:border-box; } #goaResearch header {display:flex; justify-content:space-between; align-items:center; padding:14px 18px; background:#10355c;}
    #goaResearch h2 {margin:0; font-size:19px;} #goaResearch .goa-body {padding:16px 20px;}
    #goaResearch .goa-flow {display:grid; grid-template-columns:repeat(5,minmax(110px,1fr)); gap:8px; align-items:stretch; direction:rtl;}
    #goaResearch .goa-card {background:#133752; border:1px solid #36939e; border-radius:10px; padding:11px; text-align:center;}
    #goaResearch .goa-card b {display:block; color:#84e3da; font-size:15px;} #goaResearch .goa-gold {background:#433923; border-color:#f5be49;} #goaResearch .goa-gold b {color:#ffcf62;}
    #goaResearch .goa-note {margin:12px 0; padding:10px 12px; border-radius:8px; background:#142b43; color:#cbdcf1;}
    #goaResearch .goa-controls {display:flex; flex-wrap:wrap; gap:12px; align-items:end;}
    #goaResearch label {display:flex; flex-direction:column; gap:3px; color:#b8cde4;} #goaResearch input {width:95px; padding:7px; background:#071426; color:white; border:1px solid #54738c; border-radius:5px;}
    #goaResearch button, #goaResearch a {cursor:pointer; border-radius:7px; padding:9px 13px; border:1px solid #62d3ca; background:#167c80; color:#fff; text-decoration:none; font:inherit;}
    #goaResearch .goa-close {background:transparent; border-color:#6d8097; padding:2px 9px;} #goaResearch .goa-actions {display:flex; flex-wrap:wrap; gap:8px; margin-top:14px;} #goaResearch button:disabled {opacity:.5;}
    #goaResearch .goa-error {color:#ffb1a9; white-space:pre-wrap; min-height:1.5em;} #goaResearch .goa-muted {color:#adc3d9; font-size:12px;}
    @media(max-width:700px){#goaResearch .goa-flow{grid-template-columns:repeat(2,minmax(100px,1fr));}}
  `;
  document.head.appendChild(style);
  function create() {
    panel = document.createElement('section');
    panel.id = 'goaResearch'; panel.hidden = true;
    panel.setAttribute('aria-label', 'GOA research');
    panel.innerHTML = `<header><h2>🦗 پژوهش GOA و آموزش در Colab</h2><button class="goa-close" aria-label="بستن">×</button></header>
      <div class="goa-body">
        <div class="goa-note">نماد چارت: <b id="goaSymbol">—</b> | تایم‌فریم: <b id="goaTimeframe">—</b> &nbsp; <span class="goa-muted">برای این آزمایش تاریخچهٔ نماد و تایم‌فریم انتخابی لازم است.</span></div>
        <div class="goa-flow">
          <div class="goa-card"><b>۱. داده و برچسب</b>کندل‌ها + ADR<br>جهت ۲۰ کندل بعد</div>
          <div class="goa-card goa-gold"><b>۲. جست‌وجوی GOA</b>پنجره‌ها، کرنل و فیلترها</div>
          <div class="goa-card"><b>۳. آموزش مدل</b>GASF ← CNN<br>Adam وزن‌ها را یاد می‌گیرد</div>
          <div class="goa-card"><b>۴. ارزیابی زمانی</b>۵ بخش زمانی<br>Macro-F1 و مدل پایه</div>
          <div class="goa-card goa-gold"><b>۵. مقایسه منصفانه</b>GOA و جست‌وجوی تصادفی با تعداد آزمون برابر</div>
        </div>
        <div class="goa-note">↻ نتایج اعتبارسنجی به جست‌وجو بازمی‌گردند. ۱۵٪ پایانی تاریخچه کنار گذاشته می‌شود و این آزمایش آن را ارزیابی نمی‌کند.</div>
        <div class="goa-controls">
          <label>آستانه ADR (%)<input id="goaAdr" type="number" min="0.1" max="200" step="0.1" value="10"></label>
          <label>تعداد آزمون هر روش<input id="goaBudget" type="number" min="3" max="50" step="1" value="6"></label>
          <label>جمعیت GOA<input id="goaPopulation" type="number" min="2" max="50" step="1" value="3"></label>
          <label>Epoch هر مدل<input id="goaEpochs" type="number" min="1" max="20" step="1" value="1"></label>
        </div>
        <p class="goa-muted">پنجره GASF: ۸، ۱۳، ۲۱، ۳۲، ۴۸، ۶۴؛ Cubic: ۹، ۲۱، ۳۰، ۴۸؛ Range: ۱۰، ۲۰، ۴۰؛ کرنل: ۳ یا ۵. هر آزمون ۵ مدل آموزش می‌دهد؛ اجرای اولیه سبک و اکتشافی است.</p>
        <div class="goa-actions"><button id="goaDownload">⬇ ساخت نوت‌بوک Colab</button><a href="https://colab.research.google.com/" target="_blank" rel="noopener noreferrer">باز کردن Colab ↗</a></div>
        <p id="goaMessage" class="goa-error" role="status"></p>
        <div id="goaReportHost"></div>
        <div class="goa-note">مرحلهٔ بعدی: متخصص‌ها، هدف دامنه و بهینه‌سازی سود و ضرر هنوز در این نوت‌بوک اجرا نمی‌شوند. نتیجه سود یا مدل لایو نیست. تاریخچه داخل نوت‌بوک قرار می‌گیرد؛ با بارگذاری آن در Colab داده به Google ارسال می‌شود.</div>
      </div>`;
    document.body.appendChild(panel);
    window.makeChartPanelDraggable?.(panel, panel.querySelector('header'));
    panel.querySelector('.goa-close').onclick = toggle;
    panel.querySelector('#goaDownload').onclick = download;
    goaReport.mount(panel.querySelector('#goaReportHost'), current);
    for (const id of ['chartSymbolSelect', 'chartTimeframeSelect']) {
      document.getElementById(id)?.addEventListener('change', refreshSelection);
    }
  }
  function current() {
    return {symbol: document.getElementById('chartSymbolSelect')?.value || '', timeframe: document.getElementById('chartTimeframeSelect')?.value || ''};
  }
  function refreshSelection() {
    const selection = current();
    panel.querySelector('#goaSymbol').textContent = selection.symbol || 'انتخاب نشده';
    panel.querySelector('#goaTimeframe').textContent = selection.timeframe || 'انتخاب نشده';
    goaReport.refresh();
  }
  function toggle() {
    if (!panel) create();
    panel.hidden = !panel.hidden;
    document.getElementById('btnGOA')?.setAttribute('aria-pressed', String(!panel.hidden));
    if (!panel.hidden) refreshSelection();
  }
  async function download() {
    const button = panel.querySelector('#goaDownload'), message = panel.querySelector('#goaMessage');
    const selection = current();
    refreshSelection();
    const percent = Number(panel.querySelector('#goaAdr').value);
    const budget = Number(panel.querySelector('#goaBudget').value);
    const population = Number(panel.querySelector('#goaPopulation').value);
    const epochs = Number(panel.querySelector('#goaEpochs').value);
    if (!selection.symbol || !selection.timeframe || !Number.isFinite(percent) || percent <= 0 || percent > 200 || !Number.isInteger(budget) || budget < 3 || budget > 50 || !Number.isInteger(population) || population < 2 || population > budget || !Number.isInteger(epochs) || epochs < 1 || epochs > 20) {
      message.textContent = 'نماد، تایم‌فریم و مقادیر معتبر را انتخاب کن؛ جمعیت نباید از تعداد آزمون بیشتر باشد.'; return;
    }
    button.disabled = true; message.textContent = 'در حال آماده‌سازی تاریخچه و نوت‌بوک…';
    try {
      const query = new URLSearchParams({...selection, adr_multiplier:String(percent / 100), budget:String(budget), population:String(population), epochs:String(epochs)});
      const response = await fetch('/api/goa-notebook?' + query);
      if (!response.ok) { const error = await response.json(); throw new Error(error.error || 'Notebook creation failed'); }
      const blob = await response.blob(); const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'GOA_Research_' + encodeURIComponent(selection.symbol) + '_' + selection.timeframe + '.ipynb'; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      message.textContent = 'نوت‌بوک دانلود شد. Colab را باز کن، فایل را بارگذاری و سلول‌ها را به‌ترتیب اجرا کن.';
    } catch (error) { message.textContent = 'خطا: ' + error.message; }
    finally { button.disabled = false; }
  }
  return {toggle};
})();
