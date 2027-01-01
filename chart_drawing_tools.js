// OHLC approximation: distribute each candle's tick volume over its high/low range.
function calculateFixedRangeVolumeProfile(candles, rows = 48, valueArea = 0.7) {
  const valid = candles.filter(bar => Number.isFinite(bar.low) && Number.isFinite(bar.high) && bar.high >= bar.low);
  if (!valid.length) return null;
  rows = Math.max(8, Math.min(150, Math.round(Number(rows) || 48)));
  const low = Math.min(...valid.map(bar => bar.low)), high = Math.max(...valid.map(bar => bar.high));
  const step = high > low ? (high - low) / rows : Math.max(Math.abs(low) * 1e-6, 1e-8);
  const bins = Array.from({length:rows}, (_, index) => ({low:low + index*step, high:low + (index+1)*step, up:0, down:0, volume:0}));
  let total = 0;
  for (const bar of valid) {
    const volume = Number(bar.volume);
    if (!Number.isFinite(volume) || volume <= 0) continue;
    total += volume;
    const side = bar.close >= bar.open ? 'up' : 'down';
    const first = Math.max(0, Math.min(rows-1, Math.floor((bar.low-low)/step)));
    const last = Math.max(0, Math.min(rows-1, Math.floor((bar.high-low)/step)));
    if (bar.high === bar.low) {bins[first][side] += volume;bins[first].volume += volume;continue;}
    for (let index=first;index<=last;index++) {
      const overlap = Math.max(0, Math.min(bar.high,bins[index].high)-Math.max(bar.low,bins[index].low));
      const part = volume * overlap / (bar.high-bar.low);
      bins[index][side] += part;bins[index].volume += part;
    }
  }
  if (!total) return {bins,low,high:high>low?high:low+step,total:0};
  const poc = bins.reduce((best,bin,index)=>bin.volume>bins[best].volume?index:best,0);
  let lower=poc,upper=poc,included=bins[poc].volume;
  const target=total*Math.max(.01,Math.min(1,valueArea));
  while(included < target && (lower>0||upper<rows-1)) {
    const below=lower>0?bins[lower-1].volume:-1,above=upper<rows-1?bins[upper+1].volume:-1;
    if(above>below){included+=bins[++upper].volume;}else{included+=bins[--lower].volume;}
  }
  return {bins,low,high:high>low?high:low+step,total,pocIndex:poc,
    poc:(bins[poc].low+bins[poc].high)/2,val:bins[lower].low,vah:bins[upper].high,vaLower:lower,vaUpper:upper};
}
// Candle based TPO estimate: a price row can occur once per time bracket,
// regardless of candle count or volume. Never fill gaps between disjoint bars.
function calculateTimePriceOpportunity(candles, {periodMinutes=30,rowPips=0,pip=.0001,point=.00001,sourceSeconds=60}={}) {
  const valid=candles.filter(bar=>Number.isFinite(bar.time)&&Number.isFinite(bar.low)&&Number.isFinite(bar.high)&&bar.high>=bar.low).sort((a,b)=>a.time-b.time);
  if(!valid.length)return null;
  pip=Number.isFinite(pip)&&pip>0?pip:.0001;
  point=Number.isFinite(point)&&point>0?point:pip/10;
  sourceSeconds=Number.isFinite(sourceSeconds)&&sourceSeconds>0?sourceSeconds:60;
  const requested=Math.max(1,Math.min(1440,Math.round(Number(periodMinutes)||30)))*60;
  const seconds=Math.ceil(requested/sourceSeconds)*sourceSeconds;
  const minimum=Math.min(...valid.map(bar=>bar.low)),maximum=Math.max(...valid.map(bar=>bar.high));
  const minTick=Math.floor(minimum/point+1e-7),maxTick=Math.floor(maximum/point+1e-7);
  const requestedTicks=Number(rowPips)>0?Math.max(1,Math.round(Number(rowPips)*pip/point)):0;
  let rowTicks=requestedTicks||Math.max(1,Math.ceil((maxTick-minTick+1)/24));
  let startTick=Math.floor(minTick/rowTicks)*rowTicks;
  while(Math.floor((maxTick-startTick)/rowTicks)+1>200){rowTicks=Math.max(rowTicks+1,Math.ceil((maxTick-minTick+1)/199));startTick=Math.floor(minTick/rowTicks)*rowTicks;}
  const low=startTick*point,step=rowTicks*point;
  const count=Math.max(1,Math.floor((maxTick-startTick)/rowTicks)+1);
  const bins=Array.from({length:count},(_,index)=>({low:low+index*step,high:low+(index+1)*step,periods:new Set()}));
  const firstPeriod=Math.floor(valid[0].time/seconds),periods=new Set();
  for(const bar of valid) {
    const period=Math.floor(bar.time/seconds)-firstPeriod;periods.add(period);
    const first=Math.max(0,Math.min(count-1,Math.floor((bar.low-low)/step+1e-7)));
    const last=Math.max(first,Math.min(count-1,Math.floor((bar.high-low)/step+1e-7)));
    for(let index=first;index<=last;index++)bins[index].periods.add(period);
  }
  let total=0,pocIndex=0;
  for(let index=0;index<bins.length;index++) {
    const bin=bins[index];bin.periods=[...bin.periods].sort((a,b)=>a-b);bin.count=bin.periods.length;total+=bin.count;
    if(bin.count>bins[pocIndex].count||
      (bin.count===bins[pocIndex].count&&Math.abs(index-(count-1)/2)<Math.abs(pocIndex-(count-1)/2)))pocIndex=index;
  }
  let lower=pocIndex,upper=pocIndex,included=bins[pocIndex].count;
  while(included<total*.7&&(lower>0||upper<count-1)) {
    const below=lower>0?bins[lower-1].count:-1,above=upper<count-1?bins[upper+1].count:-1;
    if(above>below)included+=bins[++upper].count;else included+=bins[--lower].count;
  }
  return {bins,total,low,high:low+count*step,step,pocIndex,
    poc:(bins[pocIndex].low+bins[pocIndex].high)/2,val:bins[lower].low,vah:bins[upper].high,
    vaLower:lower,vaUpper:upper,periodCount:periods.size,periodMinutes:seconds/60,
    periodAdjusted:seconds!==requested,rowPips:step/pip,rowAdjusted:requestedTicks>0&&rowTicks!==requestedTicks};
}
// Drawings use bar coordinates and prices, so zooming does not change dimensions.
(() => {
  const store = new Map();
  let attached, canvas, ctx, key, bars = [], mode = '', anchor = null, selected = null;
  let profileCandles = null;
  let sourceSeconds=60,marketPoint=.00001;
  const isRiskReward=item=>['rrLong','rrShort'].includes(typeof item==='string'?item:item?.kind);
  const isRangeProfile=item=>['frvp','tpo'].includes(typeof item==='string'?item:item?.kind);
  let interactionHost, dragging = null, copyGesture = null, copyPreview = null;
  let pip = 0.0001, clipboard = null, savedFirstTime = null;
  const COPY_COLOR = '#e6e6fa';
  let profileVersion = 0;
  const profileCache = new WeakMap();
  const baseStyles = {
    rrLong:{color:'#44c78a',rewardColor:'#249f65',riskColor:'#cf4558',entryColor:'#e8c18e',textColor:'#ffffff',fontSize:11,lineWidth:1,opacity:.20,showLabels:true,rrRatio:2,stopPips:20,targetPips:40,label:''},
    rrShort:{color:'#44c78a',rewardColor:'#249f65',riskColor:'#cf4558',entryColor:'#e8c18e',textColor:'#ffffff',fontSize:11,lineWidth:1,opacity:.20,showLabels:true,rrRatio:2,stopPips:20,targetPips:40,label:''},
    rect:{color:'#ffa52d',fillColor:'#ffa52d',opacity:.10,lineWidth:2,label:'',textColor:'#ffcc80',fontSize:12,showLabels:true},
    trend:{color:'#b0e0e6',lineWidth:2,label:'',textColor:'#b0e0e6',fontSize:12,showLabels:true},
    hline:{color:'#b0e0e6',lineWidth:2,label:'',textColor:'#b0e0e6',fontSize:12,showLabels:true},
    arrowPrice:{color:'#ffd166',lineWidth:2,label:'',textColor:'#ffd166',fontSize:12,showLabels:true},
    text:{color:'#5f9ea0',text:'',fontSize:16},
    fibo:{color:'#b0e0e6',lineWidth:1,label:'',textColor:'#ddddee',fontSize:11,showLabels:true,multicolor:true},
    fiboStd:{color:'#56cfe1',lineWidth:1,label:'',textColor:'#d8f7fb',fontSize:11,showLabels:true,
      level0:true,level236:true,level50:true,level100:true,customLevels:''},
    frvp:{buyColor:'#b8e0c2',sellColor:'#f4b6c2',pocColor:'#ffd166',valueColor:'#b0e0e6',label:'',textColor:'#b0e0e6',fontSize:10,lineWidth:1,showLabels:true,opacity:.85,widthRatio:.35,rows:48,direction:'ltr'},
    tpo:{color:'#bf00e6',pocColor:'#f2a8ff',valueColor:'#d580e6',label:'',textColor:'#eab3f5',fontSize:11,lineWidth:1,showLabels:true,opacity:.9,widthRatio:.55,periodMinutes:30,rowPips:0,showLetters:true,direction:'ltr'}
  };
  let savedStyles={};
  try {savedStyles=JSON.parse(localStorage.getItem('nds-tool-styles-v2')||'{}')||{};}catch(_){}
  const toolStyles=Object.fromEntries(Object.entries(baseStyles).map(([kind,base])=>[kind,{...base,...savedStyles[kind]}]));
  function styleFor(kind,item) {
    const defaults=toolStyles[kind]||toolStyles.fibo;
    return Object.fromEntries(Object.entries(defaults).map(([name,value])=>[name,item?.[name]??value]));
  }
  function fiboLevels(item) {
    if(item?.kind==='fibo')return [0,.864,1].map(value=>({ratio:value,label:(value*100).toFixed(1)}));
    const style=styleFor('fiboStd',item),levels=[];
    if(style.level0)levels.push({ratio:0,label:'0'});
    if(style.level236)levels.push({ratio:.236,label:'23.6'});
    if(style.level50)levels.push({ratio:.5,label:'50'});
    if(style.level100)levels.push({ratio:1,label:'100'});
    String(style.customLevels||'').split(/[;,،\s]+/).filter(Boolean).forEach(token=>{
      const marked=/%|٪/.test(token),value=Number(token.replace(/[%٪]/g,''));
      if(!Number.isFinite(value)||Math.abs(value)>1000)return;
      const ratio=marked||Math.abs(value)>1?value/100:value;
      if(!levels.some(level=>Math.abs(level.ratio-ratio)<1e-8))levels.push({ratio,label:(ratio*100).toFixed(1)});
    });
    return levels.sort((a,b)=>a.ratio-b.ratio);
  }
  function saveStyles(){try{localStorage.setItem('nds-tool-styles-v2',JSON.stringify(toolStyles));}catch(_) {}}
  function tint(color,amount=0) {
    const hex=/^#[0-9a-f]{6}$/i.test(color)?color:'#bf00e6';
    const n=parseInt(hex.slice(1),16),parts=[n>>16,(n>>8)&255,n&255].map(v=>Math.round(v+(255-v)*amount));
    return `rgb(${parts.join(',')})`;
  }
  function translucent(color,opacity) {
    const hex=/^#[0-9a-f]{6}$/i.test(color)?color:'#b0e0e6',n=parseInt(hex.slice(1),16);
    return `rgba(${n>>16},${(n>>8)&255},${n&255},${opacity})`;
  }
  const toolbar=document.createElement('div');toolbar.className='drawing-tools';
  const status=document.createElement('span');status.className='drawing-status';status.setAttribute('role','status');
  function group(title,className) {
    const box=document.createElement('fieldset');box.className='tool-group '+className;
    const legend=document.createElement('legend');legend.textContent=title;
    const buttons=document.createElement('div');buttons.className='tool-buttons';
    const parameters=document.createElement('div');parameters.className='tool-parameters';parameters.hidden=true;
    box.append(legend,buttons,parameters);toolbar.append(box);return {box,buttons,parameters};
  }
  const drawingGroup=group('DRAWING · رسم','drawing-group');
  const analysisGroup=group('FIBO / PROFILES · تحلیل','analysis-group');
  toolbar.append(status);
  const chartWrap=document.querySelector('.chart-wrap');
  const existingStage=chartWrap.parentElement?.classList.contains('chart-stage')?chartWrap.parentElement:null;
  const stage=existingStage||document.createElement('div');
  if(!existingStage){stage.className='chart-stage';chartWrap.before(stage);stage.append(toolbar,chartWrap);}
  else{stage.insertBefore(toolbar,chartWrap);}
  const icons={
    'NORMAL / ZOOM':['M5 3l13 10-7 1-3 7z','Select and move drawings; use the mouse wheel to zoom'],
    RECTANGLE:['M4 5h16v14H4z','Rectangle: select two points on the chart'],
    COPY:['M8 8h12v12H8z M4 16V4h12','Copy the selected rectangle'],
    TRENDLINE:['M4 20L20 4 M4 18v4 M18 4h4','Trendline: choose the start and end points'],
    TEXT:['M5 5h14 M12 5v15 M8 20h8','Text: enter text and click the chart'],
    'HORIZONTAL LINE':['M3 12h18 M6 10v4','Horizontal line at the selected price'],
    'ARROW PRICE':['M3 12h12 M12 8l5 4-5 4 M18 7h4v10h-4','Price line and label'],
    'EDIT TEXT':['M4 19l2-6L17 2l5 5-11 11z M4 22h16','Edit the selected text'],
    'DELETE SELECTED':['M4 6h16 M9 3h6 M6 6l1 15h10l1-15 M10 10v7 M14 10v7','Delete the selected drawing'],
    'SAVE CHART':['M3 7h5l2-3h4l2 3h5v14H3z M16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0','Save the chart and drawings as an image'],
    'SAVE SCREEN':['M3 5h18v12H3z M8 21h8 M12 17v4 M9 11h6 M12 8v6','Save the chart view with its visible panels and tools'],
    FIBO:['M3 5h18 M3 12h18 M3 19h18 M5 20L19 4','NDS Fibonacci: 0%, 86.4% and 100% levels'],
    'FIBO STANDARD + CUSTOM':['M3 4h18 M3 9h13 M3 14h18 M3 20h18','Standard Fibonacci and custom levels'],
    'VOLUME PROFILE':['M4 3v18 M4 5h9v3H4 M4 10h16v3H4 M4 15h12v3H4','Range volume profile: select two points'],
    'RISK / REWARD':['M4 3h16v18H4z M4 12h16 M8 8h8 M8 16h8','Draw a long or short risk/reward scenario; chart display only'],
    TPO:['M3 4h5v5H3z M10 4h5v5h-5z M3 11h5v5H3z M10 11h5v5h-5z M17 11h4v5h-4z M3 18h5v3H3z','TPO: time at price for the selected range']
  };
  const toolButtons=new Map();let textInput=null;let syncRiskInputs=()=>{};
  function button(parent,label,action,kind) {
    const b=document.createElement('button');b.className='settings-btn';b.textContent=label;b.onclick=action;
    if(icons[label]){
      b.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+icons[label][0]+'"/></svg>';
      b.classList.add('drawing-icon');b.dataset.toolLabel=label;
      b.dataset.help=icons[label][1];b.title=icons[label][1];b.setAttribute('aria-label',icons[label][1]);
      b.addEventListener('mouseenter',()=>{status.textContent=icons[label][1];});
      b.addEventListener('focus',()=>{status.textContent=icons[label][1];});
    }
    if(kind){b.setAttribute('aria-pressed','false');toolButtons.set(kind,b);}
    parent.append(b);return b;
  }
  function hideParameters() {
    drawingGroup.parameters.hidden=true;analysisGroup.parameters.hidden=true;
    toolButtons.forEach(b=>b.setAttribute('aria-pressed','false'));
    queueMicrotask(syncToolLights);
  }
  function setMode(value) {
    mode=value;anchor=null;copyPreview=null;
    queueMicrotask(syncToolLights);
    if(interactionHost)interactionHost.style.cursor=value==='copy'?'copy':value?'crosshair':'';
    status.textContent=isRiskReward(value)?'Click once for entry, then drag the TP or SL line or enter price and pips.':value==='copy'?'Click or drag to place the copy.':value==='text'?'Enter text, then click the chart.':value==='hline'?'Click the chart to place the horizontal line.':value==='arrowPrice'?'Click the chart at the price to mark it with an arrow.':value?'Choose two chart points. Esc cancels.':'Drag a drawing to move it; scroll to zoom.';
    return true;
  }
  function showParameters(kind,item=null,overrides=null) {
    if(!baseStyles[kind]){hideParameters();return;}
    syncRiskInputs=()=>{};
    hideParameters();
    const panel=(['fibo','fiboStd','frvp','tpo','rrLong','rrShort'].includes(kind)?analysisGroup:drawingGroup).parameters;
    requestAnimationFrame(()=>positionParameters(panel));
    panel.replaceChildren();panel.hidden=false;toolButtons.get(kind)?.setAttribute('aria-pressed','true');
    const names={rrLong:'RISK / REWARD · LONG POSITION',rrShort:'RISK / REWARD · SHORT POSITION',rect:'RECTANGLE',trend:'TRENDLINE',hline:'HORIZONTAL LINE',arrowPrice:'ARROW PRICE',text:'TEXT',fibo:'FIBO 86.4',fiboStd:'FIBO STANDARD / CUSTOM',frvp:'VOLUME PROFILE',tpo:'TPO'};
    const heading=document.createElement('div');heading.className='tool-parameters-heading';
    const title=document.createElement('strong');title.textContent=names[kind]+(item?' · ویرایش':' · تنظیمات');
    heading.append(title);button(heading,'×',()=>{panel.hidden=true;});panel.append(heading);
    const fields=document.createElement('div');fields.className='tool-parameter-fields';panel.append(fields);
    const style=overrides||styleFor(kind,item);
    function field(label,name,type='color',settings={}) {
      const wrapper=document.createElement('label');wrapper.className='tool-field';
      const caption=document.createElement('span');caption.textContent=label;
      const control=document.createElement(type==='textarea'?'textarea':type==='select'?'select':'input');
      if(type!=='textarea'&&type!=='select')control.type=type;
      if(type==='select')for(const [value,text] of settings.options||[]){const option=document.createElement('option');option.value=value;option.textContent=text;control.append(option);}
      control.setAttribute('aria-label',names[kind]+' '+label);
      if(type==='checkbox')control.checked=Boolean(style[name]);
      else control.value=type==='number'?String(Number((Number(style[name]??0)*(settings.scale||1)).toPrecision(12))):String(style[name]??'');
      if(type==='number'){control.min=String(settings.min??0);if(settings.max!=null)control.max=String(settings.max);control.step=String(settings.step??1);}
      if(type==='textarea'){control.rows=2;control.dir='auto';textInput=control;wrapper.classList.add('tool-text-field');}
      if(type==='text')control.dir='auto';
      const update=()=>{
        let value=type==='checkbox'?control.checked:type==='number'?Number(control.value)/(settings.scale||1):control.value;
        if(type==='number'&&(!control.checkValidity()||!Number.isFinite(value))){control.reportValidity();return;}
        toolStyles[kind][name]=value;
        if(item){item[name]=value;if(isRiskReward(item)&&name==='rrRatio')item.takeProfit=item.a.p+(item.kind==='rrLong'?1:-1)*Math.abs(item.a.p-item.b.p)*value;}
        if(mode==='copy'&&kind==='rect'&&clipboard)clipboard.style[name]=value;
        if(isRiskReward(kind)&&name==='rrRatio')toolStyles[kind].targetPips=toolStyles[kind].stopPips*value;
        saveStyles();if(item)save();syncRiskInputs(item);
      };
      control[type==='number'||type==='checkbox'||type==='select'?'onchange':'oninput']=update;
      wrapper.append(caption,control);fields.append(wrapper);return control;
    }
    if(kind==='text')field('نوشته','text','textarea');
    else field('عنوان','label','text');
    if(kind==='fiboStd'){
      field('سطح ۰٪','level0','checkbox');field('سطح ۲۳٫۶٪','level236','checkbox');
      field('سطح ۵۰٪','level50','checkbox');field('سطح ۱۰۰٪','level100','checkbox');
      field('سطوح سفارشی (%) · مثل 61.8, 78.6','customLevels','text');
    }
    if(isRiskReward(kind)){
      field('رنگ هدف','rewardColor');field('رنگ حد ضرر','riskColor');field('رنگ ورود','entryColor');
      const ratioInput=field('نسبت هدف به ریسک','rrRatio','number',{min:.000001,step:'any'});
      if(item){
        const controls=new Map(),sign=kind==='rrLong'?1:-1;
        const refresh=()=>{
          const risk=Math.abs(item.a.p-item.b.p),reward=Math.abs(item.takeProfit-item.a.p);
          item.stopPips=risk/pip;item.targetPips=reward/pip;item.rrRatio=reward/Math.max(1e-12,risk);
          const values={entryPrice:item.a.p,stopPrice:item.b.p,targetPrice:item.takeProfit,stopPips:item.stopPips,targetPips:item.targetPips};
          for(const [name,input] of controls)if(document.activeElement!==input)input.value=String(Number(values[name].toPrecision(12)));
          if(document.activeElement!==ratioInput)ratioInput.value=String(Number(item.rrRatio.toPrecision(8)));
        };
        for(const [name,label] of [['entryPrice','قیمت ورود'],['stopPrice','قیمت SL'],['stopPips','فاصله SL (pip)'],['targetPrice','قیمت TP'],['targetPips','فاصله TP (pip)']]){
          const wrapper=document.createElement('label');wrapper.className='tool-field rr-price-field';
          const caption=document.createElement('span');caption.textContent=label;
          const input=document.createElement('input');input.type='number';input.step='any';input.dir='ltr';input.setAttribute('aria-label',names[kind]+' '+label);
          if(name.endsWith('Pips'))input.min=String(marketPoint/pip);
          input.oninput=()=>input.setCustomValidity('');
          input.onchange=()=>{
            input.setCustomValidity('');const value=Number(input.value),minimum=Math.max(1e-12,marketPoint);
            if(!input.value.trim()||!Number.isFinite(value)||!input.checkValidity()){input.reportValidity();return;}
            let nextEntry=item.a.p,nextStop=item.b.p,nextTarget=item.takeProfit;
            if(name==='entryPrice'){const delta=value-item.a.p;nextEntry=value;nextStop+=delta;nextTarget+=delta;}
            else if(name==='stopPrice')nextStop=value;
            else if(name==='targetPrice')nextTarget=value;
            else if(name==='stopPips')nextStop=nextEntry-sign*value*pip;
            else nextTarget=nextEntry+sign*value*pip;
            if(sign*(nextEntry-nextStop)<minimum*(1-1e-7)||sign*(nextTarget-nextEntry)<minimum*(1-1e-7)){
              input.setCustomValidity(kind==='rrLong'?'برای Long باید SL پایین‌تر و TP بالاتر از ورود باشد.':'برای Short باید SL بالاتر و TP پایین‌تر از ورود باشد.');input.reportValidity();return;
            }
            item.a.p=nextEntry;item.b.p=nextStop;item.takeProfit=nextTarget;refresh();
            toolStyles[kind].stopPips=item.stopPips;toolStyles[kind].targetPips=item.targetPips;toolStyles[kind].rrRatio=item.rrRatio;saveStyles();save();
          };
          controls.set(name,input);wrapper.append(caption,input);fields.append(wrapper);
        }
        syncRiskInputs=changed=>{if(changed===item)refresh();};refresh();
      }else{
        const stopInput=field('SL پیش‌فرض (pip)','stopPips','number',{min:marketPoint/pip,step:'any'});
        const targetInput=field('TP پیش‌فرض (pip)','targetPips','number',{min:marketPoint/pip,step:'any'});
        syncRiskInputs=()=>{
          const cfg=toolStyles[kind];cfg.rrRatio=cfg.targetPips/Math.max(1e-12,cfg.stopPips);
          if(document.activeElement!==targetInput)targetInput.value=String(cfg.targetPips);
          if(document.activeElement!==ratioInput)ratioInput.value=String(Number(cfg.rrRatio.toPrecision(8)));
          saveStyles();
        };
      }
      const note=document.createElement('div');note.className='tool-field';note.textContent='Click once for entry. Drag TP or SL up or down, or enter the price or pip distance. Changing entry preserves the distances.';fields.append(note);
    }
    if(kind==='frvp') {
      field('رنگ Buy','buyColor');field('رنگ Sell','sellColor');
      field('ردیف‌ها','rows','number',{min:8,max:150});
    } else if(!isRiskReward(kind))field(kind==='tpo'?'رنگ پایهٔ طیف':'رنگ','color');
    if(kind==='rect')field('رنگ داخل','fillColor');
    if(kind==='tpo') {
      field('دوره (دقیقه)','periodMinutes','number',{min:1,max:1440});
      field('ردیف (پیپ؛ 0 خودکار)','rowPips','number',{min:0,step:'any'});
      field('حروف دوره‌ها','showLetters','checkbox');
    }
    if(isRangeProfile(kind)) {
      field('جهت پروفایل','direction','select',{options:[['ltr','چپ به راست →'],['rtl','راست به چپ ←']]});
      field('رنگ POC','pocColor');field('رنگ VA','valueColor');
      field('عرض (%)','widthRatio','number',{min:10,max:100,scale:100});
    }
    if(kind!=='text') {
      if(kind!=='arrowPrice')field('رنگ نوشته','textColor');
      field('ضخامت','lineWidth','number',{min:1,max:6});
      if(kind!=='arrowPrice')field('نمایش نوشته','showLabels','checkbox');
    }
    field('اندازه نوشته','fontSize','number',{min:8,max:32});
    if(kind==='rect'||isRangeProfile(kind)||isRiskReward(kind))field('شدت رنگ (%)','opacity','number',{min:0,max:100,scale:100});
    if(kind==='fibo')field('رنگ‌های جداگانه سطوح','multicolor','checkbox');
  }
  function activateTool(kind) {
    if(mode===kind){setMode('');hideParameters();return;}
    if(!setMode(kind))return;
    selected=null;showParameters(kind);
  }
  function positionParameters(panel){
    if(panel.hidden)return;
    const rail=toolbar.getBoundingClientRect();
    const width=Math.min(520,Math.max(240,window.innerWidth-rail.right-16),window.innerWidth-16);
    panel.style.width=width+'px';
    panel.style.left=Math.max(8,Math.min(rail.right+6,window.innerWidth-width-8))+'px';
    const fields=panel.querySelector('.tool-parameter-fields');
    if(fields)fields.style.gridTemplateColumns=width<330?'minmax(0,1fr)':'repeat(2,minmax(0,1fr))';
    if(panel.offsetHeight>window.innerHeight-20&&fields&&width>440)fields.style.gridTemplateColumns='repeat(3,minmax(0,1fr))';
    panel.style.top=Math.max(8,Math.min(rail.top,window.innerHeight-panel.offsetHeight-8))+'px';
  }
  window.addEventListener('resize',()=>{
    [drawingGroup.parameters,analysisGroup.parameters].forEach(positionParameters);
  });
  button(drawingGroup.buttons,'RECTANGLE',()=>activateTool('rect'),'rect');
  button(drawingGroup.buttons,'COPY',()=>{
    const item=(store.get(key)||[]).find(x=>x.id===selected&&x.kind==='rect');
    if(!item){status.textContent='Select a rectangle to copy.';return;}
    clipboard={dx:item.b.x-item.a.x,dy:item.b.p-item.a.p,style:{...styleFor('rect',item),color:COPY_COLOR,fillColor:COPY_COLOR,textColor:COPY_COLOR}};
    if(setMode('copy')){selected=null;showParameters('rect',null,clipboard.style);}
  });
  button(drawingGroup.buttons,'TRENDLINE',()=>activateTool('trend'),'trend');
  button(drawingGroup.buttons,'TEXT',()=>{activateTool('text');textInput?.focus();},'text');
  button(drawingGroup.buttons,'HORIZONTAL LINE',()=>activateTool('hline'),'hline');
  button(drawingGroup.buttons,'ARROW PRICE',()=>activateTool('arrowPrice'),'arrowPrice');
  button(drawingGroup.buttons,'EDIT TEXT',()=>{
    const item=(store.get(key)||[]).find(x=>x.id===selected&&x.kind==='text');
    if(!item){status.textContent='Select a text on the chart first.';return;}
    setMode('');showParameters('text',item);textInput?.focus();textInput?.select();
  });
  button(drawingGroup.buttons,'DELETE SELECTED',()=>{
    store.set(key,(store.get(key)||[]).filter(x=>x.id!==selected));selected=null;setMode('');hideParameters();save();
  });
  button(drawingGroup.buttons,'NORMAL / ZOOM',()=>{setMode('');hideParameters();});
  button(drawingGroup.buttons,'SAVE CHART',()=>{
    if(!attached||!bars.length){status.textContent='Select a chart first.';return;}
    try {
      const screenshot=attached.takeScreenshot();
      const output=document.createElement('canvas');output.width=screenshot.width;output.height=screenshot.height+36;
      const out=output.getContext('2d');out.fillStyle='#101827';out.fillRect(0,0,output.width,output.height);
      out.fillStyle='#b0e0e6';out.font='14px sans-serif';out.fillText(`${key} · ${new Date().toLocaleString()}`,12,24);
      out.drawImage(screenshot,0,36);if(canvas)out.drawImage(canvas,0,36,screenshot.width,screenshot.height);
      output.toBlob(blob=>{
        if(!blob){status.textContent='Could not save the chart.';return;}
        const url=URL.createObjectURL(blob),link=document.createElement('a');
        link.href=url;link.download=`NDS_${key.replace(/[^a-z0-9_-]/gi,'_')}_${Date.now()}.png`;
        document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
        status.textContent='Chart image saved (PNG).';
      },'image/png');
    }catch(error){status.textContent='Save failed: '+error.message;}
  });
  button(drawingGroup.buttons,'SAVE SCREEN',async()=>{
    if(!navigator.mediaDevices?.getDisplayMedia){status.textContent='مرورگر از عکس‌گرفتن از صفحه پشتیبانی نمی‌کند.';return;}
    let stream;
    try{
      status.textContent='در پنجرهٔ مرورگر، همین زبانهٔ برنامه را انتخاب کنید.';
      stream=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'browser'},audio:false,preferCurrentTab:true,selfBrowserSurface:'include'});
      if(stream.getVideoTracks()[0]?.getSettings().displaySurface!=='browser')throw new Error('لطفاً زبانهٔ همین برنامه را انتخاب کنید.');
      const video=document.createElement('video');video.muted=true;video.srcObject=stream;await video.play();
      if(!video.videoWidth||!video.videoHeight)await new Promise((resolve,reject)=>{video.onloadedmetadata=resolve;video.onerror=reject;});
      if(video.requestVideoFrameCallback)await new Promise(resolve=>video.requestVideoFrameCallback(resolve));
      const rect=chartWrap.getBoundingClientRect(),left=Math.max(0,rect.left),top=Math.max(0,rect.top),right=Math.min(window.innerWidth,rect.right),bottom=Math.min(window.innerHeight,rect.bottom);
      if(right<=left||bottom<=top)throw new Error('ناحیهٔ چارت قابل مشاهده نیست.');
      const scaleX=video.videoWidth/window.innerWidth,scaleY=video.videoHeight/window.innerHeight,output=document.createElement('canvas');output.width=Math.round((right-left)*scaleX);output.height=Math.round((bottom-top)*scaleY);
      output.getContext('2d').drawImage(video,left*scaleX,top*scaleY,(right-left)*scaleX,(bottom-top)*scaleY,0,0,output.width,output.height);
      const blob=await new Promise(resolve=>output.toBlob(resolve,'image/png'));if(!blob)throw new Error('PNG capture failed');
      const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`CNN_Vision_Lab_view_${Date.now()}.png`;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
      status.textContent='تصویر نمای چارت ذخیره شد.';
    }catch(error){status.textContent=error.name==='NotAllowedError'?'انتخاب صفحه لغو شد.':'خطا در ذخیرهٔ صفحه: '+error.message;}
    finally{stream?.getTracks().forEach(track=>track.stop());}
  });
  const pipLabel=document.createElement('label');pipLabel.className='tool-pip';pipLabel.textContent='Pip ';
  const input=document.createElement('input');input.type='number';input.step='any';input.min='0.00000001';input.setAttribute('aria-label','Pip size');
  input.onchange=()=>{const value=Number(input.value);if(Number.isFinite(value)&&value>0){pip=value;save();}else input.value=pip;};
  pipLabel.append(input);drawingGroup.buttons.append(pipLabel);
  button(analysisGroup.buttons,'FIBO',()=>activateTool('fibo'),'fibo');
  button(analysisGroup.buttons,'FIBO STANDARD + CUSTOM',()=>activateTool('fiboStd'),'fiboStd');
  button(analysisGroup.buttons,'VOLUME PROFILE',()=>activateTool('frvp'),'frvp');
  button(analysisGroup.buttons,'TPO',()=>activateTool('tpo'),'tpo');
  const rrMenu=document.createElement('div');rrMenu.className='rr-tool-menu';rrMenu.hidden=true;rrMenu.setAttribute('role','menu');
  const rrButton=button(analysisGroup.buttons,'RISK / REWARD',()=>{
    rrMenu.hidden=!rrMenu.hidden;rrButton.setAttribute('aria-expanded',String(!rrMenu.hidden));
    if(!rrMenu.hidden){const rect=rrButton.getBoundingClientRect();rrMenu.style.left=Math.max(6,Math.min(rect.right+6,window.innerWidth-245))+'px';rrMenu.style.top=Math.max(6,Math.min(rect.top,window.innerHeight-90))+'px';}
  });rrButton.setAttribute('aria-haspopup','menu');rrButton.setAttribute('aria-expanded','false');
  function closeRiskMenu(){rrMenu.hidden=true;rrButton.setAttribute('aria-expanded','false');}
  for(const [kind,name] of [['rrLong','↑ Risk/Reward - Long Position'],['rrShort','↓ Risk/Reward - Short Position']]){
    const choice=document.createElement('button');choice.type='button';choice.textContent=name;choice.setAttribute('role','menuitem');choice.onclick=()=>{closeRiskMenu();activateTool(kind);};rrMenu.append(choice);
  }
  document.body.append(rrMenu);
  document.addEventListener('click',event=>{if(!rrMenu.contains(event.target)&&!rrButton.contains(event.target))closeRiskMenu();});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')closeRiskMenu();});
  const normalButton=drawingGroup.buttons.querySelector('[data-tool-label="NORMAL / ZOOM"]');
  if(normalButton){drawingGroup.buttons.prepend(normalButton);normalButton.setAttribute('aria-pressed','true');}
  function syncToolLights(){
    rrButton.setAttribute('aria-pressed',String(isRiskReward(mode)));
    toolbar.querySelectorAll('.drawing-icon').forEach(b=>{
      const kind=[...toolButtons.entries()].find(([,button])=>button===b)?.[0];
      b.setAttribute('aria-pressed',String(b===rrButton?isRiskReward(mode):kind?mode===kind:b===normalButton&&!mode));
    });
  }
  toolbar.addEventListener('click',()=>queueMicrotask(syncToolLights));
  window.addEventListener('keydown',event=>{if(event.key==='Escape')queueMicrotask(syncToolLights);});
  function selectDrawing(item) {
    selected=item?.id??null;
    if(item)showParameters(item.kind,item);else hideParameters();
  }
  status.textContent='Select a tool to open its settings; select a drawing to edit it.';
  function save() {
    try {localStorage.setItem('nds-drawings-v1:'+key, JSON.stringify({items:store.get(key)||[],pip,firstTime:bars[0]?.time}));} catch (_) {status.textContent='Storage full; drawings retained for this session.';}
  }
  function load() {
    try {const saved=JSON.parse(localStorage.getItem('nds-drawings-v1:'+key)||'null');
      if(saved){if(Array.isArray(saved.items))store.set(key,saved.items.map(item=>({...styleFor(item.kind,item),...(item.kind==='rect'&&item.color===COPY_COLOR?{fillColor:COPY_COLOR,textColor:COPY_COLOR}:{}),...item})));if(Number(saved.pip)>0)pip=Number(saved.pip);savedFirstTime=saved.firstTime;}
    } catch (_) {}
    input.value=pip;
  }
  function position(p) {return {x:attached.timeScale().logicalToCoordinate(p.x), y:cSeries.priceToCoordinate(p.p)};}
  function profileFor(item) {
    const first=Math.max(0,Math.ceil(Math.min(item.a.x,item.b.x)));
    const last=Math.min(bars.length-1,Math.floor(Math.max(item.a.x,item.b.x)));
    const settings=styleFor(item.kind,item);
    const signature=`${profileVersion}:${first}:${last}:${settings.rows||48}:${settings.periodMinutes||30}:${settings.rowPips||0}:${pip}`;
    const cached=profileCache.get(item);
    if(cached?.signature===signature)return cached.value;
    let range=bars.slice(first,last+1);
    if(profileCandles&&range.length){
      const from=range[0].sourceStartTime??range[0].sourceTime;
      const to=range[range.length-1].sourceTime;
      range=profileCandles.filter(bar=>bar.time>=from&&bar.time<=to);
    }
    const value=last>=first?(item.kind==='tpo'?
      calculateTimePriceOpportunity(range,{periodMinutes:settings.periodMinutes,rowPips:settings.rowPips,pip,point:marketPoint,sourceSeconds}):
      calculateFixedRangeVolumeProfile(range,settings.rows||48)):null;
    if(value)value.incomplete=Math.min(item.a.x,item.b.x)<0||Math.max(item.a.x,item.b.x)>bars.length-1;
    profileCache.set(item,{signature,value});return value;
  }
  function profileBounds(item) {
    const profile=profileFor(item);if(!profile)return null;
    const a=attached.timeScale().logicalToCoordinate(item.a.x),b=attached.timeScale().logicalToCoordinate(item.b.x);
    const high=cSeries.priceToCoordinate(profile.high),low=cSeries.priceToCoordinate(profile.low);
    if(![a,b,high,low].every(Number.isFinite))return null;
    return {profile,left:Math.min(a,b),right:Math.max(a,b),top:Math.min(high,low),bottom:Math.max(high,low)};
  }
  function riskRewardBounds(item){
    const a=position(item.a),b=position(item.b),style=styleFor(item.kind,item);
    const target=Number.isFinite(item.takeProfit)?item.takeProfit:item.a.p+(item.kind==='rrLong'?1:-1)*Math.abs(item.a.p-item.b.p)*style.rrRatio;
    const targetY=cSeries.priceToCoordinate(target);
    if(![a.x,a.y,b.x,b.y,targetY].every(Number.isFinite))return null;
    return {left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),entryY:a.y,stopY:b.y,targetY,target,top:Math.min(b.y,targetY),bottom:Math.max(b.y,targetY)};
  }
  function riskRewardHandle(item,x,y){
    const bounds=riskRewardBounds(item);if(!bounds)return null;
    for(const [name,hx,hy] of [['target',bounds.left,bounds.targetY],['stop',bounds.left,bounds.stopY],['entry',bounds.left,bounds.entryY],['width',bounds.right,bounds.entryY]])if(Math.hypot(x-hx,y-hy)<=10)return name;
    if(x>=bounds.left-6&&x<=bounds.right+6){
      const lines=[['target',bounds.targetY],['stop',bounds.stopY],['entry',bounds.entryY]].sort((a,b)=>Math.abs(a[1]-y)-Math.abs(b[1]-y));
      if(Math.abs(lines[0][1]-y)<=8)return lines[0][0];
    }
    return null;
  }
  function drawRiskReward(item){
    const bounds=riskRewardBounds(item);if(!bounds)return;
    const style=styleFor(item.kind,item),{left,right,entryY,stopY,targetY,target}=bounds,width=Math.max(1,right-left);
    const risk=Math.abs(item.a.p-item.b.p),reward=Math.abs(target-item.a.p);
    const rawPoint=String(marketPoint).toLowerCase(),exp=rawPoint.match(/e-(\d+)/);
    const digits=Math.min(10,Math.max(0,exp?Number(exp[1]):(rawPoint.split('.')[1]?.replace(/0+$/,'').length||0)));
    const price=value=>Number(value).toFixed(digits),ratio=risk>0?reward/risk:0;
    ctx.save();ctx.lineWidth=style.lineWidth+(item.id===selected?1:0);
    ctx.fillStyle=translucent(style.rewardColor,style.opacity);ctx.fillRect(left,Math.min(entryY,targetY),width,Math.abs(targetY-entryY));
    ctx.fillStyle=translucent(style.riskColor,style.opacity);ctx.fillRect(left,Math.min(entryY,stopY),width,Math.abs(stopY-entryY));
    for(const [y,color,dash] of [[targetY,style.rewardColor,[]],[entryY,style.entryColor,[5,3]],[stopY,style.riskColor,[]]]){
      ctx.strokeStyle=color;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
    }
    ctx.setLineDash([]);ctx.font=style.fontSize+'px sans-serif';ctx.textAlign='left';ctx.textBaseline='middle';
    if(style.showLabels){
      const labels=[
        {y:targetY,text:'TP '+price(target)+' | '+(reward/pip).toFixed(1)+' pips',color:style.rewardColor},
        {y:entryY,text:(style.label?style.label+' · ':'')+(item.kind==='rrLong'?'Long':'Short')+' · E '+price(item.a.p)+' | R/R '+ratio.toFixed(2),color:style.entryColor},
        {y:stopY,text:'SL '+price(item.b.p)+' | '+(risk/pip).toFixed(1)+' pips',color:style.riskColor}
      ];
      for(const label of labels){
        const boxWidth=ctx.measureText(label.text).width+12,boxHeight=style.fontSize+9;
        const x=Math.max(2,Math.min((left+right-boxWidth)/2,attached.timeScale().width()-boxWidth-2));
        const y=Math.max(boxHeight/2+1,Math.min(label.y,interactionHost.clientHeight-29-boxHeight/2));
        ctx.fillStyle='#111111';ctx.fillRect(x,y-boxHeight/2,boxWidth,boxHeight);
        ctx.strokeStyle=label.color;ctx.lineWidth=1;ctx.strokeRect(x,y-boxHeight/2,boxWidth,boxHeight);
        ctx.fillStyle=style.textColor;ctx.fillText(label.text,x+6,y);
      }
    }
    if(item.id===selected){
      for(const [x,y,color] of [[left,entryY,style.entryColor],[right,entryY,style.entryColor],[left,stopY,style.riskColor],[left,targetY,style.rewardColor]]){
        ctx.fillStyle='#111111';ctx.fillRect(x-4,y-4,8,8);ctx.strokeStyle=color;ctx.lineWidth=2;ctx.strokeRect(x-4,y-4,8,8);
      }
    }
    ctx.restore();
  }
  function pointFromEvent(event) {
    if(!interactionHost || !attached || !cSeries)return null;
    const bounds=interactionHost.getBoundingClientRect();
    const x=Math.max(0,Math.min(attached.timeScale().width(),event.clientX-bounds.left));
    const y=Math.max(0,Math.min(interactionHost.clientHeight-28,event.clientY-bounds.top));
    const logical=attached.timeScale().coordinateToLogical(x), price=cSeries.coordinateToPrice(y);
    return Number.isFinite(logical)&&Number.isFinite(price)?{x:logical,p:price}:null;
  }
  function drawingAt(x,y) {
    for(const item of [...(store.get(key)||[])].reverse()) {
      if(isRiskReward(item)){
        const bounds=riskRewardBounds(item);if(!bounds)continue;
        if(x>=bounds.left-9&&x<=bounds.right+9&&y>=bounds.top-24&&y<=bounds.bottom+24)return item;
        continue;
      }
      if(isRangeProfile(item)) {
        const bounds=profileBounds(item);if(!bounds)continue;
        const {left,right,top,bottom}=bounds;
        if(y>=top-18&&y<=bottom+18&&((x>=left-7&&x<=left+Math.max(10,(right-left)*styleFor(item.kind,item).widthRatio))||Math.abs(x-right)<=7))return item;
        continue;
      }
      if(item.kind==='hline'){const lineY=cSeries.priceToCoordinate(item.a.p);if(Number.isFinite(lineY)&&Math.abs(lineY-y)<=8)return item;continue;}
      if(item.kind==='arrowPrice') {
        const a=position(item.a);if(a.x==null||a.y==null)continue;
        const style=styleFor('arrowPrice',item),digits=Number.isFinite(marketPoint)&&marketPoint>0
          ?Math.max(0,Math.min(10,(String(marketPoint).toLowerCase().match(/e-(\d+)/)?.[1]||String(marketPoint).split('.')[1]?.replace(/0+$/,'').length||0)*1)):5;
        ctx.save();ctx.font=`${style.fontSize}px sans-serif`;
        const text=[style.label,Number(item.a.p).toFixed(digits)].filter(Boolean).join('  ');
        const width=ctx.measureText(text).width+10,height=style.fontSize+8;ctx.restore();
        if(x>=a.x-5&&x<=a.x+31+width&&Math.abs(y-a.y)<=height/2+5)return item;
        continue;
      }
      const a=position(item.a),b=position(item.b);
      if(a.x==null||b.x==null||a.y==null||b.y==null)continue;
      if(item.kind==='rect' && x>=Math.min(a.x,b.x)-5&&x<=Math.max(a.x,b.x)+5&&y>=Math.min(a.y,b.y)-5&&y<=Math.max(a.y,b.y)+5)return item;
      if(item.kind==='trend') {
        const dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;
        const t=length?Math.max(0,Math.min(1,((x-a.x)*dx+(y-a.y)*dy)/length)):0;
        if(Math.hypot(x-a.x-t*dx,y-a.y-t*dy)<=7)return item;
      }
      if((item.kind==='fibo'||item.kind==='fiboStd')&&x>=Math.min(a.x,b.x)-5&&x<=Math.max(a.x,b.x)+5) {
        for(const {ratio} of fiboLevels(item)) {
          const levelY=cSeries.priceToCoordinate(item.b.p+ratio*(item.a.p-item.b.p));
          if(Number.isFinite(levelY)&&Math.abs(y-levelY)<=6)return item;
        }
      }
      if(item.kind==='text') {
        const fontSize=styleFor('text',item).fontSize;
        ctx.save();ctx.font=`${fontSize}px sans-serif`;const lines=(item.text||'').split('\n');const width=Math.max(0,...lines.map(line=>ctx.measureText(line).width));ctx.restore();
        if(x>=a.x-5&&x<=a.x+width+5&&y>=a.y-5&&y<=a.y+lines.length*(fontSize+6)+2)return item;
      }
    }
    return null;
  }
  function placeCopy(point) {
    return {id:Date.now()+Math.random(),...clipboard.style,kind:'rect',
      a:{x:point.x,p:point.p},b:{x:point.x+clipboard.dx,p:point.p+clipboard.dy}};
  }
  function onPointerDown(event) {
    if(!interactionHost||!bars.length||!event.isPrimary||event.button!==0)return;
    const point=pointFromEvent(event);if(!point)return;
    if(mode==='copy'&&clipboard) {
      event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
      copyGesture={pointerId:event.pointerId};copyPreview=placeCopy(point);
      interactionHost.style.cursor='grabbing';
      interactionHost.setPointerCapture(event.pointerId);return;
    }
    if(mode)return;
    const bounds=interactionHost.getBoundingClientRect();
    const screenX=event.clientX-bounds.left,screenY=event.clientY-bounds.top;
    if(screenX>attached.timeScale().width()||screenY>interactionHost.clientHeight-28)return;
    const item=drawingAt(screenX,screenY);
    if(!item)return;
    selectDrawing(item);
    const a=position(item.a),b=position(item.b);
    const endpoint=isRangeProfile(item)?(Math.abs(screenX-a.x)<=9?'a':Math.abs(screenX-b.x)<=9?'b':null):item.kind==='trend'?(Math.hypot(screenX-a.x,screenY-a.y)<=9?'a':Math.hypot(screenX-b.x,screenY-b.y)<=9?'b':null):null;
    const rrHandle=isRiskReward(item)?riskRewardHandle(item,screenX,screenY):null;
    dragging={pointerId:event.pointerId,item,start:point,a:{...item.a},b:{...item.b},endpoint,rrHandle,takeProfit:item.takeProfit};
    event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
    interactionHost.setPointerCapture(event.pointerId);
    interactionHost.style.cursor='grabbing';
    status.textContent='Drawing selected — drag to move; use its color picker or DELETE SELECTED.';
  }
  function onPointerMove(event) {
    if(!interactionHost)return;
    const point=pointFromEvent(event);if(!point)return;
    if(copyGesture&&copyGesture.pointerId===event.pointerId) {copyPreview=placeCopy(point);return;}
    if(dragging&&dragging.pointerId===event.pointerId) {
      if(isRiskReward(dragging.item)){
        const item=dragging.item,sign=item.kind==='rrLong'?1:-1,step=Math.max(marketPoint,1e-10);
        const delta=point.p-dragging.start.p;
        if(dragging.rrHandle==='stop')item.b.p=item.a.p-sign*Math.max(step,sign*(item.a.p-(dragging.b.p+delta)));
        else if(dragging.rrHandle==='target')item.takeProfit=item.a.p+sign*Math.max(step,sign*(dragging.takeProfit+delta-item.a.p));
        else if(dragging.rrHandle==='entry'){
          item.a.p=dragging.a.p+delta;item.b.p=dragging.b.p+delta;item.takeProfit=dragging.takeProfit+delta;
        }else if(dragging.rrHandle==='width')item.b.x=Math.max(item.a.x+1,dragging.b.x+point.x-dragging.start.x);
        else{
          const dx=point.x-dragging.start.x,dp=point.p-dragging.start.p;
          item.a={x:dragging.a.x+dx,p:dragging.a.p+dp};item.b={x:dragging.b.x+dx,p:dragging.b.p+dp};item.takeProfit=dragging.takeProfit+dp;
        }
        item.rrRatio=Math.abs(item.takeProfit-item.a.p)/Math.max(1e-12,Math.abs(item.a.p-item.b.p));syncRiskInputs(item);return;
      }
      if(isRangeProfile(dragging.item)) {
        if(dragging.endpoint){dragging.item[dragging.endpoint]={...point,x:Math.max(0,Math.min(bars.length-1,Math.round(point.x)))}}else{
          const first=Math.min(dragging.a.x,dragging.b.x),last=Math.max(dragging.a.x,dragging.b.x);
          const dx=Math.max(-first,Math.min(bars.length-1-last,Math.round(point.x-dragging.start.x)));
          dragging.item.a={...dragging.a,x:dragging.a.x+dx};dragging.item.b={...dragging.b,x:dragging.b.x+dx};
        }
        return;
      }
      if(dragging.endpoint) {dragging.item[dragging.endpoint]=point;return;}
      const dx=point.x-dragging.start.x,dp=point.p-dragging.start.p;
      dragging.item.a={x:dragging.a.x+dx,p:dragging.a.p+dp};
      dragging.item.b={x:dragging.b.x+dx,p:dragging.b.p+dp};return;
    }
    if(mode==='copy'&&clipboard)copyPreview=placeCopy(point);
    if(!mode) {
      const bounds=interactionHost.getBoundingClientRect();
      const x=event.clientX-bounds.left,y=event.clientY-bounds.top,item=drawingAt(x,y);
      const handle=item&&isRiskReward(item)?riskRewardHandle(item,x,y):null;
      interactionHost.style.cursor=handle==='width'?'ew-resize':handle?'ns-resize':item?'grab':'';
    }
  }
  function finishPointer(event,cancelled=false) {
    if(copyGesture&&copyGesture.pointerId===event.pointerId) {
      if(!cancelled&&copyPreview) {
        store.set(key,[...(store.get(key)||[]),copyPreview]);const placed=copyPreview;
        copyGesture=null;copyPreview=null;setMode('');save();
        selectDrawing(placed);status.textContent='Copy placed. Drag it to move.';
      } else {copyGesture=null;copyPreview=null;}
      if(interactionHost.hasPointerCapture(event.pointerId))interactionHost.releasePointerCapture(event.pointerId);
      interactionHost.style.cursor='';
      event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();return;
    }
    if(dragging&&dragging.pointerId===event.pointerId) {
      if(cancelled){dragging.item.a=dragging.a;dragging.item.b=dragging.b;if(isRiskReward(dragging.item)){dragging.item.takeProfit=dragging.takeProfit;dragging.item.rrRatio=Math.abs(dragging.takeProfit-dragging.a.p)/Math.max(1e-12,Math.abs(dragging.a.p-dragging.b.p));}}
      const moved=dragging.item;dragging=null;if(isRiskReward(moved))showParameters(moved.kind,moved);save();
      if(interactionHost.hasPointerCapture(event.pointerId))interactionHost.releasePointerCapture(event.pointerId);
      interactionHost.style.cursor='';
      event.preventDefault();event.stopPropagation();event.stopImmediatePropagation();
    }
  }
  function click(event) {
    if(!event.point || !bars.length)return;
    const x=attached.timeScale().coordinateToLogical(event.point.x), p=cSeries.coordinateToPrice(event.point.y);
    if(x==null||p==null)return;
    const point={x,p};
    if(event.point.x<0||event.point.x>attached.timeScale().width()||event.point.y>interactionHost.clientHeight-32)return;
    if(isRangeProfile(mode))point.x=Math.max(0,Math.min(bars.length-1,Math.round(x)));
    if(!mode){
      selectDrawing(drawingAt(event.point.x,event.point.y));
      status.textContent=selected?'Drawing selected. Drag, change color or delete.':'Click a drawing to select it.';
      return;
    }
    if(isRiskReward(mode)){
      const kind=mode,style=styleFor(kind),sign=kind==='rrLong'?1:-1;
      const risk=Math.max(marketPoint,Number(style.stopPips)*pip||20*pip),reward=Math.max(marketPoint,Number(style.targetPips)*pip||risk*style.rrRatio);
      const edge=attached.timeScale().coordinateToLogical(attached.timeScale().width()-12);
      const width=Math.max(1,Math.min(30,Number.isFinite(edge)?edge-point.x:30));
      const item={id:Date.now()+Math.random(),...style,kind,a:{...point},b:{x:point.x+width,p:point.p-sign*risk},takeProfit:point.p+sign*reward,rrRatio:reward/risk};
      store.set(key,[...(store.get(key)||[]),item]);setMode('');selectDrawing(item);save();return;
    }
    if(mode==='text'||mode==='hline'||mode==='arrowPrice') {
      const kind=mode,text=String(toolStyles.text.text||'').trim();
      if(kind==='text'&&!text){showParameters('text');textInput?.focus();return;}
      const item={id:Date.now()+Math.random(),...styleFor(kind),kind,a:{...point},b:{...point},...(kind==='text'?{text}:{})};
      store.set(key,[...(store.get(key)||[]),item]);setMode('');selectDrawing(item);save();return;
    }
    let a,b,kind=mode;
    if(mode==='copy') {if(!clipboard)return;a=point;b={x:x+clipboard.dx,p:p+clipboard.dy};kind='rect';}
    else if(!anchor){anchor=point;status.textContent='Click the second point.';return;}
    else {a=anchor;b=point;}
    if(!isRangeProfile(kind)&&(kind==='trend' ? Math.abs(a.x-b.x)<0.01 && Math.abs(a.p-b.p)<1e-12 : Math.abs(a.x-b.x)<0.01 || Math.abs(a.p-b.p)<1e-12)){status.textContent='Choose two different points.';return;}
    const item={id:Date.now()+Math.random(),...styleFor(kind),...(kind==='rect'&&mode==='copy'?clipboard.style:{}),kind,a:{...a},b:{...b}};
    if(isRiskReward(kind)){
      const sign=kind==='rrLong'?1:-1,risk=Math.max(marketPoint,Math.abs(a.p-b.p));
      item.b={x:a.x+Math.max(1,Math.abs(b.x-a.x)),p:a.p-sign*risk};item.takeProfit=a.p+sign*risk*item.rrRatio;
    }
    store.set(key,[...(store.get(key)||[]),item]);setMode('');selectDrawing(item);save();
    if(kind==='frvp')status.textContent=profileFor(item)?.total?'Profile added · tick volume estimate · POC + VA 70%':'No volume data in the selected range.';
    if(kind==='tpo')status.textContent='TPO added · candle range estimate · letters + POC + VA 70%.';
  }
  function drawTpo(item) {
    const bounds=profileBounds(item);if(!bounds)return;
    const {profile,left,right,top,bottom}=bounds;
    const maximum=Math.max(1,...profile.bins.map(bin=>bin.count));
    const style=styleFor('tpo',item);
    const width=Math.max(2,(right-left)*style.widthRatio);
    const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    const letter=period=>alphabet[period%52]+(period>=52?String(Math.floor(period/52)+1):'');
    const palette=[0,.14,.28,.42,.56,.70].map(amount=>tint(style.color,amount));
    ctx.save();ctx.fillStyle=translucent(style.color,.045);ctx.fillRect(left,top,Math.max(2,right-left),bottom-top);
    ctx.strokeStyle=item.id===selected?tint(style.color,.7):style.color;ctx.lineWidth=style.lineWidth;ctx.setLineDash([4,4]);
    ctx.strokeRect(left,top,Math.max(2,right-left),bottom-top);ctx.setLineDash([]);
    let compact=false;
    for(let index=0;index<profile.bins.length;index++) {
      const bin=profile.bins[index];if(!bin.count)continue;
      const y1=cSeries.priceToCoordinate(bin.high),y2=cSeries.priceToCoordinate(bin.low);
      if(!Number.isFinite(y1)||!Number.isFinite(y2))continue;
      const y=Math.min(y1,y2),height=Math.max(.5,Math.abs(y2-y1)-.5);
      const fontSize=Math.min(style.fontSize,Math.floor(height-1));
      const longest=letter(bin.periods[bin.periods.length-1]).length;
      const naturalWidth=Math.max(8,fontSize*.65*longest+3),slot=Math.min(naturalWidth,width/maximum);
      ctx.globalAlpha=style.opacity*((index>=profile.vaLower&&index<=profile.vaUpper) ? 1 : .45);
      if(style.showLetters&&fontSize>=8&&slot>=fontSize*.6*longest+1) {
        ctx.font=`${fontSize}px monospace`;ctx.textBaseline='middle';ctx.textAlign='center';
        bin.periods.forEach((period,column)=>{
          ctx.fillStyle=palette[period%palette.length];
          ctx.fillText(letter(period),style.direction==='rtl'?right-(column+.5)*slot:left+(column+.5)*slot,y+height/2);
        });
      }else {
        compact=true;ctx.fillStyle=tint(style.color,.65*(1-bin.count/maximum));
        const extent=width*bin.count/maximum;
        ctx.fillRect(style.direction==='rtl'?right-extent:left,y,extent,height);
      }
    }
    ctx.globalAlpha=1;ctx.textBaseline='alphabetic';ctx.textAlign='left';ctx.font=`${style.fontSize}px sans-serif`;
    for(const [name,price,color] of [['VAH',profile.vah,style.valueColor],['VAL',profile.val,style.valueColor],['TPO POC',profile.poc,style.pocColor]]) {
      const y=cSeries.priceToCoordinate(price);if(!Number.isFinite(y))continue;
      ctx.strokeStyle=color;ctx.lineWidth=style.lineWidth*(name==='TPO POC'?2:1);ctx.setLineDash(name==='TPO POC'?[]:[4,4]);
      ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.setLineDash([]);
      ctx.fillStyle=style.textColor;if(style.showLabels)ctx.fillText(`${name} ${price.toPrecision(7)}`,Math.max(3,Math.min(right+4,attached.timeScale().width()-130)),y-3);
    }
    ctx.fillStyle=style.textColor;
    if(style.showLabels){
      ctx.fillText(`${style.label?style.label+' · ':''}TPO · ${profile.periodMinutes}m${profile.periodAdjusted?' (source TF)':''} · candle estimate${profile.incomplete?' · partial range':''}`,Math.max(3,left+4),Math.max(style.fontSize,top-5));
      ctx.fillText(`${profile.total} TPO · ${profile.periodCount} periods · row ${Number(profile.rowPips.toPrecision(5))} pips${profile.rowAdjusted?' (auto limit)':''} · VA 70%${compact&&style.showLetters?' · zoom for letters':''}`,Math.max(3,left+4),bottom+style.fontSize+3);
    }
    ctx.restore();
  }
  function drawProfile(item) {
    const bounds=profileBounds(item);if(!bounds)return;
    const {profile,left,right,top,bottom}=bounds;
    const style=styleFor('frvp',item);
    ctx.save();ctx.fillStyle=translucent(style.valueColor,.06);ctx.fillRect(left,top,Math.max(2,right-left),bottom-top);
    ctx.strokeStyle=style.valueColor;ctx.lineWidth=style.lineWidth+(item.id===selected?1:0);ctx.setLineDash([4,4]);ctx.strokeRect(left,top,Math.max(2,right-left),bottom-top);ctx.setLineDash([]);
    ctx.font=`${style.fontSize}px sans-serif`;ctx.fillStyle=style.textColor;
    const caption=`${style.label?style.label+' · ':''}FRVP · tick vol estimate${profile.incomplete?' · partial range':''}`;
    if(style.showLabels)ctx.fillText(caption,Math.max(3,left+4),Math.max(style.fontSize,top-5));
    if(!profile.total){ctx.fillText('No volume data',Math.max(3,left+4),top+16);ctx.restore();return;}
    const maximum=Math.max(...profile.bins.map(bin=>bin.volume));
    const width=Math.max(2,(right-left)*style.widthRatio);
    profile.bins.forEach((bin,index)=>{
      const y1=cSeries.priceToCoordinate(bin.high),y2=cSeries.priceToCoordinate(bin.low);
      if(!Number.isFinite(y1)||!Number.isFinite(y2))return;
      const y=Math.min(y1,y2),height=Math.max(.5,Math.abs(y2-y1)-.5);
      const up=width*bin.up/maximum,down=width*bin.down/maximum;
      ctx.globalAlpha=style.opacity*((index>=profile.vaLower&&index<=profile.vaUpper)?1:.4);
      const buyX=style.direction==='rtl'?right-up:left,sellX=style.direction==='rtl'?right-up-down:left+up;
      ctx.fillStyle=style.buyColor;ctx.fillRect(buyX,y,up,height);ctx.fillStyle=style.sellColor;ctx.fillRect(sellX,y,down,height);
    });ctx.globalAlpha=1;
    for(const [name,price,color] of [['VAH',profile.vah,style.valueColor],['VAL',profile.val,style.valueColor],['POC',profile.poc,style.pocColor]]){
      const y=cSeries.priceToCoordinate(price);if(!Number.isFinite(y))continue;
      ctx.strokeStyle=color;ctx.lineWidth=style.lineWidth*(name==='POC'?2:1);ctx.setLineDash(name==='POC'?[]:[4,4]);
      ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.setLineDash([]);
      ctx.fillStyle=style.textColor;if(style.showLabels)ctx.fillText(`${name} ${price.toPrecision(7)}`,Math.max(3,Math.min(right+4,attached.timeScale().width()-100)),y-3);
    }
    ctx.fillStyle=style.textColor;if(style.showLabels)ctx.fillText(`Σ ${profile.total.toLocaleString(undefined,{maximumFractionDigits:0})} · VA 70%`,Math.max(3,left+4),bottom+style.fontSize+3);
    ctx.restore();
  }
  let rafId=null;
  function scheduleDraw(){if(rafId!==null)return;rafId=requestAnimationFrame(()=>{rafId=null;draw();});}
  toolbar.addEventListener('click',scheduleDraw);
  toolbar.addEventListener('input',scheduleDraw);
  toolbar.addEventListener('change',scheduleDraw);
  function draw() {
    if(!canvas || !attached || attached!==chart)return;
    const host=document.getElementById('tvchart');
    const width=host.clientWidth,height=host.clientHeight,dpr=window.devicePixelRatio||1;
    if(canvas.width!==Math.round(width*dpr)||canvas.height!==Math.round(height*dpr)){canvas.width=Math.round(width*dpr);canvas.height=Math.round(height*dpr);canvas.style.width=width+'px';canvas.style.height=height+'px';}
    ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,width,height);
    ctx.save();ctx.beginPath();ctx.rect(0,0,attached.timeScale().width(),Math.max(0,height-28));ctx.clip();
    ctx.font='12px sans-serif';
    for(const item of store.get(key)||[]) {
      if(isRiskReward(item)){drawRiskReward(item);continue;}
      if(item.kind==='tpo'){drawTpo(item);continue;}
      if(item.kind==='frvp'){drawProfile(item);continue;}
      const style=styleFor(item.kind,item);ctx.font=`${style.fontSize}px sans-serif`;
      if(item.kind==='hline') {
        const y=cSeries.priceToCoordinate(item.a.p);if(!Number.isFinite(y))continue;
        ctx.strokeStyle=style.color;ctx.lineWidth=style.lineWidth+(item.id===selected?1:0);
        ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(attached.timeScale().width(),y);ctx.stroke();
        if(style.showLabels){ctx.fillStyle=style.textColor;ctx.fillText([style.label,item.a.p.toPrecision(7)].filter(Boolean).join(' · '),8,y-4);}
        continue;
      }
      const a=position(item.a),b=position(item.b);
      if(a.x==null||b.x==null||a.y==null||b.y==null)continue;
      const left=Math.min(a.x,b.x),right=Math.max(a.x,b.x);
      if(item.kind==='arrowPrice') {
        const tipX=a.x,tipY=a.y;
        const rawPoint=String(marketPoint).toLowerCase(),exp=rawPoint.match(/e-(\d+)/);
        const digits=Number.isFinite(marketPoint)&&marketPoint>0?Math.max(0,Math.min(10,exp?Number(exp[1]):(rawPoint.split('.')[1]?.replace(/0+$/,'').length||0))):5;
        const price=Number(item.a.p).toFixed(digits),text=[style.label,price].filter(Boolean).join('  ');
        ctx.font=`${style.fontSize}px sans-serif`;
        const boxX=tipX+30,boxH=style.fontSize+8,boxW=Math.ceil(ctx.measureText(text).width+10),boxY=tipY-boxH/2;
        ctx.strokeStyle=style.color;ctx.fillStyle=style.color;ctx.lineWidth=style.lineWidth+(item.id===selected?1:0);
        ctx.beginPath();ctx.moveTo(tipX+7,tipY);ctx.lineTo(boxX,tipY);ctx.stroke();
        ctx.beginPath();ctx.moveTo(tipX,tipY);ctx.lineTo(tipX+7,tipY-4);ctx.lineTo(tipX+7,tipY+4);ctx.closePath();ctx.fill();
        ctx.fillStyle='#080b12';ctx.fillRect(boxX,boxY,boxW,boxH);
        ctx.strokeStyle=style.color;ctx.lineWidth=item.id===selected?2:1;ctx.strokeRect(boxX+.5,boxY+.5,boxW-1,boxH-1);
        ctx.fillStyle=style.color;ctx.textBaseline='middle';ctx.textAlign='left';ctx.fillText(text,boxX+5,tipY);ctx.textBaseline='alphabetic';
        if(item.id===selected){ctx.fillStyle=style.color;ctx.beginPath();ctx.arc(tipX,tipY,2.5,0,Math.PI*2);ctx.fill();}
      } else if(item.kind==='rect') {
        const top=Math.min(a.y,b.y),h=Math.abs(a.y-b.y);
        ctx.fillStyle=translucent(style.fillColor,style.opacity);ctx.fillRect(left,top,right-left,h);
        ctx.strokeStyle=style.color;ctx.lineWidth=style.lineWidth+(item.id===selected?1:0);
        ctx.strokeRect(left,top,right-left,h);
        const text=(style.label?style.label+' · ':'')+(Math.abs(item.a.p-item.b.p)/pip).toFixed(1)+' pips | '+Math.abs(item.b.x-item.a.x).toFixed(1)+' bars';
        if(style.showLabels){ctx.fillStyle='#101827';ctx.fillRect(left,top+2,ctx.measureText(text).width+8,style.fontSize+7);ctx.fillStyle=style.textColor;ctx.fillText(text,left+4,top+style.fontSize+4);}
      } else if(item.kind==='trend') {
        ctx.strokeStyle=style.color;ctx.lineWidth=style.lineWidth+(item.id===selected?1:0);
        ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
        if(item.id===selected)for(const point of [a,b]){ctx.fillStyle=ctx.strokeStyle;ctx.beginPath();ctx.arc(point.x,point.y,5,0,Math.PI*2);ctx.fill();}
        if(style.showLabels&&style.label){ctx.fillStyle=style.textColor;ctx.fillText(style.label,(a.x+b.x)/2,(a.y+b.y)/2-5);}
      } else if(item.kind==='text') {
        ctx.save();ctx.font=`${style.fontSize}px sans-serif`;ctx.textBaseline='top';ctx.textAlign='left';
        ctx.fillStyle=style.color;
        const lines=(item.text||'').split('\n'),lineHeight=style.fontSize+6;lines.forEach((line,i)=>ctx.fillText(line,a.x,a.y+i*lineHeight));
        if(item.id===selected){ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=1;ctx.setLineDash([3,3]);ctx.strokeRect(a.x-3,a.y-3,Math.max(0,...lines.map(line=>ctx.measureText(line).width))+6,lines.length*lineHeight+4);}
        ctx.restore();
      } else if(item.kind==='fibo'||item.kind==='fiboStd') {
        const levels=fiboLevels(item);
        const colors=['#f8fafc','#e879f9','#f8fafc'];
        levels.forEach(({ratio,label},i)=>{
          const price=item.b.p+ratio*(item.a.p-item.b.p), y=cSeries.priceToCoordinate(price);
          if(y==null)return;
          ctx.strokeStyle=item.kind==='fibo'&&style.multicolor?colors[i%colors.length]:style.color;ctx.lineWidth=style.lineWidth+(item.id===selected?1:0);ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();
          ctx.fillStyle=style.textColor;if(style.showLabels)ctx.fillText(label+'%  '+price.toPrecision(7),left+4,y-3);
        });
        if(style.showLabels&&style.label){ctx.fillStyle=style.textColor;ctx.fillText(style.label,left+4,Math.min(a.y,b.y)-style.fontSize-4);}
      }
    }
    if(copyPreview) {
      const a=position(copyPreview.a),b=position(copyPreview.b);
      if(a.x!=null&&b.x!=null&&a.y!=null&&b.y!=null) {
        const left=Math.min(a.x,b.x),top=Math.min(a.y,b.y),w=Math.abs(a.x-b.x),h=Math.abs(a.y-b.y);
        const style=styleFor('rect',copyPreview);ctx.fillStyle=translucent(style.fillColor,style.opacity);ctx.fillRect(left,top,w,h);
        ctx.strokeStyle=style.color;ctx.lineWidth=style.lineWidth;ctx.setLineDash([6,4]);ctx.strokeRect(left,top,w,h);ctx.setLineDash([]);
      }
    }
    if(anchor){const a=position(anchor);if(a.x!=null&&a.y!=null){ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(a.x,a.y,4,0,Math.PI*2);ctx.fill();}}
    ctx.restore();
  }
  document.addEventListener('keydown',event=>{if(event.key==='Escape'){setMode('');hideParameters();scheduleDraw();}});
  window.updateDrawingTools = (data,sym,tf) => {
    if(!chart)return;
    if(attached!==chart){
      if(canvas)canvas.remove();attached=chart;attached.subscribeClick(event=>{click(event);scheduleDraw();});
      chart.timeScale().subscribeVisibleLogicalRangeChange(scheduleDraw);
      canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:5';
      const host=document.getElementById('tvchart');host.style.position='relative';host.append(canvas);ctx=canvas.getContext('2d');
      new ResizeObserver(scheduleDraw).observe(host);
      interactionHost=host;
      host.addEventListener('pointerdown',event=>{onPointerDown(event);scheduleDraw();},true);
      host.addEventListener('pointermove',event=>{onPointerMove(event);if(event.buttons||dragging||copyGesture||copyPreview||anchor)scheduleDraw();},true);
      host.addEventListener('pointerup',event=>{finishPointer(event);scheduleDraw();},true);
      host.addEventListener('pointercancel',event=>{finishPointer(event,true);scheduleDraw();},true);
      host.addEventListener('wheel',scheduleDraw,{passive:true});
    }
    const nextKey=sym+':'+(data.drawingKey||tf);
    if(nextKey!==key){key=nextKey;bars=[];savedFirstTime=null;mode='';anchor=null;selected=null;dragging=null;copyGesture=null;copyPreview=null;clipboard=null;hideParameters();pip=Number(data.pip_size)||Number(data.point)||.0001;load();}
    const previous=bars;bars=data.candles||[];
    profileCandles=data.profileCandles||null;
    marketPoint=Number(data.point)>0?Number(data.point):pip/10;
    const timeframe=String(tf).match(/^([MHDW])(\d+)$/);
    sourceSeconds=timeframe?Number(timeframe[2])*({M:60,H:3600,D:86400,W:604800}[timeframe[1]]):60;
    profileVersion++;
    if(!previous.length && savedFirstTime && bars.length && savedFirstTime!==bars[0].time){
      const found=bars.findIndex(b=>b.time===savedFirstTime);
      const step=bars.length>1?bars[1].time-bars[0].time:0;
      const offset=found>=0?found:step>0?(savedFirstTime-bars[0].time)/step:0;
      for(const item of store.get(key)||[]){item.a.x+=offset;item.b.x+=offset;}save();
    }
    // Preserve drawing times when the rolling history drops its first candles.
    if(previous.length&&bars.length&&previous[0].time!==bars[0].time&&previous[0].time<bars[0].time){
      const dropped=previous.findIndex(b=>b.time===bars[0].time);
      if(dropped>0){for(const item of store.get(key)||[]){item.a.x-=dropped;item.b.x-=dropped;}save();}
    }
    scheduleDraw();
  };
  scheduleDraw();
})();


(() => {
  const translations = [
    ['نمادها (اسکرول کنید):', 'Symbols (scroll):'],
    ['انتخاب همه', 'Select all'],
    ['پاک‌کردن انتخاب', 'Clear selection'],
    ['تایم‌فریم‌ها:', 'Timeframes:'],
    ['دانلود مجدد فایل‌های موجود', 'Redownload existing files'],
    ['تکمیل و به‌روزرسانی فایل موجود (حفظ داده‌های قبلی)', 'Complete and update existing files (keep prior data)'],
    ['شروع دانلود از MetaTrader 5', 'Start download from MetaTrader 5'],
    ['بستن', 'Close'],
    ['نماد و تایم‌فریم را انتخاب کنید.', 'Select symbols and timeframes.'],
    ['تاریخچهٔ درخواستی (سال):', 'History range (years):'],
    ['مقدار واقعی به تاریخچهٔ بروکر و محدودیت کندل‌های متاتریدر بستگی دارد.', 'The available range depends on broker history and MetaTrader candle limits.'],
    ['تعداد سال باید عدد صحیح بین ۱ و ۳۰ باشد.', 'Years must be a whole number from 1 to 30.'],
    ['شروع شد…', 'Started…'],
    ['ردیف‌های ذخیره‌شده:', 'Saved rows:'],
    ['خروجی:', 'Output:'],
    ['دانلود دیگری در حال اجراست', 'Another download is already running'],
    ['نمادها و تایم‌فریم‌ها باید به‌صورت لیست ارسال شوند', 'Symbols and timeframes must be sent as lists'],
    ['حداقل یک نماد و تایم‌فریم انتخاب کنید', 'Select at least one symbol and timeframe'],
    ['در صف دانلود', 'Queued for download'],
    ['در حال دانلود', 'Downloading'],
    ['پایان دانلود', 'Download complete'],
    ['خطا در دانلود', 'Download error'],
    ['خطا', 'Error'],
    ['افزودن به چارت', 'Add to chart'],
    ['+ افزودن تایم‌فریم', '+ Add timeframe'],
    ['تایم‌فریم برای افزودن', 'Timeframe to add'],
    ['تغییر تایم‌فریم لایه', 'Change layer timeframe'],
    ['حذف اندیکاتور', 'Remove indicator'],
    ['حذف این TF', 'Remove this TF'],
    ['برچسب‌ها', 'Labels'],
    ['پارامترها', 'Parameters'],
    ['شرط', 'Condition'],
    ['نمایش این لایه', 'Show this layer'],
    ['نمایش باند ', 'Show band '],
    ['حذف باطل‌شده‌ها', 'Hide invalidated'],
    ['حذف پرشده‌ها', 'Hide filled'],
    ['خودکار', 'Automatic'],
    ['روزانه', 'Daily'],
    ['هفتگی', 'Weekly'],
    ['رنگ و ظاهر', 'Color and appearance'],
    ['رنگ باند ', 'Band color '],
    ['رنگ', 'Color'],
    ['رنگ صعود', 'Up color'],
    ['رنگ نزول', 'Down color'],
    ['رنگ پایهٔ طیف', 'Base profile color'],
    ['رنگ داخل', 'Fill color'],
    ['رنگ POC', 'POC color'],
    ['رنگ VA', 'VA color'],
    ['رنگ نوشته', 'Text color'],
    ['رنگ Buy', 'Buy color'],
    ['رنگ Sell', 'Sell color'],
    ['حداکثر ناحیه', 'Maximum zones'],
    ['حداقل شکاف (pip)', 'Minimum gap (pips)'],
    ['جست‌وجوی کندل مخالف', 'Search for opposing candle'],
    ['سقف/کف اخیر', 'Recent high/low'],
    ['قدرت / ATR', 'Strength / ATR'],
    ['شدت رنگ (%)', 'Color opacity (%)'],
    ['ضخامت', 'Thickness'],
    ['ضریب σ', 'Sigma multiplier'],
    ['ضریب باند ', 'Band multiplier '],
    ['نوع خط', 'Line style'],
    ['خط‌چین', 'Dashed'],
    ['نقطه‌چین', 'Dotted'],
    ['خط مرکزی VWAP', 'VWAP center line'],
    ['مرزهای کانال', 'Channel boundaries'],
    ['عبور صعودی از VWAP', 'Bullish VWAP cross'],
    ['عبور نزولی از VWAP', 'Bearish VWAP cross'],
    ['عبور قیمت بسته از ', 'Closed price crossed '],
    ['شکست سقف کانال', 'Channel upper break'],
    ['شکست کف کانال', 'Channel lower break'],
    ['ورود مجدد به ناحیه', 'Re-entry into zone'],
    ['ناحیه جدید', 'New zone'],
    ['هشدار', 'Alert'],
    ['هشدار صوتی / NDS', 'Sound alert / NDS'],
    ['هشدار این تایم‌فریم', 'Alert on this timeframe'],
    ['هشدار این دوره', 'Alert on this period'],
    ['تنظیم شرط و ظاهر', 'Edit condition and appearance'],
    ['پخش صدای نمونه', 'Play sample sound'],
    ['ابتدا یک نماد و تایم‌فریم انتخاب کنید.', 'Select a symbol and timeframe first.'],
    ['اندیکاتور موردنظر را اضافه کنید.', 'Add an indicator to begin.'],
    ['دریافت کندل‌های تایم‌فریم‌های انتخاب‌شده…', 'Loading candles for selected timeframes…'],
    ['داده هنوز آماده نیست', 'Data is not ready yet'],
    ['خطای دریافت', 'Fetch error'],
    ['کندل بسته موجود نیست', 'No closed candles available'],
    ['حجم معتبر برای VWAP موجود نیست', 'No valid volume for VWAP'],
    ['کانال به ', 'Channel needs '],
    [' کندل بسته نیاز دارد', ' closed candles'],
    ['لایه‌ها از کندل‌های بسته محاسبه شدند.', 'Layers computed from closed candles.'],
    ['خطا در ذخیره: ', 'Save error: '],
    ['ذخیره شد: ', 'Saved: '],
    ['خطا: ', 'Error: '],
    ['ابتدا پنجره و برچسب را انتخاب کنید.', 'Select a window and label first.'],
    ['خطا در خواندن گزارش: ', 'Report read error: '],
    ['گزارش باز شد: ', 'Report opened: '],
    ['حجم گزارش بیشتر از ۵ مگابایت است.', 'The report is larger than 5 MB.'],
    ['ساختار گزارش GOA معتبر نیست. فایل goa_research_report.json را انتخاب کن.', 'Invalid GOA report. Select goa_research_report.json.'],
    ['یکی از ردیف‌های گزارش معتبر نیست.', 'A report row is invalid.'],
    ['گزارش باید نتایج هر دو روش GOA و Random را داشته باشد.', 'The report must include results for both GOA and Random.'],
    ['مشاهدهٔ نتیجهٔ Colab در برنامه', 'View Colab results in the app'],
    ['فایل گزارش JSON را انتخاب کن:', 'Choose the JSON report file:'],
    ['فایل گزارش JSON هر نماد، همهٔ آزمون‌های CSV را هم دارد؛ گزارش‌های قبلی نیز قابل استفاده‌اند. نوت‌بوک ipynb برای اجرا در Colab است. گزارش فقط در مرورگر خوانده می‌شود.', 'Each symbol JSON report includes all CSV trials. Earlier reports are also supported. Run the ipynb notebook in Colab. The report is read only in this browser.'],
    ['خلاصهٔ گزارش ', 'Report summary '],
    ['نماد گزارش با نماد فعلی چارت (', 'Report symbol differs from the current chart symbol ('],
    [') متفاوت است.', ') does not match.'],
    ['بهترین GOA', 'Best GOA'],
    ['بهترین Random', 'Best Random'],
    ['میانگین مدل پایه', 'Baseline mean'],
    ['امتیاز پنج بخش زمانی بهترین تنظیم', 'Five time-split scores for the best configuration'],
    ['Macro-F1: امتیاز متوازن سه کلاس؛ این اعداد سود یا درصد برد معاملات نیستند.', 'Macro-F1 balances the three classes; these values are not profit or trade win rate.'],
    ['دو روش در این اجرا برابر شده‌اند.', 'Both methods tied in this run.'],
    [' در این اجرا ', ' in this run '],
    [' واحد درصد بالاتر است.', ' percentage points higher.'],
    ['این مقایسهٔ اکتشافی برای اثبات برتری پایدار کافی نیست.', 'This exploratory comparison does not establish a persistent advantage.'],
    ['بهترین تنظیمات هر روش', 'Best settings for each method'],
    ['آزمون ', 'Trial '],
    ['نمایش همهٔ آزمایش‌ها (', 'Show all trials ('],
    ['آستانه ADR: ', 'ADR threshold: '],
    ['شروع بخش کنارگذاشته‌شده: ', 'Reserved section starts: '],
    ['بخش کنارگذاشته‌شده هنوز آزمون نشده است. این گزارش جزئیات دقت هر کلاس و مدل قابل استفاده در Live را ندارد؛ از آن نمی‌توان فهمید Buy و Sell جداگانه چقدر خوب تشخیص داده شده‌اند.', 'The reserved section has not been tested. This report lacks per-class accuracy and a Live-ready model, so it cannot show how well Buy and Sell are recognized individually.'],
    ['ساخت نوت‌بوک Colab', 'Build Colab notebook'],
    ['باز کردن Colab ↗', 'Open Colab ↗'],
    ['پژوهش GOA و آموزش در Colab', 'GOA research and Colab training'],
    ['نمایش AMT روی نمودار', 'AMT on chart'],
    ['پنهان‌کردن AMT', 'Hide AMT'],
    ['هشدارهای صوتی', 'Audio alarms'],
    ['صدای هشدار', 'Alarm volume'],
    ['آزمایش صدا', 'Test ping'],
    ['به‌روزرسانی دوره‌ای', 'Polling'],
    ['فاصلهٔ به‌روزرسانی (میلی‌ثانیه)', 'Refresh interval (ms)'],
    ['بستن', 'Close'],
    ['نماد چارت:', 'Chart symbol:'],
    ['انتخاب نشده', 'Not selected'],
    ['نماد و تایم‌فریم M15 و مقادیر معتبر را انتخاب کن؛ جمعیت نباید از تعداد آزمون بیشتر باشد.', 'Select a symbol, M15, and valid values. Population cannot exceed the trial count.'],
    ['در حال آماده‌سازی تاریخچه و نوت‌بوک…', 'Preparing history and notebook…'],
    ['نوت‌بوک دانلود شد. Colab را باز کن، فایل را بارگذاری و سلول‌ها را به‌ترتیب اجرا کن.', 'Notebook downloaded. Open Colab, upload the file, and run the cells in order.'],
    ['ابتدا پنجره و برچسب را انتخاب کنید.', 'Select a window and label first.'],
    ['خطای دریافت', 'Fetch error'],
    [' · پایان', ' · end'],
    ['پایان', 'End'],
    ['رابط برنامه', 'Interface language'],
    ['زبان رابط', 'Interface language'],
    ['انگلیسی', 'English'],
    ['فارسی', 'Persian'],
    ['زبان', 'LANGUAGE'],
    ['تنظیمات چارت و XRAY', 'Chart & XRAY Settings'],
    ['پوسته / رنگ‌ها', 'THEME / COLORS'],
    ['پس‌زمینه', 'Background'],
    ['کندل صعودی', 'Up Candle'],
    ['کندل نزولی', 'Down Candle'],
    ['DRAWING · رسم', 'DRAWING'],
    ['FIBO / PROFILES · تحلیل', 'FIBO / PROFILES · ANALYSIS'],
    ['ویرایش', 'Edit'],
    ['تنظیمات', 'Settings'],
    ['نوشته', 'Text'],
    ['عنوان', 'Title'],
    ['سطح ۰٪', 'Level 0%'],
    ['سطح ۲۳٫۶٪', 'Level 23.6%'],
    ['سطح ۵۰٪', 'Level 50%'],
    ['سطح ۱۰۰٪', 'Level 100%'],
    ['سطوح سفارشی (%) · مثل 61.8, 78.6', 'Custom levels (%) · e.g. 61.8, 78.6'],
    ['رنگ هدف', 'Target color'],
    ['رنگ حد ضرر', 'Stop color'],
    ['رنگ ورود', 'Entry color'],
    ['نسبت هدف به ریسک', 'Reward-to-risk ratio'],
    ['قیمت ورود', 'Entry price'],
    ['قیمت SL', 'SL price'],
    ['فاصله SL (pip)', 'SL distance (pips)'],
    ['قیمت TP', 'TP price'],
    ['فاصله TP (pip)', 'TP distance (pips)'],
    ['برای Long باید SL پایین‌تر و TP بالاتر از ورود باشد.', 'For Long, SL must be below and TP above entry.'],
    ['برای Short باید SL بالاتر و TP پایین‌تر از ورود باشد.', 'For Short, SL must be above and TP below entry.'],
    ['SL پیش‌فرض (pip)', 'Default SL (pips)'],
    ['TP پیش‌فرض (pip)', 'Default TP (pips)'],
    ['ردیف‌ها', 'Rows'],
    ['دوره (دقیقه)', 'Period (minutes)'],
    ['ردیف (پیپ؛ 0 خودکار)', 'Row size (pips; 0 = auto)'],
    ['حروف دوره‌ها', 'Period letters'],
    ['جهت پروفایل', 'Profile direction'],
    ['چپ به راست →', 'Left to right →'],
    ['راست به چپ ←', 'Right to left ←'],
    ['عرض (%)', 'Width (%)'],
    ['رنگ نوشته', 'Text color'],
    ['نمایش نوشته', 'Show text'],
    ['اندازه نوشته', 'Text size'],
    ['رنگ‌های جداگانه سطوح', 'Separate level colors'],
    ['مرورگر از عکس‌گرفتن از صفحه پشتیبانی نمی‌کند.', 'This browser does not support screen capture.'],
    ['در پنجرهٔ مرورگر، همین زبانهٔ برنامه را انتخاب کنید.', 'Select this app tab in the browser dialog.'],
    ['لطفاً زبانهٔ همین برنامه را انتخاب کنید.', 'Please select this app tab.'],
    ['ناحیهٔ چارت قابل مشاهده نیست.', 'The chart area is not visible.'],
    ['تصویر نمای چارت ذخیره شد.', 'Chart screenshot saved.'],
    ['انتخاب صفحه لغو شد.', 'Screen selection cancelled.'],
    ['خطا در ذخیرهٔ صفحه: ', 'Screenshot save error: '],
    ['مقدار معتبر برای', 'Valid value for'],
    ['لحظه‌ای', 'Instant'],
    ['سشن معاملاتی', 'Trading session'],
    ['مرحلهٔ بعدی:', 'Next:'],
    ['رابط', 'Interface'],
    ['پوسته / رنگ‌ها', 'Theme / colors'],
    ['ذخیره و اعمال', 'Save & Apply'],
    ['لغو', 'Cancel'],
    ['پس‌زمینه', 'Background'],
    ['کندل صعودی', 'Up candle'],
    ['کندل نزولی', 'Down candle'],
    ['دانلود تاریخچه', 'History download'],
    ['ابزارها', 'Tools'],
    ['نوع پروفایل', 'Profile type'],
    ['محاسبه خودکار', 'Auto calculate'],
    ['نیاز به کندل بسته', 'Closed candles required'],
    ['هشدار صوتی', 'Sound alert'],
    ['نماد چارت: ', 'Chart symbol: '],
    ['تایم‌فریم: ', 'Timeframe: '],
    ['نماد', 'Symbol'],
    ['تایم‌فریم', 'Timeframe'],
    ['گزارش', 'Report'],
    ['فایل', 'File'],
    ['انتخاب', 'Select'],
    ['بارگذاری', 'Upload'],
    ['کندل', 'Candle'],
    ['ردیف', 'Row'],
    ['کلاس', 'Class'],
    ['آستانه', 'Threshold'],
    ['بخش', 'Section'],
    ['آزمون', 'Trial'],
    ['پروفایل', 'Profile'],
    ['حجم', 'Volume'],
    ['محدوده', 'Range'],
    ['صفحه', 'Page'],
    ['افزودن', 'Add'],
    ['نمایش', 'Show'],
    ['صعودی', 'Bullish'],
    ['نزولی', 'Bearish'],
    ['سود', 'Profit'],
    ['قیمت', 'Price'],
    ['هشدار', 'Alert'],
    ['روزانه', 'Daily'],
    ['هفتگی', 'Weekly'],
    ['پیوسته', 'Continuous'],
    ['خلاصه', 'Summary'],
    ['بهترین', 'Best'],
    ['میانگین', 'Mean'],
    ['مقایسه', 'Comparison'],
    ['در حال', 'In progress'],
    ['تغییر', 'Change'],
    ['تنظیم', 'Configure'],
    ['ظاهر', 'Appearance'],
    ['شرط', 'Condition'],
    ['رنگ', 'Color'],
    ['باند', 'Band'],
    ['ضریب', 'Multiplier'],
    ['شکست', 'Break'],
    ['ناحیه', 'Zone'],
    ['شروع', 'Start'],
    ['دریافت', 'Fetch'],
    ['ذخیره', 'Save'],
    ['داده', 'Data'],
    ['پیش‌فرض', 'Default'],
    ['صف', 'Queue'],
    ['خروجی', 'Output'],
    ['پشتیبانی', 'Support'],
    ['موجود', 'Available'],
    ['چارت', 'Chart'],
    ['دوره', 'Period'],
    ['خط مرکزی', 'Center line'],
    ['موفق', 'successful'],
    ['نامعتبر', 'Invalid'],
    ['انتخاب نشده', 'Not selected'],
    ['پژوهش GOA و آموزش در Colab', 'GOA research and Colab training'],
    ['بستن', 'Close'],
    ['نماد چارت:', 'Chart symbol:'],
    ['تایم‌فریم:', 'Timeframe:'],
    ['برای این آزمایش تاریخچهٔ M15 همان نماد لازم است.', 'This experiment requires M15 history for the selected symbol.'],
    ['نماد و تایم‌فریم M15 و مقادیر معتبر را انتخاب کن؛ جمعیت نباید از تعداد آزمون بیشتر باشد.', 'Select a symbol, M15, and valid values. Population cannot exceed the trial count.'],
    ['در حال آماده‌سازی تاریخچه و نوت‌بوک…', 'Preparing history and notebook…'],
    ['نوت‌بوک دانلود شد. Colab را باز کن، فایل را بارگذاری و سلول‌ها را به‌ترتیب اجرا کن.', 'Notebook downloaded. Open Colab, upload the file, and run the cells in order.'],
    ['خطا:', 'Error:'],
    ['۱. داده و برچسب', '1. Data and labels'],
    ['کندل‌ها + ADR', 'Candles + ADR'],
    ['جهت ۲۰ کندل بعد', 'Direction over the next 20 candles'],
    ['۲. جست‌وجوی GOA', '2. GOA search'],
    ['پنجره‌ها، کرنل و فیلترها', 'Windows, kernel, and filters'],
    ['۳. آموزش مدل', '3. Model training'],
    ['Adam وزن‌ها را یاد می‌گیرد', 'Adam learns the weights'],
    ['۴. ارزیابی زمانی', '4. Time-based evaluation'],
    ['۵ بخش زمانی', '5 time splits'],
    ['و مدل پایه', 'and the baseline'],
    ['۵. مقایسه منصفانه', '5. Fair comparison'],
    ['GOA و جست‌وجوی تصادفی با تعداد آزمون برابر', 'GOA and random search with the same trial budget'],
    ['نتایج اعتبارسنجی به جست‌وجو بازمی‌گردند.', 'Validation results feed back into the search.'],
    ['۱۵٪ پایانی تاریخچه کنار گذاشته می‌شود و این آزمایش آن را ارزیابی نمی‌کند.', 'The final 15% of history is held out and is not evaluated in this experiment.'],
    ['آستانه ADR (%)', 'ADR threshold (%)'],
    ['تعداد آزمون هر روش', 'Trials per method'],
    ['جمعیت GOA', 'GOA population'],
    ['Epoch هر مدل', 'Epochs per model'],
    ['پنجره GASF:', 'GASF windows:'],
    ['Cubic:', 'Cubic:'],
    ['Range:', 'Range:'],
    ['کرنل:', 'Kernel:'],
    ['هر آزمون ۵ مدل آموزش می‌دهد؛ اجرای اولیه سبک و اکتشافی است.', 'Each trial trains 5 models; the initial run is lightweight and exploratory.'],
    ['ساخت نوت‌بوک Colab', 'Build Colab notebook'],
    ['باز کردن Colab ↗', 'Open Colab ↗'],
    ['مشاهدهٔ نتیجهٔ Colab در برنامه', 'View Colab results in the app'],
    ['فایل گزارش JSON را انتخاب کن:', 'Choose a JSON report file:'],
    ['فایل گزارش JSON هر نماد، همهٔ آزمون‌های CSV را هم دارد؛ گزارش‌های قبلی نیز قابل استفاده‌اند.', 'Each symbol JSON report also includes all CSV trials; earlier reports remain supported.'],
    ['نوت‌بوک ipynb برای اجرا در Colab است.', 'The ipynb notebook runs in Colab.'],
    ['گزارش فقط در مرورگر خوانده می‌شود.', 'The report is read in this browser only.'],
    ['متخصص‌ها، هدف دامنه و بهینه‌سازی سود و ضرر هنوز در این نوت‌بوک اجرا نمی‌شوند.', 'Ensembles, range-based targets, and profit/loss optimization are not included in this notebook yet.'],
    ['نتیجه سود یا مدل لایو نیست.', 'Results are not profit claims or a live model.'],
    ['تاریخچه داخل نوت‌بوک قرار می‌گیرد؛ با بارگذاری آن در Colab داده به Google ارسال می‌شود.', 'History is embedded in the notebook; uploading it to Colab sends that data to Google.'],
    ['ساختار گزارش GOA معتبر نیست.', 'The GOA report structure is invalid.'],
    ['فایل goa_research_report.json را انتخاب کن.', 'Select goa_research_report.json.'],
    ['یکی از ردیف‌های گزارش معتبر نیست.', 'A report row is invalid.'],
    ['گزارش باید نتایج هر دو روش GOA و Random را داشته باشد.', 'The report must include results for both GOA and Random.'],
    ['گزارش باز شد:', 'Report opened:'],
    ['خطا در خواندن گزارش:', 'Error reading report:'],
    ['خلاصهٔ گزارش ', 'Report summary '],
    ['بهترین GOA', 'Best GOA'],
    ['بهترین Random', 'Best Random'],
    ['میانگین مدل پایه', 'Baseline mean'],
    ['نماد گزارش با نماد فعلی چارت (', 'Report symbol differs from the current chart symbol ('],
    ['متفاوت است.', 'does not match.'],
    ['Macro-F1: امتیاز متوازن سه کلاس؛ این اعداد سود یا درصد برد معاملات نیستند.', 'Macro-F1 balances the three classes; these values are not profit or trade win rate.'],
    ['دو روش در این اجرا برابر شده‌اند.', 'Both methods tied in this run.'],
    [' واحد درصد بالاتر است.', ' percentage points higher.'],
    ['این مقایسهٔ اکتشافی برای اثبات برتری پایدار کافی نیست.', 'This exploratory comparison does not establish a persistent advantage.'],
    ['بهترین تنظیمات هر روش', 'Best settings for each method'],
    ['امتیاز پنج بخش زمانی بهترین تنظیم', 'Five time-split scores for the best configuration'],
    ['بخش کنارگذاشته‌شده هنوز آزمون نشده است.', 'The reserved holdout has not been tested yet.'],
    ['این گزارش جزئیات دقت هر کلاس و مدل قابل استفاده در Live را ندارد؛ از آن نمی‌توان فهمید Buy و Sell جداگانه چقدر خوب تشخیص داده شده‌اند.', 'This report has no per-class accuracy or live-ready model, so it cannot show how well Buy and Sell are recognized individually.']
    ,['شکل نمایه · در حال شکل‌گیری', 'PROFILE SHAPE · DEVELOPING']
    ,['برآوردی بر پایهٔ آخرین نشست ذخیره‌شدهٔ XAUUSD', 'Heuristic based on the latest saved XAUUSD session']
    ,['نمایهٔ TPO', 'TPO PROFILE']
    ,['سفید: ناحیهٔ ارزش · طلایی: نقطهٔ کنترل · خاکستری: بیرون ناحیهٔ ارزش', 'White: value area · gold: POC · grey: outside value']
    ,['ساختار بازار', 'MARKET STRUCTURE']
    ,['شکل نمایه تخمینی است و نوع روز را تأیید نمی‌کند.', 'Shape is an estimate, not a confirmed day type.']
    ,['زمینهٔ آغاز و حراج', 'OPENING / AUCTION CONTEXT']
    ,['در این تصویر داده در دسترس نیست.', 'Not available in this data snapshot.']
    ,['بازشدن / گپ / بیشینه و کمینه', 'OPEN / GAP / EXTREMES']
    ,['ساختار نشست', 'SESSION ANATOMY']
    ,['اطلاعات موجود از نمایهٔ ذخیره‌شدهٔ TPO', 'Available information from the saved TPO profile']
    ,['جزئیات نمایه', 'PROFILE DETAILS']
    ,['اندازهٔ ردیف:', 'Row size:']
    ,['ناحیهٔ ارزش: ۷۰٪ از TPOها', 'Value area: 70% of TPOs']
    ,['گپ / مازاد / لبه', 'GAP / EXCESS / LEDGE']
    ,['هنوز محاسبه نشده است.', 'Not calculated yet.']
    ,['تنظیمات نمایه', 'PROFILE SETTINGS']
    ,['تنظیم نشست و نمایش سطوح ذخیره‌شده روی نمودار.', 'Configure the session and display its saved levels on the chart.']
    ,['شروع نشست به UTC', 'Session start UTC']
    ,['محدودهٔ اولیه', 'Initial balance']
    ,['به‌روزرسانی نمایه', 'Update profile']
    ,['نمایه از تاریخچهٔ ذخیره‌شدهٔ XAUUSD در M15 ساخته می‌شود؛ عمق بازار زنده نیست.', 'The profile comes from saved XAUUSD M15 history; it is not live market depth.']
    ,['یادگیری ویژگی‌ها', 'FEATURE LEARNING']
    ,['آزمایش اختیاری برای مقایسهٔ ویژگی‌های OHLC و AMT است. مدل CNN فعلی را تغییر نمی‌دهد.', 'Optional experiment comparing OHLC and AMT features. It does not change the existing CNN model.']
    ,['شروع یادگیری AMT', 'Start AMT learning']
    ,['آماده است.', 'Ready.']
    ,['رادار و نمایه', 'RADAR & PROFILE']
    ,['کالبدشناسی نشست', 'SESSION ANATOMY']
    ,['تنظیمات و یادگیری', 'SETTINGS & LEARNING']
    ,['نمایهٔ روزانهٔ AMT', 'PROVOL AMT RADAR']
    ,['روزانه · XAUUSD M15', 'DAILY · XAUUSD M15']
    ,['ساختار بازار AMT · دادهٔ ذخیره‌شده', 'AMT market structure · saved data']
    ,['صفحهٔ قبل', 'Previous page']
    ,['صفحهٔ بعد', 'Next page']
    ,['شروع نشست باید بین ساعت ۰ تا ۲۳ به وقت UTC باشد.', 'Session start must be between 0 and 23 UTC.']
    ,['نمایه در دسترس نیست:', 'Profile unavailable:']
    ,['در حال ساخت ویژگی‌های علّی AMT', 'Building causal AMT features']
    ,['یادگیری AMT کامل شد · نتیجه در پایین آمده است', 'AMT learning completed · results are below']
    ,['دقت متوازن OHLC:', 'OHLC macro-F1:']
    ,['دقت متوازن OHLC + AMT:', 'OHLC + AMT macro-F1:']
    ,['گزارش:', 'Report:']
    ,['گروه‌بندی کندل‌های اخیر بر پایهٔ شیب Cubic، بازده، دامنه، بدنهٔ کندل و حجم نسبی Tick.', 'Groups recent candles by Cubic slope, return, range, candle body and relative tick volume.']
    ,['دورهٔ بازنگری', 'Lookback']
    ,['خوشه‌بندی کندل‌ها', 'Cluster candles']
    ,['نماد و تایم‌فریم انتخاب‌شده را انتخاب کنید و سپس خوشه‌بندی را اجرا کنید.', 'Choose a symbol and timeframe, then run clustering.']
    ,['شناسهٔ خوشه‌ها در هر اجرا دوباره محاسبه می‌شود. آن‌ها شباهت را توصیف می‌کنند و سیگنال خرید/فروش نیستند. شیب Cubic فقط با کندل‌های بسته برازش می‌شود.', 'Cluster IDs are recalculated each run. They describe similarity and are not buy/sell signals. Cubic slope is fitted using closed candles only.']
    ,['آخرین کندل:', 'latest candle:']
    ,['کندل قابل استفاده', 'usable candles']
    ,['دنبالهٔ خوشه‌ها در ۸۰ کندل اخیر', 'Recent 80-candle cluster sequence']
    ,['ابتدا نماد و تایم‌فریم چارت را انتخاب کنید.', 'Select a chart symbol and timeframe first.']
    ,['دورهٔ بازنگری باید بین ۱۰۰ تا ۳۰۰۰ کندل باشد.', 'Lookback must be from 100 to 3000 candles.']
    ,['در حال خوشه‌بندی کندل‌های ', 'Clustering ']
    ,[' کندل…', ' candles...']
    ,['خوشه‌بندی کامل شد · ', 'K-means completed · ']
    ,['خوشه · بذر تصادفی ثابت برای تکرارپذیری.', ' clusters · fixed random seed for repeatable results.']
    ,['آمادهٔ خوشه‌بندی ', 'Ready to cluster ']
    ,[' کندل‌های ', ' candles. Press Cluster candles to recalculate.']
    ,['فقط با لبهٔ بالایی رنگی مستطیل ۳۰۰ کندلی یا پنجرهٔ کوچک‌تر جابه‌جا کنید.', 'Drag the colored top edge of the 300-bar rectangle or the smaller window.']
    ,['روش', 'METHOD']
    ,['حداقل امتیاز', 'MIN SCORE']
    ,['پنجره', 'Window']
    ,['پنجرهٔ انتخاب‌شده', 'Selected window image']
    ,['دنبال‌کردن چارت: روشن', 'Follow chart: ON']
    ,['دنبال‌کردن چارت: خاموش', 'Follow chart: OFF']
    ,['برچسب', 'Label']
    ,['انتخاب کنید', 'Select']
    ,['ذخیرهٔ نمونه', 'Save sample']
    ,['ماتریس‌ها از کندل‌های MT5 در پنجرهٔ X-ray ساخته شده‌اند؛ این پیش‌بینی CNN نیست. نمونه با برچسب انتخاب‌شده ذخیره می‌شود.', 'Matrices use the MT5 candles in the X-ray window; this is not a CNN prediction. The sample is saved with your selected label.']
    ,['پنجره‌ای انتخاب نشده است.', 'No window selected.']
    ,['دادهٔ پنجره کامل نیست.', 'Window data is incomplete.']
    ,['حالت دنبال‌کردن چارت:', 'Follow chart:']
    ,['نمادهای کارگزار به Market Watch متاتریدر ۵ افزوده شوند', 'Add a broker symbol to MetaTrader 5 Market Watch']
    ,['اضافه‌کردن نماد', '+ Symbol']
    ,['انتخاب نماد', 'Select symbol']
    ,['انتخاب تایم‌فریم', 'Select timeframe']
    ,['نمای کندل', 'CANDLE']
    ,['سبک رنکو', 'RENKO']
    ,['هیکن آشی', 'HEIKIN ASHI']
    ,['نقطه و شکل', 'POINT & FIGURE']
    ,['هشدار: روشن', 'ALERT: ON']
    ,['هشدار: خاموش', 'ALERT: OFF']
    ,['دانلود تاریخچهٔ MT5', 'DOWNLOAD MT5 HISTORY']
    ,['دانلود همه', 'Download all']
    ,['پاک‌کردن انتخاب', 'Clear selection']
    ,['تایم‌فریم‌ها:', 'Timeframes:']
    ,['دانلود مجدد فایل‌های موجود', 'Re-download existing files']
    ,['شروع دانلود از MetaTrader 5', 'Start download from MetaTrader 5']
    ,['نماد و تایم‌فریم را انتخاب کنید.', 'Select symbols and timeframes.']
    ,['سال درخواستی', 'Requested years']
    ,['مقدار واقعی به تاریخچهٔ بروکر و محدودیت کندل‌های متاتریدر بستگی دارد.', 'The actual range depends on broker history and MetaTrader candle limits.']
    ,['ردیف‌های ذخیره‌شده:', 'Saved rows:']
    ,['خروجی:', 'Output:']
    ,['تعداد سال باید عدد صحیح بین ۱ و ۳۰ باشد.', 'Years must be a whole number from 1 to 30.']
    ,['در حال دریافت', 'Fetching']
    ,['به‌روزرسانی و تکمیل فایل موجود (حفظ داده‌های قبلی)', 'Update and complete existing files (keep previous data)']
    ,['جست‌وجوی گزارش', 'Find report']
    ,['داده هنوز آماده نیست', 'Data is not ready yet']
    ,['کندل بسته موجود نیست', 'No closed candles available']
    ,['حجم معتبر برای VWAP موجود نیست', 'No valid volume for VWAP']
    ,['ذخیرهٔ نمونه انجام نشد:', 'Could not save sample:']
    ,['ذخیره شد:', 'Saved:']
    ,['گزارش بارگذاری شد. بررسی کنید که متعلق به همین مدل باشد.', 'Report loaded. Verify that it belongs to this model.']
    ,['مدل تغییر کرد. دکمهٔ Test CNN یا Live CNN را بزنید.', 'Model changed. Press Test CNN or Live CNN.']
    ,['فایل selected_features_live.npz را ابتدا از Colab وارد کنید.', 'Import selected_features_live.npz from Colab first.']
    ,['مدل برای این نمودار آماده است.', 'Model ready for this chart.']
    ,['پنجرهٔ ۳۲ کندلی · افق ۲۰ کندلی', '32-bar input · 20-bar horizon']
    ,['GASF · پنل قابل جابه‌جایی', 'GASF · drag panel']
    ,['لبهٔ بالایی کادر زرد روی نمودار را بکشید.', 'Drag the top edge of the yellow box on the chart.']
    ,['چند ویژگی', 'Multiple features']
    ,['تک‌ویژگی', 'Single feature']
    ,['سه ویژگی RGB', 'RGB three features']
    ,['خرید', 'Buy']
    ,['فروش', 'Sell']
    ,['خنثی', 'Neutral']
    ,['انتخاب برچسب', 'Choose label']
    ,['حجم خرید، حجم فروش و قدرت به داده‌های MQL5 نیاز دارند.', 'Buy volume, sell volume and power require MQL5 data.']
    ,['افق آینده:', 'Future horizon:']
    ,['کندل یا آجر', 'candles or bricks']
    ,['Cubic: نمایش همین پنجرهٔ GASF', 'Cubic: show this GASF window']
    ,['هزینهٔ رفت‌وبرگشت (واحد قیمت):', 'Round-trip cost (price units):']
    ,['پیش‌نمایش یک برچسب خودکار', 'Preview one auto label']
    ,['نمایش نمونه‌های آموزش', 'Show training examples']
    ,['ابتدا نماد و M15 را انتخاب کنید.', 'Select a symbol and M15 first.']
    ,['در حال بارگذاری نمونه‌های ', 'Loading ']
    ,[' نمونهٔ تاریخی:', 'Historical examples:']
    ,[' کندل ورودی · ۲۰ کندل آینده · برچسب ۰٫۵ ATR و هزینهٔ صفر. خط زرد پایان ورودی را نشان می‌دهد.', ' M15 · 32 input candles · 20 future candles · 0.5 Wilder ATR label, cost 0. Yellow line marks the end of the input.']
    ,['ورودی نمونه', 'input candles']
    ,['تغییر:', 'change:']
    ,['آستانه:', 'threshold:']
    ,['پیش‌نمایش یک نمونه از برچسب خودکار', 'Preview one auto-labeled sample']
    ,['ساختاری برای نمونهٔ خودکار پیدا نشد.', 'No auto-label example was found.']
    ,['نمونهٔ تاریخی ذخیره شد:', 'Historical sample saved:']
    ,['مدل و GASF CNN', 'CNN model and GASF']
    ,['آموزش / Colab', 'Learning / Colab']
    ,['خلاصهٔ تاریخچه هنگام بازشدن بارگذاری می‌شود.', 'History summary will load when opened.']
    ,['پیکربندی AMT و پیش‌نمایش', 'AMT configuration + preview']
    ,['شروع نشست به UTC', 'Session start UTC']
    ,['پیش‌نمایش نمایهٔ AMT', 'Preview AMT profile']
    ,['تنظیمات نشست را انتخاب و پیش از آماده‌سازی مدل، آخرین نمایهٔ نماد را پیش‌نمایش کنید.', 'Choose session settings and preview the latest selected-symbol profile before preparing the model.']
    ,['ورودی‌های مدل پژوهشی را انتخاب کنید. این انتخاب مستقل از نمایش GASF است.', 'Choose the inputs for the new research model. This selection is independent of the GASF display.']
    ,['کندل‌های ۱۵دقیقه‌ای · ورودی ۳۲ کندلی · قیمت بسته‌شدن پس از ۲۰ کندل · آستانه برچسب بر پایهٔ ADR روزهای UTC گذشته به‌علاوهٔ هزینهٔ رفت‌وبرگشت فرضی است.', 'M15 · 32-bar input · 20-bar future close · label threshold uses prior UTC-day ADR plus assumed round-trip cost.']
    ,['حجم خرید، حجم فروش و قدرت برای آموزش پشتیبانی نمی‌شوند.', 'Buy volume, sell volume and power are not supported for training.']
    ,['آماده‌سازی آموزش در Colab', 'Prepare Colab training']
    ,['بهینه‌سازی خودکار پنجره‌های انتخابی Cubic در Colab', 'Auto-find selected Cubic windows in Colab']
    ,['ترکیب کوچکی از پنجره‌ها را می‌آزماید، بر اساس خطای اعتبارسنجی انتخاب می‌کند و مدل برگزیده را آموزش می‌دهد. زمان آموزش بیشتر می‌شود و بهترین جواب تضمین نیست.', 'Tries a small set of window combinations, selects by validation loss, then trains the selected model. More training time; not a guaranteed optimum.']
    ,['شبکهٔ ورودی آموزش را باز کن', 'Open Training Network']
    ,['ورودی استاندارد و Cubic هر دو وارد شاخه‌های GASF CNN و مقادیر خام می‌شوند و سپس به خروجی Dense می‌رسند.', 'Standard and cubic inputs both feed the GASF CNN and raw-value branches before the dense output']
    ,['قیمت و ساختار', 'Price and structure']
    ,['۳۲ مقدار نرمال‌شده', '32 normalized values']
    ,['تمام ورودی‌های انتخاب‌شده، از جمله Cubic و ماسک‌ها، وارد هر دو شاخه می‌شوند. خط پیوسته GASF و خط‌چین ۳۲ مقدار است. Cubic از نقاط برازش‌شدهٔ گذشته استفاده می‌کند، نه امتداد آینده. برچسب‌های W نمایشی‌اند؛ مدل فعال تا آموزش و واردکردن مدل عوض نمی‌شود.', 'All selected inputs enter both branches, including Cubic and masks. Solid: GASF; dashed: 32 values. Cubic uses past fitted endpoints, not its future projection. W labels are illustrative; the active model does not change until training and import.']
    ,['مدل زنده', 'Live model']
    ,['CNN اصلی', 'Original CNN']
    ,['CNN واردشده با ویژگی‌های انتخابی', 'Imported selected-features CNN']
    ,['واردکردن مدل Colab', 'Import Colab model']
    ,['واردکردن گزارش Colab', 'Import Colab report']
    ,['راهنمای ویژگی‌های فعال (?)', 'Active feature help (?)']
    ,['دقت آزمون: برای مدل اصلی در دسترس نیست.', 'Test accuracy: not available for the original model.']
    ,['دقت آزمون در این مدل موجود نیست. گزارش Colab را وارد کنید یا مدل تازه‌ای آموزش دهید و خروجی بگیرید.', 'Test accuracy: not available in this model. Import its Colab report, or train and export a new model.']
    ,['گزارش آزمون Colab (ذخیره‌شده در مدل)', 'Colab test (stored in this model)']
    ,['گزارش Colab (انتخاب دستی؛ تطبیق با مدل تأیید نشده؛ امتیاز کلاس‌ها گرد شده)', 'Colab report (manually selected; match to model unverified; class scores rounded)']
    ,['معیارهای پژوهش تاریخی هستند؛ سود زنده یا تضمین نیستند.', 'Historical research metrics, not live profit or a guarantee.']
    ,['ویژگی فعال', 'Active']
    ,['برای این نماد مدلی وارد نشده است.', 'No model imported for this symbol.']
    ,['توضیح ویژگی‌های فعال (?)', 'Active feature help (?)']
    ,['وزن‌های آموزش‌دیده برای هر کانال', 'Trained weights per channel']
    ,['اندازهٔ RMS خلاصه‌ای از بزرگی ضرایب است؛ اهمیت ویژگی، احتمال یا پیش‌بینی نیست.', 'RMS summarizes coefficient magnitude; it is not feature importance, a probability, or a prediction.']
    ,['خلاصهٔ وزن برای مدل ویژگی‌های انتخابی واردشده موجود است.', 'Weight summaries are available for an imported selected-features model.']
    ,['در حال واردکردن مدل…', 'Importing model...']
    ,['مدل برای ', 'Model imported for ']
    ,['مدل برای نمودار ذخیره شد:', 'Model saved for ']
    ,['مدل آمادهٔ این نمودار است.', 'Model ready for this chart.']
    ,['برای شروع دکمهٔ Live CNN را بزنید.', 'Press Live CNN to start.']
    ,['مدل آماده است؛ Live CNN را بزنید.', 'Model ready. Press Live CNN to start.']
    ,['برای نمایش، نماد و M15 را انتخاب کنید.', 'Select a symbol and M15 to display the AMT levels.']
    ,['مخفی‌کردن AMT', 'Hide AMT']
    ,['نمایهٔ TPO نماد', 'TPO profile · symbol']
    ,['محدودهٔ مقدار نگاه‌به‌عقب', 'Lookback']
    ,['گروه', 'Cluster']
    ,['سهم', 'Share']
    ,['شیب Cubic نسبت به ATR', 'Cubic slope / ATR']
    ,['بازده ٪', 'Return %']
    ,['دامنه ٪', 'Range %']
    ,['نسبت بدنه', 'Body ratio']
    ,['حجم نسبی', 'Vol. relative']
    ,['خطای K-means:', 'K-means error:']
    ,['بستن پنجره', 'Close']
    ,['اشکال‌زدایی / XRAY', 'DEBUG / XRAY']
    ,['پنل را بکشید', 'Drag panel']
    ,['لبهٔ رنگی بالای مستطیل ۳۰۰ کندلی یا پنجرهٔ کوچک‌تر را بکشید.', 'Drag the colored top edge of the 300-bar rectangle or the smaller window.']
    ,['حداقل توافق', 'MIN SCORE']
    ,['نمونهٔ تصویری پنجرهٔ انتخاب‌شده', 'Selected window image']
    ,['دنبال‌کردن نمودار: روشن', 'Follow chart: ON']
    ,['این پنجره انتخاب نشده است.', 'No window selected.']
    ,['دادهٔ پنجره کامل نیست.', 'Window data is incomplete.']
    ,['ماتریس‌ها از کندل‌های MT5 در پنجرهٔ X-ray استفاده می‌کنند؛ این پیش‌بینی CNN نیست. نمونه با برچسب انتخابی ذخیره می‌شود.', 'Matrices use the MT5 candles in the X-ray window; this is not a CNN prediction. The sample is saved with your selected label.']
    ,['جست‌وجوی تاریخچهٔ MT5', 'DOWNLOAD MT5 HISTORY']
    ,['نمادها (اسکرول کنید):', 'Symbols (scroll):']
    ,['انتخاب همه', 'Select all']
    ,['پاک‌کردن انتخاب', 'Clear selection']
    ,['تایم‌فریم‌ها:', 'Timeframes:']
    ,['شروع شد…', 'Started…']
    ,['مدت تاریخچه (سال):', 'Requested history (years):']
    ,['مقدار واقعی به تاریخچهٔ کارگزار و محدودیت کندل‌های MetaTrader بستگی دارد.', 'The actual range depends on broker history and MetaTrader candle limits.']
    ,['مقدار گزارش‌شده باید عدد صحیح بین ۱ تا ۳۰ باشد.', 'Years must be a whole number from 1 to 30.']
    ,['برچسب هر خوشه در هر اجرا دوباره محاسبه می‌شود. این گروه‌ها شباهت هستند، نه سیگنال خرید و فروش.', 'Cluster IDs are recalculated each run. They describe similarity and are not buy/sell signals.']
    ,['پروفایل نامنظم / در حال شکل‌گیری', 'Irregular / developing']
    ,['الگوی دو توزیعی', 'Double distribution']
    ,['نامزد الگوی P', 'P-shaped candidate']
    ,['نامزد الگوی b', 'b-shaped candidate']
    ,['نامزد الگوی D', 'D-shaped candidate']
    ,['مقدار موجود نیست', 'Unavailable']
    ,['ناقص یا در دسترس نیست', 'Not complete or unavailable']
    ,['هیچ نمایهٔ ذخیره‌شده‌ای در دسترس نیست.', 'No saved profile available.']
    ,['روش', 'Method']
    ,['تعداد کندل', 'Bars']
    ,['تعداد نمونه', 'Samples']
    ,['تعداد خوشه‌ها', 'Clusters']
    ,['دنبالهٔ ۸۰ خوشهٔ اخیر', 'Recent 80-candle cluster sequence']
    ,['صفحهٔ اشکال‌زدایی XRAY', 'DEBUG / XRAY']
    ,['حداقل توافق', 'MIN SCORE']
    ,['لبهٔ رنگی بالای مستطیل ۳۰۰ کندلی یا پنجرهٔ کوچک‌تر را بکشید.', 'Drag the colored top edge of the 300-bar rectangle or the smaller window.']
    ,['پنجرهٔ تصویری انتخاب‌شده', 'Selected window image']
    ,['فقط با کندل‌های بسته برازش می‌شود.', 'Fitted using closed candles only.']
    ,['نه همهٔ ضرایب، بلکه چند نمونه از آن‌ها نمایش داده شده‌اند.', 'The individual coefficients shown are examples, not the complete set.']
    ,['اطلاعات ذخیره‌شدهٔ مدل در دسترس نیست.', 'Model information is unavailable.']
    ,['خلاصهٔ وزن‌ها برای مدل انتخابی واردشده در دسترس است.', 'Weight summaries are available for an imported selected-features model.']
    ,['این مقدار درصد برد یا سود معامله نیست.', 'This value is not a trade win rate or profit.']
    ,['تطبیق گزارش با مدل تأیید نشده است.', 'The report match to this model is unverified.']
    ,['گزارش را وارد کنید و بررسی کنید به همین مدل تعلق دارد.', 'Import its Colab report and verify that it belongs to this model.']
    ,['نمایش همهٔ آزمون‌ها', 'Show all trials']
    ,['خروجی فقط پژوهشی است.', 'The output is for research only.']
    ,['K-means · رژیم‌های بازار', 'K-means · Market Regimes']
    ,['گروه‌بندی کندل‌های اخیر بر پایهٔ شیب Cubic، بازده، دامنه، بدنهٔ کندل و حجم نسبی Tick.', 'Groups recent candles by Cubic slope, return, range, candle body and relative tick volume.']
    ,['دورهٔ بازنگری', 'Lookback']
    ,['خوشه‌بندی کندل‌ها', 'Cluster candles']
    ,['نماد و تایم‌فریم را انتخاب کنید و سپس خوشه‌بندی را اجرا کنید.', 'Choose a symbol and timeframe, then run clustering.']
    ,['آخرین کندل:', 'latest candle:']
    ,['کندل قابل استفاده', 'usable candles']
    ,['ابتدا نماد و تایم‌فریم چارت را انتخاب کنید.', 'Select a chart symbol and timeframe first.']
    ,['دورهٔ بازنگری باید بین ۱۰۰ تا ۳۰۰۰ کندل باشد.', 'Lookback must be from 100 to 3000 candles.']
    ,['در حال خوشه‌بندی ', 'Clustering ']
    ,['خوشه‌بندی کامل شد · ', 'K-means completed · ']
    ,['خوشه · بذر تصادفی ثابت برای نتایج تکرارپذیر.', 'clusters · fixed random seed for repeatable results.']
    ,['آمادهٔ خوشه‌بندی ', 'Ready to cluster ']
    ,['را برای محاسبهٔ دوبارهٔ خوشه‌ها بزنید.', 'Press Cluster candles to recalculate.']
    ,['کد شناسایی خوشه‌ها در هر اجرا دوباره محاسبه می‌شود. گروه‌ها شباهت را نشان می‌دهند، نه سیگنال خرید و فروش. شیب Cubic با کندل‌های بسته برازش می‌شود.', 'Cluster IDs are recalculated each run. They describe similarity and are not buy/sell signals. Cubic slope is fitted using closed candles only.']
    ,['درگاه دانلود تاریخچهٔ MT5', 'DOWNLOAD MT5 HISTORY']
    ,['نمادها (برای دیدن همه پیمایش کنید):', 'Symbols (scroll):']
    ,['پاک‌کردن همهٔ انتخاب‌ها', 'Clear selection']
    ,['دانلود مجدد و تکمیل فایل‌های موجود (نگه‌داشتن داده‌های قبلی)', 'Update and complete existing files (keep previous data)']
    ,['شروع دریافت از MetaTrader 5', 'Start download from MetaTrader 5']
    ,['سال‌های تاریخچهٔ درخواستی:', 'Requested history (years):']
    ,['تاریخچهٔ واقعی به داده‌های کارگزار و سقف کندل‌های MetaTrader وابسته است.', 'The actual range depends on broker history and MetaTrader candle limits.']
    ,['ردیف‌های ذخیره‌شده:', 'Saved rows:']
    ,['خطای دریافت تاریخچه:', 'History download error:']
    ,['برچسب نمایه · در حال شکل‌گیری', 'PROFILE SHAPE · DEVELOPING']
    ,['برآوردی بر پایهٔ آخرین نشست ذخیره‌شدهٔ XAUUSD', 'Heuristic based on the latest saved XAUUSD session']
    ,['سفید: ناحیهٔ ارزش · طلایی: نقطهٔ کنترل · خاکستری: بیرون ناحیهٔ ارزش', 'White: value area · gold: POC · grey: outside value']
    ,['شکل نمایه تخمینی است و نوع روز را تأیید نمی‌کند.', 'Shape is an estimate, not a confirmed day type.']
    ,['در این تصویر داده در دسترس نیست.', 'Not available in this data snapshot.']
    ,['اطلاعات موجود از نمایهٔ ذخیره‌شدهٔ TPO', 'Available information from the saved TPO profile']
    ,['گپ / مازاد / لبه', 'GAP / EXCESS / LEDGE']
    ,['هنوز محاسبه نشده است.', 'Not calculated yet.']
    ,['نمایه از تاریخچهٔ ذخیره‌شدهٔ XAUUSD در M15 ساخته می‌شود؛ عمق بازار زنده نیست.', 'The profile comes from saved XAUUSD M15 history; it is not live market depth.']
    ,['آزمایش اختیاری برای مقایسهٔ ویژگی‌های OHLC و AMT است و مدل CNN فعلی را تغییر نمی‌دهد.', 'Optional experiment comparing OHLC and AMT features. It does not change the existing CNN model.']
    ,['شروع یادگیری AMT', 'Start AMT learning']
    ,['در حال ایجاد ویژگی‌های AMT از دادهٔ گذشته', 'Building causal AMT features']
    ,['یادگیری AMT با موفقیت تمام شد؛ نتیجه‌ها در پایین آمده‌اند.', 'AMT learning completed · results are below']
    ,['گزارش ذخیره‌شده:', 'Report:']
    ,['اجازه‌دادن به بارگذاری مجدد فایل‌های موجود', 'Re-download existing files']
    ,['خطای گزارش:', 'Report error:']
    ,['کمترین قیمت هر کندل نسبت به بسته‌شدن آخرین کندل و نرمال‌شده با ATR.', 'Lowest price for each candle, relative to the final close and scaled by ATR.']
    ,['قیمت پایانی هر کندل نسبت به بسته‌شدن آخرین کندل و نرمال‌شده با ATR.', 'Closing price for each candle, relative to the final close and scaled by ATR.']
    ,['فاصلهٔ بدنهٔ کندل تا بیشینهٔ آن، نرمال‌شده با ATR.', 'Distance from the candle body to its high, scaled by ATR.']
    ,['فاصلهٔ بدنهٔ کندل تا کمینهٔ آن، نرمال‌شده با ATR.', 'Distance from the candle body to its low, scaled by ATR.']
    ,['قدر مطلق اختلاف قیمت بازشدن و بسته‌شدن، نرمال‌شده با ATR.', 'Absolute difference between open and close, scaled by ATR.']
    ,['تعداد تیک‌های ثبت‌شدهٔ کارگزار برای هر کندل؛ در پنجرهٔ ورودی نرمال می‌شود و حجم معاملات متمرکز نیست.', 'Broker tick count for each candle, normalized within the input window; not centralized trade volume.']
    ,['فاصلهٔ بسته‌شدن تا POC روزانهٔ حجم تیک، نرمال‌شده با ATR؛ ماسک دسترس‌پذیری نیز اضافه می‌شود.', 'Distance from close to the developing daily tick-volume POC, scaled by ATR; an availability mask is added.']
    ,['فاصلهٔ بسته‌شدن تا POC روزانهٔ TPO، نرمال‌شده با ATR؛ ماسک دسترس‌پذیری نیز اضافه می‌شود.', 'Distance from close to the developing daily TPO POC, scaled by ATR; an availability mask is added.']
    ,['فاصلهٔ علامت‌دار تا نزدیک‌ترین ناحیهٔ سفارش فعال و تأییدشده، نرمال‌شده با ATR؛ ماسک دسترس‌پذیری اضافه می‌شود.', 'Signed distance to the nearest confirmed active order block, scaled by ATR; an availability mask is added.']
    ,['شانزده ویژگی علّی AMT: فاصله تا POC، VAH، VAL، پهنا و شکل ناحیهٔ ارزش، هم‌پوشانی با ارزش قبلی، جابه‌جایی POC، محل و گپ بازشدن و Initial Balance. برای هر کانال ماسک دسترس‌پذیری وجود دارد؛ شروع نشست و مدت IB از بالا قابل تنظیم و پیش‌نمایش است.', 'Sixteen causal AMT features: TPO POC/VAH/VAL, value-area width and shape, prior-value overlap, POC migration, opening location/gap and Initial Balance. Each channel has an availability mask. Session start and Initial Balance are configurable above and can be previewed before training.']
    ,['چهار کانال one-hot از کدگذار K-means که فقط روی پیشوند آموزش برازش شده و سپس برای اعتبارسنجی، آزمون و پیش‌بینی زنده استفاده می‌شود.', 'Four one-hot channels from a K-means encoder fitted on the training prefix only, then reused for validation, test and live inference.']
    ,['برازش لغزان Cubic روی ۹ کندل بستهٔ اخیر HLC3؛ نقطهٔ پایانی نسبت به بسته‌شدن آخر و ۳ ATR مقیاس می‌شود.', 'Rolling cubic fit to the last 9 closed HLC3 candles. Each input is the fitted endpoint, scaled relative to the last close by 3 ATR.']
    ,['برازش لغزان Cubic روی ۲۱ کندل بستهٔ اخیر HLC3؛ نقطهٔ پایانی نسبت به بسته‌شدن آخر و ۳ ATR مقیاس می‌شود.', 'Rolling cubic fit to the last 21 closed HLC3 candles. Each input is the fitted endpoint, scaled relative to the last close by 3 ATR.']
    ,['برازش لغزان Cubic روی ۳۰ کندل بستهٔ اخیر HLC3؛ نقطهٔ پایانی نسبت به بسته‌شدن آخر و ۳ ATR مقیاس می‌شود.', 'Rolling cubic fit to the last 30 closed HLC3 candles. Each input is the fitted endpoint, scaled relative to the last close by 3 ATR.']
    ,['نرمال‌سازی', 'Normalization']
    ,['ATR ثابت × ۳', 'Fixed ATR × 3']
    ,['کمینه/بیشینهٔ پنجرهٔ قدیمی', 'Legacy window min/max']
    ,['فاصله تا نزدیک‌ترین سطح Murrey', 'Murrey nearest distance']
    ,['موقعیت مربع Murrey', 'Murrey square position']
    ,['بیرون از مربع Murrey', 'Murrey outside square']
    ,['بالاتر از مربع Murrey', 'Murrey above square']
    ,['پایین‌تر از مربع Murrey', 'Murrey below square']
    ,['حجم خرید', 'Buy volume']
    ,['حجم فروش', 'Sell volume']
    ,['قدرت', 'Power']
    ,['POC حجم در دسترس', 'Volume POC available']
    ,['POC TPO در دسترس', 'TPO POC available']
    ,['ناحیهٔ سفارش در دسترس', 'OB available']
    ,['کمک برای ', 'Help for ']
    ,['پنجرهٔ Cubic به کندل', 'Cubic window in candles']
    ,['برازش لغزان Cubic از HLC3 روی این تعداد کندل بسته (۴ تا ۱۲۸). نقطهٔ پایانی برازش ورودی مدل است و مدل با پنجرهٔ انتخاب‌شده آموزش می‌بیند.', 'Rolling cubic fit of HLC3 over this many closed candles (4–128). The fitted endpoint is an input; the model is trained using the chosen window.']
    ,['هزینهٔ رفت‌وبرگشت باید بین صفر تا ۱۰۰۰ واحد قیمت مظنه باشد.', 'Round-trip cost must be from 0 to 1000 quote-price units.']
    ,['شروع نشست AMT و Initial Balance معتبر را وارد کنید.', 'Set a valid AMT session start and Initial Balance first.']
    ,['آماده‌سازی آزمایش نامزد:', 'Preparing candidate experiment:']
    ,['نوت‌بوک برای ', 'Notebook for ']
    ,['دانلود شد؛ همهٔ سلول‌ها را در Colab اجرا کنید و سپس مدل را وارد کنید.', 'downloaded. Run all cells in Colab, then import the selected-features model.']
    ,['مدل زنده فقط پس از واردکردن فایل مدل تغییر می‌کند.', 'The live model changes only after import.']
    ,['مدل اصلی از نرمال‌سازی مخصوص هر پنجره استفاده می‌کند. Visual Review Compare CNN نیز از همین مدل استفاده می‌کند.', 'Original model uses its original per-window normalization. Visual Review Compare CNN also uses this model.']
    ,['از ورودی‌ها و ماسک‌های دقیق ذخیره‌شده در مدل واردشده استفاده می‌کند.', 'Uses the exact inputs and availability masks saved in the imported model.']
    ,['تغییر تنظیمات آموزش مدل موجود را عوض نمی‌کند.', 'Changing training settings does not change an existing model.']
    ,['این مدل برای نماد دیگری ذخیره شده است؛ برای استفاده به همان نماد بروید.', 'Switch to that symbol to use it.']
    ,['برچسب:', 'Label:']
    ,['خط زرد پایان پنجرهٔ ورودی را نشان می‌دهد.', 'The yellow line marks the end of the input.']
    ,['دقت آزمون برای مدل اصلی در دسترس نیست.', 'Test accuracy: not available for the original model.']
    ,['گزارش آزمون Colab داخل مدل ذخیره شده است.', 'Colab test (stored in this model)']
    ,['گزارش Colab به‌صورت دستی انتخاب شده است؛ تطبیقش با مدل تأیید نشده و امتیاز کلاس‌ها گرد شده‌اند.', 'Colab report (manually selected; match to model unverified; class scores rounded)']
    ,['بازده فرضی:', 'assumed return:']
    ,['عامل سود:', 'profit factor']
    ,['ورود با قیمت بازشدن بعدی و خروج پس از ۲۰ کندل؛ اندازهٔ لات و پرشدن دقیق کارگزار لحاظ نمی‌شود.', 'Next-open entry, close after 20 bars; excludes lot sizing and exact broker fills.']
    ,['دقت:', 'Accuracy']
    ,['تعادل:', 'Balanced accuracy']
    ,['دوره:', 'Period:']
    ,['بر اساس کلاس:', 'By class:']
    ,['پیش‌بینی نشده', 'unavailable']
    ,['پیش‌بینی‌ای وجود ندارد', 'no predictions']
    ,['نمونهٔ واقعی وجود ندارد', 'no actual examples']
    ,['آماده‌سازی گزارش مدل ناموفق بود.', 'Could not prepare the model report.']
    ,['مدل برای این نماد بارگذاری شد.', 'Model ready for this chart.']
    ,['پنجرهٔ تحلیل Cubic', 'Cubic analysis window']
    ,['همهٔ ورودی‌ها از جمله Cubic و ماسک‌ها به دو شاخه وارد می‌شوند.', 'All selected inputs enter both branches, including Cubic and masks.']
    ,['خط یکپارچه: GASF؛ خط‌چین: مقادیر خام.', 'Solid: GASF; dashed: 32 values.']
    ,['Cubic از نقاط برازش‌شدهٔ گذشته استفاده می‌کند و ادامهٔ آینده را وارد مدل نمی‌کند.', 'Cubic uses past fitted endpoints, not its future projection.']
    ,['مدل فعال تا آموزش و واردکردن تغییر نمی‌کند.', 'The active model does not change until training and import.']
    ,['آخرین به‌روزرسانی:', 'Updated:']
    ,['دریافت:', 'Fetch:']
    ,['مدت کندل', 'Period']
    ,['جعبه (پیپ)', 'Box (pips)']
    ,['وارونگی', 'Reversal']
    ,['ضریب ATR', 'ATR multiplier']
    ,['اشکال‌زدایی XRAY', 'XRAY LEG']
    ,['بازبینی دیداری', 'VISUAL REVIEW']
    ,['نمایش زندهٔ Cubic', 'CUBIC LIVE']
    ,['تنظیمات', 'Settings']
    ,['ذخیره و اعمال', 'Save & Apply']
    ,['لغو', 'Cancel']
    ,['پس‌زمینه', 'Background']
    ,['کندل صعودی', 'Up Candle']
    ,['کندل نزولی', 'Down Candle']
    ,['دکمهٔ تنظیمات چارت و XRAY', 'Chart & XRAY Settings']
    ,['عنوان تنظیمات چارت و XRAY', 'Chart & XRAY Settings']
    ,['افزودن اندیکاتور', 'Add indicator']
    ,['نماد کارگزار اضافه نشد:', 'Could not add symbol:']
    ,['خطای نمودار:', 'Chart error:']
    ,['در حال دریافت تاریخچه…', 'Loading history…']
    ,['در حال دریافت کندل‌ها…', 'Loading candles…']
    ,['نماد و تایم‌فریم را انتخاب کنید.', 'Select a symbol and timeframe.']
    ,['درصدهای خروجی احتمال کالیبره‌شده نیستند.', 'These scores are not calibrated probabilities.']
    ,['نتیجه صرفاً برای پژوهش است و سیگنال معامله نیست.', 'This result is for research, not a trade signal.']
    ,['برای هر کلاس جداگانه نتیجه‌ای گزارش نشده است.', 'Per-class scores are not reported.']
    ,['توضیحات ویژگی‌ها', 'Feature descriptions']
    ,['توضیح روش', 'Method explanation']
    ,['راهنمای مدل', 'Model help']
    ,['ارزش بازار', 'MARKET STRUCTURE']
    ,['ناحیهٔ ارزش', 'VALUE AREA']
    ,['محدودهٔ اولیه', 'INITIAL BALANCE']
    ,['نمایهٔ TPO', 'TPO PROFILE']
    ,['جزئیات نمایه', 'PROFILE DETAILS']
    ,['تنظیمات نمایه', 'PROFILE SETTINGS']
    ,['یادگیری ویژگی‌ها', 'FEATURE LEARNING']
    ,['شکل:', 'Shape:']
    ,['چولگی:', 'Skew:']
    ,['ناحیهٔ ارزش:', 'Value area:']
    ,['گام زمانی', 'Fold']
    ,['روش جست‌وجو', 'Method']
    ,['امتیاز متوازن سه‌کلاسه', 'Macro-F1']
    ,['بذر تصادفی ثابت', 'fixed random seed']
    ,['برای تکرارپذیری نتایج', 'for repeatable results']
    ,['دکمهٔ خوشه‌بندی کندل‌ها را برای محاسبهٔ دوباره بزنید.', 'Press Cluster candles to recalculate.']
    ,['نقطهٔ کنترل بازار', 'POC']
    ,['مرز بالای ناحیهٔ ارزش', 'VAH']
    ,['مرز پایین ناحیهٔ ارزش', 'VAL']
    ,['سقف محدودهٔ اولیه', 'IB HIGH']
    ,['کف محدودهٔ اولیه', 'IB LOW']
    ,['تم و رنگ‌ها', 'THEME / COLORS']
    ,['هشدارهای صوتی', 'AUDIO ALARMS']
    ,['به‌روزرسانی دوره‌ای', 'POLLING']
    ,['حجم هشدار', 'Alarm Volume']
    ,['آزمایش صدا', 'TEST PING']
    ,['دورهٔ به‌روزرسانی (میلی‌ثانیه)', 'Refresh Interval (ms)']
    ,['نام نماد کارگزاری را دقیق وارد کنید، پسوند را هم بنویسید:', 'Enter the exact broker symbol, including any suffix:']
    ,['به Market Watch متاتریدر ۵ اضافه شد. نمودار بعد از آماده‌شدن داده باز می‌شود.', 'Added to MetaTrader 5 Market Watch. The chart will open when the data is available.']
    ,['خروجی پژوهش تاریخی است، نه سود زنده یا تضمین.', 'Historical research metrics, not live profit or a guarantee.']
    ,['نمونه‌های تاریخی:', 'Historical examples:']
    ,['پیش‌نمایش یک برچسب خودکار', 'Preview one auto label']
    ,['نمونهٔ خودکار پیدا نشد.', 'No auto-label example was found.']
    ,['برچسب خودکار:', 'Auto label:']
    ,['هزینهٔ فرضی رفت‌وبرگشت', 'Assumed round-trip cost']
    ,['شبکهٔ ورودی آموزش', 'Training input network']
    ,['قیمت و ساختار', 'Price and structure']
    ,['قیمت بازشدن', 'Open']
    ,['بیشینه', 'High']
    ,['کمینه', 'Low']
    ,['نمایش نمایهٔ TPO در زمان نشست روی نمودار اصلی', 'Show the TPO profile at its session time on the main chart']
    ,['اندازهٔ بدنه', 'Body']
    ,['سایهٔ بالا', 'Upper wick']
    ,['سایهٔ پایین', 'Lower wick']
    ,['شیب Cubic / ATR', 'Cubic slope / ATR']
    ,['بازده ٪', 'Return %']
    ,['دامنه ٪', 'Range %']
    ,['نسبت بدنهٔ کندل', 'Body ratio']
    ,['حجم نسبی تیک', 'Vol. relative']
    ,['ویژگی‌های OHLC به‌علاوهٔ ویژگی AMT', 'OHLC + AMT']
    ,['ویژگی‌های پایهٔ OHLC', 'OHLC baseline']
    ,['دادهٔ تاریخچه برای این نماد نیاز است.', 'History for this symbol is required.']
    ,['نوت‌بوک آماده شد.', 'Notebook prepared.']
    ,['ورود به Colab لازم است.', 'Open Colab to run the notebook.']
    ,['این پیش‌بینی احتمال کالیبره‌شده نیست.', 'This prediction is not a calibrated probability.']
    ,['مدل در حال بارگذاری است.', 'Model is loading.']
    ,['برچسب مدل و برچسب مقایسه هماهنگ نیستند.', 'The model label rule does not match the comparison label rule.']
    ,['مدل با خط پایه مقایسه نشده است.', 'The model has not been compared with a baseline.']
    ,['آزمایش کامل نیست.', 'The experiment is incomplete.']
    ,['یادگیری زمان پیشنهادی جلسه', 'LEARN A SESSION RECOMMENDATION']
    ,['شروع بهترین زمان جلسه', 'Find best session time']
    ,['بهترین زمان شروع جلسه بر اساس تاریخچه', 'Compare all 24 UTC session starts on historical XAUUSD M15 data. The result is a research candidate, not a guaranteed profitable time, and it does not replace the CNN model.']
    ,['نامزد تاریخی: ', 'Historical candidate: ']
    ,['ساعت UTC · امتیاز Macro-F1 اعتبارسنجی ', ':00 UTC · validation Macro-F1 ']
    ,['افزایش نسبت به OHLC: ', 'Lift over paired OHLC: ']
    ,['AMT در این بخش اعتبارسنجی بهتر بود.', 'AMT improved this validation slice.']
    ,['AMT در این بخش اعتبارسنجی از OHLC بهتر نبود.', 'AMT did not beat OHLC on this validation slice.']
    ,['AMT روی نمودار از این جلسه استفاده می‌کند.', 'AMT on chart will use this candidate session.']
    ,['نامزد AMT ', 'AMT candidate ']
    ,['نمایهٔ TPO ', 'TPO profile ']
    ,['برای پیشنهاد زمان جلسه، یادگیری AMT را اجرا کنید', 'run AMT learning for a session suggestion']
    ,['یادداشت یادگیری: این نمودار ورودی‌های انتخاب‌شده برای آموزش بعدی را نشان می‌دهد. این ورودی‌ها فقط پس از آموزش در Colab و واردکردن فایل مدل هماهنگ در Live فعال می‌شوند.', 'Learning note: This diagram shows the inputs selected for a future training run. They become active in Live only after training in Colab and importing the matching model file.']
    ,['یادداشت یادگیری Live: مدل اصلی CNN برای نمودارهای پشتیبانی‌شدهٔ XAUUSD M15 قابل اجراست. ویژگی‌های تازهٔ AMT، Cubic یا ورودی‌های انتخابی فقط با انتخاب‌کردن یاد گرفته نمی‌شوند؛ مدل هماهنگ را در Colab آموزش بده و فایل npz آن را وارد کن تا Live از آن‌ها استفاده کند.', 'Live learning note: The Original CNN is available for supported XAUUSD M15 charts. New AMT, Cubic, or other selected inputs are not learned just by selecting them; train the matching model in Colab and import its .npz file before Live can use them.']
  ];
  translations.push(
    ['سبک نمودار', 'Chart style'],
    ['تنظیمات اندیکاتورها', 'Indicator settings'],
    ['اندیکاتورها · تنظیمات نمودار', 'Indicators · chart settings'],
    ['هر لایه تنظیمات و رنگ‌های مستقل دارد. VWAP از دوره‌های روزانه یا هفتگی استفاده می‌کند. تغییرات بلافاصله ذخیره می‌شوند.', 'Each layer has independent settings and colors. VWAP uses daily or weekly periods. Changes are saved immediately.'],
    ['کندل‌ها', 'Candles'],
    ['اندیکاتورها', 'Indicators'],
    ['سطوح و نشست‌ها', 'Levels & Sessions'],
    ['دریافت تاریخچه', 'HISTORY DOWNLOAD'],
    ['رسم', 'DRAWING'],
    ['فیبوناچی / نمایه‌ها · تحلیل', 'FIBO / PROFILES · ANALYSIS'],
    ['انتخاب و جابه‌جایی ترسیم‌ها؛ برای بزرگ‌نمایی از چرخ ماوس استفاده کنید', 'Select and move drawings; use the mouse wheel to zoom'],
    ['مستطیل: دو نقطه روی نمودار انتخاب کنید', 'Rectangle: select two points on the chart'],
    ['کپی مستطیل انتخاب‌شده', 'Copy the selected rectangle'],
    ['خط روند: نقاط شروع و پایان را انتخاب کنید', 'Trendline: choose the start and end points'],
    ['متن: متن را وارد کنید و روی نمودار کلیک کنید', 'Text: enter text and click the chart'],
    ['خط افقی در قیمت انتخاب‌شده', 'Horizontal line at the selected price'],
    ['خط و برچسب قیمت', 'Price line and label'],
    ['ویرایش متن انتخاب‌شده', 'Edit the selected text'],
    ['حذف ترسیم انتخاب‌شده', 'Delete the selected drawing'],
    ['ذخیرهٔ نمودار و ترسیم‌ها به‌صورت تصویر', 'Save the chart and drawings as an image'],
    ['ذخیرهٔ نمای نمودار با پنل‌ها و ابزارهای قابل مشاهده', 'Save the chart view with its visible panels and tools'],
    ['فیبوناچی NDS: سطوح ۰٪، ۸۶.۴٪ و ۱۰۰٪', 'NDS Fibonacci: 0%, 86.4% and 100% levels'],
    ['فیبوناچی استاندارد و سطوح سفارشی', 'Standard Fibonacci and custom levels'],
    ['نمایهٔ حجم محدوده: دو نقطه انتخاب کنید', 'Range volume profile: select two points'],
    ['TPO: زمان در قیمت برای محدودهٔ انتخاب‌شده', 'TPO: time at price for the selected range'],
    ['رسم سناریوی نسبت سود به زیان خرید یا فروش؛ فقط برای نمایش روی نمودار', 'Draw a long or short risk/reward scenario; chart display only'],
    ['برای بازکردن تنظیمات، ابزاری را انتخاب کنید؛ برای ویرایش، یک ترسیم را انتخاب کنید.', 'Select a tool to open its settings; select a drawing to edit it.'],
    ['فیلتر انحنای XRAY', 'XRAY CURVATURE FILTER'],
    ['انحنای k (ε = kσ/N²)', 'Curvature k (ε = kσ/N²)'],
    ['مقدار k باید مثبت باشد؛ این تنظیم برای ریشه‌های Cubic در حالت XRAY LIVE اعمال می‌شود.', 'k must be positive; applies to XRAY LIVE mode cubic roots.'],
    ['راهنمای محاسبه', 'Calculation guide'],
    ['برای ادامه یک تایم‌فریم اضافه کنید.', 'Add a timeframe to continue.'],
    ['این دوره را جداگانه تنظیم کنید', 'Configure this period independently'],
    ['این تایم‌فریم را جداگانه تنظیم کنید', 'Configure this timeframe independently'],
    ['پس از فعال‌سازی، هشدارها از کندل‌های تازه بسته‌شده استفاده می‌کنند و در برنامه صدا پخش می‌شود.', 'After enabling, alerts use newly closed candles and play a sound inside the application.'],
    ['هفته از دوشنبه ساعت ۰۰:۰۰ به وقت UTC شروع می‌شود', 'Week starts Monday 00:00 UTC'],
    ['روز از ساعت ۰۰:۰۰ به وقت UTC شروع می‌شود', 'Day starts 00:00 UTC'],
    ['رگرسیون خطی بر آخرین کندل‌های بسته‌شده محاسبه می‌شود؛ پهنای کانال از انحراف معیار باقیمانده‌ها استفاده می‌کند. برازش با رسیدن کندل‌های جدید تغییر می‌کند.', 'Linear regression over the latest closed candles; channel width uses the standard deviation of residuals. The fit changes as new candles arrive.'],
    ['VWAP روزانه از ساعت ۰۰:۰۰ UTC و VWAP هفتگی از دوشنبه ساعت ۰۰:۰۰ UTC شروع می‌شود. HLC3 با حجم تیک وزن‌دهی می‌شود، نه حجم واقعی بازار. باندها از انحراف معیار وزنی با ضرایب مستقل ۲ و ۳ استفاده می‌کنند.', 'Daily VWAP starts at 00:00 UTC and weekly VWAP at Monday 00:00 UTC. HLC3 is weighted by tick volume, not actual market volume. Bands use the weighted standard deviation with independent multipliers of 2 and 3.'],
    ['شکاف سه‌کندلی: در شکاف صعودی کف کندل سوم بالاتر از سقف کندل اول است؛ در حالت نزولی برعکس است. ناحیه پس از بسته‌شدن کندل سوم ظاهر می‌شود و با پرشدن کامل پایان می‌یابد.', 'A three-candle gap: for a bullish gap, the third candle low is above the first candle high; the bearish case is reversed. The zone appears after the third candle closes and ends when completely filled.'],
    ['آخرین کندل مخالف پیش از بسته‌شدن قیمت فراتر از سقف یا کف اخیر، با بدنه‌ای مطابق آستانهٔ ATR. ناحیه کل دامنهٔ آن کندل را پوشش می‌دهد، پس از تأیید ظاهر می‌شود و با بسته‌شدن فراتر از مرز دور باطل می‌شود.', 'The last opposing candle before price closes beyond recent highs or lows with a body meeting the ATR threshold. The zone covers that candle’s full range and appears at confirmation; a close beyond the far boundary invalidates it.'],
    ['شروع نشست UTC باید عددی بین ۰ تا ۲۳ باشد.', 'Session start must be between 0 and 23 UTC.'],
    ['نمایه در دسترس نیست:', 'Profile unavailable:'],
    ['نمایهٔ ذخیره‌شده‌ای در دسترس نیست.', 'No saved profile available.'],
    ['در انتظار نمایه', 'Waiting for profile'],
    ['کامل نشده یا در دسترس نیست', 'Not complete or unavailable'],
    ['داده‌های نشست', 'SESSION DATA'],
    [' کندل M15 · دوره‌های ۳۰ دقیقه‌ای TPO', ' M15 bars · 30 min TPO brackets'],
    ['صفحهٔ ', 'PG '],
    ['نامزد نمایهٔ D شکل', 'D-shaped candidate'],
    ['نامزد نمایهٔ P شکل', 'P-shaped candidate'],
    ['نامزد نمایهٔ b شکل', 'b-shaped candidate'],
    ['توزیع دوگانه', 'Double distribution'],
    ['نامنظم / در حال شکل‌گیری', 'Irregular / developing'],
    ['آخرین کندل ذخیره‌شده:', 'Last saved bar:'],
    ['ساختار نشست', 'SESSION ANATOMY'],
    ['بازشدن / شکاف / نقاط انتهایی', 'OPEN / GAP / EXTREMES'],
    ['موقعیت بازشدن / زمینهٔ حراج', 'OPENING / AUCTION CONTEXT'],
    ['نشست را تنظیم کنید و سطوح ذخیره‌شدهٔ آن را روی نمودار نمایش دهید.', 'Configure the session and display its saved levels on the chart.'],
    ['نمایه را به‌روزرسانی کنید', 'Update profile'],
    ['شروع نشست UTC', 'Session start UTC'],
    ['اندازهٔ ردیف:', 'Row size:'],
    ['ناحیهٔ ارزش: ۷۰٪ از TPOها', 'Value area: 70% of TPOs'],
    ['رادار و نمایه', 'RADAR & PROFILE'],
    ['تنظیمات و یادگیری', 'SETTINGS & LEARNING'],
    ['ساختار بازار AMT · داده‌های ذخیره‌شده', 'AMT market structure · saved data'],
    ['درباره', 'About'],
    ['درباره CNN Vision Lab', 'About CNN Vision Lab'],
    ['بستن درباره', 'Close About'],
    ['سازنده:', 'Creator:'],
    ['نرم‌افزار پژوهشی برای نمایش بازار و یادگیری ماشین.', 'Research software for market visualization and machine learning.'],
    ['کد پروژه: مجوز MIT. اجزای شخص ثالث مجوزهای خود را دارند.', 'Project code: MIT License. Third-party components retain their own licenses.'],
    ['صفحهٔ قبلی', 'Previous page'],
    ['صفحهٔ بعدی', 'Next page']
  );
  const enToFa = new Map(translations.map(([fa, en]) => [en, fa]));
  const faToEn = new Map(translations);
  const state = { language: localStorage.getItem('cnn_vision_language') === 'fa' ? 'fa' : 'en' };
  function convert(value) {
    const map = state.language === 'en' ? faToEn : enToFa;
    let result = value;
    for (const [from, to] of [...map.entries()].sort((a,b) => b[0].length - a[0].length)) result = result.split(from).join(to);
    if (state.language === 'en') result = result.replace(/[۰-۹]/g, digit => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(digit))).replaceAll('٪', '%');
    else result = result.replace(/[0-9]/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]).replaceAll('%', '٪');
    return result;
  }
  function translateNode(node) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (node.parentElement?.closest('style, script, textarea')) return;
      const next = convert(node.nodeValue);
      if (next !== node.nodeValue) node.nodeValue = next;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches('style, script, textarea')) return;
    for (const attr of ['placeholder','title','aria-label']) {
      if (node.hasAttribute(attr)) {
        const next = convert(node.getAttribute(attr));
        if (next !== node.getAttribute(attr)) node.setAttribute(attr, next);
      }
    }
    for (const child of node.childNodes) translateNode(child);
  }
  function apply(language, persist = true) {
    state.language = language === 'fa' ? 'fa' : 'en';
    if (persist) localStorage.setItem('cnn_vision_language', state.language);
    observer.disconnect();
    translateNode(document.body);
    observer.takeRecords();
    observer.observe(document.documentElement, {subtree:true, childList:true, characterData:true});
    const select = document.getElementById('sLanguage');
    if (select) select.value = state.language;
    document.documentElement.lang = state.language;
    // Language changes translate text only. Keep the app's chart and panel layout stable.
    document.documentElement.dir = 'ltr';
  }
  const observer = new MutationObserver(records => {
    observer.disconnect();
    for (const record of records) {
      if (record.type === 'characterData') translateNode(record.target);
      for (const node of record.addedNodes || []) translateNode(node);
    }
    observer.takeRecords();
    observer.observe(document.documentElement, {subtree:true, childList:true, characterData:true});
  });
  const nativeAlert = window.alert.bind(window);
  const nativeConfirm = window.confirm.bind(window);
  window.alert = message => nativeAlert(convert(String(message)));
  window.confirm = message => nativeConfirm(convert(String(message)));
  window.cnnLanguage = {get: () => state.language, set: apply};
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => apply(state.language, false), {once:true});
  else apply(state.language, false);
})();
