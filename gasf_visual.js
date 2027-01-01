(() => {
  const button=document.getElementById('btnGasfVisual');
  const panel=document.createElement('section');
  panel.style.cssText='position:fixed;z-index:80;inset:4vh 3vw;background:#111827;color:#e8ecf5;border:1px solid #b3ffd9;border-radius:8px;display:none;overflow:auto;font:13px Segoe UI,sans-serif;box-shadow:0 8px 35px #000a';
  panel.innerHTML=`<style>#gasfVisualPanel button:disabled{opacity:.38;cursor:not-allowed}#gasfVisualPanel [data-layout]{display:grid;grid-template-columns:minmax(420px,1fr) minmax(300px,42%);gap:12px}#gasfVisualPanel [data-images] canvas{max-width:120px;max-height:120px} @media(max-width:1000px){#gasfVisualPanel [data-layout]{grid-template-columns:1fr}}</style><header style="padding:10px;background:#203b34;border-bottom:2px solid #b3ffd9;display:flex;justify-content:space-between"><strong>GASF Visual Review</strong><button data-close>Close</button></header>
    <div style="padding:12px;display:grid;gap:10px">
    <div data-layout><div style="display:grid;gap:8px;align-content:start">
    <label>History source <select data-dataset><option value="downloaded">Downloaded history for chart symbol (M15)</option><option value="existing">Legacy XAUUSD M15 history</option></select></label><div data-source>Loading history...</div>
    <div style="display:flex;gap:10px;align-items:end;flex-wrap:wrap">
      <label>From UTC<br><input data-from type="datetime-local"></label><label>To UTC<br><input data-to type="datetime-local"></label>
      <label>Window<br><input data-window type="number" min="4" max="100" value="32" style="width:65px"></label>
      <label>Future candles<br><input data-horizon type="number" min="1" max="500" value="20" style="width:65px"></label>
      <label>Chart history<br><input data-context type="number" min="32" max="500" value="150" style="width:65px"></label>
      <label>Beyond horizon<br><input data-beyond type="number" min="0" max="200" value="30" style="width:65px"></label>
      <label>Chart view<br><select data-chart-style><option value="candles">Candles</option><option value="renko">Renko (display only)</option></select></label>
    </div>
    <div><label><input type="checkbox" data-compare> Compare CNN prediction</label> <label><input type="checkbox" data-errors> Only incorrect predictions</label> <label><input type="checkbox" data-projection> Cubic HLC3 curves (experimental, candles only)</label> <label>Cubic windows <input data-cubic-short type="number" min="4" max="100" value="9" style="width:45px"> / <input data-cubic-medium type="number" min="4" max="100" value="21" style="width:45px"> / <input data-cubic-long type="number" min="4" max="100" value="30" style="width:45px"></label></div>
    <div><label style="color:#ffd36b"><input type="checkbox" data-poc> Daily profile</label> <select data-profile-day aria-label="Profile day"><option value="current">Current day to input end</option><option value="previous">Previous completed day</option></select> <label style="color:#a8c7ff"><input type="checkbox" data-ob> Order blocks</label> <label style="color:#e1c2ff"><input type="checkbox" data-nearest> Nearest historical levels</label> <select data-lookback aria-label="Previous observed days"><option value="1">1 previous day</option><option value="5" selected>5 previous days</option><option value="10">10 previous days</option><option value="20">20 previous days</option></select> <span style="color:#9bacc0">Click a line or zone for details.</span></div>
    <div style="display:flex;gap:7px;flex-wrap:wrap;align-items:center"><button data-start title="Start at the beginning of the selected date range" aria-label="Start / Reset" style="background:#ffad45;color:#171717;border:0;border-radius:5px;padding:7px 12px;font-weight:700">↺ Start / Reset</button><button data-prev disabled title="Previous sample" aria-label="Previous" style="background:#76b9ff;color:#102438;border:0;border-radius:5px;padding:7px 12px">⏮</button><button data-next disabled title="Next sample" aria-label="Next" style="background:#8cc5ff;color:#102438;border:0;border-radius:5px;padding:7px 12px">⏭</button><button data-play disabled title="Play" aria-label="Play" style="background:#71deb2;color:#102c23;border:0;border-radius:5px;padding:7px 12px">▶</button><button data-pause disabled title="Pause" aria-label="Pause" style="background:#e6c776;color:#302714;border:0;border-radius:5px;padding:7px 12px">⏸</button><select data-speed aria-label="Playback speed" title="Playback speed" style="background:#32234f;color:#f4eaff;border:1px solid #a882ef;border-radius:5px;padding:6px"><option value="1000" selected>◴ 1x</option><option value="500">◴ 2x</option><option value="250">◴ 4x</option></select><button data-save disabled title="Save current GASF sample" style="background:#c6a5ff;color:#24143b;border:0;border-radius:5px;padding:7px 12px;font-weight:700">💾 Save sample</button></div>
    <div data-status style="color:#b3ffd9;white-space:pre-wrap;height:110px;overflow-y:auto;overflow-wrap:anywhere"></div>
    </div><div style="display:grid;gap:8px;align-content:start"><div>GASF features: <span data-features></span></div>
    <div><label>Display <select data-mode><option value="grid">Separate features</option><option value="rgb">RGB composite</option></select></label> <label>Normalization <select data-normalization><option value="atr3">Fixed ATR × 3</option><option value="legacy">Legacy min/max</option></select></label> <span data-rgb hidden>R <select data-red></select> G <select data-green></select> B <select data-blue></select></span></div>
    <div data-feature-info style="color:#aebdd0;font-size:11px">ATR × 3 uses simple ATR14; historical labels retain their Wilder ATR and 0.5 threshold. POC, TPO and OB distances always use fixed ATR × 3, including in Legacy mode. Features use source candles even in Renko view. POC estimates tick volume; TPO uses 30-minute brackets. These features require 334 prior M15 candles. Masks show availability. Display does not change the existing CNN.</div>
    <div data-images style="display:flex;gap:8px;flex-wrap:wrap"></div></div></div>
    <div style="color:#aebdd0">Mouse wheel: zoom · Drag: move chart · Double-click: reset view</div><canvas data-chart width="1200" height="420" style="width:100%;height:420px;background:#080d16;cursor:grab;touch-action:none"></canvas>
    <div data-nearest-info style="min-height:18px;color:#e1c2ff"></div><div data-overlay-info style="height:34px;overflow:auto;color:#d6e1ef">Daily profile and order blocks are calculated at the input end; tick-volume profile is an estimate.</div>
    <div data-dates style="display:flex;justify-content:space-between;color:#b8c9de;font-size:11px"></div>
    <div style="color:#aebdd0">Historical labels use future candle closes. Renko is for display only: bricks use candle closes and a fixed box of ATR(14) at the input end; intrabar paths are estimated. GASF, labels and CNN inputs remain candles. This is not model training, a trading backtest or a live prediction. No costs are included.</div>
    </div>`;
  panel.id='gasfVisualPanel';document.body.append(panel);
  window.makeChartPanelDraggable?.(panel, panel.querySelector('header'));
  panel.querySelector('[data-feature-info]').textContent='Labels: 20% of ADR from 20 prior observed UTC days. GASF normalization uses simple ATR14 × 3; POC uses estimated tick volume; TPO uses 30-minute brackets and the symbol’s broker point. Renko is display only. CNN comparison uses the model selected in GASF.';
  const el=name=>panel.querySelector('[data-'+name+']');
  const inputs={close:['Close',bar=>bar.close],upper:['Upper wick',bar=>bar.high-Math.max(bar.open,bar.close)],lower:['Lower wick',bar=>Math.min(bar.open,bar.close)-bar.low],body:['Body',bar=>Math.abs(bar.close-bar.open)],open:['Open',bar=>bar.open],high:['High',bar=>bar.high],low:['Low',bar=>bar.low],volume:['Tick volume',bar=>bar.volume],poc:['Daily volume POC',()=>NaN],tpo:['Daily TPO POC',()=>NaN],ob:['Nearest OB',()=>NaN],pocMask:['Volume POC available',()=>NaN],tpoMask:['TPO POC available',()=>NaN],obMask:['OB available',()=>NaN]};
  for(const [key,[name]] of Object.entries(inputs)){
    const label=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.value=key;input.checked=['close','upper','lower','body'].includes(key);
    label.style.marginRight='8px';label.append(input,document.createTextNode(name));el('features').append(label);
  }
  for(const channel of ['red','green','blue'])for(const [key,[name]] of Object.entries(inputs))el(channel).add(new Option(name,key));
  el('red').value='close';el('green').value='upper';el('blue').value='body';
  let bars=[],historySymbol='',requestedHistorySymbol='',historyPoint=null,loadRevision=0,index=null,firstSample=null,last=null,timer=null,loading=false,busy=false,revision=0,snapshot=null,comparison=null;
  let chartZoom=1,chartOffset=0,chartDrag=null,chartRenderFrame=null,chartVisibleCount=0,chartTotal=0,overlayHits=[],nearestCache=null;
  let researchCache=null;
  const researchKeys=['poc','tpo','ob','pocMask','tpoMask','obMask'];
  const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
  function simpleWindowAtr(end){
    if(end<14)return null;
    let total=0;
    for(let position=end-13;position<=end;position++){
      const bar=bars[position],previous=bars[position-1];
      if(![bar.high,bar.low,previous.close].every(Number.isFinite))return null;
      total+=Math.max(bar.high-bar.low,Math.abs(bar.high-previous.close),Math.abs(bar.low-previous.close));
    }
    const atr=total/14;return Number.isFinite(atr)&&atr>0?atr:null;
  }
  function researchSignals(end,wantsPoc,wantsTpo){
    let offset=Math.max(0,end-99-334);
    while(offset>0&&Math.floor(bars[offset-1].time/86400)===Math.floor(bars[offset].time/86400))offset--;
    const signature=JSON.stringify([end,wantsPoc,wantsTpo,bars[0].time,bars.slice(offset,end+1).map(bar=>[bar.time,bar.open,bar.high,bar.low,bar.close,bar.volume])]);
    if(researchCache?.signature===signature)return researchCache.data;
    const points=[],activeZones=[],ranges=[];let day=null,dayBars=[],partial=false;
    const firstDay=Math.floor(bars[0].time/86400),firstPartial=bars[0].time%86400!==0;
    for(let position=offset;position<=end;position++){
      const bar=bars[position],previous=bars[position-1]?.close??bar.open;
      ranges[position]=Math.max(bar.high-bar.low,Math.abs(bar.high-previous),Math.abs(bar.low-previous));
      const currentDay=Math.floor(bar.time/86400);if(currentDay!==day){day=currentDay;dayBars=[];partial=currentDay===firstDay&&firstPartial;}dayBars.push(bar);
      for(let zoneIndex=activeZones.length-1;zoneIndex>=0;zoneIndex--){const zone=activeZones[zoneIndex];if(position-zone.confirmation>300||(zone.bull?bar.close<zone.low:bar.close>zone.high))activeZones.splice(zoneIndex,1);}
      if(position>=offset+14){
        const atr=ranges.slice(position-13,position+1).reduce((sum,value)=>sum+value,0)/14,prior=bars.slice(position-5,position),high=Math.max(...prior.map(item=>item.high)),low=Math.min(...prior.map(item=>item.low)),bull=bar.close>high&&bar.close>bar.open,bear=bar.close<low&&bar.close<bar.open;
        if((bull||bear)&&Math.abs(bar.close-bar.open)>=atr)for(let candidate=position-1;candidate>=Math.max(0,position-20);candidate--){const other=bars[candidate];if(bull?other.close<other.open:other.close>other.open){activeZones.push({low:other.low,high:other.high,bull,confirmation:position});break;}}
      }
      let block=null,blockDistance=0;
      for(const zone of activeZones){const distance=bar.close<zone.low?zone.low-bar.close:bar.close>zone.high?zone.high-bar.close:0;if(!block||Math.abs(distance)<Math.abs(blockDistance)){block=zone;blockDistance=distance;}}
      let poc=0,pocMask=0,tpo=0,tpoMask=0;
      if(position>=end-99&&!partial){
        if(wantsPoc&&Number.isFinite(bar.volume)&&bar.volume>0){const profile=calculateFixedRangeVolumeProfile(dayBars,48,.7);if(profile?.total){poc=profile.poc-bar.close;pocMask=1;}}
        if(wantsTpo&&historyPoint>0&&[bar.time,bar.low,bar.high,bar.close].every(Number.isFinite)&&bar.high>=bar.low){const profile=calculateTimePriceOpportunity(dayBars,{periodMinutes:30,rowPips:0,pip:historyPoint,point:historyPoint,sourceSeconds:900});if(profile?.total&&Number.isFinite(profile.poc)){tpo=profile.poc-bar.close;tpoMask=1;}}
      }
      points[position]={poc,pocMask,tpo,tpoMask,ob:block?blockDistance:0,obMask:block?1:0};
    }
    researchCache={signature,data:points};return points;
  }
  function resetMarket(){overlayHits=[];nearestCache=null;el('nearest-info').textContent='';el('overlay-info').textContent='Daily profile and order blocks are calculated at the input end; tick-volume profile is an estimate.';}
  function dailyProfile(end,previous){
    let finish=end,day=Math.floor(bars[finish].time/86400);
    if(previous){while(finish>=0&&Math.floor(bars[finish].time/86400)===day)finish--;if(finish<0)return null;day=Math.floor(bars[finish].time/86400);}
    let start=finish;while(start>0&&Math.floor(bars[start-1].time/86400)===day)start--;
    const profile=calculateFixedRangeVolumeProfile(bars.slice(start,finish+1),48,.7);
    if(!profile||!profile.total)return null;
    return {profile,start,finish,partial:start===0&&bars[start].time%86400!==0};
  }
  function nearestHistory(end,days){
    if(nearestCache&&nearestCache.end===end&&nearestCache.days===days)return nearestCache;
    const entry=bars[end].close,profiles=[];let cursor=end,earliest=end;
    for(let count=0;count<days;count++){
      const data=dailyProfile(cursor,true);if(!data)break;
      profiles.push(data);earliest=data.start;cursor=data.start;
    }
    const closest=profiles.reduce((best,data)=>!best||Math.abs(data.profile.poc-entry)<Math.abs(best.profile.poc-entry)?data:best,null);
    const start=Math.max(0,earliest-35),source=bars.slice(start,end+1);
    const blocks=typeof window.calculateReviewOrderBlocks==='function'?window.calculateReviewOrderBlocks(source,true).filter(block=>block.start>=bars[earliest].time):[];
    const distance=block=>entry<block.low?block.low-entry:entry>block.high?block.high-entry:0;
    const nearestBlock=blocks.reduce((best,block)=>!best||Math.abs(distance(block))<Math.abs(distance(best))?block:best,null);
    nearestCache={end,days,closest,nearestBlock,blockDistance:nearestBlock?distance(nearestBlock):null,profileCount:profiles.length,earliest};
    return nearestCache;
  }
  function scheduleChartRender(){if(chartRenderFrame!==null)return;chartRenderFrame=requestAnimationFrame(()=>{chartRenderFrame=null;if(index!==null&&!busy)render(true);});}
  const dateText=time=>new Date(time*1000).toISOString().slice(0,16);
  function cubicProjection(selected,horizon){
    const count=selected.length,entry=selected[count-1].close,matrix=Array.from({length:4},()=>Array(5).fill(0));
    for(let index=0;index<count;index++){
      const x=(index-count+1)/(count-1),powers=[1,x,x*x,x*x*x],value=selected[index].close-entry;
      for(let row=0;row<4;row++){for(let col=0;col<4;col++)matrix[row][col]+=powers[row]*powers[col];matrix[row][4]+=powers[row]*value;}
    }
    for(let col=0;col<4;col++){
      let pivot=col;for(let row=col+1;row<4;row++)if(Math.abs(matrix[row][col])>Math.abs(matrix[pivot][col]))pivot=row;
      if(Math.abs(matrix[pivot][col])<1e-12)return null;
      [matrix[col],matrix[pivot]]=[matrix[pivot],matrix[col]];
      const divisor=matrix[col][col];for(let item=col;item<5;item++)matrix[col][item]/=divisor;
      for(let row=0;row<4;row++)if(row!==col){const factor=matrix[row][col];for(let item=col;item<5;item++)matrix[row][item]-=factor*matrix[col][item];}
    }
    const coefficients=matrix.map(row=>row[4]);
    return {coefficients:[entry,coefficients[1]/(count-1),coefficients[2]/((count-1)**2),coefficients[3]/((count-1)**3)],values:Array.from({length:count+horizon},(_,position)=>{const x=(position-count+1)/(count-1);return entry+coefficients[1]*x+coefficients[2]*x*x+coefficients[3]*x*x*x;})};
  }
  function pause(){if(timer!==null)clearInterval(timer);timer=null;el('play').disabled=index===null||index>=last;el('pause').disabled=true;}
  async function load(){
    if(bars.length||loading)return;
    const currentSymbol=selSym,currentTimeframe=selTf,token=++loadRevision;
    if(!currentSymbol||currentTimeframe!=='M15'){el('source').textContent='Select the desired symbol and M15 on the main chart.';return;}
    requestedHistorySymbol=currentSymbol;loading=true;
    try{
      const query=new URLSearchParams({source:el('dataset').value,symbol:currentSymbol,timeframe:currentTimeframe});
      const response=await fetch('/api/gasf-visual-history?'+query),result=await response.json();if(token!==loadRevision)return;if(!response.ok)throw Error(result.error||'History unavailable');
      historySymbol=result.symbol;historyPoint=result.point;bars=result.bars;if(!bars.length)throw Error('History is empty');const adr=window.cnnDailyAdrSeries(bars);bars.forEach((bar,position)=>bar.adr=adr[position]);resetMarket();
      el('from').value=dateText(bars[0].time);el('to').value=dateText(bars.at(-1).time);
      el('source').textContent=`${result.symbol} ${result.timeframe} · ${result.source} · ${bars.length} candles · UTC`;
    }catch(error){if(token===loadRevision)el('source').textContent='History error: '+error.message;}finally{if(token===loadRevision)loading=false;}
  }
  function reset(){
    pause();revision++;index=null;firstSample=null;snapshot=null;el('save').disabled=true;el('prev').disabled=true;el('next').disabled=true;el('play').disabled=true;
    const windowSize=Number(el('window').value),horizon=Number(el('horizon').value),startTime=Date.parse(el('from').value+'Z')/1000,endTime=Date.parse(el('to').value+'Z')/1000;
    const keys=el('mode').value==='rgb'?['red','green','blue'].map(channel=>el(channel).value):[...el('features').querySelectorAll('input:checked')].map(item=>item.value);
    if(!Number.isInteger(windowSize)||windowSize<4||windowSize>100||!Number.isInteger(horizon)||horizon<1||horizon>500||!Number.isFinite(startTime)||!Number.isFinite(endTime)||startTime>endTime||!keys.length){el('status').textContent='Enter a valid range, window, horizon and at least one feature.';return;}
    if(el('compare').checked&&(windowSize!==32||horizon!==20)){el('status').textContent='CNN comparison requires a 32-candle window and 20-candle horizon.';return;}
    if(keys.some(key=>['tpo','tpoMask'].includes(key))&&!(historyPoint>0)){el('status').textContent='TPO requires this symbol’s broker point. Connect MT5 or download its symbol specifications.';return;}
    const first=bars.findIndex(bar=>bar.time>=startTime),end=bars.findLastIndex(bar=>bar.time<=endTime);
    if(first<0||end<0||end-first+1<windowSize+horizon){el('status').textContent='Not enough candles in the selected range.';return;}
    index=Math.max(first+windowSize-1,14,el('compare').checked&&window.gasfView?.getActiveModel()==='selected'?485:0,keys.some(key=>researchKeys.includes(key))?334+windowSize-1:0);last=end-horizon;
    while(index<=last&&(!(bars[index].atr>0)||!(bars[index].adr>0)))index++;
    if(index>last){index=null;el('status').textContent='No samples with sufficient ATR, 20 prior UTC days for ADR, and feature history in this range.';return;}
    firstSample=index;el('next').disabled=index>=last;el('play').disabled=index>=last;seek(0);
  }
  function render(chartOnly=false){
    if(index===null)return;
    const windowSize=Number(el('window').value),horizon=Number(el('horizon').value),selected=bars.slice(index-windowSize+1,index+1),entry=bars[index].close,exit=bars[index+horizon].close,threshold=bars[index].adr*.2,move=exit-entry,label=move>threshold?'Buy':-move>threshold?'Sell':'Neutral';
    const resultColor=label==='Buy'?'#26d2a1':label==='Sell'?'#ff6262':'#61adff';
    el('status').style.color=resultColor;
    if(!chartOnly){
      const future=bars.slice(index+1,index+horizon+1),low=Math.min(...future.map(bar=>bar.low)),high=Math.max(...future.map(bar=>bar.high)),down=Math.max(0,entry-low),up=Math.max(0,high-entry),atr=bars[index].atr;
      el('status').textContent=`Historical close label: ${label} · input end ${dateText(bars[index].time)} UTC · entry ${entry.toFixed(4)} · future close ${exit.toFixed(4)} · change ${move.toFixed(4)} · ADR(20 prior UTC days) ${bars[index].adr.toFixed(4)} · threshold 20% ADR ${threshold.toFixed(4)} · cost 0\nFuture ${horizon} candles: low ${low.toFixed(4)} · max below entry ${down.toFixed(4)} (${(down/atr).toFixed(2)} ATR) · high ${high.toFixed(4)} · max above entry ${up.toFixed(4)} (${(up/atr).toFixed(2)} ATR)\nThese are high/low excursions, not realized P&L or their order. Sample ${index+1} of ${last+1} (history candle index)`;
    }
    const cubicWindows=[['short',9,'#70c4ff'],['medium',21,'#d4a5ff'],['long',30,'#ffd05e']].map(([name,fallback,color])=>({count:Math.max(4,Math.min(100,Math.round(Number(el('cubic-'+name).value)||fallback))),color})),contextCount=Math.max(windowSize,...cubicWindows.map(item=>item.count),Math.min(500,Math.max(32,Math.round(Number(el('context').value)||150)))),beyondCount=Math.max(0,Math.min(200,Math.round(Number(el('beyond').value)||0))),historyStart=Math.max(0,index-contextCount+1),history=bars.slice(historyStart,index+horizon+1+beyondCount),inputStart=selected[0].time,inputEnd=bars[index].time,futureEnd=bars[index+horizon].time;
    let isRenko=el('chart-style').value==='renko',all=history;
    if(isRenko){
      try{
        all=window.ndsChartView.buildRenko(history,bars[index].atr);
      }catch(err){
        isRenko=false;all=history;
        el('status').textContent+='\nRenko error ('+(err?.message||err)+'); showing candles.';
      }
    }
    const canvas=el('chart'),ctx=canvas.getContext('2d');ctx.clearRect(0,0,canvas.width,canvas.height);
    if(!all.length){isRenko=false;all=history;el('status').textContent+='\nNo Renko bricks in this range; showing candles.';}
    const total=all.length,visibleCount=Math.min(total,Math.max(5,Math.round(total/chartZoom)));chartVisibleCount=visibleCount;chartTotal=total;
    chartOffset=Math.max(0,Math.min(total-visibleCount,chartOffset));
    const visibleEnd=total-chartOffset;all=all.slice(visibleEnd-visibleCount,visibleEnd);
    const barTime=bar=>isRenko?bar.sourceTime:bar.time,minimum=Math.min(...all.map(bar=>bar.low)),maximum=Math.max(...all.map(bar=>bar.high)),plotWidth=canvas.width-82,plotTop=28,plotBottom=canvas.height-30,scale=value=>plotBottom-8-(value-minimum)/(maximum-minimum||1)*(plotBottom-plotTop-16),step=plotWidth/all.length;
    const firstInput=all.findIndex(bar=>barTime(bar)>=inputStart),firstFuture=all.findIndex(bar=>barTime(bar)>inputEnd),firstBeyond=all.findIndex(bar=>barTime(bar)>futureEnd),shadeStart=firstInput<0?all.length:firstInput,shadeEnd=firstFuture<0?all.length:firstFuture,shadeFutureEnd=firstBeyond<0?all.length:firstBeyond;
    ctx.font='12px Segoe UI';ctx.lineWidth=1;
    for(let grid=0;grid<=4;grid++){const value=maximum-(maximum-minimum)*grid/4,y=scale(value);ctx.strokeStyle='#25303d';ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(plotWidth,y);ctx.stroke();ctx.fillStyle='#b8c9de';ctx.fillText(value.toFixed(2),plotWidth+8,y+4);}
    for(let grid=0;grid<=4;grid++){const position=Math.min(all.length-1,Math.floor((all.length-1)*grid/4)),x=(position+.5)*step;ctx.strokeStyle='#202b37';ctx.beginPath();ctx.moveTo(x,plotTop);ctx.lineTo(x,plotBottom);ctx.stroke();ctx.fillStyle='#b8c9de';ctx.fillText(dateText(barTime(all[position])).slice(5).replace('T',' '),Math.max(0,Math.min(plotWidth-95,x-45)),canvas.height-8);}
    function zone(start,end,color,title){if(end<=start)return;const x=start*step,width=(end-start)*step;ctx.fillStyle=color+'20';ctx.fillRect(x,plotTop,width,plotBottom-plotTop);ctx.strokeStyle=color;ctx.lineWidth=2;ctx.strokeRect(x+1,plotTop+1,Math.max(0,width-2),plotBottom-plotTop-2);ctx.fillStyle=color;ctx.fillRect(x,3,width,24);if(width>35){ctx.save();ctx.beginPath();ctx.rect(x,3,width,24);ctx.clip();ctx.fillStyle='#101827';ctx.font='bold 13px Segoe UI';ctx.fillText(title,x+5,20);ctx.restore();}}
    zone(shadeStart,shadeEnd,'#ff9637','INPUT');zone(shadeEnd,shadeFutureEnd,resultColor,'ACTUAL '+label.toUpperCase());
    overlayHits=[];
    if(el('poc').checked||el('ob').checked||el('nearest').checked){
      const inputRight=Math.min(plotWidth,shadeEnd*step);
      ctx.save();ctx.beginPath();ctx.rect(0,plotTop,plotWidth,plotBottom-plotTop);ctx.clip();
      if(el('ob').checked&&typeof window.calculateReviewOrderBlocks==='function')for(const block of window.calculateReviewOrderBlocks(bars.slice(Math.max(0,index-299),index+1))){
        const first=all.findIndex(bar=>barTime(bar)>=block.start);if(first<0)continue;const x=first*step,y=scale(block.high),bottom=scale(block.low),width=Math.max(0,plotWidth-x),color=block.bull?'#28d6a0':'#ff7185',title=block.bull?'Bullish order block':'Bearish order block';
        if(!width||bottom<plotTop||y>plotBottom)continue;
        ctx.fillStyle=color+'20';ctx.fillRect(x,y,width,Math.max(2,bottom-y));ctx.strokeStyle=color;ctx.lineWidth=1.5;ctx.strokeRect(x,y,width,Math.max(2,bottom-y));
        overlayHits.push({x1:x,x2:x+width,y1:y-4,y2:bottom+4,text:`${title} · ${block.low.toFixed(2)} – ${block.high.toFixed(2)} · confirmed ${dateText(block.start)} UTC · snapshot at input end; extension is not a forecast.`});
      }
      if(el('poc').checked){
        const data=dailyProfile(index,el('profile-day').value==='previous');
        if(data){
          const {profile,start,finish,partial}=data,first=all.findIndex(bar=>barTime(bar)>=bars[start].time),after=all.findIndex(bar=>barTime(bar)>bars[finish].time);
          if(first>=0&&first*step<inputRight){
            const x=first*step,profileRight=Math.min(inputRight,(after<0?all.length:after)*step),maxWidth=Math.min(150,Math.max(0,(profileRight-x)*.38)),maxVolume=Math.max(...profile.bins.map(bin=>bin.volume));
            for(const bin of profile.bins){const y=scale(bin.high),height=Math.max(1,scale(bin.low)-y),up=maxVolume?maxWidth*bin.up/maxVolume:0,down=maxVolume?maxWidth*bin.down/maxVolume:0;ctx.fillStyle='#9fd8b5aa';ctx.fillRect(x,y,up,height);ctx.fillStyle='#e4a2b1aa';ctx.fillRect(x+up,y,down,height);}
            for(const [name,price,color] of [['POC',profile.poc,'#ffcf66'],['VAH',profile.vah,'#a4dce6'],['VAL',profile.val,'#a4dce6']]){const y=scale(price);ctx.strokeStyle=color;ctx.lineWidth=name==='POC'?2:1;ctx.setLineDash(name==='POC'?[]:[4,4]);ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(inputRight,y);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=color;ctx.font='11px Segoe UI';ctx.fillText(name+' '+price.toFixed(2),Math.min(inputRight+4,plotWidth-75),y-3);overlayHits.push({x1:x,x2:Math.min(plotWidth,inputRight+65),y1:y-5,y2:y+5,text:`${name} ${price.toFixed(2)} · ${el('profile-day').value==='previous'?'previous completed UTC day':'current UTC day through input end'}${partial?' · history starts mid-day':''} · 48 rows, 70% value area; tick-volume range estimate.`});}
          }
        }
      }
      if(el('nearest').checked){
        const found=nearestHistory(index,Number(el('lookback').value)),atr=bars[index].atr;
        const formatDistance=value=>`${value>=0?'+':''}${value.toFixed(2)} (${(value/atr).toFixed(2)} ATR)`;
        const poc=found.closest,block=found.nearestBlock;
        const pocText=poc?`Nearest previous POC ${poc.profile.poc.toFixed(2)} · ${dateText(bars[poc.start].time).slice(0,10)} UTC${poc.partial?' (partial history)':''} · distance ${formatDistance(poc.profile.poc-entry)}`:'No previous daily POC available';
        const blockText=block?`Nearest active ${block.bull?'bullish':'bearish'} OB ${block.low.toFixed(2)}–${block.high.toFixed(2)} · confirmed ${dateText(block.start)} UTC · distance ${formatDistance(found.blockDistance)}`:'No active OB in selected history';
        el('nearest-info').textContent=`${pocText} | ${blockText} · ${found.profileCount} previous observed UTC days · snapshot after ${dateText(bars[index].time+900)} UTC`;
        const left=Math.max(0,inputRight-180);
        if(poc&&inputRight>left){const y=scale(poc.profile.poc);if(y>=plotTop&&y<=plotBottom){ctx.strokeStyle='#e1c2ff';ctx.lineWidth=2;ctx.setLineDash([5,3]);ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(inputRight,y);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#e1c2ff';ctx.fillText('Nearest POC',left+4,y-4);overlayHits.push({x1:left,x2:inputRight,y1:y-6,y2:y+6,text:pocText+' · estimated tick-volume profile.'});}}
        if(block&&inputRight>left){const y=scale(block.high),bottom=scale(block.low),color=block.bull?'#28d6a0':'#ff7185';if(bottom>=plotTop&&y<=plotBottom){ctx.fillStyle=color+'35';ctx.fillRect(left,y,inputRight-left,Math.max(2,bottom-y));ctx.strokeStyle=color;ctx.strokeRect(left,y,inputRight-left,Math.max(2,bottom-y));overlayHits.push({x1:left,x2:inputRight,y1:y-4,y2:bottom+4,text:blockText+' · active at input end; confirmation uses closed candles.'});}}
      }else el('nearest-info').textContent='';
      ctx.restore();
    }else el('nearest-info').textContent='';
    all.forEach((bar,barIndex)=>{const x=(barIndex+.5)*step,color=bar.close>=bar.open?'#26d2a1':'#ff6b6b';ctx.strokeStyle=color;ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(x,scale(bar.high));ctx.lineTo(x,scale(bar.low));ctx.stroke();const top=scale(Math.max(bar.open,bar.close)),bottom=scale(Math.min(bar.open,bar.close));ctx.fillRect(x-step*.3,top,Math.max(1,step*.6),Math.max(1,bottom-top));});
    const projections=el('projection').checked&&!isRenko?cubicWindows.map(item=>{const data=bars.slice(Math.max(0,index-item.count+1),index+1);return {...item,fit:data.length===item.count?cubicProjection(data.map(bar=>({close:(bar.high+bar.low+bar.close)/3})),horizon):null};}):[];
    for(const {count,color,fit} of projections){
      if(!fit)continue;
      const visibleStart=historyStart+visibleEnd-visibleCount,values=fit.values;
      ctx.save();ctx.beginPath();ctx.rect(0,plotTop,plotWidth,plotBottom-plotTop);ctx.clip();ctx.strokeStyle=color;ctx.lineWidth=2;ctx.beginPath();values.slice(0,count).forEach((value,position)=>{const x=(index-count+1+position-visibleStart+.5)*step,y=scale(value);if(position===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();ctx.setLineDash([6,4]);ctx.beginPath();values.slice(count-1).forEach((value,offset)=>{const x=(index+offset-visibleStart+.5)*step,y=scale(value);if(offset===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);});ctx.stroke();ctx.restore();
    }
    if(el('compare').checked&&comparison&&comparison.index===index){const text='CNN '+comparison.prediction.toUpperCase()+' | Model actual '+comparison.actual.toUpperCase()+' | '+(comparison.prediction===comparison.actual?'Correct':'Incorrect'),color=comparison.prediction===comparison.actual?'#26d2a1':'#ff6b6b';ctx.font='bold 14px Segoe UI';const width=Math.min(plotWidth,ctx.measureText(text).width+20);ctx.fillStyle='#101827';ctx.fillRect(8,plotTop+8,width,25);ctx.strokeStyle=color;ctx.strokeRect(8,plotTop+8,width,25);ctx.fillStyle=color;ctx.fillText(text,18,plotTop+25);}
    el('dates').replaceChildren(...[barTime(all[0]),inputEnd,barTime(all.at(-1))].map(time=>{const span=document.createElement('span');span.textContent=dateText(time)+' UTC';return span;}));
    if(chartOnly)return;
    if(el('projection').checked){if(isRenko)el('status').textContent+='\nCubic projection is available in candle view only.';else {el('status').textContent+='\nHLC3 = (High + Low + Close) / 3. Blue / purple / yellow: first / second / third window. x = candles from input end.';for(const {count,fit} of projections){if(!fit){el('status').textContent+=`\n${count} candles: insufficient history.`;continue;}const coeff=fit.coefficients.map(value=>value.toExponential(5));el('status').textContent+=`\n${count}: y = ${coeff[0]} + (${coeff[1]})x + (${coeff[2]})x² + (${coeff[3]})x³`;}el('status').textContent+='\nSolid: fit shifted to last HLC3; dashed: experimental extrapolation, not a validated forecast.';}}
    const output=el('images');output.replaceChildren();
    const chosen=el('mode').value==='rgb'?['red','green','blue'].map(channel=>el(channel).value):[...el('features').querySelectorAll('input:checked')].map(input=>input.value);
    if(!chosen.length){const notice=document.createElement('div');notice.textContent='Select at least one feature.';output.append(notice);snapshot=null;el('save').disabled=true;return;}
    if(el('mode').value==='grid')for(const key of ['poc','tpo','ob'])if(chosen.includes(key)&&!chosen.includes(key+'Mask'))chosen.push(key+'Mask');
    const featureAtr=simpleWindowAtr(index),start=index-windowSize+1,needsResearch=chosen.some(key=>researchKeys.includes(key));
    const enoughResearch=start>=334&&featureAtr!==null&&(!chosen.some(key=>['tpo','tpoMask'].includes(key))||historyPoint>0)&&typeof calculateFixedRangeVolumeProfile==='function'&&typeof calculateTimePriceOpportunity==='function';
    const signals=needsResearch&&enoughResearch?researchSignals(index,chosen.some(key=>['poc','pocMask'].includes(key)),chosen.some(key=>['tpo','tpoMask'].includes(key))).slice(start,index+1):null;
    const matrix=key=>{
      if(researchKeys.includes(key))return signals?signals.map(point=>key.endsWith('Mask')?point[key]:clamp(point[key]/(3*featureAtr),-1,1)):null;
      const values=selected.map(inputs[key][1]);if(!values.every(Number.isFinite))return null;
      const min=Math.min(...values),max=Math.max(...values);
      if(el('normalization').value==='atr3'){
        if(featureAtr===null)return null;
        if(['open','high','low','close'].includes(key))return values.map(value=>clamp((value-entry)/(3*featureAtr),-1,1));
        if(['upper','lower','body'].includes(key))return values.map(value=>clamp(value/(3*featureAtr),0,1));
        if(key==='volume')return values.map(value=>max===min?0:(value-min)/(max-min));
      }
      return values.map(value=>max===min?0:2*(value-min)/(max-min)-1);
    };
    const displayItems=el('mode').value==='rgb'?[chosen]:chosen.map(key=>[key]);
    const images=[];
    for(const keys of displayItems){
      const name=keys.length===3?'RGB: '+keys.map(key=>inputs[key][0]).join(' / '):inputs[keys[0]][0],channels=keys.map(matrix),box=document.createElement('div'),title=document.createElement('div'),image=document.createElement('canvas');
      if(channels.some(channel=>!channel)){title.textContent=name+' · unavailable (needs data, 334 prior candles and, for TPO, a broker point)';box.append(title);output.append(box);continue;}
      title.textContent=name;image.width=windowSize;image.height=windowSize;image.style.cssText='width:150px;height:150px;image-rendering:pixelated';const context=image.getContext('2d'),pixels=context.createImageData(windowSize,windowSize);
      for(let row=0;row<windowSize;row++)for(let col=0;col<windowSize;col++){const offset=4*(row*windowSize+col);for(let channel=0;channel<3;channel++){const scaled=channels[keys.length===1?0:channel],a=scaled[row],b=scaled[col];pixels.data[offset+channel]=Math.round((a*b-Math.sqrt(Math.max(0,1-a*a))*Math.sqrt(Math.max(0,1-b*b))+1)*127.5);}pixels.data[offset+3]=255;}
      context.putImageData(pixels,0,0);box.append(title,image);output.append(box);images.push(image);
    }
    if(images.length!==displayItems.length){snapshot=null;el('save').disabled=true;return;}
    const saved=document.createElement('canvas');saved.width=windowSize*(el('mode').value==='grid'?images.length:1);saved.height=windowSize;const savedCtx=saved.getContext('2d');images.forEach((image,i)=>savedCtx.drawImage(image,i*windowSize,0));
    snapshot={symbol:historySymbol,timeframe:'M15',chart_style:'candles',bars:selected,label,future_horizon:horizon,image_mode:el('mode').value,image_channels:chosen,normalization:el('normalization').value,png:saved.toDataURL('image/png'),label_details:{label,horizon,entry_close:entry,future_close:exit,adr:bars[index].adr,adr_period:20,adr_multiplier:.2,threshold,round_trip_cost:0,future_time:bars[index+horizon].time,method:'close_change_vs_previous_utc_day_adr'}};
    el('save').disabled=false;
  }
  async function seek(direction){
    if(index===null||busy)return;
    const token=revision,step=direction<0?-1:1;busy=true;el('start').disabled=true;el('prev').disabled=true;el('next').disabled=true;el('save').disabled=true;
    try{
      comparison=null;index+=direction;
      let checked=0;
      while(index>=firstSample&&index<=last&&checked<25){
        let result=null,modelThreshold=0,selectedModel=false;
        if(el('compare').checked){
          selectedModel=window.gasfView?.getActiveModel()==='selected';
          if(!selectedModel&&historySymbol.toUpperCase()!=='XAUUSD')throw Error('Select and import a model trained for '+historySymbol+' in the GASF panel first. Original CNN is XAUUSD only.');
          const context=selectedModel?bars.slice(Math.max(0,index-699),index+1):bars.slice(index-31,index+1);
          const response=await fetch(selectedModel?'/api/selected-gasf-predict':'/api/gasf-predict',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({symbol:historySymbol,timeframe:'M15',chart_style:'candles',bars:context})});
          result=await response.json();if(!response.ok)throw Error(result.error||'CNN prediction failed');if(token!==revision)return;
          const move=bars[index+20].close-bars[index].close;
          modelThreshold=result.label_method==='previous_utc_day_adr'?0.2*bars[index].adr:(result.atr_multiplier??.5)*(selectedModel?result.atr:bars[index].atr)+(result.cost_price??0);
          const actual=move>modelThreshold?'Buy':-move>modelThreshold?'Sell':'Neutral';
          if(el('errors').checked&&result.prediction===actual){index+=step;checked++;continue;}
        }
        const modelMove=result?bars[index+20].close-bars[index].close:0,modelActual=modelMove>modelThreshold?'Buy':-modelMove>modelThreshold?'Sell':'Neutral';
        comparison=result?{index,prediction:result.prediction,actual:modelActual}:null;render();
        if(result){const actual=comparison.actual,partition=selectedModel?'research model; evaluation period not identified':bars[index].time>=result.test_start&&bars[index+20].time<=result.history_end?'within recorded test dates; verify data source':'outside recorded test dates';el('status').textContent+=`\nCNN prediction: ${result.prediction} · model actual: ${actual} · ${result.prediction===actual?'Correct':'Incorrect'} · ${partition}\n${historySymbol} model threshold ${modelThreshold.toFixed(4)} (${result.label_method==='previous_utc_day_adr'?'20% ADR':'ATR'}); historical close label uses 20% of ADR. Display does not change model inputs.`;}
        return;
      }
      pause();snapshot=null;el('save').disabled=true;
      if(index>last){index=last;el('status').textContent='End of selected range.';}
      else if(index<firstSample){index=firstSample;el('status').textContent='Start of selected range.';}
      else {index-=step;el('status').textContent='No incorrect prediction in the last 25 samples. Continue in the same direction to search further.';}
    }catch(error){pause();el('status').textContent='CNN error: '+error.message;}finally{busy=false;el('start').disabled=false;if(token===revision&&index!==null){el('prev').disabled=index<=firstSample;el('next').disabled=index>=last;if(index>=last)pause();else if(timer===null)el('play').disabled=false;}}
  }
  function next(){seek(1);}
  function resetHistory(){pause();revision++;loadRevision++;loading=false;bars=[];historySymbol='';requestedHistorySymbol='';historyPoint=null;researchCache=null;index=null;firstSample=null;snapshot=null;comparison=null;el('save').disabled=true;el('prev').disabled=true;el('next').disabled=true;el('play').disabled=true;el('status').textContent='';el('source').textContent='Loading history...';}
  el('dataset').onchange=()=>{resetHistory();load();};
  el('mode').onchange=()=>{el('rgb').hidden=el('mode').value!=='rgb';if(index!==null&&!busy)render();};
  for(const name of ['red','green','blue'])el(name).onchange=()=>{if(index!==null&&!busy)render();};
  for(const name of ['features','normalization'])el(name).addEventListener('change',()=>{if(index!==null&&!busy)render();});
  for(const name of ['context','chart-style','beyond','projection','cubic-short','cubic-medium','cubic-long','poc','ob','profile-day','nearest','lookback'])el(name).onchange=()=>{if(index!==null&&!busy)render();};
  el('chart').addEventListener('wheel',event=>{
    if(index===null)return;event.preventDefault();
    const bounds=event.currentTarget.getBoundingClientRect(),fraction=Math.max(0,Math.min(1,(event.clientX-bounds.left)/(bounds.width*(1118/1200))));
    const anchor=chartTotal-chartOffset-chartVisibleCount+fraction*chartVisibleCount;
    chartZoom=Math.max(1,Math.min(20,chartZoom*(event.deltaY<0?1.25:0.8)));
    const nextCount=Math.min(chartTotal,Math.max(5,Math.round(chartTotal/chartZoom)));
    chartOffset=Math.round(chartTotal-anchor-(1-fraction)*nextCount);
    scheduleChartRender();
  },{passive:false});
  el('chart').addEventListener('pointerdown',event=>{
    if(index===null||event.button!==0)return;
    chartDrag={x:event.clientX,y:event.clientY,offset:chartOffset};event.currentTarget.setPointerCapture(event.pointerId);event.currentTarget.style.cursor='grabbing';
  });
  el('chart').addEventListener('pointermove',event=>{
    if(!chartDrag)return;
    const width=event.currentTarget.getBoundingClientRect().width||1;
    const count=chartVisibleCount||5;
    chartOffset=chartDrag.offset+Math.round((event.clientX-chartDrag.x)*count/width);scheduleChartRender();
  });
  function finishChartDrag(event){if(!chartDrag)return;const drag=chartDrag;chartDrag=null;event.currentTarget.style.cursor='grab';if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<5){const bounds=event.currentTarget.getBoundingClientRect(),x=(event.clientX-bounds.left)*event.currentTarget.width/bounds.width,y=(event.clientY-bounds.top)*event.currentTarget.height/bounds.height,hit=[...overlayHits].reverse().find(item=>x>=item.x1&&x<=item.x2&&y>=item.y1&&y<=item.y2);if(hit)el('overlay-info').textContent=hit.text;}}
  el('chart').addEventListener('pointerup',finishChartDrag);
  el('chart').addEventListener('pointercancel',finishChartDrag);
  el('chart').addEventListener('dblclick',()=>{chartZoom=1;chartOffset=0;scheduleChartRender();});
  el('errors').onchange=()=>{if(el('errors').checked)el('compare').checked=true;};
  el('compare').onchange=()=>{if(!el('compare').checked)el('errors').checked=false;};
  for(const name of ['from','to','window','horizon','compare','errors'])el(name).addEventListener('change',()=>{if(index!==null){pause();revision++;index=null;firstSample=null;snapshot=null;el('save').disabled=true;el('prev').disabled=true;el('next').disabled=true;el('play').disabled=true;el('status').textContent='Settings changed. Press Start / Reset.';}});
  el('speed').onchange=()=>{if(timer!==null){pause();el('play').click();}};
  el('start').onclick=reset;el('prev').onclick=()=>{pause();seek(-1);};el('next').onclick=next;el('play').onclick=()=>{if(index===null)return;pause();timer=setInterval(next,Number(el('speed').value));el('play').disabled=true;el('pause').disabled=false;};el('pause').onclick=pause;
  el('save').onclick=async()=>{if(!snapshot)return;el('save').disabled=true;try{const response=await fetch('/api/gasf-samples',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(snapshot)}),result=await response.json();if(!response.ok)throw Error(result.error||'Save failed');el('status').textContent+='\nSaved: '+result.folder+' / '+result.id;}catch(error){el('status').textContent+='\nSave error: '+error.message;}finally{el('save').disabled=!snapshot;}};
  document.addEventListener('visibilitychange',()=>{if(document.hidden)pause();});
  function toggle(){const visible=panel.style.display==='block';panel.style.display=visible?'none':'block';button.setAttribute('aria-pressed',String(!visible));if(visible)pause();else {if(historySymbol&&historySymbol!==selSym)resetHistory();if(selSym?.toUpperCase()!=='XAUUSD'&&el('dataset').value==='existing')el('dataset').value='downloaded';load();}}
  el('close').onclick=toggle;window.gasfVisual={toggle,update(sym,tf){const current=historySymbol||requestedHistorySymbol;if((current&&current!==sym)||(tf!=='M15'&&(bars.length||loading))){resetHistory();if(sym?.toUpperCase()!=='XAUUSD')el('dataset').value='downloaded';if(panel.style.display==='block')load();}else if(!current&&panel.style.display==='block'&&tf==='M15')load();}};
})();
