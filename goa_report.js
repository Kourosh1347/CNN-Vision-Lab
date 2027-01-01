const goaReport = (() => {
  let host, currentChart, activeReport;
  const style = document.createElement('style');
  style.textContent = `
    #goaReportHost {margin-top:18px; border:1px solid #467c8b; background:#10273c; border-radius:10px; padding:14px;}
    #goaReportHost h3 {margin:0 0 8px; color:#8fe8dc; font-size:17px;}
    #goaReportHost h4 {margin:14px 0 8px; color:#ffcf62; font-size:14px;}
    #goaReportHost .goa-report-upload {display:flex; flex-wrap:wrap; align-items:center; gap:8px;}
    #goaReportHost input[type=file] {width:auto; max-width:100%; color:#d6e7f5; border:0; padding:4px;}
    #goaReportHost .goa-report-status {color:#ffcc7a; margin:7px 0;}
    #goaReportHost .goa-results-grid {display:grid; grid-template-columns:repeat(auto-fit,minmax(160px,1fr)); gap:8px;}
    #goaReportHost .goa-result-card {border:1px solid #397182; border-radius:8px; padding:10px; background:#0b2032;}
    #goaReportHost .goa-result-card strong {display:block; font-size:20px; color:#80e5d0; direction:ltr; text-align:right;}
    #goaReportHost .goa-bar-row {display:grid; grid-template-columns:100px 1fr 55px; gap:8px; align-items:center; margin:8px 0; direction:ltr;}
    #goaReportHost .goa-track {height:13px; background:#294455; border-radius:8px; overflow:hidden;}
    #goaReportHost .goa-fill {height:100%; border-radius:8px;}
    #goaReportHost .goa-table-wrap {overflow:auto; max-height:300px; border:1px solid #345468;}
    #goaReportHost table {width:100%; border-collapse:collapse; font-size:12px; text-align:center; direction:ltr;}
    #goaReportHost th, #goaReportHost td {padding:7px; border-bottom:1px solid #345064; white-space:nowrap;}
    #goaReportHost th {position:sticky; top:0; background:#193c51;}
    #goaReportHost .goa-report-warning {color:#ffd082; margin-top:10px;}
  `;
  document.head.appendChild(style);
  const text = (element, value) => { element.textContent = value; return element; };
  const make = (tag, value, className) => {
    const element = document.createElement(tag);
    if (value !== undefined) text(element, String(value));
    if (className) element.className = className;
    return element;
  };
  const percent = value => (value * 100).toFixed(1) + '%';
  const validScore = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
  function validate(report) {
    if (!report || typeof report !== 'object' || typeof report.symbol !== 'string' || !report.symbol.trim() ||
        !Array.isArray(report.results) || !report.results.length || report.results.length > 1000 ||
        !Array.isArray(report.baseline_macro_f1) || !report.baseline_macro_f1.length ||
        !report.baseline_macro_f1.every(validScore)) throw new Error('ساختار گزارش GOA معتبر نیست. فایل goa_research_report.json را انتخاب کن.');
    for (const row of report.results) {
      if (!row || !['GOA-inspired', 'Random'].includes(row.method) || !Number.isInteger(row.trial) || row.trial < 1 ||
          !validScore(row.mean_macro_f1) || !Array.isArray(row.folds) || !row.folds.length || !row.folds.every(validScore) ||
          !['gasf_window', 'cubic_window', 'range_window', 'kernel', 'filters'].every(key => Number.isInteger(row[key]) && row[key] > 0)) {
        throw new Error('یکی از ردیف‌های گزارش معتبر نیست.');
      }
    }
    if (!['GOA-inspired', 'Random'].every(method => report.results.some(row => row.method === method)))
      throw new Error('گزارش باید نتایج هر دو روش GOA و Random را داشته باشد.');
    return report;
  }
  function mount(container, getCurrentChart) {
    host = container; currentChart = getCurrentChart;
    host.innerHTML = `<h3>📊 مشاهدهٔ نتیجهٔ Colab در برنامه</h3>
      <div class="goa-report-upload"><label for="goaReportFile">فایل گزارش JSON را انتخاب کن:</label><input type="file" id="goaReportFile" accept=".json,application/json"></div>
      <p class="goa-muted">فایل گزارش JSON هر نماد، همهٔ آزمون‌های CSV را هم دارد؛ گزارش‌های قبلی نیز قابل استفاده‌اند. نوت‌بوک ipynb برای اجرا در Colab است. گزارش فقط در مرورگر خوانده می‌شود.</p>
      <p class="goa-report-status" id="goaReportStatus" role="status"></p><div id="goaReportResult"></div>`;
    host.querySelector('#goaReportFile').addEventListener('change', importReport);
  }
  async function importReport(event) {
    const file = event.target.files[0], status = host.querySelector('#goaReportStatus');
    if (!file) return;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('حجم گزارش بیشتر از ۵ مگابایت است.');
      const report = validate(JSON.parse(await file.text()));
      activeReport = report;
      status.textContent = 'گزارش باز شد: ' + file.name;
      render();
    } catch (error) {
      activeReport = null;
      host.querySelector('#goaReportResult').replaceChildren();
      status.textContent = 'خطا در خواندن گزارش: ' + error.message;
    }
  }
  function render() {
    if (!activeReport || !host) return;
    const report = activeReport, result = host.querySelector('#goaReportResult');
    result.replaceChildren();
    const best = method => report.results.filter(row => row.method === method).reduce((winner, row) => row.mean_macro_f1 > winner.mean_macro_f1 ? row : winner);
    const goa = best('GOA-inspired'), random = best('Random');
    const baseline = report.baseline_macro_f1.reduce((sum, value) => sum + value, 0) / report.baseline_macro_f1.length;
    const chart = currentChart();
    const reportTimeframe = report.timeframe || 'M15';
    result.append(make('h4', 'خلاصهٔ گزارش ' + report.symbol + ' · ' + reportTimeframe));
    if (chart.symbol && report.symbol.toUpperCase() !== chart.symbol.toUpperCase())
      result.append(make('p', 'نماد گزارش با نماد فعلی چارت (' + chart.symbol + ') متفاوت است.', 'goa-report-warning'));
    if (chart.timeframe && reportTimeframe.toUpperCase() !== chart.timeframe.toUpperCase())
      result.append(make('p', 'تایم‌فریم گزارش با تایم‌فریم فعلی چارت (' + chart.timeframe + ') متفاوت است.', 'goa-report-warning'));
    const grid = make('div', undefined, 'goa-results-grid');
    for (const [label, value] of [['بهترین GOA', goa.mean_macro_f1], ['بهترین Random', random.mean_macro_f1], ['میانگین مدل پایه', baseline]]) {
      const card = make('div', undefined, 'goa-result-card'); card.append(make('span', label), make('strong', percent(value))); grid.append(card);
    }
    result.append(grid, make('p', 'Macro-F1: امتیاز متوازن سه کلاس؛ این اعداد سود یا درصد برد معاملات نیستند.', 'goa-muted'));
    for (const [label, value, color] of [['GOA', goa.mean_macro_f1, '#4cdbcc'], ['Random', random.mean_macro_f1, '#f8c857'], ['Baseline', baseline, '#9aaec2']]) {
      const row = make('div', undefined, 'goa-bar-row'), track = make('div', undefined, 'goa-track'), fill = make('div', undefined, 'goa-fill');
      fill.style.width = percent(value); fill.style.background = color; track.append(fill);
      row.append(make('span', label), track, make('b', percent(value))); result.append(row);
    }
    const difference = random.mean_macro_f1 - goa.mean_macro_f1;
    const outcome = Math.abs(difference) < 1e-12 ? 'دو روش در این اجرا برابر شده‌اند.' :
      (difference > 0 ? 'Random' : 'GOA') + ' در این اجرا ' + (Math.abs(difference) * 100).toFixed(2) + ' واحد درصد بالاتر است.';
    result.append(make('p', outcome + ' این مقایسهٔ اکتشافی برای اثبات برتری پایدار کافی نیست.'));
    result.append(make('h4', 'بهترین تنظیمات هر روش'));
    for (const [label, row] of [['GOA', goa], ['Random', random]])
      result.append(make('p', `${label}: GASF ${row.gasf_window} · Cubic ${row.cubic_window} · Range ${row.range_window} · Kernel ${row.kernel}×${row.kernel} · Filters ${row.filters} — آزمون ${row.trial}`, 'goa-muted'));
    result.append(make('h4', 'امتیاز پنج بخش زمانی بهترین تنظیم'));
    const folds = make('div', undefined, 'goa-table-wrap'), foldsTable = make('table');
    const foldHead = make('tr'); for (const title of ['Fold', 'GOA', 'Random', 'Baseline']) foldHead.append(make('th', title)); foldsTable.append(foldHead);
    const count = Math.max(goa.folds.length, random.folds.length, report.baseline_macro_f1.length);
    for (let index = 0; index < count; index++) {
      const row = make('tr');
      for (const value of [String(index + 1), validScore(goa.folds[index]) ? percent(goa.folds[index]) : '—', validScore(random.folds[index]) ? percent(random.folds[index]) : '—', validScore(report.baseline_macro_f1[index]) ? percent(report.baseline_macro_f1[index]) : '—']) row.append(make('td', value));
      foldsTable.append(row);
    }
    folds.append(foldsTable); result.append(folds);
    const details = make('details'); details.append(make('summary', 'نمایش همهٔ آزمایش‌ها (' + report.results.length + ')'));
    const wrapper = make('div', undefined, 'goa-table-wrap'), table = make('table'), header = make('tr');
    for (const title of ['Method', 'Trial', 'GASF', 'Cubic', 'Range', 'Kernel', 'Filters', 'Macro-F1']) header.append(make('th', title));
    table.append(header);
    for (const item of report.results) {
      const row = make('tr');
      for (const value of [item.method, item.trial, item.gasf_window, item.cubic_window, item.range_window, item.kernel, item.filters, percent(item.mean_macro_f1)]) row.append(make('td', value));
      table.append(row);
    }
    wrapper.append(table); details.append(wrapper); result.append(details);
    const meta = [];
    if (validScore(report.adr_multiplier) || (typeof report.adr_multiplier === 'number' && Number.isFinite(report.adr_multiplier))) meta.push('آستانه ADR: ' + percent(report.adr_multiplier));
    if (Number.isInteger(report.epochs)) meta.push('Epoch: ' + report.epochs);
    if (typeof report.reserved_start_utc === 'string') meta.push('شروع بخش کنارگذاشته‌شده: ' + report.reserved_start_utc);
    result.append(make('p', meta.join(' | '), 'goa-muted'));
    result.append(make('p', 'بخش کنارگذاشته‌شده هنوز آزمون نشده است. این گزارش جزئیات دقت هر کلاس و مدل قابل استفاده در Live را ندارد؛ از آن نمی‌توان فهمید Buy و Sell جداگانه چقدر خوب تشخیص داده شده‌اند.', 'goa-report-warning'));
  }
  return {mount, refresh: render};
})();
