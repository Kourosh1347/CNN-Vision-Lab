(function (root) {
  'use strict';

  function calculate(bars, end, frame, priceScale) {
    if (![16, 32, 64].includes(frame) || !Number.isInteger(end) || end >= bars.length || end < frame - 1) return null;
    if (priceScale !== undefined && !(priceScale > 0)) return null;
    const selected = bars.slice(end - frame + 1, end + 1);
    if (selected.some(bar => !Number.isFinite(bar.high) || !Number.isFinite(bar.low) || bar.high < bar.low)) return null;
    const rawHigh = Math.max(...selected.map(bar => bar.high));
    const rawLow = Math.min(...selected.map(bar => bar.low));
    let usedScale = priceScale > 0 ? priceScale : 1;
    if (priceScale === undefined && rawHigh > 0 && rawHigh < 25) {
      while (rawHigh * usedScale < 25 && usedScale < 1e6) usedScale *= 10;
    }
    const high = rawHigh * usedScale;
    const low = rawLow * usedScale;
    const range = high - low;
    if (!Number.isFinite(high) || high < 25 || low < 0 || !(range > 0)) return null;
    let sr = 100;
    while (high >= 2.5 * sr) sr *= 10;
    let mmi = sr / 8, octaveCount = 1;
    while (range / mmi < 1.25) {
      mmi /= 8;
      if (++octaveCount > 12) return null;
    }
    const rangeMmi = range / mmi, height = rangeMmi < 3 ? 2 : rangeMmi < 5 ? 4 : 8;
    const allowed = height === 2 ? [0,1,2,3,4,5,6,7] : height === 4 ? [0,2,4,6] : [0,4];
    let best = null;
    for (let index = Math.floor(low / mmi) - 10; index <= Math.floor(high / mmi) + 10; index++) {
      const kind = ((index % 8) + 8) % 8;
      if (!allowed.includes(kind)) continue;
      const bottom = index * mmi, top = bottom + height * mmi;
      const error = Math.abs(high - top) + Math.abs(low - bottom), preference = kind === 0 || kind === 4 ? 0 : 1;
      if (!best || error < best.error || (error === best.error && (preference < best.preference || (preference === best.preference && bottom < best.bottom)))) best = {bottom, top, error, preference};
    }
    if (!best) return null;
    const bottom = best.bottom / usedScale, top = best.top / usedScale, step = (top - bottom) / 8;
    return {bottom, top, step, levels: Array.from({length: 9}, (_, index) => bottom + index * step), frame, sr, mmi, octaveCount, priceScale: usedScale, error: best.error / usedScale};
  }

  function describe(square, close, atr) {
    if (!square || !Number.isFinite(close) || !(atr > 0)) return null;
    let nearest = 0;
    for (let index = 1; index < square.levels.length; index++) if (Math.abs(close - square.levels[index]) < Math.abs(close - square.levels[nearest])) nearest = index;
    const position = (close - square.bottom) / (square.top - square.bottom);
    return {position, nearest, distance: (close - square.levels[nearest]) / atr, outside: position < 0 || position > 1, above: position > 1, below: position < 0};
  }

  const api = {calculate, describe};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.murreyMath = api;
  if (typeof document === 'undefined') return;

  const host = document.getElementById('tvchart'), button = document.getElementById('btnMurrey');
  if (!host || !button || typeof chart === 'undefined' || !chart) return;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:7';
  host.appendChild(canvas);
  const panel = document.createElement('div');
  panel.hidden = true;
  panel.style.cssText = 'position:absolute;right:82px;top:210px;z-index:20;background:#171326;border:1px solid #68c8ff;border-radius:6px;color:#eee;padding:8px;font:12px sans-serif;max-width:320px';
  panel.innerHTML = '<strong style="color:#8bd7ff">Murrey Math — experimental</strong><div style="margin:7px 0">Frame <select data-frame><option value="16">16</option><option value="32" selected>32</option><option value="64">64</option></select> closed candles <button class="settings-btn" data-selection>Use GASF window: Off</button></div><div data-status style="color:#d2e4f7;white-space:pre-line"></div><div style="color:#aebdd0;margin-top:6px">High/low includes wicks. Lines are a snapshot; time boundaries show the selected candle frame. Not a forecast.</div>';
  host.parentElement.appendChild(panel);
  root.makeChartPanelDraggable?.(panel, panel.querySelector('strong'));
  const frameInput = panel.querySelector('[data-frame]'), selectionButton = panel.querySelector('[data-selection]'), status = panel.querySelector('[data-status]');
  let enabled = false, useSelection = false, selectionTime = null, snapshot = null, pending = null;
  const getFrame = () => Number(frameInput.value);
  function schedule() {
    if (pending !== null) return;
    pending = requestAnimationFrame(() => { pending = null; draw(); });
  }
  function draw() {
    const width = host.clientWidth, height = host.clientHeight, ratio = root.devicePixelRatio || 1;
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio);
      canvas.style.width = width + 'px'; canvas.style.height = height + 'px';
    }
    const ctx = canvas.getContext('2d'); ctx.setTransform(ratio,0,0,ratio,0,0); ctx.clearRect(0,0,width,height);
    if (!enabled || !snapshot) return;
    const scale = chart.timeScale(), startIndex = scale.timeToIndex(snapshot.startTime, false), endIndex = scale.timeToIndex(snapshot.endTime, false);
    if (startIndex == null || endIndex == null) return;
    const startX = scale.logicalToCoordinate(startIndex), endX = scale.logicalToCoordinate(endIndex), right = Math.min(width, scale.width());
    if (!Number.isFinite(startX) || !Number.isFinite(endX)) return;
    const digits = snapshot.square.bottom < 20 ? 5 : 2;
    ctx.save(); ctx.beginPath(); ctx.rect(0,0,right,height); ctx.clip(); ctx.font = '11px sans-serif';
    snapshot.square.levels.forEach((level,index) => {
      const y = cSeries.priceToCoordinate(level); if (!Number.isFinite(y) || y < 0 || y > height) return;
      ctx.strokeStyle = index === 4 ? '#ffd36b' : index === 0 || index === 8 ? '#6de0e5' : '#7292b5';
      ctx.setLineDash(index === 4 ? [] : [4,4]); ctx.lineWidth = index === 4 ? 1.5 : 1;
      ctx.beginPath(); ctx.moveTo(Math.max(0,startX),y); ctx.lineTo(right,y); ctx.stroke();
      ctx.fillStyle = ctx.strokeStyle; ctx.fillText(`${index}/8  ${level.toFixed(digits)}`, Math.max(4,Math.min(right-95,startX+5)),y-3);
    });
    ctx.setLineDash([3,5]); ctx.strokeStyle = '#88cdef';
    for (const x of [startX,endX]) {ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,height);ctx.stroke();}
    ctx.restore();
  }
  function update() {
    if (!enabled) return;
    const view = root.ndsChartView?.getDisplayContext(), bars = view?.bars || [];
    if (view?.style !== 'candles') { snapshot = null; status.textContent = 'Switch to Candles for closed-candle Murrey levels.'; schedule(); return; }
    const end = useSelection ? bars.findIndex(bar => bar.time === selectionTime) : bars.length - 2;
    if (end < 0 || end >= bars.length - 1) {snapshot = null; status.textContent = 'Open GASF and select a window ending on a closed candle.'; schedule(); return;}
    const square = calculate(bars,end,getFrame());
    if (!square) {snapshot = null; status.textContent = 'Not enough valid bars, zero range, or negative prices.'; schedule(); return;}
    snapshot = {square,startTime:bars[end-getFrame()+1].time,endTime:bars[end].time};
    const close = bars[end].close, position = (close-square.bottom)/(square.top-square.bottom), digits = square.bottom < 20 ? 5 : 2;
    let nearest = 0; for(let index=1;index<9;index++) if(Math.abs(close-square.levels[index])<Math.abs(close-square.levels[nearest])) nearest=index;
    status.textContent = `${useSelection?'GASF input end':'Latest closed candle'} · ${getFrame()} bars\nSquare ${square.bottom.toFixed(digits)} – ${square.top.toFixed(digits)} · position ${(position*100).toFixed(1)}%\nNearest ${nearest}/8 · ${square.levels[nearest].toFixed(digits)}\nEnd: ${new Date((bars[end].sourceTime??bars[end].time)*1000).toISOString().slice(0,16)} UTC`;
    schedule();
  }
  selectionButton.setAttribute('aria-pressed','false');
  selectionButton.onclick = () => { useSelection = !useSelection; selectionButton.textContent = 'Use GASF window: ' + (useSelection ? 'On' : 'Off'); selectionButton.setAttribute('aria-pressed',String(useSelection)); update(); };
  frameInput.onchange = () => {update();root.gasfView?.refresh();};
  chart.timeScale().subscribeVisibleLogicalRangeChange(schedule);
  new ResizeObserver(schedule).observe(host);
  host.addEventListener('pointermove', event => {if(enabled && event.buttons) schedule();});
  host.addEventListener('wheel', () => {if(enabled) schedule();}, {passive:true});
  root.murreyOverlay = {getFrame, update, setSelection(time) {if(selectionTime === time) return; selectionTime = time; if(enabled && useSelection) update();}, toggle() {enabled = !enabled;panel.hidden = !enabled;button.setAttribute('aria-pressed',String(enabled));if(enabled)update();else {snapshot=null;schedule();}}};
})(typeof window !== 'undefined' ? window : globalThis);
