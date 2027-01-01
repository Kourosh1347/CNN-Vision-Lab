(function (root) {
  'use strict';

  function project(values, horizon, mode = 'anchored') {
    const count = values.length;
    if (count < 4 || !values.every(Number.isFinite) || !['anchored', 'least-squares'].includes(mode)) return null;
    const entry = values[count - 1];
    const matrix = Array.from({length: 4}, () => Array(5).fill(0));
    for (let index = 0; index < count; index++) {
      const x = (index - count + 1) / (count - 1);
      const powers = [1, x, x * x, x * x * x];
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 4; col++) matrix[row][col] += powers[row] * powers[col];
        matrix[row][4] += powers[row] * (values[index] - entry);
      }
    }
    for (let col = 0; col < 4; col++) {
      let pivot = col;
      for (let row = col + 1; row < 4; row++) if (Math.abs(matrix[row][col]) > Math.abs(matrix[pivot][col])) pivot = row;
      if (Math.abs(matrix[pivot][col]) < 1e-12) return null;
      [matrix[col], matrix[pivot]] = [matrix[pivot], matrix[col]];
      const divisor = matrix[col][col];
      for (let item = col; item < 5; item++) matrix[col][item] /= divisor;
      for (let row = 0; row < 4; row++) if (row !== col) {
        const factor = matrix[row][col];
        for (let item = col; item < 5; item++) matrix[row][item] -= factor * matrix[col][item];
      }
    }
    const coefficients = matrix.map(row => row[4]);
    return Array.from({length: count + horizon}, (_, position) => {
      const x = (position - count + 1) / (count - 1);
      return entry + (mode === 'least-squares' ? coefficients[0] : 0) + coefficients[1] * x + coefficients[2] * x * x + coefficients[3] * x * x * x;
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = {project};
  if (typeof document === 'undefined') return;

  const host = document.getElementById('tvchart');
  const button = document.getElementById('btnCubicLive');
  if (!host || !button || typeof chart === 'undefined' || !chart) return;
  const canvas = document.createElement('canvas');
  Object.assign(canvas.style, {position: 'absolute', inset: '0', pointerEvents: 'none', zIndex: '8'});
  host.appendChild(canvas);
  const panel = document.createElement('div');
  panel.hidden = true;
  Object.assign(panel.style, {position: 'absolute', right: '82px', top: '10px', zIndex: '20', background: '#171326', border: '1px solid #bb99ff', borderRadius: '6px', color: '#eee', padding: '8px', font: '12px sans-serif', maxWidth: '320px'});
  panel.innerHTML = '<strong style="color:#d8b9ff">Cubic Live — experimental</strong><div style="margin:6px 0">Windows <input aria-label="First cubic window" type="number" min="4" max="300" value="9"> <input aria-label="Second cubic window" type="number" min="4" max="300" value="21"> <input aria-label="Third cubic window" type="number" min="4" max="300" value="30"> &nbsp; Future <input aria-label="Future candles" type="number" min="1" max="100" value="20"></div><div style="color:#9bb4ce">HLC3, closed candles only. Solid: fit; dashed: extrapolation. Not a CNN prediction or trading signal.</div><div class="cubic-status" style="margin-top:5px;color:#e0c887"></div>';
  panel.querySelectorAll('input').forEach(input => Object.assign(input.style, {width: '40px', background: '#242037', color: '#fff', border: '1px solid #695580'}));
  host.parentElement.appendChild(panel);
  root.makeChartPanelDraggable?.(panel, panel.querySelector('strong'));
  const inputs = [...panel.querySelectorAll('input')];
  const status = panel.querySelector('.cubic-status');
  const modeLabel = document.createElement('label');
  modeLabel.innerHTML = 'Curve <select aria-label="Cubic curve method"><option value="anchored">Anchored to last HLC3</option><option value="least-squares">Least-squares fit</option></select>';
  status.before(modeLabel);
  const mode = modeLabel.querySelector('select');
  panel.querySelector('div[style*="color:#9bb4ce"]').textContent = 'HLC3, closed candles only. Solid: selected curve; dashed: extrapolation. Anchored shifts the fit to last HLC3. Not a CNN prediction or trading signal.';
  const selectionButton = document.createElement('button');
  selectionButton.textContent = 'Mode: Live (click for GASF window)';
  selectionButton.setAttribute('aria-pressed', 'false');
  selectionButton.style.cssText = 'margin:5px 0;background:#302046;color:#eee;border:1px solid #bb99ff;border-radius:4px;padding:4px';
  status.before(selectionButton);
  const colors = ['#63b3ff', '#cf9aff', '#ffd261'];
  let enabled = false, curves = [], lastTime = null, signature = '', frame = null, useSelection = false, selectionTime = null;
  selectionButton.onclick = () => {
    useSelection = !useSelection;
    selectionButton.textContent = useSelection ? 'Mode: GASF window (click for Live)' : 'Mode: Live (click for GASF window)';
    selectionButton.setAttribute('aria-pressed', String(useSelection));
    signature = ''; update();
  };

  function schedule() {
    if (frame !== null) return;
    frame = requestAnimationFrame(() => { frame = null; draw(); });
  }

  function draw() {
    const width = host.clientWidth, height = host.clientHeight, ratio = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
    }
    const context = canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!enabled || !curves.length) return;
    const scale = chart.timeScale(), lastIndex = scale.timeToIndex(lastTime, false);
    if (lastIndex == null) return;
    context.save();
    context.beginPath(); context.rect(0, 0, Math.min(width, scale.width()), height); context.clip();
    curves.forEach(curve => {
      context.strokeStyle = curve.color; context.lineWidth = 2;
      for (const future of [false, true]) {
        context.setLineDash(future ? [6, 5] : []);
        context.beginPath();
        let started = false;
        const begin = future ? curve.count - 1 : 0;
        const end = future ? curve.values.length : curve.count;
        for (let index = begin; index < end; index++) {
          const x = scale.logicalToCoordinate(lastIndex + index - curve.count + 1);
          const y = cSeries.priceToCoordinate(curve.values[index]);
          if (x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)) { started = false; continue; }
          if (!started) { context.moveTo(x, y); started = true; } else context.lineTo(x, y);
        }
        context.stroke();
      }
    });
    context.restore();
  }

  function update() {
    if (!enabled) return;
    const view = window.ndsChartView?.getDisplayContext();
    if (!view || view.style !== 'candles') {
      curves = []; signature = ''; status.textContent = 'Switch to Candles to use this projection.'; schedule(); return;
    }
    const lengths = inputs.slice(0, 3).map(input => Math.max(4, Math.min(300, Math.floor(Number(input.value) || 4))));
    const horizon = Math.max(1, Math.min(100, Math.floor(Number(inputs[3].value) || 1)));
    let closed = view.bars.slice(0, -1);
    if (useSelection) {
      const anchor = closed.findIndex(bar => bar.time === selectionTime);
      if (anchor < 0) { curves = []; signature = ''; status.textContent = 'Open GASF and select a window ending on a closed candle.'; schedule(); return; }
      closed = closed.slice(0, anchor + 1);
    }
    const selected = closed.slice(-Math.max(...lengths));
    if (selected.length < Math.max(...lengths)) {
      curves = []; signature = ''; status.textContent = 'Not enough closed candles for these windows.'; schedule(); return;
    }
    const nextSignature = JSON.stringify([lengths, horizon, mode.value, selected.map(bar => [bar.time, bar.high, bar.low, bar.close])]);
    if (signature !== nextSignature) {
      signature = nextSignature; lastTime = selected[selected.length - 1].time;
      curves = lengths.map((count, index) => ({count, color: colors[index], values: project(selected.slice(-count).map(bar => (bar.high + bar.low + bar.close) / 3), horizon, mode.value)})).filter(curve => curve.values);
    }
    status.textContent = `${useSelection ? 'GASF window' : 'Latest closed candle'} · ${lengths[0]} blue · ${lengths[1]} purple · ${lengths[2]} yellow · ${horizon} future candles. Dashed lines are experimental extrapolations.`;
    schedule();
  }

  inputs.forEach(input => input.addEventListener('change', update));
  mode.addEventListener('change', update);
  chart.timeScale().subscribeVisibleLogicalRangeChange(schedule);
  new ResizeObserver(schedule).observe(host);
  host.addEventListener('pointermove', event => { if (enabled && event.buttons) schedule(); });
  host.addEventListener('wheel', () => { if (enabled) schedule(); }, {passive: true});
  root.liveCubic = {update, setSelection(time) {if (selectionTime === time) return; selectionTime = time; if (enabled && useSelection) update();}, showSelection() {
    enabled = true; useSelection = true; panel.hidden = false; button.setAttribute('aria-pressed', 'true');
    selectionButton.textContent = 'Mode: GASF window (click for Live)'; selectionButton.setAttribute('aria-pressed', 'true');
    signature = ''; update();
  }, toggle() {
    enabled = !enabled; panel.hidden = !enabled; button.setAttribute('aria-pressed', String(enabled));
    if (enabled) update(); else { curves = []; signature = ''; schedule(); }
  }};
})(typeof window !== 'undefined' ? window : globalThis);
