(() => {
  window.cnnDailyAdrSeries=(bars,period=20)=>{
    const result=Array(bars.length).fill(null),completed=[];
    let day=null,high=-Infinity,low=Infinity,first=true;
    for(let index=0;index<bars.length;index++){
      const bar=bars[index],time=bar.sourceTime??bar.time,current=Math.floor(time/86400);
      if(!Number.isFinite(current))continue;
      if(current!==day){
        if(day!==null){if(!first&&Number.isFinite(high)&&Number.isFinite(low))completed.push(high-low);first=false;}
        day=current;high=-Infinity;low=Infinity;
      }
      if(completed.length>=period){const value=completed.slice(-period).reduce((total,item)=>total+item,0)/period;if(value>0)result[index]=value;}
      high=Math.max(high,bar.high);low=Math.min(low,bar.low);
    }
    return result;
  };
  const host=document.getElementById('tvchart'),wrapper=host.parentElement,button=document.getElementById('btnGasf');
  const overlay=document.createElement('canvas');
  overlay.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:9;display:none';host.append(overlay);
  const panel=document.createElement('section');
  panel.style.cssText='position:fixed;right:20px;top:100px;z-index:46;width:320px;max-width:calc(100vw - 24px);max-height:85vh;overflow:auto;background:#1b1429;color:#eee7ff;border:1px solid #bb99ff;border-radius:7px;display:none;font:12px sans-serif';
  panel.innerHTML=`<div data-drag style="padding:8px;background:#24334a;cursor:move;touch-action:none;display:flex;justify-content:space-between"><strong>GASF · drag panel</strong><button class="settings-btn" data-close>×</button></div><div style="padding:8px;display:grid;gap:8px"><div>Drag the top edge of the yellow box on the chart.</div><label>Window <input data-count type="number" min="4" max="100" value="21" style="width:55px"></label><label>Display <select data-mode><option value="grid">Multiple features</option><option value="single">Single feature</option><option value="rgb">RGB three features</option></select></label><div data-grid style="display:flex;gap:5px;flex-wrap:wrap"></div><div data-single hidden><label>Feature <select data-feature></select></label></div><div data-rgb hidden style="display:flex;gap:5px;flex-wrap:wrap"><label>R <select data-channel="red"></select></label><label>G <select data-channel="green"></select></label><label>B <select data-channel="blue"></select></label></div><div data-info></div><canvas data-image width="240" height="240" style="width:100%;max-width:100%;background:white;justify-self:center"></canvas><div style="color:#aebdd0">Buy volume, sell volume and power require MQL5 data.</div><div><select data-label><option value="">Choose label</option><option>Buy</option><option>Sell</option><option>Neutral</option></select> <button class="settings-btn" data-save>Save sample</button></div><div data-status></div></div>`;
  const panelHeader=panel.querySelector('[data-drag]');
  panelHeader.querySelector('strong').textContent='GASF';
  panelHeader.style.background='#302046';
  panelHeader.style.color='#bb99ff';
  panelHeader.style.borderBottom='2px solid #bb99ff';
  panelHeader.style.position='sticky';panelHeader.style.top='0';panelHeader.style.zIndex='1';
  document.body.append(panel);
  const horizonLabel=document.createElement('label');
  horizonLabel.textContent='Future horizon: ';
  const horizon=document.createElement('input');
  horizon.type='number';horizon.min='1';horizon.max='500';horizon.value='20';horizon.style.width='55px';
  horizonLabel.append(horizon,document.createTextNode(' candles or bricks'));
  panel.querySelector('[data-count]').parentElement.after(horizonLabel);
  const cubicWindowButton=document.createElement('button');
  cubicWindowButton.className='settings-btn';cubicWindowButton.type='button';cubicWindowButton.textContent='Cubic: show this GASF window';
  horizonLabel.after(cubicWindowButton);
  cubicWindowButton.onclick=()=>{draw();window.liveCubic?.showSelection();};
  const exampleControls=document.createElement('div');
  exampleControls.innerHTML='<label>Round-trip cost (price units): <input data-cost type="number" min="0" step="any" value="0" style="width:70px"></label><div style="margin-top:5px"><button class="settings-btn" data-auto-example>Preview one auto label</button></div><div data-auto-result style="margin-top:5px;color:#b8c9de"></div>';
  horizonLabel.after(exampleControls);
  const costInput=exampleControls.querySelector('[data-cost]'),autoResult=exampleControls.querySelector('[data-auto-result]');
  const trainingExamples=document.createElement('div');
  trainingExamples.hidden=true;
  trainingExamples.innerHTML='<button class="settings-btn" data-show-training>Show training examples</button><div data-training-status style="margin-top:5px;color:#b8c9de"></div><div data-training-examples></div>';
  exampleControls.after(trainingExamples);
  trainingExamples.querySelector('[data-show-training]').onclick=async event=>{
    const button=event.currentTarget,status=trainingExamples.querySelector('[data-training-status]'),container=trainingExamples.querySelector('[data-training-examples]');
    const requestedSymbol=symbol,requestedTimeframe=timeframe;
    if(!requestedSymbol||requestedTimeframe.toUpperCase()!=='M15'){status.textContent='Select a symbol and M15 first.';return;}
    button.disabled=true;container.replaceChildren();status.textContent='Loading '+requestedSymbol+' M15 examples...';
    try{
      const response=await fetch('/api/gasf-training-examples?'+new URLSearchParams({symbol:requestedSymbol,timeframe:requestedTimeframe})),result=await response.json();
      if(!response.ok)throw Error(result.error||'Could not load examples.');
      if(symbol!==requestedSymbol)return;
      status.textContent='Historical examples: '+requestedSymbol+' M15 · 32 input candles · 20 future candles · 0.5 Wilder ATR label, cost 0. Yellow line marks the end of the input.';
      for(const example of result.examples){
        const item=document.createElement('details'),heading=document.createElement('summary'),chartCanvas=document.createElement('canvas'),detail=document.createElement('div'),matrices=document.createElement('div');
        heading.textContent=example.label+' · '+new Date(example.end_time*1000).toISOString().slice(0,16).replace('T',' ')+' UTC';
        item.style.marginTop='8px';item.open=true;chartCanvas.width=520;chartCanvas.height=170;chartCanvas.style.cssText='width:100%;background:#101827;margin-top:5px';
        const ctx=chartCanvas.getContext('2d'),bars=example.bars,low=Math.min(...bars.map(bar=>bar.low)),high=Math.max(...bars.map(bar=>bar.high)),scale=value=>160-(value-low)/(high-low||1)*145,step=chartCanvas.width/bars.length;
        ctx.fillStyle='rgba(255,209,102,.09)';ctx.fillRect(0,0,32*step,170);ctx.strokeStyle='#f4c95d';ctx.beginPath();ctx.moveTo(32*step,0);ctx.lineTo(32*step,170);ctx.stroke();
        bars.forEach((bar,index)=>{const x=(index+.5)*step,color=bar.close>=bar.open?'#26d2a1':'#ff6b6b';ctx.strokeStyle=color;ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(x,scale(bar.high));ctx.lineTo(x,scale(bar.low));ctx.stroke();const top=scale(Math.max(bar.open,bar.close)),bottom=scale(Math.min(bar.open,bar.close));ctx.fillRect(x-step*.3,top,Math.max(1,step*.6),Math.max(1,bottom-top));});
        detail.textContent=`Entry ${example.entry.toFixed(4)} · close +20 ${example.future_close.toFixed(4)} · change ${(example.future_close-example.entry).toFixed(4)} · ATR ${example.atr.toFixed(4)} · threshold ${example.threshold.toFixed(4)} · cost 0`;
        matrices.style.cssText='display:grid;grid-template-columns:repeat(4,1fr);gap:4px;margin-top:5px';
        const inputs=bars.slice(0,32),fields=[['Close',bar=>bar.close],['Upper',bar=>bar.high-Math.max(bar.open,bar.close)],['Lower',bar=>Math.min(bar.open,bar.close)-bar.low],['Body',bar=>Math.abs(bar.close-bar.open)]];
        for(const [name,getValue] of fields){
          const box=document.createElement('div'),title=document.createElement('div'),canvas=document.createElement('canvas'),values=inputs.map(getValue),min=Math.min(...values),max=Math.max(...values),scaled=values.map(value=>max===min?0:2*(value-min)/(max-min)-1);
          title.textContent=name;canvas.width=32;canvas.height=32;canvas.style.cssText='width:100%;image-rendering:pixelated';const context=canvas.getContext('2d'),pixels=context.createImageData(32,32);
          for(let row=0;row<32;row++)for(let col=0;col<32;col++){const a=scaled[row],b=scaled[col],value=a*b-Math.sqrt(Math.max(0,1-a*a))*Math.sqrt(Math.max(0,1-b*b)),gray=Math.round((value+1)*127.5),offset=4*(row*32+col);pixels.data[offset]=pixels.data[offset+1]=pixels.data[offset+2]=gray;pixels.data[offset+3]=255;}
          context.putImageData(pixels,0,0);box.append(title,canvas);matrices.append(box);
        }
        item.append(heading,chartCanvas,detail,matrices);container.append(item);
      }
    }catch(error){status.textContent='Examples error: '+error.message;}finally{button.disabled=false;}
  };
  const cnnControls=document.createElement('div');
  cnnControls.innerHTML='<button class="settings-btn" data-cnn-test>Test CNN</button> <button class="settings-btn" data-cnn-live aria-pressed="false">Live CNN: Off</button><details data-learning style="margin-top:8px;border:1px solid #bb99ff;border-radius:5px;padding:7px"><summary style="cursor:pointer;color:#d9c4ff">Learning / Colab</summary><div data-history-info role="status" style="margin:7px 0;padding:7px;background:#101a2a;border:1px solid #334964;color:#dce6f2">History summary will load when opened.</div><div data-amt-config style="margin:7px 0;padding:8px;border:1px solid #835db0;border-radius:5px;background:#161326"><strong style="color:#d9c4ff">AMT configuration + preview</strong><div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0"><label>Session start UTC <select data-amt-session></select></label><label>Initial Balance <select data-amt-ib><option value="30">30 min</option><option value="60" selected>60 min</option><option value="90">90 min</option><option value="120">120 min</option></select></label><button class="settings-btn" type="button" data-amt-preview>Preview AMT profile</button></div><div data-amt-preview-result style="color:#b8c9de">Choose session settings and preview the latest selected-symbol profile before preparing the model.</div></div><div style="margin:7px 0;color:#b8c9de">Choose the inputs for the new research model. This selection is independent of the GASF display.</div><div data-training-features style="display:grid;gap:3px"></div><div data-training-info style="margin:7px 0;color:#b8c9de">M15 · 32-bar input · 20-bar future close · label threshold uses prior UTC-day ADR plus assumed round-trip cost. AMT is generated from closed candles. This prepares a Colab notebook; it does not train or update the live model here.</div><div style="margin:7px 0;color:#b8c9de">Buy volume, sell volume and power are not supported for training.</div><button class="settings-btn" data-colab>Prepare Colab training</button><div data-colab-status role="status" style="margin-top:5px;color:#b8c9de"></div></details><div data-cnn-result style="margin-top:5px;color:#b8c9de;white-space:pre-line"></div>';
  exampleControls.after(cnnControls);
  const trainingInfo=cnnControls.querySelector('[data-training-info]');
  trainingInfo.textContent='Current symbol · M15 · 32-bar input · 20-bar future close · label threshold uses prior UTC-day ADR plus the assumed round-trip cost below. AMT adds causal TPO value-area and Initial Balance channels with availability masks, using the settings above. K-means is optional and adds four one-hot channels. The research P&L uses next-open entry and a 20-bar close exit; it does not simulate take-profit, stop-loss, lots or exact fills. Train in Colab and import the new model; the existing model is unchanged.';
  const historyInfo=cnnControls.querySelector('[data-history-info]'),learningPanel=cnnControls.querySelector('[data-learning]');
  const amtConfig=cnnControls.querySelector('[data-amt-config]'),amtSessionInput=cnnControls.querySelector('[data-amt-session]'),amtIbInput=cnnControls.querySelector('[data-amt-ib]'),amtPreviewButton=cnnControls.querySelector('[data-amt-preview]'),amtPreviewResult=cnnControls.querySelector('[data-amt-preview-result]');
  for(let hour=0;hour<24;hour++){const option=document.createElement('option');option.value=String(hour);option.textContent=String(hour).padStart(2,'0')+':00';if(hour===1)option.selected=true;amtSessionInput.append(option);}
  let historyRequestId=0;
  async function refreshTrainingHistory(){
    const requestedSymbol=symbol,requestedTimeframe=timeframe;
    if(!requestedSymbol||requestedTimeframe.toUpperCase()!=='M15'){historyInfo.textContent='History summary requires a selected symbol on M15.';return;}
    const requestId=++historyRequestId;historyInfo.textContent='Loading '+requestedSymbol+' M15 history...';
    try{
      const response=await fetch('/api/gasf-history-info?'+new URLSearchParams({symbol:requestedSymbol,timeframe:requestedTimeframe})),result=await response.json();
      if(symbol!==requestedSymbol||requestId!==historyRequestId)return;
      if(!response.ok)throw Error(result.error||'History summary unavailable.');
      const format=value=>new Date(value*1000).toISOString().slice(0,16).replace('T',' ');
      historyInfo.textContent=`Available history: ${Number(result.bars).toLocaleString()} M15 candles · ${format(result.first_time)} to ${format(result.last_time)} UTC · ${result.source}`;
    }catch(error){if(symbol===requestedSymbol&&requestId===historyRequestId)historyInfo.textContent='History summary: '+error.message;}
  }
  learningPanel.addEventListener('toggle',()=>{if(learningPanel.open)refreshTrainingHistory();});
  function renderAmtPreview(profile){
    amtPreviewResult.replaceChildren();
    const levels=new Map(profile.levels.map(item=>[item.name.split(' ·')[0],item.value]));
    const summary=document.createElement('div');summary.style.cssText='margin:5px 0;color:#e5d7ff';
    const stamp=new Date(profile.last_closed_bar_utc*1000).toISOString().slice(0,16).replace('T',' ');
    summary.textContent=`${profile.profile_shape} · ${stamp} UTC · POC ${Number(levels.get('POC')).toFixed(2)} · VAH ${Number(levels.get('VAH')).toFixed(2)} · VAL ${Number(levels.get('VAL')).toFixed(2)} · IB ${profile.ib_ready?Number(levels.get('IB HIGH')).toFixed(2)+' / '+Number(levels.get('IB LOW')).toFixed(2):'not complete'}`;
    const chart=document.createElement('div');chart.setAttribute('role','img');chart.setAttribute('aria-label','Latest TPO profile; white rows are inside value area, grey rows outside, gold row is POC');chart.style.cssText='display:flex;flex-direction:column;gap:1px;max-height:180px;overflow:auto;padding:5px;background:#0b111a;border:1px solid #253449';
    const rows=profile.profile_rows||[],stride=Math.max(1,Math.ceil(rows.length/48)),maxCount=Math.max(1,...rows.map(row=>row.count));
    for(const [index,row] of [...rows].reverse().entries()){
      if(index%stride!==0&&!row.is_poc)continue;
      const line=document.createElement('div'),price=document.createElement('span'),track=document.createElement('div'),bar=document.createElement('div');
      line.style.cssText='display:grid;grid-template-columns:52px 1fr;align-items:center;gap:5px;height:5px;min-height:5px';
      price.textContent=Number(row.price).toFixed(2);price.style.cssText='font:9px Consolas,monospace;color:#91a4ba';
      track.style.cssText='height:5px;background:transparent';bar.style.cssText=`height:5px;width:${Math.max(2,Math.round(100*row.count/maxCount))}%;background:${row.is_poc?'#ffbd35':row.in_value_area?'#e1ebf2':'#455366'}`;
      track.append(bar);line.append(price,track);chart.append(line);
    }
    const legend=document.createElement('div');legend.style.cssText='margin-top:4px;color:#91a4ba';legend.textContent='TPO profile · white: Value Area · gold: POC · grey: outside Value Area';
    amtPreviewResult.append(summary,chart,legend);
  }
  amtPreviewButton.onclick=async()=>{
    const session=Number(amtSessionInput.value),ib=Number(amtIbInput.value);
    if(!Number.isInteger(session)||session<0||session>23||![30,60,90,120].includes(ib)){amtPreviewResult.textContent='Check the AMT session and Initial Balance settings.';return;}
    amtPreviewButton.disabled=true;amtPreviewResult.textContent='Loading the latest '+symbol+' AMT profile...';
    try{const response=await fetch('/api/amt-learning/levels?'+new URLSearchParams({symbol,session:String(session),ib:String(ib)})),result=await response.json();if(!response.ok)throw Error(result.error||'AMT preview unavailable.');renderAmtPreview(result);}
    catch(error){amtPreviewResult.textContent='AMT preview unavailable: '+error.message;}
    finally{amtPreviewButton.disabled=false;}
  };
  const adrControl=document.createElement('label');adrControl.style.cssText='display:block;margin:6px 0;color:#e3eeff';adrControl.innerHTML='Label threshold (% of ADR): <input data-adr-percent type="number" min="1" max="200" step="1" value="10" style="width:60px"> <span title="A smaller threshold creates fewer Neutral labels; it does not guarantee predictions or profits.">ⓘ</span>';trainingInfo.after(adrControl);
  const tradeCostControl=document.createElement('label');tradeCostControl.style.cssText='display:block;margin:6px 0;color:#e3eeff';tradeCostControl.innerHTML='Assumed round-trip cost (price units): <input data-round-trip-cost type="number" min="0" max="1000" step="any" placeholder="required" style="width:90px"> <span title="Approximate spread, commission and slippage converted to the symbol quote-price units. Adjust it to your broker; it is not a fill model.">ⓘ</span>';adrControl.after(tradeCostControl);
  const trainingFeatures=[
    ['open','Open','Opening price for each candle, relative to the final close and scaled by ATR.'],
    ['high','High','Highest price for each candle, relative to the final close and scaled by ATR.'],
    ['low','Low','Lowest price for each candle, relative to the final close and scaled by ATR.'],
    ['close','Close','Closing price for each candle, relative to the final close and scaled by ATR.'],
    ['upper','Upper wick','Distance from the candle body to its high, scaled by ATR.'],
    ['lower','Lower wick','Distance from the candle body to its low, scaled by ATR.'],
    ['body','Body','Absolute difference between open and close, scaled by ATR.'],
    ['volume','Tick volume','Broker tick count for each candle, normalized within the input window; not centralized trade volume.'],
    ['poc','Daily volume POC','Distance from close to the developing daily tick-volume POC, scaled by ATR; an availability mask is added.'],
    ['tpo','Daily TPO POC','Distance from close to the developing daily TPO POC, scaled by ATR; an availability mask is added.'],
    ['ob','Nearest order block','Signed distance to the nearest confirmed active order block, scaled by ATR; an availability mask is added.'],
    ['amt','AMT profile + Initial Balance','Sixteen causal AMT features: TPO POC/VAH/VAL, value-area width and shape, prior-value overlap, POC migration, opening location/gap and Initial Balance. Each channel has an availability mask. Session start and Initial Balance are configurable above and can be previewed before training.'],
    ['kmeans','K-means market regime','Four one-hot channels from a K-means encoder fitted on the training prefix only, then reused for validation, test and live inference.'],
    ['cubic9','Cubic HLC3 (9)','Rolling cubic fit to the last 9 closed HLC3 candles. Each input is the fitted endpoint, scaled relative to the last close by 3 ATR.'],
    ['cubic21','Cubic HLC3 (21)','Rolling cubic fit to the last 21 closed HLC3 candles. Each input is the fitted endpoint, scaled relative to the last close by 3 ATR.'],
    ['cubic30','Cubic HLC3 (30)','Rolling cubic fit to the last 30 closed HLC3 candles. Each input is the fitted endpoint, scaled relative to the last close by 3 ATR.']
  ];
  function trainingFeatureName(key){
    const match=/^cubic([0-9]+)$/.exec(key);
    const masks={pocMask:'Volume POC available',tpoMask:'TPO POC available',obMask:'OB available'};
    const regime=/^kmeans_([0-3])$/.exec(key);
    if(regime)return 'K-means regime '+(Number(regime[1])+1)+' / 4';
    return match?'Cubic HLC3 ('+match[1]+')':(masks[key]||trainingFeatures.find(item=>item[0]===key)?.[1]||key);
  }
  const trainingFeatureList=cnnControls.querySelector('[data-training-features]');
  const autoCubicLabel=document.createElement('label');autoCubicLabel.style.cssText='display:block;margin-top:8px;color:#d9c4ff';autoCubicLabel.innerHTML='<input type="checkbox" data-auto-cubic checked> Auto-find selected Cubic windows in Colab';
  const autoCubicInfo=document.createElement('div');autoCubicInfo.style.cssText='color:#b8c9de;margin:3px 0';autoCubicInfo.textContent='Tries a small set of window combinations, selects by validation loss, then trains the selected model. More training time; not a guaranteed optimum.';
  trainingFeatureList.after(autoCubicLabel,autoCubicInfo);
  for(const [key,name,description] of trainingFeatures){
    const row=document.createElement('div'),label=document.createElement('label'),check=document.createElement('input'),help=document.createElement('button'),explanation=document.createElement('div');
    check.type='checkbox';check.value=key;check.checked=['close','upper','lower','body','tpo','ob','amt'].includes(key);
    help.type='button';help.textContent='?';help.className='settings-btn';help.setAttribute('aria-label','Help for '+name);help.setAttribute('aria-expanded','false');help.style.cssText='margin-left:5px;padding:0 5px';
    explanation.hidden=true;explanation.textContent=description;explanation.style.cssText='margin:3px 0 5px 20px;color:#b8c9de';
    help.onclick=()=>{explanation.hidden=!explanation.hidden;help.setAttribute('aria-expanded',String(!explanation.hidden));};
    check.onchange=()=>{explanation.hidden=!check.checked;help.setAttribute('aria-expanded',String(check.checked));if(key==='amt')amtConfig.hidden=!check.checked;renderTrainingDiagram();};
    const cubic=key.startsWith('cubic');
    label.append(check,document.createTextNode(cubic?' Cubic HLC3 window ':' '+name));
    row.append(label);
    if(cubic){
      const input=document.createElement('input');input.type='number';input.min='4';input.max='128';input.step='1';input.value=key.slice(5);input.style.cssText='width:50px;margin-left:4px';input.setAttribute('aria-label','Cubic window in candles');
      input.oninput=()=>{const value=input.valueAsNumber;check.value=Number.isInteger(value)&&value>=4&&value<=128?'cubic'+value:'cubic-invalid';renderTrainingDiagram();};
      row.append(input);
      explanation.textContent='Rolling cubic fit of HLC3 over this many closed candles (4–128). The fitted endpoint is an input; the model is trained using the chosen window.';
    }
    row.append(help,explanation);trainingFeatureList.append(row);
  }
  const diagram=document.createElement('div');
  diagram.style.cssText='margin:8px 0;padding:6px;background:#101a2b;border:1px solid #8264b6;border-radius:5px';
  const trainingNetworkButton=document.createElement('button');trainingNetworkButton.type='button';trainingNetworkButton.className='settings-btn';trainingNetworkButton.textContent='Open Training Network';autoCubicInfo.after(trainingNetworkButton);
  const trainingNetwork=document.createElement('div');trainingNetwork.hidden=true;trainingNetwork.setAttribute('role','dialog');trainingNetwork.setAttribute('aria-label','Training input network');trainingNetwork.style.cssText='position:fixed;z-index:60;width:760px;max-width:calc(100vw - 20px);max-height:80vh;box-sizing:border-box;background:#101a2b;color:#e3eeff;border:1px solid #bb99ff;border-radius:8px;box-shadow:0 6px 20px #0008;overflow:auto;padding:12px;font:14px sans-serif';
  const trainingClose=document.createElement('button');trainingClose.type='button';trainingClose.className='settings-btn';trainingClose.textContent='Close';trainingClose.style.cssText='float:right';trainingNetwork.append(trainingClose,diagram);document.body.append(trainingNetwork);
  const trainingDrag=document.createElement('div');trainingDrag.textContent='⋮⋮ Drag to move training window';trainingDrag.style.cssText='position:sticky;top:0;z-index:2;padding:8px;color:#b8a3ff;background:#1a2940;border:1px solid #6d5a92;border-radius:5px;user-select:none';trainingNetwork.prepend(trainingDrag);window.makeChartPanelDraggable?.(trainingNetwork,trainingDrag);
  function placeNetwork(network){
    if(network.hidden)return;
    const gap=8,preferred=network===trainingNetwork?760:1100;
    if(network.dataset.moved==='true'){const rect=network.getBoundingClientRect();network.style.left=clamp(rect.left,48-rect.width,innerWidth-48)+'px';network.style.top=clamp(rect.top,0,Math.max(0,innerHeight-40))+'px';return;}
    if(panel.style.display==='none'){
      network.style.width=Math.min(preferred,innerWidth-2*gap)+'px';
      const rect=network.getBoundingClientRect();network.style.left=Math.max(gap,(innerWidth-rect.width)/2)+'px';network.style.top=Math.max(gap,Math.min(55,innerHeight-rect.height-gap))+'px';return;
    }
    const anchor=panel.getBoundingClientRect();
    const leftSpace=Math.max(0,anchor.left-2*gap),rightSpace=Math.max(0,innerWidth-anchor.right-2*gap);
    const right=rightSpace>=preferred||rightSpace>leftSpace,available=right?rightSpace:leftSpace;
    network.style.width=Math.min(preferred,Math.max(0,innerWidth-2*gap),available>=520?available:innerWidth-2*gap)+'px';
    const rect=network.getBoundingClientRect();
    const left=right?anchor.right+gap:anchor.left-rect.width-gap;
    network.style.left=Math.max(gap,Math.min(left,innerWidth-rect.width-gap))+'px';
    network.style.top=Math.max(gap,Math.min(anchor.top,innerHeight-rect.height-gap))+'px';
  }
  trainingClose.onclick=()=>{trainingNetwork.hidden=true;trainingNetworkButton.focus();};
  trainingNetworkButton.onclick=()=>{setNetworkVisible(false);renderTrainingDiagram();trainingNetwork.hidden=false;placeNetwork(trainingNetwork);};
  const learningSection=cnnControls.querySelector('[data-learning]');
  learningSection.addEventListener('toggle',()=>{if(!active)return;if(learningSection.open)trainingNetworkButton.click();else trainingNetwork.hidden=true;});
  function renderTrainingDiagram(){
    const keys=[...trainingFeatureList.querySelectorAll('input:checked')].map(input=>input.value);
    const standard=keys.filter(key=>!key.startsWith('cubic')).map(trainingFeatureName);
    for(const key of ['poc','ob','tpo'])if(keys.includes(key))standard.push(key.toUpperCase()+' available');
    const cubic=keys.filter(key=>key.startsWith('cubic')).map(key=>key==='cubic-invalid'?'Invalid cubic window':trainingFeatureName(key));
    const topStart=39,step=27,cubicHeading=topStart+Math.max(standard.length,1)*step+23,cubicStart=cubicHeading+23;
    const height=Math.max(230,cubicStart+Math.max(cubic.length,1)*step+20),imageY=Math.max(63,Math.round(height*.30)),rawY=Math.min(height-38,Math.round(height*.72)),mergeY=Math.round((imageY+rawY)/2);
    const rows=(labels,start,color)=>labels.map((label,index)=>{const y=start+index*step;return '<line x1="238" y1="'+y+'" x2="326" y2="'+imageY+'" stroke="#85b7d5" stroke-width="1"/><line x1="238" y1="'+y+'" x2="326" y2="'+rawY+'" stroke="#a1cf9b" stroke-width="1" stroke-dasharray="3 3"/><text x="4" y="'+(y+4)+'" fill="#e4efff" font-size="13">'+label+'</text><circle cx="188" cy="'+y+'" r="6" fill="'+color+'"/><line x1="194" y1="'+y+'" x2="216" y2="'+y+'" stroke="#789bc5"/><circle cx="227" cy="'+y+'" r="11" fill="#16738c" stroke="#f2ce67"/><text x="227" y="'+(y+4)+'" text-anchor="middle" fill="white" font-size="10">w'+(index+1)+'</text>';}).join('');
    const outputs=[['Sell','#ff6975'],['Neutral','#73b8ff'],['Buy','#5dd9a5']].map(([name,color],index)=>{const y=mergeY+(index-1)*35;return '<line x1="551" y1="'+mergeY+'" x2="590" y2="'+y+'" stroke="#849bb8"/><circle cx="598" cy="'+y+'" r="7" fill="'+color+'"/><text x="610" y="'+(y+4)+'" fill="'+color+'" font-size="12">'+name+'</text>';}).join('');
    diagram.innerHTML='<b style="color:#bb99ff">New training: inputs and weights</b><div style="margin:7px 0;padding:8px;border:1px solid #d6a545;border-radius:5px;color:#ffe0a3;background:#332817">Learning note: This diagram shows the inputs selected for a future training run. They become active in Live only after training in Colab and importing the matching model file.</div><svg role="img" aria-label="Standard and cubic inputs both feed the GASF CNN and raw-value branches before the dense output" viewBox="0 0 680 '+height+'" style="display:block;width:100%;max-height:calc(80vh - 145px);margin:4px auto"><text x="4" y="16" fill="#cbb4ff" font-size="12">Price and structure</text>'+rows(standard,topStart,'#bb99ff')+'<text x="4" y="'+cubicHeading+'" fill="#a3ddff" font-size="12">Cubic HLC3</text>'+rows(cubic,cubicStart,'#9adcf1')+'<rect x="326" y="'+(imageY-16)+'" width="128" height="32" rx="5" fill="#235975"/><text x="335" y="'+(imageY+4)+'" fill="white" font-size="12">GASF → CNN</text><rect x="326" y="'+(rawY-16)+'" width="128" height="32" rx="5" fill="#426338"/><text x="335" y="'+(rawY+4)+'" fill="white" font-size="11">32 normalized values</text><line x1="454" y1="'+imageY+'" x2="500" y2="'+mergeY+'" stroke="#e9cc78"/><line x1="454" y1="'+rawY+'" x2="500" y2="'+mergeY+'" stroke="#e9cc78"/><rect x="500" y="'+(mergeY-15)+'" width="51" height="30" rx="5" fill="#426338"/><text x="506" y="'+(mergeY+4)+'" fill="white" font-size="12">Dense</text>'+outputs+'</svg><div style="color:#b8c9de">All selected inputs enter both branches, including Cubic and masks. Solid: GASF; dashed: 32 values. Cubic uses past fitted endpoints, not its future projection. W labels are illustrative; the active model does not change until training and import.</div>';
    if(!trainingNetwork.hidden)placeNetwork(trainingNetwork);
  }
  renderTrainingDiagram();
  const modelControls=document.createElement('div');
  modelControls.style.cssText='margin:7px 0;color:#b8c9de';
  modelControls.innerHTML='<label>Live model <select data-model-choice><option value="legacy">Original CNN</option><option value="selected">Imported selected-features CNN</option></select></label> <label class="settings-btn" style="cursor:pointer">Import Colab model<input data-model-file type="file" accept=".npz" style="display:none"></label><div data-active-features style="margin-top:5px;color:#d9c4ff"></div><div data-evaluation style="margin:6px 0;white-space:pre-line"></div><label class="settings-btn" data-report-label style="cursor:pointer">Import Colab report<input data-report-file type="file" accept=".txt,text/plain" style="display:none"></label><details data-model-help><summary style="cursor:pointer">Active feature help (?)</summary><div data-model-descriptions></div></details><div data-model-status role="status"></div>';
  cnnControls.insertBefore(modelControls,cnnControls.querySelector('[data-learning]'));
  const modelChoice=modelControls.querySelector('[data-model-choice]'),modelFile=modelControls.querySelector('[data-model-file]'),modelStatus=modelControls.querySelector('[data-model-status]'),modelHelp=modelControls.querySelector('[data-model-help]');
  const reportFile=modelControls.querySelector('[data-report-file]'),evaluationView=modelControls.querySelector('[data-evaluation]');
  let importedModel=null,importedWeights=null,manualEvaluation=null,modelRevision=0,modelLoadId=0,modelLoading=false,networkSnapshot=null,liveNetwork=null;
  function savedModelChoice(currentSymbol){try{return localStorage.getItem('cnn-vision-model-choice:'+currentSymbol.toUpperCase());}catch(error){return null;}}
  function saveModelChoice(currentSymbol,choice){if(!currentSymbol)return;try{localStorage.setItem('cnn-vision-model-choice:'+currentSymbol.toUpperCase(),choice);}catch(error){}}
  function showEvaluation(){
    const selected=modelChoice.value==='selected',embedded=selected?importedModel?.evaluation:null,result=manualEvaluation||embedded?.splits?.test;
    if(liveNetwork)renderEvaluationGraphic();
    modelControls.querySelector('[data-report-label]').hidden=!selected;
    if(!selected){evaluationView.textContent='Test accuracy: not available for the original model.';evaluationView.style.color='#b8c9de';return;}
    if(!result){evaluationView.textContent='Test accuracy: not available in this model. Import its Colab report, or train and export a new model.';evaluationView.style.color='#f2ce67';return;}
    const percent=value=>(value*100).toFixed(1)+'%';
    const baseline=Number.isFinite(result.majority_accuracy)?' · baseline '+percent(result.majority_accuracy):'';
    const balanced=Number.isFinite(result.balanced_accuracy)?'\nBalanced accuracy '+percent(result.balanced_accuracy)+(Number.isFinite(result.majority_balanced_accuracy)?' · baseline '+percent(result.majority_balanced_accuracy):''):'';
    const period=result.start_utc&&result.end_utc?'\nTest: '+new Date(result.start_utc*1000).toISOString().slice(0,10)+' to '+new Date(result.end_utc*1000).toISOString().slice(0,10)+' UTC · '+result.samples+' samples':'';
    const trading=result.trading;
    const tradingLine=trading?'\nResearch backtest: '+trading.trades+' trades · net '+Number(trading.net_pnl_price).toFixed(3)+' price units · gross '+Number(trading.gross_pnl_price).toFixed(3)+' · assumed cost '+Number(trading.assumed_cost_per_trade_price).toFixed(3)+'/trade · win rate '+percent(trading.win_rate)+(trading.profit_factor==null?'':' · profit factor '+Number(trading.profit_factor).toFixed(2))+'\nNext-open entry, close after 20 bars; excludes lot sizing and exact broker fills.':'';
    let classDetails='';
    if(result.per_class){
      const names=['Sell','Neutral','Buy'];
      classDetails='\nBy class: precision / recall / F1 (actual; predicted)\n'+names.map(name=>{
        const item=result.per_class[name];
        if(!item)return name+': unavailable';
        const precision=item.predicted===0?'— (no predictions)':percent(item.precision);
        const recall=item.support===0?'— (no actual examples)':percent(item.recall);
        return name+': '+precision+' / '+recall+' / '+percent(item.f1)+' ('+item.support+'; '+(Number.isInteger(item.predicted)?item.predicted:'?')+')';
      }).join('\n');
      const eligible=names.filter(name=>result.per_class[name]?.support>0&&result.per_class[name]?.predicted!==0&&result.per_class[name]?.f1>0);
      if(eligible.length){const best=Math.max(...eligible.map(name=>result.per_class[name].f1));classDetails+='\nBest F1 in this test: '+eligible.filter(name=>Math.abs(result.per_class[name].f1-best)<1e-9).join(' / ')+'.';}
      classDetails+='\nPrecision: correct among that class’s predictions. Recall: detected among actual examples. F1 combines both.';
    }else if(result.recall)classDetails='\nRecall Sell / Neutral / Buy: '+['Sell','Neutral','Buy'].map(key=>percent(result.recall[key])).join(' / ')+'\nPer-class precision and F1 were not stored; import the matching report or retrain.';
    const warning=Number.isFinite(result.majority_accuracy)&&Number.isFinite(result.majority_balanced_accuracy)&&(result.accuracy<=result.majority_accuracy||result.balanced_accuracy<=result.majority_balanced_accuracy)?'\nWarning: no clear improvement over the majority baseline on one or more metrics.':'';
    evaluationView.style.color=warning?'#ffb0a9':'#c8e8ff';
    evaluationView.textContent=(!manualEvaluation?'Colab test (stored in this model)':'Colab report (manually selected; match to model unverified; class scores rounded)')+'\nAccuracy '+percent(result.accuracy)+baseline+balanced+period+classDetails+tradingLine+warning+'\nHistorical research metrics, not live profit or a guarantee.';
  }
  reportFile.onchange=async()=>{
    const file=reportFile.files?.[0];if(!file)return;
    try{
      if(!importedModel)throw Error('Import or load a selected-features model first.');
      if(file.size>1000000)throw Error('Report exceeds 1 MB.');
      const contents=await file.text(),start=contents.lastIndexOf('Test accuracy:');
      if(start<0)throw Error('Test accuracy was not found in this report.');
      const section=contents.slice(start),score=section.match(/Test accuracy:\s*([\d.]+)\s*;\s*balanced accuracy:\s*([\d.]+)/i),baseline=section.match(/Train-majority baseline\s*\([^)]*\):\s*accuracy\s*([\d.]+)\s*;\s*balanced accuracy\s*:?\s*([\d.]+)/i);
      if(!score)throw Error('Cannot read test accuracy and balanced accuracy.');
      const values=[Number(score[1]),Number(score[2]),...(baseline?[Number(baseline[1]),Number(baseline[2])]:[])];
      if(values.some(value=>!Number.isFinite(value)||value<0||value>1))throw Error('Invalid accuracy in report.');
      manualEvaluation={accuracy:values[0],balanced_accuracy:values[1],majority_accuracy:baseline?values[2]:null,majority_balanced_accuracy:baseline?values[3]:null};
      const perClass={},classPattern=/^\s*(Sell|Neutral|Buy)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+(\d+)\s*$/gm;
      for(const match of section.matchAll(classPattern)){
        const scores=match.slice(2,5).map(Number),support=Number(match[5]);
        if(scores.some(value=>!Number.isFinite(value)||value<0||value>1)||!Number.isSafeInteger(support))throw Error('Invalid per-class metrics in report.');
        perClass[match[1]]={precision:scores[0],recall:scores[1],f1:scores[2],support};
      }
      if(['Sell','Neutral','Buy'].every(name=>perClass[name])){
        const matrix=section.match(/Confusion matrix[^\r\n]*[\r\n]+\s*\[\[([\s\S]*?)\]\]/i),counts=matrix?.[1].match(/\d+/g)?.map(Number);
        if(counts?.length===9&&counts.every(Number.isSafeInteger))['Sell','Neutral','Buy'].forEach((name,index)=>{perClass[name].predicted=counts[index]+counts[index+3]+counts[index+6];});
        manualEvaluation.per_class=perClass;
      }
      showEvaluation();modelStatus.textContent='Report loaded. Verify that it belongs to this model.';
    }catch(error){modelStatus.textContent='Report error: '+error.message;}finally{reportFile.value='';}
  };
  function showActiveFeatures(){
    const selected=modelChoice.value==='selected',keys=selected?(importedModel?.features||[]):['close','upper','lower','body'];
    const names=keys.map(trainingFeatureName);
    modelControls.querySelector('[data-active-features]').textContent=keys.length?'Active '+(selected?(importedModel?.symbol||'XAUUSD'):'XAUUSD')+' M15: '+names.join(', '):'No model imported for this symbol.';
    const descriptions=modelControls.querySelector('[data-model-descriptions]');descriptions.replaceChildren();
    for(const key of keys){const feature=trainingFeatures.find(item=>item[0]===key),line=document.createElement('div');line.textContent=selected&&/^cubic[0-9]+$/.test(key)?trainingFeatureName(key)+': rolling HLC3 cubic fit over this many closed candles; fitted endpoint scaled by ATR.':feature?(selected?feature[1]+': '+feature[2]:feature[1]+': original model input, normalized within the 32-candle window.'):key;descriptions.append(line);}
    const note=document.createElement('div');const adrLabel=importedModel?.label_method==='previous_utc_day_adr'||importedModel?.label_method==='previous_utc_day_adr_plus_round_trip_cost';note.textContent=selected?'Uses the exact inputs and availability masks saved in the imported model. Label: '+(adrLabel?((100*importedModel.adr_multiplier).toFixed(2).replace(/\.?0+$/,'')+'% of 20 prior UTC days ADR'+(importedModel.label_method==='previous_utc_day_adr_plus_round_trip_cost'?' plus assumed round-trip cost':'')+'.'):'original 1 × simple ATR.')+' Changing training settings does not change an existing model.':'Original model uses its original per-window normalization. Visual Review Compare CNN also uses this model.';descriptions.append(note);
    const weights=document.createElement('div');weights.style.cssText='margin-top:7px;color:#c8e8ff;white-space:pre-line';
    weights.textContent=selected&&importedWeights?.length?'Trained weights per channel (RMS: Conv1 / raw-to-Dense):\n'+importedWeights.map(item=>item.channel+': '+item.conv_rms.toPrecision(4)+' / '+item.dense_rms.toPrecision(4)+(item.first_conv_kernel?'\n  Conv1 filter 1 (3×3): '+item.first_conv_kernel.map(row=>row.map(value=>value.toPrecision(3)).join(', ')).join(' | ')+'\n  Dense neuron 1, first 3 input values: '+item.first_dense_weights.map(value=>value.toPrecision(3)).join(', '):'')).join('\n')+'\nRMS summarizes coefficient magnitude; it is not feature importance, a probability, or a prediction. The individual coefficients shown are examples, not the complete set.':'Weight summaries are available for an imported selected-features model.';
    descriptions.append(weights);
    showEvaluation();if(liveNetwork)renderLiveNetwork();
  }
  showActiveFeatures();
  modelChoice.onchange=()=>{saveModelChoice(symbol,modelChoice.value);modelRevision++;networkSnapshot=null;setCnnLive(false);cnnSignature=null;cnnChart=null;cnnResult.textContent='Model changed. Press Test CNN or Live CNN.';modelStatus.textContent=modelChoice.value==='selected'&&!importedModel?'Import selected_features_live.npz from Colab first.':'';showActiveFeatures();draw();};
  modelFile.onchange=async()=>{
    const file=modelFile.files?.[0];if(!file)return;
    try{
      if(file.size>5000000)throw Error('Model file exceeds 5 MB.');
      modelStatus.textContent='Importing model...';
      const encoded=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result).split(',')[1]);reader.onerror=()=>reject(Error('Cannot read model file.'));reader.readAsDataURL(file);});
      const response=await fetch('/api/selected-gasf-model',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({data:encoded})}),result=await response.json();
      if(!response.ok)throw Error(result.error||'Model import failed.');
      saveModelChoice(result.model.symbol,'selected');
      if(result.model.symbol.toUpperCase()===symbol.toUpperCase()){modelLoadId++;modelLoading=false;manualEvaluation=null;importedModel=result.model;importedWeights=result.weight_summary||null;modelRevision++;networkSnapshot=null;setCnnLive(false);modelChoice.value='selected';cnnSignature=null;cnnChart=null;cnnResult.textContent='Model imported for '+result.model.symbol+'.';modelStatus.textContent='Model ready for this chart.';liveNetwork.querySelector('[data-live-feedback]').textContent='Model ready. Press Live CNN to start.';showActiveFeatures();modelHelp.open=true;draw();}
      else modelStatus.textContent='Model saved for '+result.model.symbol+'. Switch to that symbol to use it.';
    }catch(error){modelStatus.textContent='Model import error: '+error.message;}finally{modelFile.value='';}
  };
  async function loadSymbolModel(currentSymbol){
    if(!currentSymbol)return;
    const requestId=++modelLoadId;importedModel=null;importedWeights=null;manualEvaluation=null;networkSnapshot=null;modelRevision++;modelLoading=true;showActiveFeatures();
    try{const response=await fetch('/api/selected-gasf-model?'+new URLSearchParams({symbol:currentSymbol}));const result=await response.json();if(symbol!==currentSymbol||requestId!==modelLoadId)return;if(response.ok){importedModel=result.model;importedWeights=result.weight_summary||null;if(!savedModelChoice(currentSymbol)&&importedModel)modelChoice.value='selected';}else throw Error(result.error||'Model unavailable');showActiveFeatures();if(modelChoice.value==='selected')modelStatus.textContent=importedModel?'Loaded model for '+currentSymbol:'Import the Colab model for '+currentSymbol+'.';}catch(error){if(symbol===currentSymbol&&requestId===modelLoadId&&modelChoice.value==='selected')modelStatus.textContent='Could not load model: '+error.message;}finally{if(symbol===currentSymbol&&requestId===modelLoadId){modelLoading=false;if(liveNetwork&&!liveNetwork.hidden)liveNetwork.querySelector('[data-live-feedback]').textContent=modelChoice.value==='selected'&&!importedModel?'No imported model for '+symbol+'. Import the matching Colab model in GASF.':'';}}
  }
  const cnnResult=cnnControls.querySelector('[data-cnn-result]');
  cnnControls.querySelector('[data-colab]').onclick=async event=>{
    const button=event.currentTarget,status=cnnControls.querySelector('[data-colab-status]');
    const requested=[...trainingFeatureList.querySelectorAll('input:checked')].map(check=>check.value);
    if(!sample||sample.timeframe.toUpperCase()!=='M15'||sample.chart_style!=='candles'){status.textContent='Select the desired symbol with M15 standard candles first.';return;}
    if(!requested.length){status.textContent='Choose at least one training feature.';return;}
    if(requested.includes('cubic-invalid')){status.textContent='Each selected Cubic window must be a whole number from 4 to 128.';return;}
    if(new Set(requested).size!==requested.length){status.textContent='Selected Cubic windows must be different.';return;}
    const adrPercent=Number(adrControl.querySelector('[data-adr-percent]').value);if(!Number.isFinite(adrPercent)||adrPercent<1||adrPercent>200){status.textContent='ADR percentage must be between 1 and 200.';return;}
    const costValue=tradeCostControl.querySelector('[data-round-trip-cost]').value;const roundTripCost=Number(costValue);if(costValue===''||!Number.isFinite(roundTripCost)||roundTripCost<0||roundTripCost>1000){status.textContent='Enter the round-trip cost for this symbol in quote-price units (0 to 1000).';return;}
    const autoCubic=autoCubicLabel.querySelector('[data-auto-cubic]').checked&&requested.some(key=>/^cubic[0-9]+$/.test(key));
    const trainingSymbol=sample.symbol,trainingTimeframe=sample.timeframe,amtSession=Number(amtSessionInput.value),amtIb=Number(amtIbInput.value);
    if(!Number.isInteger(amtSession)||amtSession<0||amtSession>23||![30,60,90,120].includes(amtIb)){status.textContent='Set a valid AMT session start and Initial Balance first.';return;}
    window.open('https://colab.research.google.com/', '_blank', 'noopener');
    button.disabled=true;
    status.textContent='Preparing candidate experiment: '+requested.join(', ')+'...';
    try{
      const query=new URLSearchParams({features:requested.join(','),normalization:'atr3',symbol:trainingSymbol,timeframe:trainingTimeframe,auto_cubic:autoCubic?'1':'0',adr_multiplier:String(adrPercent/100),round_trip_cost_price:String(roundTripCost),amt_session_start_utc_hour:String(amtSession),amt_ib_minutes:String(amtIb)});
      const response=await fetch('/api/colab-notebook?'+query);
      if(!response.ok){const result=await response.json();throw Error(result.error||'Notebook preparation failed');}
      const url=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');link.href=url;link.download='CNN_Vision_Lab_Colab_'+encodeURIComponent(trainingSymbol.toUpperCase())+'.ipynb';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
      status.textContent='Notebook for '+trainingSymbol+' downloaded. Run all cells in Colab, then import selected_features_live_'+encodeURIComponent(trainingSymbol.toUpperCase())+'.npz. The live model changes only after import.';
    }catch(error){status.textContent='Colab preparation error: '+error.message;}finally{button.disabled=false;}
  };
  const compareButton=document.createElement('button');compareButton.type='button';compareButton.className='settings-btn';compareButton.textContent='Compare baseline vs AMT in Colab';compareButton.style.margin='6px 0 0 4px';cnnControls.querySelector('[data-colab]').after(compareButton);
  compareButton.onclick=async()=>{const status=cnnControls.querySelector('[data-colab-status]');if(!sample||sample.timeframe.toUpperCase()!=='M15'||sample.chart_style!=='candles'){status.textContent='Select the desired symbol with M15 standard candles first.';return;}const currentSymbol=sample.symbol,cost=Number(tradeCostControl.querySelector('[data-round-trip-cost]').value),amtSession=Number(amtSessionInput.value),amtIb=Number(amtIbInput.value);if(!Number.isFinite(cost)||cost<0||cost>1000){status.textContent='Round-trip cost must be from 0 to 1000 quote-price units.';return;}if(!Number.isInteger(amtSession)||amtSession<0||amtSession>23||![30,60,90,120].includes(amtIb)){status.textContent='Set a valid AMT session start and Initial Balance first.';return;}compareButton.disabled=true;status.textContent='Preparing baseline vs AMT CNN comparison for '+currentSymbol+'.';try{const response=await fetch('/api/colab-ab-notebook?'+new URLSearchParams({symbol:currentSymbol,timeframe:sample.timeframe,round_trip_cost_price:String(cost),amt_session_start_utc_hour:String(amtSession),amt_ib_minutes:String(amtIb)}));if(!response.ok){const result=await response.json();throw Error(result.error||'Notebook preparation failed.');}const url=URL.createObjectURL(await response.blob()),link=document.createElement('a');link.href=url;link.download='CNN_Vision_Lab_AMT_Colab_'+encodeURIComponent(currentSymbol.toUpperCase())+'.ipynb';document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);status.textContent='Baseline vs AMT CNN notebook downloaded with session '+String(amtSession).padStart(2,'0')+':00 UTC and '+amtIb+' minute Initial Balance. The live model is unchanged.';}catch(error){status.textContent='A/B notebook error: '+error.message;}finally{compareButton.disabled=false;}};
  const similarControls=document.createElement('div');
  const runComparison=compareButton.onclick;
  compareButton.onclick=event=>{if(tradeCostControl.querySelector('[data-round-trip-cost]').value===''){cnnControls.querySelector('[data-colab-status]').textContent='Enter the round-trip cost for this symbol in quote-price units.';return;}return runComparison(event);};
  similarControls.innerHTML='<button class="settings-btn" data-similar>Find historical matches</button><div data-similar-result style="margin-top:6px;color:#b8c9de;white-space:pre-line"></div><div data-similar-charts></div>';
  cnnControls.after(similarControls);
  const similarResult=similarControls.querySelector('[data-similar-result]'),similarCharts=similarControls.querySelector('[data-similar-charts]');
  const image=panel.querySelector('[data-image]'),info=panel.querySelector('[data-info]'),count=panel.querySelector('[data-count]');
  let active=false,symbol='',timeframe='',symbolPoint=null,start=null,lastWindowLength=null,style='',sample=null,drag=null,handle=null,panelDrag=null,attached=false,labelContext=null,cnnSignature=null,cnnChart=null,cnnLive=false,cnnLiveKey=null,cnnWindowVisible=false,manualTestQueued=false,similarSignature=null;
  const networkButton=document.createElement('button');networkButton.type='button';networkButton.className='settings-btn';networkButton.textContent='Open Live Network';networkButton.style.cssText='display:block;margin:6px 0';modelControls.querySelector('[data-model-help]').before(networkButton);
  liveNetwork=document.createElement('div');liveNetwork.hidden=true;liveNetwork.setAttribute('role','dialog');liveNetwork.setAttribute('aria-label','Live neural network');liveNetwork.style.cssText='position:fixed;z-index:60;width:1100px;max-width:calc(100vw - 20px);max-height:85vh;box-sizing:border-box;background:#101a2b;color:#e3eeff;border:1px solid #bb99ff;border-radius:8px;box-shadow:0 6px 20px #0008;overflow:auto;padding:12px;font:14px sans-serif';
  liveNetwork.innerHTML='<button type="button" data-close class="settings-btn" style="float:right">Close</button><strong style="color:#d5bcff">Active neural network</strong> <button type="button" data-live-toggle class="settings-btn" aria-pressed="false">Live CNN: Off</button><div data-state style="margin-top:6px"></div><div data-live-feedback role="status" style="margin-top:4px;color:#ffd184;font-size:12px"></div><div style="display:flex;flex-wrap:wrap;align-items:flex-start;gap:12px;margin-top:8px"><details open data-network-details style="flex:3 1 500px;min-width:0"><summary style="cursor:pointer;color:#d5bcff">Network connections and convolution weight RMS</summary><svg data-graph role="img" aria-label="Active model input and output network" style="width:100%;max-height:calc(85vh - 200px);display:block;margin:4px auto"></svg><div style="color:#b8c9de;font-size:12px">W: convolution weight RMS; green: latest normalized value. Scores are uncalibrated.</div></details><section data-evaluation-graphic aria-label="Historical model test metrics" style="flex:2 1 300px;min-width:0;box-sizing:border-box;background:#17243a;border:1px solid #354967;border-radius:8px;padding:10px"></section></div><details data-weight-example hidden><summary style="cursor:pointer;color:#f2ce67">Show example: one Dense neuron</summary><div data-weight-example-content></div></details><details><summary style="cursor:pointer;color:#d5bcff">Weight details and explanation</summary><div data-details style="white-space:pre-line;font-family:monospace"></div></details>';
  const amtDetails=document.createElement('details');amtDetails.hidden=true;amtDetails.style.cssText='margin:8px 0;padding:8px;border:1px solid #56718d;border-radius:6px;background:#17243a';
  const amtSummary=document.createElement('summary');amtSummary.style.cssText='cursor:pointer;color:#8bdcff;font-weight:bold';
  const amtList=document.createElement('div');amtList.style.cssText='max-height:240px;overflow:auto;margin-top:6px;font:12px monospace;color:#dceaff;line-height:1.7';amtDetails.append(amtSummary,amtList);liveNetwork.querySelector('[data-graph]').after(amtDetails);
  function setNetworkVisible(visible){liveNetwork.hidden=!visible;document.getElementById('btnCnnLive')?.setAttribute('aria-pressed',String(visible));}
  document.body.append(liveNetwork);liveNetwork.querySelector('[data-close]').onclick=()=>{setNetworkVisible(false);if(panel.style.display==='none'&&!cnnLive&&!cnnWindowVisible)active=false;document.getElementById('btnCnnLive')?.focus();};networkButton.onclick=()=>{trainingNetwork.hidden=true;renderLiveNetwork();setNetworkVisible(true);placeNetwork(liveNetwork);};
  liveNetwork.querySelector('[data-live-toggle]').onclick=()=>cnnLiveButton.click();
  const windowButton=document.createElement('button');windowButton.type='button';windowButton.className='settings-btn';windowButton.textContent='Chart window: Off';windowButton.setAttribute('aria-pressed','false');liveNetwork.querySelector('[data-live-toggle]').after(windowButton);
  windowButton.onclick=()=>setCnnWindow(!cnnWindowVisible);
  const networkDragHandle=document.createElement('div');networkDragHandle.textContent='⋮⋮ Drag to move live network';networkDragHandle.style.cssText='position:sticky;top:0;z-index:2;margin:-4px 0 8px;padding:8px;color:#cbb7ff;background:#24334a;border:1px solid #6d5a92;border-radius:5px;user-select:none';liveNetwork.prepend(networkDragHandle);window.makeChartPanelDraggable?.(liveNetwork,networkDragHandle);
  function renderEvaluationGraphic(){
    if(!liveNetwork)return;
    const box=liveNetwork.querySelector('[data-evaluation-graphic]');box.replaceChildren();
    const add=(tag,text,style,parent=box)=>{const node=document.createElement(tag);if(text!=null)node.textContent=text;if(style)node.style.cssText=style;parent.append(node);return node;};
    add('strong','Historical test · not a live prediction','color:#d6c0ff');
    const result=modelChoice.value==='selected'?(manualEvaluation||importedModel?.evaluation?.splits?.test):null;
    if(!result){add('div','Test metrics unavailable. Import a matching Colab report or train and import a new model.','color:#b8c9de;margin-top:8px;font-size:12px');return;}
    const pct=value=>Number.isFinite(value)?(value*100).toFixed(1)+'%':'—';
    add('div',manualEvaluation?'Manually imported report · model match unverified':'Stored in the active imported model','color:'+(manualEvaluation?'#ffd184':'#a6b9d6')+';font-size:11px;margin:4px 0');
    if(result.start_utc&&result.end_utc)add('div',new Date(result.start_utc*1000).toISOString().slice(0,10)+' – '+new Date(result.end_utc*1000).toISOString().slice(0,10)+' UTC · '+result.samples+' samples','font-size:11px;color:#a6b9d6');
    const meters=add('div',null,'display:flex;justify-content:space-around;gap:8px;margin:8px 0');
    const target=(label,value,color,size)=>{
      const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
      svg.setAttribute('viewBox','0 0 100 100');svg.setAttribute('role','img');svg.setAttribute('aria-label',label+': '+pct(value));svg.style.cssText='display:block;width:'+size+'px;height:'+size+'px;margin:auto';
      for(const [radius,fill] of [[45,'#60729b'],[36,'#e6edf8'],[27,'#60729b'],[18,'#e6edf8'],[9,'#e65b66']]){const circle=document.createElementNS(ns,'circle');for(const [key,val] of Object.entries({cx:50,cy:50,r:radius,fill}))circle.setAttribute(key,val);svg.append(circle);}
      if(Number.isFinite(value)){const dot=document.createElementNS(ns,'circle');for(const [key,val] of Object.entries({cx:50+43*(1-Math.max(0,Math.min(1,value))),cy:50,r:4.5,fill:color,stroke:'#07101e','stroke-width':2}))dot.setAttribute(key,val);svg.append(dot);}
      return svg;
    };
    const meter=(label,value,baseline,color)=>{
      const card=add('div',null,'text-align:center;min-width:110px',meters);card.append(target(label,value,color,76));
      add('div',pct(value),'font-size:14px;font-weight:bold;color:'+color,card);add('div',label,'font-size:12px;font-weight:bold',card);add('div','Baseline '+pct(baseline),'font-size:11px;color:#a6b9d6',card);
    };
    meter('Accuracy',result.accuracy,result.majority_accuracy,'#66c6ff');meter('Balanced accuracy',result.balanced_accuracy,result.majority_balanced_accuracy,'#b995ff');
    const names=['Sell','Neutral','Buy'],colors={Sell:'#ff6975',Neutral:'#73b8ff',Buy:'#5dd9a5'};
    add('div','CLASS RESULTS · TEST','font-size:10px;letter-spacing:1px;color:#a6b9d6;margin:8px 0 4px');
    if(result.per_class){
      for(const name of names){
        const item=result.per_class[name];if(!item)continue;
        const row=add('div',null,'padding:5px 0;border-top:1px solid #354967');
        const noPrediction=item.predicted===0,noActual=item.support===0;
        const title=add('div',null,'display:flex;justify-content:space-between;gap:8px;font-size:12px',row);
        add('strong',name,'color:'+colors[name],title);
        add('span',(noPrediction?'No predictions · ':'')+'actual '+item.support+' / predicted '+(Number.isInteger(item.predicted)?item.predicted:'?'),'color:'+(noPrediction?'#ffb0a9':'#a6b9d6')+';font-size:11px',title);
        const metrics=add('div',null,'display:flex;justify-content:space-around;gap:4px;margin-top:4px',row);
        for(const [label,value,unavailable] of [['Precision',item.precision,noPrediction],['Recall',item.recall,noActual],['F1',item.f1,noActual]]){
          const targetBox=add('div',null,'text-align:center;flex:1;font-size:10px;color:'+colors[name],metrics);
          targetBox.append(target(name+' '+label,unavailable?null:value,colors[name],43));
          add('div',label+' '+(unavailable?'—':pct(value)),'white-space:nowrap',targetBox);
        }
        if(noPrediction&&item.support>0)add('div','The model did not predict this class in this test; actual examples were present. This is not a live prediction.','font-size:10px;color:#ffb0a9;margin-top:4px',row);
      }
    }else if(result.recall){
      add('div','Only recall was saved with this model. Import the matching report for precision and F1.','font-size:11px;color:#ffd184');
      for(const name of names)add('div',name+' recall: '+pct(result.recall[name]),'font-size:12px;color:'+colors[name]+';margin-top:4px');
    }else add('div','Per-class results are not available in this report.','font-size:11px;color:#ffd184');
    if(Number.isFinite(result.majority_accuracy)&&Number.isFinite(result.majority_balanced_accuracy)&&(result.accuracy<=result.majority_accuracy||result.balanced_accuracy<=result.majority_balanced_accuracy))add('div','No clear improvement over the majority baseline.','margin-top:7px;color:#ffb0a9;font-size:11px');
    add('div','Target marker: 0% at the edge, 100% at the center. Each marker represents one historical test score, not actual darts or profit. Precision: correct among predictions. Recall: detected among actual cases. F1 combines both.','margin-top:7px;color:#a6b9d6;font-size:10px;line-height:1.35');
  }
  function renderLiveNetwork(){
    if(!liveNetwork)return;
    renderEvaluationGraphic();
    const selected=modelChoice.value==='selected';
    const channels=selected?(importedModel?.channels||[]):['close','upper','lower','body'];
    const snapshot=networkSnapshot?.revision===modelRevision?networkSnapshot:null;
    const state=liveNetwork.querySelector('[data-state]');
    state.textContent=(selected?(importedModel?'Imported model · '+importedModel.symbol:'No imported model for this symbol'):'Original CNN · XAUUSD')+' · '+(cnnLive?'Live: on (updates after a closed candle)':'Live: off')+(snapshot?' · Last input: '+new Date(snapshot.time*1000).toISOString():' · Run Test CNN or Live CNN to show the latest values.');
    const amtChannels=channels.filter(key=>key.startsWith('amt_')),visualChannels=[];
    for(const key of channels){if(key.startsWith('amt_')){if(!visualChannels.includes(null))visualChannels.push(null);}else visualChannels.push(key);}
    const graph=liveNetwork.querySelector('[data-graph]'),height=Math.max(230,visualChannels.length*30+42),middle=height/2;
    graph.setAttribute('viewBox','0 0 720 '+height);graph.setAttribute('role','group');graph.replaceChildren();
    const add=(tag,attributes,text)=>{const element=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [name,value] of Object.entries(attributes))element.setAttribute(name,String(value));if(text!==undefined)element.textContent=text;graph.append(element);return element;};
    const channelWeights=selected?importedWeights:snapshot?.weightSummary;
    const amtWeights=amtChannels.map(key=>channelWeights?.find(item=>item.channel===key)?.conv_rms),amtRms=amtWeights.length&&amtWeights.every(Number.isFinite)?Math.sqrt(amtWeights.reduce((sum,weight)=>sum+weight*weight,0)/amtWeights.length):null,amtWeightLabel=Number.isFinite(amtRms)?amtRms.toPrecision(3):'—';
    amtDetails.hidden=!amtChannels.length;amtSummary.textContent='AMT inputs · '+amtChannels.length+' channels · group RMS '+amtWeightLabel;amtList.replaceChildren();
    if(amtChannels.length){const note=document.createElement('div');note.style.color='#a6b9d6';note.textContent='Group RMS is the root mean square of the channel convolution RMS values. It is not a probability or feature importance.';amtList.append(note);}
    for(const key of amtChannels){const weight=channelWeights?.find(item=>item.channel===key)?.conv_rms,value=snapshot?.normalized?.[key],row=document.createElement('div');row.textContent=trainingFeatureName(key)+' · W '+(Number.isFinite(weight)?weight.toPrecision(3):'—')+' · value '+(Number.isFinite(value)?value.toFixed(3):'—');amtList.append(row);}
    visualChannels.forEach((key,index)=>{const y=26+index*30;add('line',{x1:229,y1:y,x2:335,y2:selected?middle-34:middle,stroke:'#6f8cac'});if(selected)add('line',{x1:229,y1:y,x2:335,y2:middle+34,stroke:'#a1cf9b','stroke-dasharray':'4 3'});if(key===null){const group=add('g',{role:'button',tabindex:0,'aria-label':'Show AMT input details',style:'cursor:pointer'});const box=document.createElementNS('http://www.w3.org/2000/svg','rect');for(const [name,value] of Object.entries({x:4,y:y-13,width:205,height:25,rx:5,fill:'#173e57',stroke:'#67c8f4'}))box.setAttribute(name,String(value));const label=document.createElementNS('http://www.w3.org/2000/svg','text');for(const [name,value] of Object.entries({x:12,y:y+5,fill:'#a7e5ff','font-size':12}))label.setAttribute(name,String(value));label.textContent='AMT ('+amtChannels.length+') · RMS '+amtWeightLabel+' ▾';group.append(box,label);const toggle=()=>{amtDetails.open=!amtDetails.open;if(amtDetails.open)amtDetails.scrollIntoView({block:'nearest'});};group.addEventListener('click',toggle);group.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();toggle();}});add('circle',{cx:221,cy:y,r:8,fill:'#69c6f1'});return;}const weight=channelWeights?.find(item=>item.channel===key)?.conv_rms,value=snapshot?.normalized?.[key];add('text',{x:4,y:y+5,fill:'#f2f5ff','font-size':14},trainingFeatureName(key));add('text',{x:208,y:y+5,fill:'#f2ce67','font-size':12,'text-anchor':'end'},Number.isFinite(weight)?'W '+weight.toPrecision(3):'W —');add('circle',{cx:221,cy:y,r:8,fill:'#bb99ff'});add('text',{x:237,y:y-5,fill:'#88e6bd','font-size':12},Number.isFinite(value)?value.toFixed(3):'—');});
    if(selected){
      add('rect',{x:335,y:middle-55,width:140,height:42,rx:8,fill:'#256780'});add('text',{x:345,y:middle-29,fill:'white','font-size':15},'GASF → CNN');
      add('rect',{x:335,y:middle+13,width:140,height:42,rx:8,fill:'#416a45'});add('text',{x:345,y:middle+39,fill:'white','font-size':12},'32 normalized values');
    }else{
      add('rect',{x:335,y:middle-21,width:140,height:42,rx:8,fill:'#256780'});add('text',{x:345,y:middle+5,fill:'white','font-size':15},'GASF → CNN');
    }
    add('line',{x1:475,y1:selected?middle-34:middle,x2:510,y2:middle,stroke:'#e9cc78'});
    if(selected)add('line',{x1:475,y1:middle+34,x2:510,y2:middle,stroke:'#e9cc78'});
    add('rect',{x:510,y:middle-17,width:55,height:34,rx:5,fill:'#426338'});add('text',{x:517,y:middle+5,fill:'white','font-size':13},'Dense');
    const colors={Sell:'#ff6975',Neutral:'#73b8ff',Buy:'#5dd9a5'};
    ['Sell','Neutral','Buy'].forEach((name,index)=>{const y=middle-55+index*55;add('line',{x1:565,y1:middle,x2:601,y2:y,stroke:'#849bb8'});add('circle',{cx:611,cy:y,r:10,fill:colors[name]});const score=snapshot?.probabilities?.[name];add('text',{x:628,y:y+5,fill:colors[name],'font-size':14},name+(Number.isFinite(score)?'  '+(score*100).toFixed(1)+'%':''));});
    const weightExample=liveNetwork.querySelector('[data-weight-example]'),weightContent=liveNetwork.querySelector('[data-weight-example-content]');weightExample.hidden=!(selected&&importedWeights?.length);weightContent.replaceChildren();
    if(selected&&importedWeights?.length){
      const title=document.createElement('div');title.style.cssText='color:#f2ce67;font-weight:bold;margin-top:8px';title.textContent='Example: learned weights into Dense neuron 1';
      const weightGraph=document.createElementNS('http://www.w3.org/2000/svg','svg'),weightHeight=Math.max(110,channels.length*27+60),weightMiddle=weightHeight/2;weightGraph.setAttribute('viewBox','0 0 460 '+weightHeight);weightGraph.setAttribute('role','img');weightGraph.setAttribute('aria-label','Example trained dense neuron with input weights and ReLU activation');weightGraph.style.cssText='display:block;width:100%;min-width:600px;margin:6px auto';
      const put=(tag,attrs,text)=>{const node=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [name,value] of Object.entries(attrs))node.setAttribute(name,String(value));if(text!==undefined)node.textContent=text;weightGraph.append(node);};
      channels.forEach((key,index)=>{const y=20+index*27,weight=importedWeights.find(item=>item.channel===key)?.first_dense_weights?.[0];put('text',{x:4,y:y+4,fill:'#e4efff','font-size':10},trainingFeatureName(key));put('circle',{cx:130,cy:y,r:5,fill:'#bb99ff'});put('line',{x1:135,y1:y,x2:180,y2:y,stroke:'#8eadd2'});put('rect',{x:180,y:y-10,width:65,height:20,rx:10,fill:'#16738c',stroke:'#f2ce67'});put('text',{x:185,y:y+4,fill:'white','font-size':10},Number.isFinite(weight)?weight.toPrecision(3):'—');put('line',{x1:245,y1:y,x2:290,y2:weightMiddle,stroke:'#8eadd2'});});
      put('circle',{cx:307,cy:weightMiddle,r:17,fill:'#762765',stroke:'#f2ce67'});put('text',{x:299,y:weightMiddle+6,fill:'white','font-size':20},'Σ');put('line',{x1:324,y1:weightMiddle,x2:355,y2:weightMiddle,stroke:'#e4efff'});put('rect',{x:355,y:weightMiddle-15,width:75,height:30,rx:4,fill:'#762765',stroke:'#f2ce67'});put('text',{x:368,y:weightMiddle+4,fill:'white','font-size':11},'ReLU');
      const note=document.createElement('div');note.style.cssText='color:#b8c9de;margin:4px 0 8px';note.textContent='Each number is one actual signed weight for the oldest value in that channel, feeding Dense neuron 1. The other 31 values per channel, CNN branch and bias also enter the sum but are omitted here. ReLU is the activation. Weights are fixed after training.';
      weightContent.append(title,weightGraph,note);
    }
    const details=liveNetwork.querySelector('[data-details]');
    details.textContent='W beside each circle: RMS of that channel’s first convolution weights. The green value is the last normalized input; the model uses all 32 values. Weights are fixed after training. Scores are uncalibrated.\n'+(selected&&importedWeights?.length?'Channel weights (RMS: Conv1 / raw → Dense):\n'+importedWeights.map(item=>trainingFeatureName(item.channel)+'  '+item.conv_rms.toPrecision(4)+' / '+item.dense_rms.toPrecision(4)).join('\n'):'')+'\nRMS is a coefficient magnitude, not a single signed weight, feature importance or probability.';
  }
  const clamp=(value,min,max)=>Math.max(min,Math.min(max,value));
  const historySignature=(bars,end)=>JSON.stringify(bars.slice(0,end+1).map(bar=>[bar.sourceTime??bar.time,bar.high,bar.low,bar.close]));
  const features={open:['Open',bar=>bar.open],high:['High',bar=>bar.high],low:['Low',bar=>bar.low],close:['Close',bar=>bar.close],body:['Body',bar=>Math.abs(bar.close-bar.open)],upper:['Upper wick',bar=>bar.high-Math.max(bar.open,bar.close)],lower:['Lower wick',bar=>Math.min(bar.open,bar.close)-bar.low],volume:['Tick volume',bar=>bar.volume],poc:['Daily volume POC distance',()=>NaN],tpo:['Daily TPO POC distance',()=>NaN],ob:['Nearest OB distance',()=>NaN],pocMask:['Volume POC available',()=>NaN],tpoMask:['TPO POC available',()=>NaN],obMask:['OB available',()=>NaN],murreyDistance:['Murrey nearest distance',()=>NaN],murreyPosition:['Murrey square position',()=>NaN],murreyOutside:['Murrey outside square',()=>NaN],murreyAbove:['Murrey above square',()=>NaN],murreyBelow:['Murrey below square',()=>NaN],buyVolume:['Buy volume',bar=>bar.buyVolume],sellVolume:['Sell volume',bar=>bar.sellVolume],power:['Power',bar=>bar.power]};
  const normalizationLabel=document.createElement('label');normalizationLabel.innerHTML='Normalization <select data-normalization><option value="atr3">Fixed ATR × 3</option><option value="legacy">Legacy window min/max</option></select>';panel.querySelector('[data-mode]').parentElement.after(normalizationLabel);
  const researchValues=document.createElement('div');researchValues.style.cssText='color:#c9d9ef;white-space:pre-line;font-size:11px';panel.querySelector('[data-image]').after(researchValues);
  const normalization=normalizationLabel.querySelector('select');normalization.onchange=draw;
  const mode=panel.querySelector('[data-mode]'),feature=panel.querySelector('[data-feature]'),channels=[...panel.querySelectorAll('[data-channel]')];
  for(const select of [feature,...channels]){if(select!==feature)select.add(new Option('Off',''));for(const [key,[name]] of Object.entries(features))select.add(new Option(name,key));}
  const grid=panel.querySelector('[data-grid]');
  for(const [key,[name]] of Object.entries(features)){const label=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.value=key;check.checked=['open','high','low','close','upper','lower','tpo','ob'].includes(key);check.onchange=draw;label.append(check,document.createTextNode(name));grid.append(label);}
  feature.value='close';channels[0].value='open';channels[1].value='high';channels[2].value='close';
  panel.querySelector('[data-rgb]').style.display='none';
  mode.onchange=()=>{panel.querySelector('[data-single]').hidden=mode.value!=='single';grid.style.display=mode.value==='grid'?'flex':'none';panel.querySelector('[data-rgb]').style.display=mode.value==='rgb'?'flex':'none';draw();};
  for(const select of [feature,...channels])select.onchange=draw;
  let researchCache=null,murreyCache=null;
  function simpleWindowAtr(bars,end){
    if(end<14)return null;
    let total=0;
    for(let index=end-13;index<=end;index++){
      const bar=bars[index],previous=bars[index-1];
      if(![bar.high,bar.low,previous.close].every(Number.isFinite))return null;
      total+=Math.max(bar.high-bar.low,Math.abs(bar.high-previous.close),Math.abs(bar.low-previous.close));
    }
    const atr=total/14;return Number.isFinite(atr)&&atr>0?atr:null;
  }
  function researchSignals(bars,end,wantsPoc,wantsTpo){
    let offset=Math.max(0,end-99-334);
    while(offset>0&&Math.floor(bars[offset-1].time/86400)===Math.floor(bars[offset].time/86400))offset--;
    const signature=JSON.stringify([symbol,timeframe,end,wantsPoc,wantsTpo,bars[0].time,bars.slice(offset,end+1).map(bar=>[bar.time,bar.open,bar.high,bar.low,bar.close,bar.volume])]);
    if(researchCache?.signature===signature)return researchCache.data;
    const points=[],activeZones=[],ranges=[],source=bars;let day=null,dayBars=[],partial=false;
    const firstDay=Math.floor(source[0].time/86400),firstPartial=source[0].time%86400!==0;
    for(let index=offset;index<=end;index++){
      const bar=source[index],previous=source[index-1]?.close??bar.open,range=Math.max(bar.high-bar.low,Math.abs(bar.high-previous),Math.abs(bar.low-previous));ranges[index]=range;
      const currentDay=Math.floor(bar.time/86400);if(currentDay!==day){day=currentDay;dayBars=[];partial=currentDay===firstDay&&firstPartial;}dayBars.push(bar);
      for(let zoneIndex=activeZones.length-1;zoneIndex>=0;zoneIndex--){const zone=activeZones[zoneIndex];if(index-zone.confirmation>300||(zone.bull?bar.close<zone.low:bar.close>zone.high))activeZones.splice(zoneIndex,1);}
      if(index>=offset+14){
        const atr=ranges.slice(index-13,index+1).reduce((sum,value)=>sum+value,0)/14,prior=source.slice(index-5,index),high=Math.max(...prior.map(item=>item.high)),low=Math.min(...prior.map(item=>item.low)),bull=bar.close>high&&bar.close>bar.open,bear=bar.close<low&&bar.close<bar.open;
        if((bull||bear)&&Math.abs(bar.close-bar.open)>=atr)for(let candidate=index-1;candidate>=Math.max(0,index-20);candidate--){const other=source[candidate];if(bull?other.close<other.open:other.close>other.open){activeZones.push({low:other.low,high:other.high,bull,confirmation:index});break;}}
      }
      let block=null,blockDistance=0;
      for(const zone of activeZones){const distance=bar.close<zone.low?zone.low-bar.close:bar.close>zone.high?zone.high-bar.close:0;if(!block||Math.abs(distance)<Math.abs(blockDistance)){block=zone;blockDistance=distance;}}
      let poc=0,pocMask=0,tpo=0,tpoMask=0;
      if(index>=end-99&&!partial){
        if(wantsPoc&&Number.isFinite(bar.volume)&&bar.volume>0){const profile=calculateFixedRangeVolumeProfile(dayBars,48,.7);if(profile?.total){poc=profile.poc-bar.close;pocMask=1;}}
        if(wantsTpo&&symbolPoint>0&&[bar.time,bar.low,bar.high,bar.close].every(Number.isFinite)&&bar.high>=bar.low){const profile=calculateTimePriceOpportunity(dayBars,{periodMinutes:30,rowPips:0,pip:symbolPoint,point:symbolPoint,sourceSeconds:900});if(profile?.total&&Number.isFinite(profile.poc)){tpo=profile.poc-bar.close;tpoMask=1;}}
      }
      points[index]={poc,pocMask,tpo,tpoMask,ob:block?blockDistance:0,obMask:block?1:0};
    }
    researchCache={signature,data:points};return points;
  }
  function draw(){
    const ratio=window.devicePixelRatio||1,rect=host.getBoundingClientRect(),width=Math.round(rect.width*ratio),height=Math.round(rect.height*ratio);if(overlay.width!==width||overlay.height!==height){overlay.width=width;overlay.height=height;overlay.style.width=rect.width+'px';overlay.style.height=rect.height+'px';}
    const ctx=overlay.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);ctx.clearRect(0,0,rect.width,rect.height);handle=null;
    if(!active)return;
    const view=ndsChartView.getDisplayContext(),bars=view.bars||[],length=clamp(Math.round(Number(count.value)||21),4,100);
    const previousSample=sample;sample=null;researchValues.textContent='';if(bars.length<length){if(panel.style.display==='block')window.murreyOverlay?.setSelection(null);autoResult.textContent='';image.getContext('2d').clearRect(0,0,image.width,image.height);info.textContent='Not enough data for this window.';return;}
    if(style!==view.style){style=view.style;start=null;lastWindowLength=null;}
    if(start!==null&&lastWindowLength!==null&&length!==lastWindowLength)start+=lastWindowLength-length;
    start=clamp(start??bars.length-length-1,0,bars.length-length);
    lastWindowLength=length;
    const selected=bars.slice(start,start+length),first=chart.timeScale().timeToCoordinate(selected[0].time),last=chart.timeScale().timeToCoordinate(selected.at(-1).time);
    if((panel.style.display==='block'||cnnWindowVisible)&&first!=null&&last!=null){const left=Math.min(first,last),right=Math.max(first,last),top=30;ctx.fillStyle='rgba(255,209,102,.08)';ctx.fillRect(left,top,Math.max(3,right-left),Math.max(0,rect.height-top-25));ctx.strokeStyle='#ffd166';ctx.lineWidth=2;ctx.strokeRect(left,top,Math.max(3,right-left),Math.max(0,rect.height-top-25));ctx.fillStyle='#ffd166';ctx.font='12px sans-serif';ctx.fillText((cnnWindowVisible?'CNN':'GASF')+' · '+length+' · drag',left+4,top+15);handle={left:left-6,right:right+6,top:top-6,bottom:top+22};}
    const end=start+length-1,atr=simpleWindowAtr(bars,end),derivedKeys=['poc','tpo','ob','pocMask','tpoMask','obMask'];
    if(panel.style.display==='block'){
      window.liveCubic?.setSelection(end<bars.length-1?bars[end].time:null);
      window.murreyOverlay?.setSelection(end<bars.length-1?bars[end].time:null);
    }
    const supportsDerived=style==='candles'&&timeframe.toUpperCase()==='M15'&&start>=334&&end<bars.length-1&&atr!==null&&typeof calculateFixedRangeVolumeProfile==='function'&&typeof calculateTimePriceOpportunity==='function';
    const murreyKeys=['murreyDistance','murreyPosition','murreyOutside','murreyAbove','murreyBelow'],murreyFrame=window.murreyOverlay?.getFrame()||32;
    const wantsMurrey=[...grid.querySelectorAll('input:checked')].some(check=>murreyKeys.includes(check.value))||murreyKeys.includes(feature.value)||channels.some(select=>murreyKeys.includes(select.value));
    const eligibleMurrey=style==='candles'&&start>=Math.max(14,murreyFrame-1)&&end<bars.length-1&&!!window.murreyMath;
    let murreyPoints=null;
    if(eligibleMurrey&&wantsMurrey){
      const contextStart=Math.max(0,start-Math.max(14,murreyFrame-1));
      const signature=JSON.stringify([symbol,timeframe,start,end,murreyFrame,bars.slice(contextStart,end+1).map(bar=>[bar.time,bar.high,bar.low,bar.close])]);
      if(murreyCache?.signature===signature)murreyPoints=murreyCache.points;
      else {murreyPoints=selected.map((bar,index)=>{const at=start+index,pointAtr=simpleWindowAtr(bars,at),square=window.murreyMath.calculate(bars,at,murreyFrame);return window.murreyMath.describe(square,bar.close,pointAtr);});murreyCache={signature,points:murreyPoints};}
    }
    const supportsMurrey=eligibleMurrey&&(!murreyPoints||murreyPoints.every(Boolean));
    const available=key=>derivedKeys.includes(key)?supportsDerived&&(!['tpo','tpoMask'].includes(key)||symbolPoint>0):murreyKeys.includes(key)?supportsMurrey:selected.every(bar=>Number.isFinite(features[key][1](bar)));
    for(const select of [feature,...channels])for(const option of select.options)if(option.value)option.disabled=!available(option.value);
    for(const check of grid.querySelectorAll('input'))check.disabled=!available(check.value);
    if(!available(feature.value))feature.value='close';
    for(const select of channels)if(select.value&&!available(select.value))select.value='';
    const chosen=mode.value==='single'?[feature.value]:mode.value==='rgb'?channels.map(select=>select.value):[...grid.querySelectorAll('input')].filter(check=>check.checked&&!check.disabled).map(check=>check.value);
    if(mode.value==='grid'){if(chosen.includes('poc')&&!chosen.includes('pocMask'))chosen.push('pocMask');if(chosen.includes('ob')&&!chosen.includes('obMask'))chosen.push('obMask');if(chosen.includes('tpo')&&!chosen.includes('tpoMask'))chosen.push('tpoMask');}
    if(!chosen.some(Boolean)){image.getContext('2d').clearRect(0,0,image.width,image.height);info.textContent='Select at least one feature.';return;}
    if(normalization.value==='atr3'&&atr===null){image.getContext('2d').clearRect(0,0,image.width,image.height);info.textContent='Fixed ATR normalization needs 14 preceding candles and a positive ATR.';return;}
    const signals=chosen.some(key=>derivedKeys.includes(key))?researchSignals(bars,end,chosen.some(key=>['poc','pocMask'].includes(key)),chosen.some(key=>['tpo','tpoMask'].includes(key))).slice(start,end+1):null;
    if(signals){const point=signals.at(-1);researchValues.textContent=['poc','tpo','ob'].map((key,index)=>{const label=['Daily volume POC','Daily TPO POC','Nearest OB'][index];if(!chosen.includes(key)&&!chosen.includes(key+'Mask'))return label+': not selected for display';return point[key+'Mask']?`${label}: ${(point[key]/atr).toFixed(3)} ATR · available`:label+': unavailable';}).join('\n')+'\nValues are at the input end, before clipping to ±3 ATR.';}
    if(chosen.some(key=>murreyKeys.includes(key))&&murreyPoints){const point=murreyPoints.at(-1);researchValues.textContent+=(researchValues.textContent?'\n':'')+`Murrey ${murreyFrame} bars: nearest ${point.nearest}/8 · signed distance ${point.distance.toFixed(3)} ATR · position ${(point.position*100).toFixed(1)}% (before clipping). Display only; not a CNN input.`;}
    const matrices=chosen.map(key=>{
      if(!key)return null;
      if(derivedKeys.includes(key))return signals.map(point=>key.endsWith('Mask')?point[key]:clamp(point[key]/(3*atr),-1,1));
      if(murreyKeys.includes(key))return murreyPoints.map(point=>key==='murreyDistance'?clamp(point.distance/3,-1,1):key==='murreyPosition'?clamp(2*point.position-1,-1,1):Number(point[{murreyOutside:'outside',murreyAbove:'above',murreyBelow:'below'}[key]]));
      const values=selected.map(features[key][1]),min=Math.min(...values),max=Math.max(...values);
      if(normalization.value==='atr3'){
        if(['open','high','low','close'].includes(key))return values.map(value=>clamp((value-selected.at(-1).close)/(3*atr),-1,1));
        if(['upper','lower','body'].includes(key))return values.map(value=>clamp(value/(3*atr),0,1));
        if(key==='volume')return values.map(value=>max===min?0:(value-min)/(max-min));
      }
      return values.map(value=>max===min?0:2*(value-min)/(max-min)-1);
    });
    const makeMatrix=inputs=>{const matrix=document.createElement('canvas');matrix.width=length;matrix.height=length;const mctx=matrix.getContext('2d'),pixels=mctx.createImageData(length,length);for(let row=0;row<length;row++)for(let col=0;col<length;col++){const index=4*(row*length+col);for(let channel=0;channel<3;channel++){const scaled=inputs.length===1?inputs[0]:inputs[channel];if(!scaled){pixels.data[index+channel]=0;continue;}const a=scaled[row],b=scaled[col],value=a*b-Math.sqrt(Math.max(0,1-a*a))*Math.sqrt(Math.max(0,1-b*b));pixels.data[index+channel]=Math.round((value+1)*127.5);}pixels.data[index+3]=255;}mctx.putImageData(pixels,0,0);return matrix;};
    image.width=mode.value==='grid'?480:240;image.height=mode.value==='grid'?Math.ceil(chosen.length/2)*260:240;
    const imageContext=image.getContext('2d');imageContext.fillStyle='#fff';imageContext.fillRect(0,0,image.width,image.height);imageContext.imageSmoothingEnabled=false;
    if(mode.value==='grid'){imageContext.fillStyle='#222';imageContext.font='16px sans-serif';imageContext.textAlign='center';chosen.forEach((key,index)=>{const x=(index%2)*240,y=Math.floor(index/2)*260;imageContext.fillText(features[key][0],x+120,y+19);imageContext.drawImage(makeMatrix([matrices[index]]),x+10,y+28,220,220);});}else imageContext.drawImage(makeMatrix(matrices),0,0,240,240);
    sample={symbol,timeframe,chart_style:style,image_mode:mode.value,image_channels:chosen,normalization:normalization.value,future_horizon:clamp(Math.round(Number(horizon.value)||20),1,500),bars:selected.map(bar=>{const result={time:bar.sourceTime??bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close};for(const key of ['volume','buyVolume','sellVolume','power'])if(Number.isFinite(bar[key]))result[key]=bar[key];return result;})};
    if(chosen.some(key=>murreyKeys.includes(key))){
      const contextStart=start-Math.max(14,murreyFrame-1);
      const square=window.murreyMath.calculate(bars,end,murreyFrame);
      sample.murrey_frame=murreyFrame;
      sample.murrey_metadata={algorithm:'experimental_wick_v1',price_scale:square?.priceScale||1,atr:'simple_tr14_per_candle',square,points:murreyPoints,context_bars:bars.slice(contextStart,end+1).map(bar=>({time:bar.sourceTime??bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close}))};
    }
    if(cnnSignature && cnnSignature!==JSON.stringify([sample.symbol,sample.timeframe,sample.chart_style,sample.bars])){cnnSignature=null;cnnChart=null;networkSnapshot=null;renderLiveNetwork();cnnResult.textContent='Window changed. Press Test CNN again.';}
    if(similarSignature && similarSignature!==JSON.stringify([sample.symbol,sample.timeframe,sample.chart_style,sample.bars])){similarSignature=null;similarCharts.replaceChildren();similarResult.textContent='Window changed. Search again.';}
    if(previousSample?.label_details && previousSample.label_details.round_trip_cost===Number(costInput.value) && panel.querySelector('[data-label]').value===previousSample.label_details.label && JSON.stringify({...previousSample,label_details:undefined})===JSON.stringify(sample) && labelContext===historySignature(bars,start+length-1+sample.future_horizon))sample.label_details=previousSample.label_details;else {labelContext=null;autoResult.textContent='';}
    const names={candles:'Candles',renko:'Renko',point_figure:'Point & Figure',heikin_ashi:'Heikin Ashi'};info.textContent=`${symbol} · ${timeframe} · ${names[style]||style} · ${length} bars · GASF ${mode.value==='grid'?chosen.length+' features':mode.value==='rgb'?'RGB':features[feature.value][0]}`;
    info.textContent+=normalization.value==='atr3'?' Fixed ATR uses ATR × 3; volume uses window min/max.':' Price and candle features use per-window min/max.';
    info.textContent+=' Daily volume POC is a tick-volume estimate. POC, TPO and OB need 334 prior M15 candles. TPO uses this symbol’s broker point: '+(symbolPoint||'unavailable')+'. Availability masks are automatic. Live uses the features stored in the selected model.';
    info.textContent+=` Murrey uses ${murreyFrame} closed candles per point, candle wicks and ATR(14); distance clips at ±3 ATR and position maps 0–100% to −1–1 and clips outside. Experimental display only, not supported by training or live CNN.`;
    if(end>=bars.length-1)info.textContent+=' This window includes the live candle; move it left to enable POC, TPO, OB and training.';
    if(cnnChart){
      const x=chart.timeScale().timeToCoordinate(cnnChart.anchorTime),y=cSeries.priceToCoordinate(cnnChart.entry);
      const targetX=cnnChart.targetTime==null?null:chart.timeScale().timeToCoordinate(cnnChart.targetTime),targetY=cnnChart.target==null?null:cSeries.priceToCoordinate(cnnChart.target);
      const color=cnnChart.prediction==='Buy'?'#26d2a1':cnnChart.prediction==='Sell'?'#ff6b6b':'#73b8ff';
      if(x!=null&&y!=null){
        ctx.save();ctx.font='bold 12px sans-serif';ctx.textBaseline='middle';
        if(targetX!=null&&targetY!=null){ctx.setLineDash([5,4]);ctx.strokeStyle='#a9b9cf';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(targetX,targetY);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#a9b9cf';ctx.beginPath();ctx.arc(targetX,targetY,4,0,Math.PI*2);ctx.fill();}
        ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();
        const text=`CNN ${cnnChart.prediction} ${(cnnChart.score*100).toFixed(1)}%`,width=ctx.measureText(text).width+16,labelX=clamp(x+8,0,Math.max(0,rect.width-width)),labelY=clamp(y-31,30,Math.max(30,rect.height-48));
        ctx.fillStyle='#101827';ctx.fillRect(labelX,labelY,width,22);ctx.strokeStyle=color;ctx.strokeRect(labelX,labelY,width,22);ctx.fillStyle=color;ctx.fillText(text,labelX+8,labelY+11);
        if(targetX!=null&&targetY!=null){const actualText=`Actual ${cnnChart.actual} · ${cnnChart.correct?'Correct':'Incorrect'}`,actualWidth=ctx.measureText(actualText).width+16,actualX=clamp(targetX+8,0,Math.max(0,rect.width-actualWidth)),actualY=clamp(targetY+9,30,Math.max(30,rect.height-25));ctx.fillStyle='#101827';ctx.fillRect(actualX,actualY,actualWidth,22);ctx.strokeStyle=cnnChart.correct?'#26d2a1':'#ff6b6b';ctx.strokeRect(actualX,actualY,actualWidth,22);ctx.fillStyle='#e5eaf2';ctx.fillText(actualText,actualX+8,actualY+11);}
        ctx.restore();
      }
    }
  }
  function toggle(){const opening=panel.style.display!=='block';active=opening;if(!opening){setCnnWindow(false);setCnnLive(false);trainingNetwork.hidden=true;setNetworkVisible(false);window.murreyOverlay?.setSelection(null);window.liveCubic?.setSelection(null);}if(opening&&document.getElementById('btnNdsDebug').getAttribute('aria-pressed')==='true')ndsDebug.toggle();panel.style.display=opening?'block':'none';overlay.style.display=opening?'block':'none';button.setAttribute('aria-pressed',String(opening));if(opening&&!attached){chart.timeScale().subscribeVisibleLogicalRangeChange(draw);attached=true;}draw();}
  function toggleCnn(){
    if(!liveNetwork.hidden){setNetworkVisible(false);if(panel.style.display==='none'&&!cnnLive&&!cnnWindowVisible)active=false;return;}
    if(!active){active=true;if(!attached){chart.timeScale().subscribeVisibleLogicalRangeChange(draw);attached=true;}draw();}
    trainingNetwork.hidden=true;setNetworkVisible(true);renderLiveNetwork();placeNetwork(liveNetwork);
    if(!cnnWindowVisible)liveNetwork.querySelector('[data-live-feedback]').textContent=modelLoading?'Loading model for '+symbol+'…':modelChoice.value==='selected'&&!importedModel?'No imported model for '+symbol+'. Import the matching Colab model in GASF.':'';
  }
  panel.querySelector('[data-close]').onclick=toggle;
  count.onchange=()=>{count.value=clamp(Math.round(Number(count.value)||21),4,100);draw();};
  horizon.onchange=()=>{horizon.value=clamp(Math.round(Number(horizon.value)||20),1,500);draw();};
  similarControls.querySelector('[data-similar]').onclick=async event=>{
    const searchButton=event.currentTarget;count.value='32';draw();
    const view=ndsChartView.getDisplayContext(),bars=view.bars||[];
    if(!sample||sample.timeframe.toUpperCase()!=='M15'||sample.chart_style!=='candles'){similarResult.textContent='Select M15 standard candles.';return;}
    const end=start+31;
    if(end>=bars.length-1){similarResult.textContent='Move the window left to use only closed candles.';return;}
    const ranges=[];for(let index=1;index<=end;index++){const bar=bars[index],previous=bars[index-1];ranges.push(Math.max(bar.high-bar.low,Math.abs(bar.high-previous.close),Math.abs(bar.low-previous.close)));}
    if(ranges.length<14||ranges.some(value=>!Number.isFinite(value))){similarResult.textContent='Not enough valid candles for ATR.';return;}
    let atr=ranges.slice(0,14).reduce((total,value)=>total+value,0)/14;for(let index=14;index<ranges.length;index++)atr=(atr*13+ranges[index])/14;
    if(!Number.isFinite(atr)||atr<=0){similarResult.textContent='ATR must be positive.';return;}
    const snapshot=JSON.stringify([sample.symbol,sample.timeframe,sample.chart_style,sample.bars]),requestSample={symbol:sample.symbol,timeframe:sample.timeframe,chart_style:sample.chart_style,bars:sample.bars},entry=bars[end].close;
    searchButton.disabled=true;similarCharts.replaceChildren();similarResult.textContent='Finding historical matches...';
    try{
      const response=await fetch('/api/gasf-similar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(requestSample)}),result=await response.json();
      if(!response.ok)throw Error(result.error||'Search failed.');
      if(!sample||snapshot!==JSON.stringify([sample.symbol,sample.timeframe,sample.chart_style,sample.bars])){similarResult.textContent='Window changed. Search again.';return;}
      similarSignature=snapshot;
      const examples=result.examples,median=values=>{const sorted=values.slice().sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;};
      const longUp=examples.map(example=>example.long_favorable_atr*atr),longDown=examples.map(example=>example.long_adverse_atr*atr);
      similarResult.replaceChildren();
      const line=(text,color)=>{const element=document.createElement('div');element.textContent=text;element.style.cssText=`color:${color};margin-top:4px;white-space:normal`;similarResult.append(element);};
      line(`HISTORICAL MATCHES · ${examples.length} examples · next 20 candles`,'#d4c3ff');
      line(`Reference close: ${entry.toFixed(2)} · current ATR: ${atr.toFixed(2)}`,'#dce7f4');
      line(`UP from reference · median +${median(longUp).toFixed(2)} · max +${Math.max(...longUp).toFixed(2)}`,'#63e6ab');
      line(`DOWN from reference · median −${median(longDown).toFixed(2)} · max −${Math.max(...longDown).toFixed(2)}`,'#ff858c');
      line(`Comparison levels from maxima: ${(entry+Math.max(...longUp)).toFixed(2)} / ${(entry-Math.max(...longDown)).toFixed(2)}`,'#dce7f4');
      line('Median is the middle of the matches. Amounts are historical excursions scaled to current ATR, in price units.','#dce7f4');
      line('Not a forecast, probability, take profit, stop loss or realized P&L. Intrabar order, spread and costs are unknown.','#ffc66d');
      line('Each date is the end of a past input. Yellow line: input ends; 20 candles follow. A lower distance indicates greater similarity under this metric.','#d4c3ff');
      const expand=document.createElement('button'),collapse=document.createElement('button');
      expand.textContent='Open all';collapse.textContent='Close all';expand.className=collapse.className='settings-btn';
      expand.onclick=()=>similarCharts.querySelectorAll('details').forEach(item=>item.open=true);
      collapse.onclick=()=>similarCharts.querySelectorAll('details').forEach(item=>item.open=false);
      similarCharts.append(expand,collapse);
      for(const [index,example] of examples.entries()){
        const item=document.createElement('details'),heading=document.createElement('summary'),canvas=document.createElement('canvas'),detail=document.createElement('div');
        heading.textContent=`Match ${index+1} · ${new Date(example.end_time*1000).toISOString().slice(0,16).replace('T',' ')} UTC · distance ${example.distance.toFixed(4)}`;
        canvas.width=500;canvas.height=175;canvas.style.cssText='width:100%;background:#101827;margin-top:5px';
        const ctx=canvas.getContext('2d'),sampleBars=example.bars,min=Math.min(...sampleBars.map(bar=>bar.low)),max=Math.max(...sampleBars.map(bar=>bar.high)),scale=price=>160-(price-min)/(max-min||1)*145,step=canvas.width/sampleBars.length;
        ctx.fillStyle='rgba(255,209,102,.09)';ctx.fillRect(0,0,32*step,175);ctx.strokeStyle='#f4c95d';ctx.beginPath();ctx.moveTo(32*step,0);ctx.lineTo(32*step,175);ctx.stroke();
        sampleBars.forEach((bar,barIndex)=>{const x=(barIndex+0.5)*step,color=bar.close>=bar.open?'#26d2a1':'#ff6b6b';ctx.strokeStyle=color;ctx.fillStyle=color;ctx.beginPath();ctx.moveTo(x,scale(bar.high));ctx.lineTo(x,scale(bar.low));ctx.stroke();const top=scale(Math.max(bar.open,bar.close)),bottom=scale(Math.min(bar.open,bar.close));ctx.fillRect(x-step*.3,top,Math.max(1,step*.6),Math.max(1,bottom-top));});
        const up=document.createElement('div'),down=document.createElement('div'),note=document.createElement('div');
        up.style.color='#63e6ab';down.style.color='#ff858c';note.style.color='#b8c9de';
        up.textContent=`Past move above entry: +${(example.long_favorable_atr*example.atr).toFixed(2)} price units`;
        down.textContent=`Past move below entry: −${(example.long_adverse_atr*example.atr).toFixed(2)} price units`;
        note.textContent='Original historical amounts for this match, before ATR scaling. Yellow line: end of input.';
        detail.append(up,down,note);
        item.append(heading,canvas,detail);similarCharts.append(item);
      }
    }catch(error){similarResult.textContent='Historical search error: '+error.message;}finally{searchButton.disabled=false;}
  };
  const cnnTestButton=cnnControls.querySelector('[data-cnn-test]'),cnnLiveButton=cnnControls.querySelector('[data-cnn-live]');
  function setCnnWindow(enabled){
    if(enabled&&cnnLive)setCnnLive(false);
    cnnWindowVisible=enabled;manualTestQueued=false;
    windowButton.textContent='Chart window: '+(enabled?'On':'Off');windowButton.setAttribute('aria-pressed',String(enabled));
    if(enabled){const view=ndsChartView.getDisplayContext(),bars=view.bars||[];active=true;count.value='32';style=view.style;lastWindowLength=32;start=Math.max(0,bars.length-33);liveNetwork.querySelector('[data-live-feedback]').textContent='Historical window: drag its top edge; the model updates after release. Live is off.';}
    else liveNetwork.querySelector('[data-live-feedback]').textContent='';
    overlay.style.display=active&&(panel.style.display==='block'||cnnLive||enabled)?'block':'none';draw();
    if(enabled)updateManualWindow();
  }
  function setCnnLive(enabled){if(enabled&&cnnWindowVisible)setCnnWindow(false);cnnLive=enabled;cnnLiveKey=null;cnnLiveButton.textContent='Live CNN: '+(enabled?'On':'Off');cnnLiveButton.setAttribute('aria-pressed',String(enabled));const control=liveNetwork.querySelector('[data-live-toggle]');control.textContent=cnnLiveButton.textContent;control.setAttribute('aria-pressed',String(enabled));overlay.style.display=active&&(panel.style.display==='block'||enabled||cnnWindowVisible)?'block':'none';renderLiveNetwork();if(enabled)refreshLiveCnn();}
  function updateManualWindow(){if(!cnnWindowVisible||cnnLive)return;if(cnnTestButton.disabled){manualTestQueued=true;return;}manualTestQueued=false;runCnnTest();}
  function refreshLiveCnn(){
    if(!cnnLive||!active||cnnTestButton.disabled)return;
    const view=ndsChartView.getDisplayContext(),bars=view.bars||[];
    if((modelChoice.value==='legacy'&&symbol.toUpperCase()!=='XAUUSD')||timeframe.toUpperCase()!=='M15'||view.style!=='candles'){setCnnLive(false);cnnResult.textContent='Use M15 standard candles and a model trained for this symbol. Original CNN is XAUUSD only.';liveNetwork.querySelector('[data-live-feedback]').textContent=cnnResult.textContent;return;}
    if(bars.length<33){cnnResult.textContent='Waiting for 32 closed candles.';liveNetwork.querySelector('[data-live-feedback]').textContent=cnnResult.textContent;return;}
    liveNetwork.querySelector('[data-live-feedback]').textContent='';
    const latest=bars[bars.length-2],key=JSON.stringify([symbol,timeframe,latest.sourceTime??latest.time,latest.open,latest.high,latest.low,latest.close]);
    if(key===cnnLiveKey)return;
    cnnLiveKey=key;count.value='32';lastWindowLength=32;start=bars.length-33;draw();runCnnTest();
  }
  cnnLiveButton.onclick=()=>{if(!cnnLive&&modelChoice.value==='selected'&&!importedModel){modelStatus.textContent='Import selected_features_live.npz from Colab first.';liveNetwork.querySelector('[data-live-feedback]').textContent=modelStatus.textContent;return;}liveNetwork.querySelector('[data-live-feedback]').textContent='';setCnnLive(!cnnLive);if(cnnLive){modelHelp.open=true;trainingNetwork.hidden=true;setNetworkVisible(true);renderLiveNetwork();placeNetwork(liveNetwork);}};
  setInterval(refreshLiveCnn,5000);
  cnnTestButton.onclick=()=>{setCnnLive(false);runCnnTest();};
  async function showLiveHistoricalOutcomes(requestSample,signature,direction,atr){
    if(direction!=='Buy'&&direction!=='Sell'){
      cnnResult.textContent+='\nHistorical profit/loss: unavailable for Neutral; no direction selected.';
      return;
    }
    try{
      const response=await fetch('/api/gasf-similar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(requestSample)}),result=await response.json();
      if(!response.ok)throw Error(result.error||'Historical examples unavailable.');
      if(!cnnLive||cnnSignature!==signature||!sample||signature!==JSON.stringify([sample.symbol,sample.timeframe,sample.chart_style,sample.bars]))return;
      const sign=direction==='Buy'?1:-1;
      const outcomes=result.examples.filter(example=>example.atr>0&&example.bars?.length>=52).map(example=>sign*(example.bars.at(-1).close-example.entry)/example.atr*atr);
      if(!outcomes.length)throw Error('No usable historical examples.');
      const gains=outcomes.filter(value=>value>0),losses=outcomes.filter(value=>value<0),flat=outcomes.length-gains.length-losses.length;
      const median=values=>{if(!values.length)return 'n/a';const sorted=values.slice().sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);return (sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2).toFixed(2);};
      cnnResult.textContent+=`\n\nHistorical analogues (${outcomes.length}, ${direction}, close after 20 candles; ${requestSample.symbol} M15 history):\nPositive ${gains.length}/${outcomes.length} (${(100*gains.length/outcomes.length).toFixed(0)}%) · negative ${losses.length}/${outcomes.length} (${(100*losses.length/outcomes.length).toFixed(0)}%) · unchanged ${flat}\nMedian positive ${median(gains)} / median negative ${median(losses)} price units, scaled to current ATR.\nHistorical frequencies only, not calibrated profit probabilities. No spread, commission, slippage, exits or position size.`;
    }catch(error){if(cnnLive&&cnnSignature===signature)cnnResult.textContent+='\nHistorical analogue error: '+error.message;}
  }
  async function runCnnTest(){
    const testButton=cnnTestButton;
    const selectedModel=modelChoice.value==='selected';
    const requestedRevision=modelRevision;
    if(selectedModel&&!importedModel){modelStatus.textContent='Import selected_features_live.npz from Colab first.';if(cnnWindowVisible)liveNetwork.querySelector('[data-live-feedback]').textContent=modelStatus.textContent;return;}
    count.value='32';draw();
    const view=ndsChartView.getDisplayContext(),bars=view.bars||[];
    if(!sample){cnnResult.textContent='Select a 32-candle window first.';if(cnnWindowVisible)liveNetwork.querySelector('[data-live-feedback]').textContent=cnnResult.textContent;return;}
    if((!selectedModel&&sample.symbol.toUpperCase()!=='XAUUSD')||(selectedModel&&importedModel.symbol.toUpperCase()!==sample.symbol.toUpperCase())||sample.timeframe.toUpperCase()!=='M15'||sample.chart_style!=='candles'){cnnResult.textContent='Select an M15 model trained for this symbol; Original CNN is XAUUSD only.';if(cnnWindowVisible)liveNetwork.querySelector('[data-live-feedback]').textContent=cnnResult.textContent;return;}
    const end=start+31;
    if(end>=bars.length-1){cnnResult.textContent='Move the window left to use only closed candles.';if(cnnWindowVisible)liveNetwork.querySelector('[data-live-feedback]').textContent=cnnResult.textContent;return;}
    const snapshot=JSON.stringify([sample.symbol,sample.timeframe,sample.chart_style,sample.bars]);
    const requestSample={symbol:sample.symbol,timeframe:sample.timeframe,chart_style:sample.chart_style,bars:sample.bars};
    const entry=selectedModel&&importedModel?.label_method==='previous_utc_day_adr_plus_round_trip_cost'?bars[end+1].open:bars[end].close,targetIndex=end+20,target=targetIndex<bars.length-1?bars[targetIndex].close:null;
    const ranges=[];
    for(let index=1;index<=end;index++){const current=bars[index],previous=bars[index-1];ranges.push(Math.max(current.high-current.low,Math.abs(current.high-previous.close),Math.abs(current.low-previous.close)));}
    if(ranges.length<14||ranges.some(value=>!Number.isFinite(value))){cnnResult.textContent='Not enough valid candles to calculate ATR.';if(cnnWindowVisible)liveNetwork.querySelector('[data-live-feedback]').textContent=cnnResult.textContent;return;}
    let atr=ranges.slice(0,14).reduce((total,value)=>total+value,0)/14;
    for(let index=14;index<ranges.length;index++)atr=(atr*13+ranges[index])/14;
    cnnResult.textContent='Running CNN...';testButton.disabled=true;
    try{
      const predictionRequest=selectedModel?{...requestSample,bars:bars.slice(Math.max(0,end-699),end+1).map(bar=>({time:bar.sourceTime??bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:bar.volume}))}:requestSample;
      const response=await fetch(selectedModel?'/api/selected-gasf-predict':'/api/gasf-predict',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(predictionRequest)}),result=await response.json();
      if(!response.ok)throw Error(result.error||'Prediction failed.');
      if(!sample||requestedRevision!==modelRevision||selectedModel!==(modelChoice.value==='selected')||snapshot!==JSON.stringify([sample.symbol,sample.timeframe,sample.chart_style,sample.bars])){cnnResult.textContent='Window or model changed. Press Test CNN again.';return;}
      if(selectedModel)atr=result.atr;
      cnnSignature=snapshot;
      networkSnapshot={revision:modelRevision,time:sample.bars.at(-1).time,normalized:result.normalized_latest||null,probabilities:result.probabilities,weightSummary:result.weight_summary||null};renderLiveNetwork();
      const scores=Object.entries(result.probabilities).map(([name,value])=>`${name}: ${(value*100).toFixed(1)}%`).join(' | ');
      let outcome='Actual: unavailable (20 future closed candles required).',actual=null;
      if(Number.isFinite(target)){
        const change=target-entry,usesAdr=result.label_method==='previous_utc_day_adr'||result.label_method==='previous_utc_day_adr_plus_round_trip_cost',adr=usesAdr?window.cnnDailyAdrSeries(bars.slice(0,end+1),result.adr_days).at(-1):null;
        const threshold=usesAdr?(adr==null?null:adr*result.adr_multiplier+(result.label_method==='previous_utc_day_adr_plus_round_trip_cost'?result.round_trip_cost_price:0)):result.atr_multiplier*atr+result.cost_price;
        if(threshold==null)outcome='Actual unavailable: load at least 20 previous observed UTC days for ADR.';
        else {actual=change>threshold?'Buy':-change>threshold?'Sell':'Neutral';outcome=`Actual: ${actual} (${change.toFixed(2)}) · ${actual===result.prediction?'Correct':'Incorrect'}\n${usesAdr?'ADR(20): '+adr.toFixed(2):'ATR(14): '+atr.toFixed(2)} · threshold: ${threshold.toFixed(2)} (based on loaded history)`;}
      }
      const endTime=sample.bars.at(-1).time;
      const targetTime=bars[targetIndex]?.sourceTime??bars[targetIndex]?.time;
      const partition=selectedModel?'research candidate; evaluation period not identified':typeof endTime==='number'&&endTime>=result.test_start&&typeof targetTime==='number'&&targetTime<=result.history_end?'held-out test period':typeof endTime==='number'&&endTime<result.test_start?'training or validation period':'outside completed test period';
      cnnResult.textContent=`${selectedModel?'Imported selected-features CNN':'Original CNN'}\nPrediction: ${result.prediction}\n${scores}\n${outcome}\n${sample.symbol} M15 · 20 candles · ${partition}\nResearch only: model scores are uncalibrated; predictive edge has not been independently verified.${selectedModel?' Assumed round-trip cost '+Number(result.round_trip_cost_price||0).toFixed(3)+' quote-price units.':' Zero cost.'}`;
      cnnChart={anchorTime:bars[end].time,entry,prediction:result.prediction,score:result.probabilities[result.prediction],targetTime:actual?bars[targetIndex].time:null,target,actual,correct:actual===result.prediction};
      draw();
      if(cnnWindowVisible&&!cnnLive){const feedback=liveNetwork.querySelector('[data-live-feedback]');feedback.style.whiteSpace='pre-line';feedback.textContent='Historical window · drag the top edge to move it.\nPrediction: '+result.prediction+' · '+scores+'\n'+outcome;}
      if(cnnLive)showLiveHistoricalOutcomes(requestSample,snapshot,result.prediction,atr);
    }catch(error){cnnResult.textContent='CNN error: '+error.message;liveNetwork.querySelector('[data-live-feedback]').textContent=cnnResult.textContent;}finally{testButton.disabled=false;if(manualTestQueued&&cnnWindowVisible&&!cnnLive)updateManualWindow();}
  }
  exampleControls.querySelector('[data-auto-example]').onclick=()=>{
    const view=ndsChartView.getDisplayContext(),bars=view.bars||[],length=clamp(Math.round(Number(count.value)||21),4,100),forward=clamp(Math.round(Number(horizon.value)||20),1,500),cost=Number(costInput.value);
    if(view.style!=='candles'){autoResult.textContent='This prototype supports standard candles only. Renko requires a causal brick construction.';return;}
    if(!Number.isFinite(cost)||cost<0){autoResult.textContent='Enter a non-negative round-trip cost.';return;}
    if(start===null||start+length-1+forward>=bars.length-1){start=bars.length-1-forward-length;draw();}
    const end=start+length-1,target=end+forward;
    if(start<0||end<14||target>=bars.length-1){autoResult.textContent='Not enough closed candles for ATR(14), the window and the future horizon.';return;}
    if(!sample){autoResult.textContent='Select at least one available feature first.';return;}
    const trueRanges=[];
    for(let index=1;index<=end;index++){const current=bars[index],previous=bars[index-1];trueRanges.push(Math.max(current.high-current.low,Math.abs(current.high-previous.close),Math.abs(current.low-previous.close)));}
    if(trueRanges.some(value=>!Number.isFinite(value))){autoResult.textContent='Invalid candle data.';return;}
    let atr=trueRanges.slice(0,14).reduce((total,value)=>total+value,0)/14;
    for(let index=14;index<trueRanges.length;index++)atr=(atr*13+trueRanges[index])/14;
    const adr=window.cnnDailyAdrSeries(bars.slice(0,end+1)).at(-1);
    if(!(adr>0)){autoResult.textContent='Not enough history: ADR requires 20 previous observed UTC days plus an initial day.';return;}
    const entry=bars[end].close,exit=bars[target].close,move=exit-entry,threshold=0.2*adr;
    if(!Number.isFinite(entry)||!Number.isFinite(exit)||!Number.isFinite(atr)||atr<=0){autoResult.textContent='Invalid price or ATR.';return;}
    const label=move-cost>threshold?'Buy':-move-cost>threshold?'Sell':'Neutral';
    panel.querySelector('[data-label]').value=label;
    sample.label_details={method:'close_change_minus_round_trip_cost_vs_adr',adr_period:20,adr_method:'previous_observed_utc_days',adr,adr_multiplier:0.2,threshold,round_trip_cost:cost,entry_close:entry,future_close:exit,future_time:bars[target].sourceTime??bars[target].time,horizon:forward,label};
    labelContext=historySignature(bars,target);
    autoResult.textContent=`${label} · entry ${entry.toFixed(4)} · close +${forward} ${exit.toFixed(4)} · ADR(20 UTC days) ${adr.toFixed(4)} · threshold ${threshold.toFixed(4)} · cost ${cost.toFixed(4)}. Historical example; not an execution simulation. Use Save sample to keep it.`;
  };
  panel.querySelector('[data-label]').onchange=()=>{if(sample)delete sample.label_details;autoResult.textContent='';};
  costInput.oninput=()=>{if(sample)delete sample.label_details;autoResult.textContent='';};
  panel.querySelector('[data-save]').onclick=async event=>{const saveButton=event.currentTarget,label=panel.querySelector('[data-label]').value,status=panel.querySelector('[data-status]');if(!sample||!label){status.textContent='Select a chart and label first.';return;}saveButton.disabled=true;try{const response=await fetch('/api/gasf-samples',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...sample,label,png:image.toDataURL('image/png')})}),result=await response.json();if(!response.ok)throw Error(result.error||'Save failed');status.textContent='Saved: '+result.folder+' / '+result.id;}catch(error){status.textContent='Save error: '+error.message;}finally{saveButton.disabled=false;}};
  panel.querySelector('[data-drag]').addEventListener('pointerdown',event=>{if(event.target.closest('button'))return;const rect=panel.getBoundingClientRect();panelDrag={x:event.clientX,y:event.clientY,left:rect.left,top:rect.top};event.currentTarget.setPointerCapture(event.pointerId);});
  panel.querySelector('[data-drag]').addEventListener('pointermove',event=>{if(!panelDrag)return;panel.style.right='auto';panel.style.left=clamp(panelDrag.left+event.clientX-panelDrag.x,0,innerWidth-panel.offsetWidth)+'px';panel.style.top=clamp(panelDrag.top+event.clientY-panelDrag.y,0,innerHeight-panel.offsetHeight)+'px';placeNetwork(trainingNetwork);placeNetwork(liveNetwork);});
  window.addEventListener('resize',()=>{placeNetwork(trainingNetwork);placeNetwork(liveNetwork);});
  panel.querySelector('[data-drag]').addEventListener('pointerup',()=>panelDrag=null);
  wrapper.addEventListener('pointerdown',event=>{if(!active||(panel.style.display!=='block'&&!cnnWindowVisible)||!handle||!host.contains(event.target))return;const rect=host.getBoundingClientRect(),x=event.clientX-rect.left,y=event.clientY-rect.top;if(x<handle.left||x>handle.right||y<handle.top||y>handle.bottom)return;drag={x,start};wrapper.setPointerCapture(event.pointerId);event.preventDefault();event.stopImmediatePropagation();},true);
  wrapper.addEventListener('pointermove',event=>{if(!drag)return;const rect=host.getBoundingClientRect(),bars=ndsChartView.getDisplayContext().bars,positions=bars.map((bar,index)=>({index,x:chart.timeScale().timeToCoordinate(bar.time)})).filter(point=>point.x!=null);if(!positions.length)return;const nearest=x=>positions.reduce((best,point)=>Math.abs(point.x-x)<Math.abs(best.x-x)?point:best,positions[0]).index;start=drag.start+nearest(event.clientX-rect.left)-nearest(drag.x);draw();event.preventDefault();event.stopImmediatePropagation();},true);
  const finish=event=>{if(!drag)return;const moved=start!==drag.start;drag=null;if(wrapper.hasPointerCapture(event.pointerId))wrapper.releasePointerCapture(event.pointerId);event.preventDefault();event.stopImmediatePropagation();if(event.type==='pointerup'&&moved&&cnnWindowVisible)updateManualWindow();};wrapper.addEventListener('pointerup',finish,true);wrapper.addEventListener('pointercancel',finish,true);
  new ResizeObserver(()=>{if(active)draw();}).observe(host);
  window.gasfView={toggle,toggleCnn,refresh(){if(active)draw();},getActiveModel(){return modelChoice.value;},getAmtSettings(){return [Number(amtSessionInput.value)||1,Number(amtIbInput.value)||60];},update(sym,tf){const changed=symbol!==sym;if(changed||timeframe!==tf)start=null;symbol=sym;timeframe=tf;if(changed){const choice=savedModelChoice(sym);modelChoice.value=(choice==='legacy'||choice==='selected')?choice:(sym.toUpperCase()==='XAUUSD'?'legacy':'selected');symbolPoint=null;researchCache=null;similarResult.replaceChildren();similarCharts.replaceChildren();trainingExamples.querySelector('[data-training-examples]').replaceChildren();setCnnLive(false);loadSymbolModel(sym);fetch('/api/symbol-point?'+new URLSearchParams({symbol:sym})).then(response=>response.ok?response.json():null).then(result=>{if(symbol===sym){symbolPoint=result?.point||null;if(active)draw();}}).catch(()=>{});if(learningPanel.open)refreshTrainingHistory();}if(active)draw();}};
})();
