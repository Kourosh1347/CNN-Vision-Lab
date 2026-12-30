// Read-only XRAY overlay. Rectangles are dragged by their labelled top edges.
(() => {
  const host=document.getElementById('tvchart');
  const button=document.getElementById('btnNdsDebug');
  const state={active:false,data:null,sym:'',tf:'',snapshot:null,startTime:null,offset:0,window:21,sequence:0,selected:null,mode:'v3',score:2};
  const defaults={scope:'#bf00e6',window:'#ffd166',price:'#c0cedd',fit:'#40e0d0',w9:'#58a6ff',w13:'#ffb86c',w15:'#ffb86c',w21:'#bc8cff',overlay:'#f4f06a',rejected:'#ff7285',final:'#c5a3ff'};
  let preferences={};try{preferences=JSON.parse(localStorage.getItem('nds-debug-v1')||'{}');}catch(_){}
  const colors={...defaults,...preferences.colors},visible={};
  const boxes={9:true,13:true,15:true,21:true,...preferences.boxes};
  Object.keys(defaults).forEach(key=>visible[key]=preferences.visible?.[key]!==false);
  const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:8;display:none';host.append(canvas);
  const ctx=canvas.getContext('2d');
  const panel=document.createElement('section');panel.id='ndsDebugPanel';
  panel.style.cssText='position:fixed;left:12px;bottom:85px;z-index:45;width:610px;max-width:calc(100vw - 24px);max-height:62vh;overflow:auto;background:rgba(10,16,29,.97);color:#dce6f2;border:1px solid #54647a;border-radius:7px;box-shadow:0 4px 18px #0008;font:11px monospace;display:none';
  panel.innerHTML=`<div data-panel-drag style="padding:8px;background:#1c293c;cursor:move;touch-action:none;display:flex;align-items:center;gap:8px"><strong>DEBUG / XRAY</strong><span style="flex:1">Drag panel</span><button type="button" class="settings-btn" data-close>×</button></div>
    <div style="padding:8px;display:grid;gap:7px">
      <div>Drag the colored top edge of the 300-bar rectangle or the smaller window.</div>
      <div style="display:flex;flex-wrap:wrap;gap:5px;align-items:center">
        <label>METHOD <select data-method aria-label="XRAY detector"><option value="v3">V3 · 9 / 15 / 21</option><option value="live">LIVE · 9 / 13 / 21</option></select></label>
        <label>MIN SCORE <select data-score aria-label="XRAY minimum agreement"><option value="1">1/3</option><option value="2" selected>2/3</option><option value="3">3/3</option></select></label>
        <button class="settings-btn" data-back>◀ 300</button><button class="settings-btn" data-next>300 ▶</button>
        <button class="settings-btn" data-focus>FOCUS 300</button><button class="settings-btn" data-latest>LATEST</button>
        <button class="settings-btn" data-focus-fits>FOCUS WINDOWS</button>
        <label>Window <input data-window type="number" min="4" max="100" value="21" style="width:48px"></label>
        <button class="settings-btn" data-engine-window>ENGINE: 21</button>
        <button class="settings-btn" data-prev-window>◀ 1</button><button class="settings-btn" data-next-window>1 ▶</button>
      </div>
      <div data-gasf-panel hidden style="direction:rtl;border:1px solid #53657b;border-radius:5px;padding:8px">
        <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><strong>Selected window image</strong><button class="settings-btn" data-gasf-follow aria-pressed="true">Follow chart: ON</button><label>Label <select data-gasf-label><option value="">Select</option><option>Buy</option><option>Sell</option><option>Neutral</option></select></label><button class="settings-btn" data-gasf-save>Save sample</button></div>
        <div data-gasf-info style="padding:6px 0;line-height:1.6">No window selected.</div>
        <canvas data-gasf-image style="width:100%;height:auto;display:block;background:#fff"></canvas>
        <div style="padding-top:5px;color:#9caec5;line-height:1.6">Matrices use the MT5 candles in the X-ray window; this is not a CNN prediction. The sample is saved with your selected label.</div>
      </div>
      <div data-layers style="display:flex;gap:6px;flex-wrap:wrap"></div>
      <div data-summary style="white-space:pre-wrap;line-height:1.7"></div>
      <div data-detail style="white-space:pre-wrap;color:#ffd166;line-height:1.6"></div>
      <div data-table style="max-height:145px;overflow:auto"></div>
      <div data-note dir="rtl" style="color:#9caec5;line-height:1.6"></div>
    </div>`;
  document.body.append(panel);
  const gasfPanel=panel.querySelector('[data-gasf-panel]'),gasfButton=document.getElementById('btnGasf'),gasfImage=panel.querySelector('[data-gasf-image]'),gasfInfo=panel.querySelector('[data-gasf-info]');
  let gasfSample=null,gasfFollow=true,followTimer=null;
  function renderGasf(){
    if(gasfPanel.hidden)return;
    gasfSample=null;
    const snapshot=state.snapshot,selection=snapshot?.selected;
    if(!selection||!snapshot.candles){gasfInfo.textContent='No window selected.';return;}
    const bars=snapshot.candles.slice(selection.offset,selection.offset+selection.N);
    if(bars.length!==selection.N){gasfInfo.textContent='Window data is incomplete.';return;}
    const size=140, canvas=gasfImage,ctx=canvas.getContext('2d');canvas.width=900;canvas.height=340;
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#222';ctx.textAlign='center';ctx.font='bold 17px sans-serif';
    const features=[['Open',b=>b.open,0,0],['High',b=>b.high,1,0],['Low',b=>b.low,0,1],['Close',b=>b.close,1,1],['Close',b=>b.close,4,0],['Upper',b=>b.high-Math.max(b.open,b.close),5,0],['Lower',b=>Math.min(b.open,b.close)-b.low,4,1],['Real body',b=>Math.abs(b.close-b.open),5,1]];
    const xPositions=[10,160,0,0,600,750];
    for(const [name,value,column,row] of features){
      const values=bars.map(value),min=Math.min(...values),max=Math.max(...values),scaled=values.map(v=>max===min?0:2*(v-min)/(max-min)-1),matrix=document.createElement('canvas');matrix.width=bars.length;matrix.height=bars.length;
      const matrixContext=matrix.getContext('2d'),pixels=matrixContext.createImageData(bars.length,bars.length);
      for(let r=0;r<bars.length;r++)for(let c=0;c<bars.length;c++){const a=scaled[r],b=scaled[c],v=a*b-Math.sqrt(Math.max(0,1-a*a))*Math.sqrt(Math.max(0,1-b*b)),gray=Math.round((v+1)*127.5),index=4*(r*bars.length+c);pixels.data[index]=pixels.data[index+1]=pixels.data[index+2]=gray;pixels.data[index+3]=255;}
      matrixContext.putImageData(pixels,0,0);const x=xPositions[column],y=25+row*165;ctx.fillStyle='#222';ctx.fillText(name,x+size/2,y-6);ctx.imageSmoothingEnabled=false;ctx.drawImage(matrix,x,y,size,size);
    }
    const left=315,width=270,top=25,height=305,low=Math.min(...bars.map(b=>b.low)),high=Math.max(...bars.map(b=>b.high)),range=high-low||1,y=p=>top+height-8-(p-low)/range*(height-16),step=width/bars.length;
    ctx.strokeStyle='#777';ctx.strokeRect(left,top,width,height);
    bars.forEach((bar,index)=>{const x=left+(index+.5)*step;ctx.strokeStyle='#555';ctx.beginPath();ctx.moveTo(x,y(bar.high));ctx.lineTo(x,y(bar.low));ctx.stroke();ctx.fillStyle=bar.close>=bar.open?'#222':'#ec4141';ctx.fillRect(x-Math.max(1,step*.3),Math.min(y(bar.open),y(bar.close)),Math.max(2,step*.6),Math.max(2,Math.abs(y(bar.open)-y(bar.close))))});
    gasfSample={symbol:state.sym,timeframe:state.tf,bars:bars.map(b=>({time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume??0}))};
    gasfInfo.textContent=`${state.sym} · ${state.tf} · ${bars.length} candles · ${new Date(bars[0].time*1000).toISOString()} → ${new Date(bars.at(-1).time*1000).toISOString()} (UTC)`;
  }
  function toggleGasf(){
    if(!state.active)toggle();
    gasfPanel.hidden=!gasfPanel.hidden;
    gasfButton.setAttribute('aria-pressed',String(!gasfPanel.hidden));
    if(!gasfPanel.hidden&&!visible.window)layers.querySelector('[data-layer="window"] button').click();
    renderGasf();
  }
  panel.querySelector('[data-gasf-follow]').onclick=event=>{gasfFollow=!gasfFollow;event.currentTarget.setAttribute('aria-pressed',String(gasfFollow));event.currentTarget.textContent=gasfFollow?'Follow chart: ON':'Follow chart: OFF';};
  panel.querySelector('[data-gasf-save]').onclick=async event=>{const label=panel.querySelector('[data-gasf-label]').value;if(!gasfSample||!label){gasfInfo.textContent='ابتدا پنجره و برچسب را انتخاب کنید.';return;}const sample={...gasfSample,label,png:gasfImage.toDataURL('image/png')};event.currentTarget.disabled=true;try{const response=await fetch('/api/gasf-samples',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(sample)}),result=await response.json();if(!response.ok)throw Error(result.error||'Save failed');gasfInfo.textContent=`ذخیره شد: ${result.folder} / ${result.id}`;}catch(error){gasfInfo.textContent='خطا در ذخیره: '+error.message;}finally{event.currentTarget.disabled=false;}};
  const layers=panel.querySelector('[data-layers]');
  const names={scope:'XRAY 300',window:'MANUAL WINDOW',price:'PRICE',fit:'MANUAL FIT',w9:'W9',w13:'W13',w15:'W15',w21:'W21',overlay:'AGREEMENT',rejected:'REJECTED',final:'FINAL'};
  const save=()=>{try{localStorage.setItem('nds-debug-v1',JSON.stringify({colors,visible,boxes}));}catch(_){}};
  for(const key of Object.keys(defaults)) {
    const row=document.createElement('span');row.dataset.layer=key;row.style.cssText='display:flex;gap:2px;align-items:center';
    const toggle=document.createElement('button');toggle.className='settings-btn';toggle.textContent=names[key];
    const sync=()=>{toggle.textContent=names[key]+': '+(visible[key]?'ON':'OFF');toggle.setAttribute('aria-pressed',String(visible[key]));toggle.style.opacity=visible[key]?'1':'.4';toggle.style.fontWeight=key==='price'?'800':'600';};sync();
    toggle.onclick=()=>{visible[key]=!visible[key];sync();save();paint();};
    const color=document.createElement('input');color.type='color';color.value=colors[key];color.title=names[key]+' color';color.style.cssText='width:25px;height:23px;padding:0;border:0';
    color.oninput=()=>{colors[key]=color.value;save();paint();};row.append(toggle,color);
    if(/^w\d+$/.test(key)) {
      const length=Number(key.slice(1)),label=document.createElement('label'),check=document.createElement('input');
      label.style.cssText='display:flex;align-items:center;font-size:10px';check.type='checkbox';check.checked=boxes[length];
      check.setAttribute('aria-label',`Show W${length} window box`);
      check.onchange=()=>{boxes[length]=check.checked;save();paint();};label.append(check,document.createTextNode('BOX'));row.append(label);
    }
    layers.append(row);
  }
  function modeControls() {
    for(const key of ['w13','w15'])layers.querySelector(`[data-layer="${key}"]`).style.display=(key===(state.mode==='v3'?'w15':'w13'))?'flex':'none';
    panel.querySelector('[data-score]').disabled=state.mode!=='v3';
    panel.querySelector('[data-note]').textContent=state.mode==='v3'
      ? 'All three windows (9, 15 and 21) are calculated. Window 9 supplies base nodes; windows 15 and 21 confirm within ±3 candles. W buttons only show or hide the corresponding rectangle, curve and candidates. FINAL is the selected chain node. Historical results may change.'
      : 'The LIVE engine uses windows 9, 13 and 21 with a step of 5. W buttons only change the display. FINAL is the live engine output.';
  }
  modeControls();
  let rects=[],hits=[],drag=null,frame=0,attached=null,lastRefresh=0,pending=null;
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  const fmt=n=>Number.isFinite(n)?Number(n).toPrecision(7):'—';
  const stamp=t=>new Date(t*1000).toISOString().slice(0,16).replace('T',' ');
  function xAt(index) {
    const bars=state.snapshot?.candles||[];if(!bars.length)return null;
    index=clamp(index,0,bars.length-1);
    const a=Math.floor(index),b=Math.ceil(index),scale=chart.timeScale();
    const ta=ndsChartView.mapTime(bars[a].time),tb=ndsChartView.mapTime(bars[b].time);
    if(ta==null||tb==null)return null;
    const xa=scale.timeToCoordinate(ta);
    const xb=scale.timeToCoordinate(tb);
    return xa==null||xb==null?null:xa+(xb-xa)*(index-a);
  }
  function paint() {if(state.active&&!frame)frame=requestAnimationFrame(draw);}
  function draw() {
    frame=0;rects=[];hits=[];
    const width=host.clientWidth,height=host.clientHeight,dpr=window.devicePixelRatio||1;
    if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)) {
      canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);canvas.style.width=width+'px';canvas.style.height=height+'px';
    }
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
    if(!state.active||!state.snapshot?.candles?.length||!chart)return;
    const data=state.snapshot,bars=data.candles,yAt=p=>cSeries.priceToCoordinate(p);
    const plotWidth=chart.timeScale().width(),plotHeight=Math.max(0,height-30);
    ctx.save();ctx.beginPath();ctx.rect(0,0,plotWidth,plotHeight);ctx.clip();
    const box=(key,begin,end,title,top)=>{
      let left=xAt(begin),right=xAt(end);if(left==null||right==null)return;
      if(right-left<4)right=left+4;
      const subset=bars.slice(begin,end+1);const high=Math.max(...subset.map(b=>b.high)),low=Math.min(...subset.map(b=>b.low));
      const yt=yAt(high),yb=yAt(low);if(yt==null||yb==null)return;
      const y=clamp(yt-25-top,4,Math.max(4,plotHeight-28)),bottom=clamp(yb+8,y+24,plotHeight);
      ctx.fillStyle=colors[key]+'0c';ctx.fillRect(left,y,right-left,bottom-y);
      ctx.strokeStyle=colors[key];ctx.lineWidth=1.5;ctx.strokeRect(left,y,right-left,bottom-y);
      ctx.fillStyle=colors[key]+'cf';ctx.fillRect(left,y,right-left,20);
      ctx.fillStyle='#07101c';ctx.font='bold 11px monospace';ctx.fillText(title,Math.max(2,left+5),y+14);
      rects.push({key,left,right,top:y,bottom:y+20});
    };
    if(visible.scope)box('scope',0,bars.length-1,`XRAY · ${bars.length} bars · drag`,25);
    const selected=data.selected;
    if(visible.window)box('window',state.offset,state.offset+selected.N-1,`FIT ${selected.N} · drag`,0);
    for(const fitted of data.window_fits||[]) {
      const key=`w${fitted.N}`;
      if(visible[key]&&boxes[fitted.N])box(key,fitted.offset,fitted.offset+fitted.N-1,`W${fitted.N} FIT · drag`,fitted.N===9?0:fitted.N===21?44:22);
    }
    const line=(points,color,width=1.5)=>{
      ctx.beginPath();let begun=false;
      for(const point of points){const x=xAt(point.index),y=yAt(point.value);if(x==null||y==null)continue;if(!begun){ctx.moveTo(x,y);begun=true;}else ctx.lineTo(x,y);}
      ctx.strokeStyle=color;ctx.lineWidth=width;ctx.stroke();
    };
    if(visible.price)line(bars.map((bar,index)=>({index,value:bar.close})),colors.price,2.5);
    if(visible.fit)line(selected.curve,colors.fit,3.5);
    for(const fitted of data.window_fits||[]) {
      const key=`w${fitted.N}`;
      if(visible[key])line(fitted.curve,colors[key],2.7);
    }
    const node=(item,key,shape,label)=>{
      const x=xAt(item.index),y=yAt(item.price);if(x==null||y==null)return;
      ctx.strokeStyle=colors[key];ctx.fillStyle=colors[key];ctx.lineWidth=2.2;
      ctx.beginPath();
      if(shape==='cross'){ctx.moveTo(x-4,y-4);ctx.lineTo(x+4,y+4);ctx.moveTo(x+4,y-4);ctx.lineTo(x-4,y+4);ctx.stroke();}
      else if(shape==='circle'){ctx.arc(x,y,5,0,Math.PI*2);ctx.stroke();}
      else {const d=item.type==='PEAK'?-1:1;ctx.moveTo(x,y);ctx.lineTo(x-4,y+d*8);ctx.lineTo(x+4,y+d*8);ctx.closePath();ctx.fill();}
      if(label){ctx.font='10px monospace';ctx.fillText(label,x+6,y-6);}
      if(x>=0&&x<=plotWidth&&y>=0&&y<=plotHeight)hits.push({x,y,item,key});
    };
    for(const item of data.rolling){
      const accepted=item.status==='CANDIDATE',key=accepted?`w${item.window}`:'rejected';
      if(visible[key])node(item,key,accepted?'triangle':'cross',data.mode==='v3'?`W${item.window}`:item.overlay_score?String(item.overlay_score):'');
    }
    if(visible.overlay)for(const item of data.overlay||[])if(item.score>=(data.score||2))node(item,'overlay','circle',`${item.score}/3`);
    for(const fitted of data.window_fits||[]) {
      const key=`w${fitted.N}`;
      if(!visible[key])continue;
      for(const item of fitted.candidates)node(item,key,item.status==='FAIL_HESS'?'cross':'circle','fit');
    }
    for(const item of selected.candidates){const key=item.status==='FAIL_HESS'?'rejected':'fit';if(visible[key])node(item,key,item.status==='FAIL_HESS'?'cross':'circle','f′=0');}
    if(visible.final){
      line(data.final.map(n=>({index:n.index,value:n.price})),colors.final,2.7);
      for(const [i,item] of data.final.entries())node({...item,type:item.type==='P'?'PEAK':'TROUGH'},'final','triangle',`FINAL ${i+1}`);
    }
    ctx.restore();
  }
  function details(item) {
    state.selected=item;
    const data=state.snapshot,s=data.selected,bars=data.candles;
    const nearest=bars[clamp(Math.round(item.index),0,bars.length-1)];
    if(data.mode==='v3') {
      const reasons={CANDIDATE:'Window candidate; not a final node',FINAL_V3:'Selected node in the final V3 chain',BELOW_SCORE:'Agreement is below the selected minimum',LOCAL_FILTER:'Failed the local extreme test',CHAIN_FILTER:'Scored candidate replaced or rejected in favor of a stronger chain node'};
      panel.querySelector('[data-detail]').textContent=`V3 · ${reasons[item.status]||item.status} · ${item.type}\nprice=${fmt(item.price)} · time=${stamp(nearest.time)}`+
        (item.window?` · W${item.window}`:'')+(item.score?` · agreement=${item.score}/3`:'')+
        (item.support_windows?` · support W=${item.support_windows.join(',')}`:'')+
        (item.known_at?`\nHistorical detection time: ${stamp(item.known_at)}`:'')+
        (item.window_end!=null?`\nFit window: ${item.window_start}…${item.window_end}`:'');
      return;
    }
    const reasons={FAIL_HESS:'Rejected: |f″| ≤ ε',EDGE_ROOT:'Rejected: root is outside the middle 20%–80% of the window',PASS_HESS:'Passed Hessian filter; not final acceptance',CANDIDATE:'Central root with valid Hessian; overlay agreement still required',OVERLAY_PASS:'At least two windows agree; enters final-node processing',LOW_CONSENSUS:'Only one window agrees; not a final node'};
    panel.querySelector('[data-detail]').textContent=`${item.status||'LIVE FINAL'} · ${item.type} · index ${fmt(item.index)} · ${stamp(nearest.time)}\n${reasons[item.status]||'Final live output'}\nprice=${fmt(item.price)} · f′=${fmt(item.f_prime)} · f″=${fmt(item.f_second)}`+
      (item.status?`\nσ=${fmt(item.sigma??s.sigma)} · ε=${fmt(item.epsilon??s.epsilon)} · k=${fmt(data.k)}`:'\nLive final node; derivative diagnostics are available on candidate markers.')+
      (item.window?`\nWindow W=${item.window} · samples=${item.samples||1} · overlay=${item.score||item.overlay_score||1}/3`:'')+
      (item.support_windows?` · support W=${item.support_windows.join(',')}`:'')+
      (item.window_end!=null?`\nFit window: ${item.window_start}…${item.window_end} · data through ${stamp(item.window_end_time)}`:'');
  }
  function summary() {
    const data=state.snapshot;if(!data?.selected)return;
    const s=data.selected;
    const counts=(data.rolling_windows||[9,13,21]).map(w=>`W${w}:${data.rolling.filter(n=>n.window===w&&n.status==='CANDIDATE').length}`).join(' · ');
    if(data.mode==='v3')panel.querySelector('[data-summary]').textContent=`V3 · ${state.sym} ${state.tf} · all three windows active · STEP 3\n${counts}\nBASE W9 → AGREEMENT ≥${data.score}/3 → LOCAL EXTREME → FINAL CHAIN\nSelected nodes in range: ${data.final.length} · base candidates: ${data.overlay.length}\nManual W=${s.N} · colored windows share the same starting point`;
    else
    panel.querySelector('[data-summary]').textContent=`${state.sym} ${state.tf} · ${stamp(data.candles[0].time)} → ${stamp(data.candles.at(-1).time)}\nScope ${data.candles.length}/${data.total} · ${counts}\nOverlay ≥2: ${(data.overlay||[]).filter(n=>n.score>=2).length} · Live final ${data.final.length}\nManual W=${s.N} · k=${fmt(data.k)} · σ=${fmt(s.sigma)} · ε=${fmt(s.epsilon)}\nf(t) coefficients [a3,a2,a1,a0]: ${s.coefficients.map(fmt).join(', ')}`;
    if(document.activeElement!==panel.querySelector('[data-window]'))panel.querySelector('[data-window]').value=s.N;
    const table=panel.querySelector('[data-table]');table.replaceChildren();
    const t=document.createElement('table');t.style.cssText='width:100%;border-collapse:collapse;text-align:left;font-size:10px';
    const header=document.createElement('tr');for(const text of ['W','Root','Type','Price',data.mode==='v3'?'Supports':'f″','Votes','Status']){const cell=document.createElement('th');cell.textContent=text;header.append(cell);}t.append(header);
    const shown=(data.mode==='v3'?data.overlay:data.rolling.filter(node=>node.status==='CANDIDATE')).slice(0,500);
    for(const node of shown){const row=document.createElement('tr');row.style.cssText='cursor:pointer;border-top:1px solid #334155';for(const text of [`${node.window}`,fmt(node.index),node.type,fmt(node.price),data.mode==='v3'?(node.support_windows||[]).join('/') : fmt(node.f_second),(node.score||node.overlay_score)?`${node.score||node.overlay_score}/3`:'—',node.status]){const td=document.createElement('td');td.textContent=text;td.style.padding='4px 2px';row.append(td);}row.onclick=()=>details(node);t.append(row);}
    table.append(t);if(!shown.length)table.append(document.createTextNode('No rolling roots in this scope.'));
    if(data.mode==='v3'){state.selected=null;panel.querySelector('[data-detail]').textContent='Click a node, candidate or table row; FINAL is the selected chain output.';return;}
    const previous=state.selected;
    const pool=previous?.status?.startsWith('OVERLAY')||previous?.status==='LOW_CONSENSUS'?data.overlay:previous?.window_start!=null?data.rolling:previous?.status?s.candidates:data.final.map(n=>({...n,type:n.type==='P'?'PEAK':'TROUGH'}));
    const retained=previous&&pool.find(n=>n.type===previous.type&&Math.abs(n.index-previous.index)<.1&&n.window_start===previous.window_start);
    if(retained)details(retained);
    else {state.selected=null;panel.querySelector('[data-detail]').textContent='Click a candidate on the chart or a table row to inspect its values.';}
  }
  async function refresh(focus=false) {
    if(!state.active||!state.data?.candles?.length)return;
    const seq=++state.sequence;
    const query=new URLSearchParams({sym:state.sym,tf:state.tf,offset:state.offset,window:state.window,mode:state.mode,score:state.score});
    if(state.startTime!=null)query.set('start_time',state.startTime);
    try {
      const response=await fetch('/api/nds-debug?'+query);
      const data=await response.json();if(seq!==state.sequence||!state.active)return;
      if(!response.ok||data.error)throw new Error(data.error||'Debug request failed');
      state.snapshot=data;state.startTime=data.start_time;state.offset=data.selected.offset;state.window=data.selected.N;lastRefresh=Date.now();
      summary();renderGasf();paint();if(focus)focusRange();
    }catch(error){if(seq===state.sequence)panel.querySelector('[data-summary]').textContent=error.message;}
  }
  function schedule(){clearTimeout(pending);pending=setTimeout(()=>{pending=null;refresh();},250);}
  function followChart(){
    if(!state.active||gasfPanel.hidden||!gasfFollow||drag||!state.data?.candles?.length)return;
    clearTimeout(followTimer);followTimer=setTimeout(()=>{
      const all=state.data.candles,bars=state.mode==='v3'?all.slice(0,-1):all,scale=chart.timeScale(),width=scale.width();let anchor=-1;
      for(let index=0;index<bars.length;index++){const mapped=ndsChartView.mapTime(bars[index].time);if(mapped==null)continue;const x=scale.timeToCoordinate(mapped);if(x!=null&&x>=0&&x<=width)anchor=index;}
      if(anchor<state.window-1)return;const scopeCount=Math.min(300,bars.length),scopeStart=Math.min(Math.max(0,anchor-scopeCount+1),bars.length-scopeCount),offset=clamp(anchor-scopeStart-state.window+1,0,scopeCount-state.window),start=bars[scopeStart].time;
      if(start!==state.startTime||offset!==state.offset){state.startTime=start;state.offset=offset;refresh();}
    },200);
  }
  function focusRange() {
    const bars=state.snapshot?.candles;if(!bars?.length)return;
    const from=ndsChartView.mapTime(bars[0].time,'first'),to=ndsChartView.mapTime(bars.at(-1).time);
    if(from!=null&&to!=null&&to>from)chart.timeScale().setVisibleRange({from,to});paint();
  }
  function moveScope(delta) {
    const bars=state.data?.candles||[],count=Math.min(300,bars.length);
    const old=Math.max(0,bars.findIndex(b=>b.time===state.startTime));
    state.startTime=bars[clamp(old+delta,0,Math.max(0,bars.length-count))]?.time;refresh(true);
  }
  function toggle() {
    state.active=!state.active;panel.style.display=state.active?'block':'none';canvas.style.display=state.active?'block':'none';
    button.setAttribute('aria-pressed',String(state.active));button.textContent=state.active?'XRAY LEG: ON':'XRAY LEG';
    if(state.active){if(!state.data?.candles?.length)panel.querySelector('[data-summary]').textContent='Select a symbol and timeframe first.';else refresh(!state.snapshot);}
    else {gasfPanel.hidden=true;gasfButton.setAttribute('aria-pressed','false');state.sequence++;drag=null;clearTimeout(pending);pending=null;paint();}
  }
  panel.querySelector('[data-close]').onclick=toggle;
  panel.querySelector('[data-method]').onchange=event=>{state.mode=event.target.value;state.snapshot=null;state.selected=null;state.sequence++;modeControls();refresh();};
  panel.querySelector('[data-score]').onchange=event=>{state.score=Number(event.target.value);state.selected=null;refresh();};
  panel.querySelector('[data-focus]').onclick=focusRange;
  panel.querySelector('[data-focus-fits]').onclick=()=>{
    const data=state.snapshot;if(!data?.window_fits?.length)return;
    const begin=Math.max(0,Math.min(...data.window_fits.map(f=>f.offset))-5);
    const end=Math.min(data.candles.length-1,Math.max(...data.window_fits.map(f=>f.offset+f.N-1))+5);
    const from=ndsChartView.mapTime(data.candles[begin].time),to=ndsChartView.mapTime(data.candles[end].time);
    if(from!=null&&to!=null&&to>from)chart.timeScale().setVisibleRange({from,to});paint();
  };
  panel.querySelector('[data-back]').onclick=()=>moveScope(-300);
  panel.querySelector('[data-next]').onclick=()=>moveScope(300);
  panel.querySelector('[data-latest]').onclick=()=>{state.startTime=null;refresh(true);};
  let windowTimer=null;
  panel.querySelector('[data-window]').oninput=event=>{const value=Number(event.target.value);if(!Number.isFinite(value)||value<4)return;state.window=clamp(Math.round(value),4,100);state.sequence++;clearTimeout(windowTimer);windowTimer=setTimeout(()=>refresh(),300);};
  panel.querySelector('[data-window]').onchange=event=>{state.window=clamp(Math.round(Number(event.target.value)||20),4,100);clearTimeout(windowTimer);refresh();};
  panel.querySelector('[data-window]').onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();event.currentTarget.blur();}};
  panel.querySelector('[data-engine-window]').onclick=()=>{state.window=21;refresh();};
  panel.querySelector('[data-prev-window]').onclick=()=>{state.offset--;refresh();};
  panel.querySelector('[data-next-window]').onclick=()=>{state.offset++;refresh();};
  // Panel movement does not move the analysis range.
  let panelDrag=null;
  panel.querySelector('[data-panel-drag]').addEventListener('pointerdown',event=>{
    if(event.target.closest('button'))return;
    const r=panel.getBoundingClientRect();panelDrag={x:event.clientX,y:event.clientY,left:r.left,top:r.top};event.currentTarget.setPointerCapture(event.pointerId);event.preventDefault();
  });
  panel.querySelector('[data-panel-drag]').addEventListener('pointermove',event=>{
    if(!panelDrag)return;panel.style.bottom='auto';panel.style.left=clamp(panelDrag.left+event.clientX-panelDrag.x,0,Math.max(0,innerWidth-panel.offsetWidth))+'px';panel.style.top=clamp(panelDrag.top+event.clientY-panelDrag.y,0,Math.max(0,innerHeight-panel.offsetHeight))+'px';
  });
  panel.querySelector('[data-panel-drag]').addEventListener('pointerup',()=>panelDrag=null);
  panel.querySelector('[data-panel-drag]').addEventListener('pointercancel',()=>panelDrag=null);
  // Capture at chart-wrap, before the drawing tools and chart's pan handler.
  const wrapper=host.parentElement;
  wrapper.addEventListener('pointerdown',event=>{
    if(!state.active||!state.snapshot||!host.contains(event.target))return;
    const r=host.getBoundingClientRect(),x=event.clientX-r.left,y=event.clientY-r.top;
    const hit=[...rects].reverse().find(b=>x>=b.left&&x<=b.right&&y>=b.top&&y<=b.bottom);
    if(hit){if(hit.key==='window'&&!gasfPanel.hidden&&gasfFollow)panel.querySelector('[data-gasf-follow]').click();drag={key:hit.key,x,start:state.startTime,offset:state.offset,logical:chart.timeScale().coordinateToLogical(x)};wrapper.setPointerCapture(event.pointerId);event.preventDefault();event.stopImmediatePropagation();}
    else {const node=[...hits].reverse().find(p=>Math.hypot(p.x-x,p.y-y)<9);if(node){details(node.item);event.preventDefault();event.stopImmediatePropagation();}}
  },true);
  wrapper.addEventListener('pointermove',event=>{
    if(!drag)return;const r=host.getBoundingClientRect(),x=event.clientX-r.left;
    // Use source candle positions even while Renko uses synthetic time slots.
    const bars=state.data.candles;
    const positions=bars.map((bar,index)=>{const time=ndsChartView.mapTime(bar.time,'first');return {index,x:time==null?null:chart.timeScale().timeToCoordinate(time)};}).filter(p=>p.x!=null);
    const nearest=value=>positions.reduce((best,p)=>Math.abs(p.x-value)<Math.abs(best.x-value)?p:best,positions[0]);
    if(!positions.length)return;
    const delta=nearest(x).index-nearest(drag.x).index;
    if(drag.key==='scope') {
      const start=Math.max(0,bars.findIndex(b=>b.time===drag.start));
      state.startTime=bars[clamp(start+delta,0,Math.max(0,bars.length-300))].time;
    }else state.offset=clamp(drag.offset+delta,0,Math.max(0,state.snapshot.candles.length-state.window));
    paint();schedule();event.preventDefault();event.stopImmediatePropagation();
  },true);
  const finish=event=>{if(!drag)return;drag=null;if(wrapper.hasPointerCapture(event.pointerId))wrapper.releasePointerCapture(event.pointerId);clearTimeout(pending);pending=null;refresh();event.preventDefault();event.stopImmediatePropagation();};
  wrapper.addEventListener('pointerup',finish,true);wrapper.addEventListener('pointercancel',finish,true);
  new ResizeObserver(paint).observe(host);
  window.ndsDebug={toggle,toggleGasf,update(data,sym,tf){
    const changed=state.sym!==sym||state.tf!==tf;
    state.data=data;state.sym=sym;state.tf=tf;
    if(attached!==chart){attached=chart;chart.timeScale().subscribeVisibleLogicalRangeChange(()=>{paint();followChart();});chart.subscribeCrosshairMove(paint);}
    if(changed){state.startTime=null;state.snapshot=null;state.selected=null;state.offset=Math.max(0,Math.min(300,data.candles.length)-state.window);state.sequence++;}
    if(state.active&&!drag&&(changed||Date.now()-lastRefresh>15000))refresh();else paint();
  }};
})();
