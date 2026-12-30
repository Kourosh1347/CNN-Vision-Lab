// Display-only indicators, computed from the original OHLC candles in each TF.
(() => {
  'use strict';
  const TF=['M1','M3','M5','M10','M12','M15','M30','H1','H4'];
  const seconds=tf=>tf[0]==='H'?Number(tf.slice(1))*3600:Number(tf.slice(1))*60;
  const names={channel:'Regression Channel',vwap:'VWAP',fvg:'FVG',ob:'Order Block'};
  const tips={
    channel:'Linear regression over the latest closed candles; channel width uses the standard deviation of residuals. The fit changes as new candles arrive.',
    vwap:'Daily VWAP starts at 00:00 UTC and weekly VWAP at Monday 00:00 UTC. HLC3 is weighted by tick volume, not actual market volume. Bands use the weighted standard deviation with independent multipliers of 2 and 3.',
    fvg:'A three-candle gap: for a bullish gap, the third candle low is above the first candle high; the bearish case is reversed. The zone appears after the third candle closes and ends when completely filled.',
    ob:'The last opposing candle before price closes beyond recent highs or lows with a body meeting the ATR threshold. The zone covers that candle’s full range and appears at confirmation; a close beyond the far boundary invalidates it.'
  };
  const defaults={timeframes:['auto','auto','auto'],
    channel:{enabled:false,color:'#FF9966',period:100,deviation:2,tfs:[true,true,true]},
    vwap:{enabled:false,color:'#b39ddb',tfs:[true,true,true]},
    fvg:{enabled:false,bull:'#00a693',bear:'#cc3333',lookback:300,maxZones:10,minGapPips:0,hideMitigated:true,tfs:[true,true,true]},
    ob:{enabled:false,bull:'#A3002B',bear:'#A3002B',lookback:300,maxZones:8,swing:5,search:20,displacement:1,hideMitigated:true,tfs:[true,true,true]}
  };
  let saved={};try{saved=JSON.parse(localStorage.getItem('nds-indicators-v1')||'{}')||{};}catch(_){}
  const config={timeframes:Array.isArray(saved.timeframes)&&saved.timeframes.length===3?saved.timeframes.map(t=>TF.includes(t)?t:'auto'):defaults.timeframes.slice()};
  const color=(value,fallback)=>/^#[0-9a-f]{6}$/i.test(value)?value:fallback;
  const clamp=(n,min,max,fallback)=>Number.isFinite(Number(n))?Math.max(min,Math.min(max,Number(n))):fallback;
  for(const kind of Object.keys(names)){
    const original=defaults[kind],candidate=saved[kind]||{};
    config[kind]={...original,...candidate,enabled:candidate.enabled===true,
      tfs:[0,1,2].map(i=>Array.isArray(candidate.tfs)?candidate.tfs[i]!==false:true)};
    for(const key of ['color','bull','bear'])if(original[key])config[kind][key]=color(candidate[key],original[key]);
  }
  config.channel.period=Math.round(clamp(config.channel.period,10,500,100));
  config.channel.deviation=clamp(config.channel.deviation,.1,5,2);
  for(const kind of ['fvg','ob']){
    config[kind].lookback=Math.round(clamp(config[kind].lookback,30,1000,300));
    config[kind].maxZones=Math.round(clamp(config[kind].maxZones,1,30,10));
    config[kind].hideMitigated=config[kind].hideMitigated!==false;
  }
  config.fvg.minGapPips=clamp(config.fvg.minGapPips,0,10000,0);
  config.ob.swing=Math.round(clamp(config.ob.swing,2,50,5));
  config.ob.search=Math.round(clamp(config.ob.search,1,100,20));
  config.ob.displacement=clamp(config.ob.displacement,0,5,1);
  let nextLayerId=Date.now();
  const editing={};let selectedKind='channel',selectedTab='inputs';
  for(const kind of Object.keys(names)){
    const stored=saved[kind]?.frames;
    config[kind].frames=Array.isArray(stored)?stored.slice(0,9).filter(f=>f&&(TF.includes(f.tf)||/^auto[012]$/.test(f.tf))).map(f=>({id:String(f.id||++nextLayerId),tf:f.tf,visible:f.visible!==false,options:f.options&&typeof f.options==='object'?f.options:{}})):
      [0,1,2].map(i=>({id:String(++nextLayerId),tf:config.timeframes[i]==='auto'?'auto'+i:config.timeframes[i],visible:config[kind].tfs[i],options:{}}));
    if(kind==='vwap') {
      const anchored=Array.isArray(stored)?stored.filter(f=>['daily','weekly'].includes(f?.tf)):[];
      config[kind].frames=['daily','weekly'].map((tf,i)=>{
        const previous=anchored.find(f=>f.tf===tf);
        return previous?{...previous,options:{...(previous.options||{})}}:{id:String(++nextLayerId),tf,visible:true,options:{color:i?'#9575cd':'#b39ddb'}};
      });
    }
    if(saved.schemaVersion!==2)for(const frame of config[kind].frames)frame.options.showLabels=false;
    editing[kind]=config[kind].frames[0]?.id;
  }
  config.schemaVersion=2;
  const channelPalette=['#FF9966','#DDFF33','#33FFBB'];
  if(saved.paletteVersion!=='20261030-rr'){
    config.channel.color=channelPalette[0];
    config.channel.frames.forEach((frame,i)=>frame.options.color=channelPalette[i%channelPalette.length]);
    config.ob.bull=config.ob.bear='#A3002B';
    config.ob.frames.forEach(frame=>{frame.options.bull=frame.options.bear='#A3002B';});
    config.paletteVersion='20261030-rr';
    try{localStorage.setItem('nds-indicators-v1',JSON.stringify(config));}catch(_){}
  }else config.paletteVersion=saved.paletteVersion;
  let context=null,datasets=new Map(),layers=[],sequence=0,requestUpdate=null,attachedTo=null;
  const cache=new Map(),errors=new Map();
  let mapping=[];
  function persist(){try{localStorage.setItem('nds-indicators-v1',JSON.stringify(config));}catch(_) {}}
  const active=()=>Object.keys(names).filter(k=>config[k].enabled);
  function resolvedFrames(){
    const index=Math.max(0,TF.indexOf(context?.tf||'M15'));
    const base=Math.min(index,TF.length-3);
    return [TF[base],TF[base+1],TF[base+2]];
  }
  function frameName(frame){if(frame.tf==='daily')return 'روزانه';if(frame.tf==='weekly')return 'هفتگی';return /^auto[012]$/.test(frame.tf)?resolvedFrames()[Number(frame.tf.slice(-1))]:frame.tf;}
  function dataFrame(frame){return ['daily','weekly'].includes(frame.tf)?context?.tf||'M15':frameName(frame);}
  function settingsFor(kind,frame){
    const cfg={...config[kind],lineWidth:1.2,lineStyle:'auto',opacity:12,showLabels:false,alertEnabled:false,alertRule:'new',showLine:true,band1Enabled:true,band2Enabled:true,band1Multiplier:2,band2Multiplier:3,band1Color:'#c4b5fd',band2Color:'#8b5cf6',...frame.options};
    if(kind==='channel'&&!frame.options.color)cfg.color=channelPalette[Math.max(0,config.channel.frames.indexOf(frame))%channelPalette.length];
    for(const key of ['color','bull','bear'])if(defaults[kind][key])cfg[key]=color(cfg[key],defaults[kind][key]);
    const ranges={period:[10,500,100],deviation:[.1,5,2],lookback:[30,1000,300],maxZones:[1,30,10],minGapPips:[0,10000,0],swing:[2,50,5],search:[1,100,20],displacement:[0,5,1],lineWidth:[.5,5,1.2],opacity:[0,60,12]};
    for(const [key,range] of Object.entries(ranges))if(cfg[key]!=null)cfg[key]=clamp(cfg[key],...range);
    for(const key of ['period','lookback','maxZones','swing','search'])if(cfg[key]!=null)cfg[key]=Math.round(cfg[key]);
    if(kind==='vwap'){cfg.band1Multiplier=clamp(cfg.band1Multiplier,.1,10,2);cfg.band2Multiplier=clamp(cfg.band2Multiplier,.1,10,3);cfg.band1Color=color(cfg.band1Color,'#c4b5fd');cfg.band2Color=color(cfg.band2Color,'#8b5cf6');}
    return cfg;
  }
  function frameSpecs(kind){return config[kind].frames.filter(f=>f.visible).map((frame,index)=>({frame,tf:dataFrame(frame),label:frameName(frame),dataKey:kind==='vwap'?'vwap:'+dataFrame(frame):dataFrame(frame),index,cfg:settingsFor(kind,frame)}));}
  const el=(tag,className,text)=>{const n=document.createElement(tag);if(className)n.className=className;if(text!=null)n.textContent=text;return n;};
  const icon=path=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
  const indicatorIcon=icon('M3 17h4v5H3z M10 13h4v9h-4z M17 8h4v14h-4z M3 11l5-5 5 3 7-7');
  const alarmIcon=icon('M17 3l3-2 M4 1l3 2 M12 5a8 8 0 1 0 8 8 M12 8v5l-3 2 M17 9h7 M20.5 5.5v7 M5 21l-2 2 M16 21l2 2');
  const chevron='<span class="tv-chevron" aria-hidden="true">⌄</span>';
  const style=el('style');style.textContent=`
    .tv-analysis-actions{display:flex;align-items:center;flex:0 0 auto;height:29px;direction:ltr;border-left:1px solid #333;border-right:1px solid #333;margin:0 3px}
    .chart-toolbar .indicator-button,.chart-toolbar #btnAlarm{display:inline-flex;align-items:center;gap:7px;height:28px;margin:0;padding:2px 9px;border:0;border-radius:3px;background:transparent;color:#ccc;font:12px 'Segoe UI',sans-serif;cursor:pointer;white-space:nowrap;box-shadow:none}
    .chart-toolbar #btnAlarm{border-left:1px solid #333}.indicator-button svg,#btnAlarm svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1;stroke-linejoin:round;stroke-linecap:round}
    .chart-toolbar .indicator-button:hover,.chart-toolbar #btnAlarm:hover{background:#29231e;color:#ffbd68}
    .chart-toolbar .indicator-button[aria-expanded=true],.chart-toolbar #btnAlarm[aria-expanded=true]{background:#382715;color:#ffb454}
    .indicator-button.has-indicators::after{content:attr(data-count);display:grid;place-items:center;border-radius:7px;min-width:13px;height:13px;background:#8a5119;color:#ffdec0;font-size:9px}.tv-chevron{font-size:13px;color:#a79079}
    .chart-toolbar #btnAlarm[aria-pressed=true]{color:#ffb454}.chart-toolbar #btnAlarm.alert-off{color:#999}
    .indicator-panel,.indicator-alert-panel{position:fixed;z-index:180;box-sizing:border-box;padding:10px;background:#151515;border:1px solid #614321;border-radius:7px;box-shadow:0 8px 30px #000b;color:#ddd;direction:rtl;font:11px 'Segoe UI',sans-serif}
    .indicator-panel{width:min(730px,calc(100vw - 16px))}.indicator-alert-panel{width:min(400px,calc(100vw - 16px))}
    .indicator-panel[hidden],.indicator-alert-panel[hidden],.indicator-panel [hidden]{display:none!important}
    .indicator-head{display:flex;align-items:center;justify-content:space-between;gap:10px;color:#ffb85a;font-size:12px;margin-bottom:7px}
    .indicator-panel button,.indicator-alert-panel button{cursor:pointer;padding:3px 7px;border:1px solid #66503b;border-radius:4px;background:#25201b;color:#ddd;font-size:10px}
    .indicator-panel button[aria-pressed=true]{color:#ffb454;border-color:#ff9800;background:#382514}
    .indicator-workspace{display:grid;grid-template-columns:150px minmax(0,1fr);gap:10px;direction:ltr}
    .indicator-library{display:flex;flex-direction:column;gap:5px;border-right:1px solid #332a22;padding-right:9px}
    .indicator-library-row{display:flex;align-items:center;gap:3px}.indicator-library-row>button:first-child{flex:1;text-align:left;min-height:32px}
    .indicator-library-row>button:last-child{width:25px;height:27px;padding:0}.indicator-editor{direction:rtl;min-width:0}
    .indicator-editor-title{display:flex;align-items:center;justify-content:space-between;margin-bottom:7px;gap:8px}
    .indicator-layer-list{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:7px;direction:ltr}.indicator-layer-list button{display:inline-flex;gap:4px;align-items:center}
    .indicator-add-frame{display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:5px 0;margin-bottom:6px;border-bottom:1px solid #332a22}
    .indicator-tabs{display:flex;gap:5px;border-bottom:1px solid #332a22;padding-bottom:6px;margin-bottom:8px}
    .indicator-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 12px;align-items:start}
    .indicator-panel label,.indicator-alert-panel label{display:flex;gap:5px;align-items:center;justify-content:space-between;line-height:1.5;min-width:0}
    .indicator-panel input,.indicator-panel select,.indicator-alert-panel input{background:#222;color:#ddd;border:1px solid #534332;border-radius:3px;padding:3px;font-size:10px}
    .indicator-panel input[type=color]{width:32px;height:24px;padding:1px}.indicator-panel input[type=number]{width:62px}.indicator-panel input[type=checkbox],.indicator-alert-panel input[type=checkbox]{accent-color:#ff9800}
    .indicator-help-text{margin-top:8px;padding:6px;background:#211c17;color:#bca58a;line-height:1.6;font-size:10px}
    .indicator-note,.indicator-status{font-size:10px;color:#998b7c;line-height:1.5;margin-top:7px}.indicator-status{color:#ffc278;min-height:15px;overflow-wrap:anywhere}
    .indicator-legend{position:absolute;left:7px;bottom:25px;max-width:calc(100% - 75px);z-index:12;display:flex;flex-direction:column;gap:3px;pointer-events:none}
    .indicator-legend-row{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:2px 6px;background:#111d;border:1px solid #473526;border-radius:4px;color:#ddd;font:10px 'Segoe UI',sans-serif;pointer-events:auto}
    .indicator-legend button{padding:1px 4px;background:none;border:0;color:#ffb454;cursor:pointer}.indicator-legend .indicator-frame-chip{border:1px solid #4d3b29;border-radius:3px;color:#ddd;font:9px 'Segoe UI',sans-serif}
    .indicator-swatch{width:10px;height:3px;display:inline-block;margin-right:3px}
    .indicator-alert-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:9px 0}.indicator-alert-item{padding:5px;border:1px solid #453625;border-radius:4px}.indicator-alert-item button{margin-top:4px;font-size:9px}
    .indicator-alert-history{border-top:1px solid #3d3023;padding-top:6px;color:#bca58a;line-height:1.7;font-size:10px;white-space:normal}
    .indicator-toast{position:absolute;right:10px;bottom:25px;z-index:55;max-width:350px;padding:9px;background:#251a0f;border:1px solid #d48c34;color:#ffce91;border-radius:5px;font:11px 'Segoe UI',sans-serif;direction:rtl;pointer-events:none}.indicator-toast[hidden]{display:none}
    @media(max-width:650px){.indicator-workspace{grid-template-columns:115px minmax(0,1fr);gap:7px}.indicator-fields{gap:6px}.indicator-panel{padding:7px}.indicator-library-row>button:first-child{font-size:9px}.indicator-help-text{font-size:9px}}
  `;document.head.append(style);
  const trigger=el('button','indicator-button');trigger.innerHTML=indicatorIcon+'<span>Indicators</span>'+chevron;
  trigger.type='button';trigger.id='btnIndicators';trigger.title='Add indicators and configure timeframes and colors independently';trigger.setAttribute('aria-expanded','false');
  const toolbar=document.querySelector('.chart-toolbar'),actionGroup=el('div','tv-analysis-actions');
  const alarmButton=document.getElementById('btnAlarm');toolbar.insertBefore(actionGroup,toolbar.querySelector('.toolbar-spacer'));actionGroup.append(trigger,alarmButton);
  const marketButton=el('button','indicator-button','Levels & Sessions');marketButton.type='button';marketButton.title='Nearest historical POC, order block and market sessions';actionGroup.append(marketButton);
  const marketPanel=el('section','indicator-panel');marketPanel.hidden=true;marketPanel.style.cssText='width:min(460px,calc(100vw - 16px));direction:ltr;font-size:12px';
  marketPanel.innerHTML=`<div class="indicator-head"><strong>Levels & Sessions</strong><button data-close aria-label="Close levels settings">×</button></div>
    <div style="display:flex;gap:12px;flex-wrap:wrap"><label><input type="checkbox" data-market-poc> Nearest POC</label><label><input type="checkbox" data-market-ob> Nearest active OB</label><label><input type="checkbox" data-market-session> Show sessions</label></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:9px"><span>Daily profiles (UTC)</span><button type="button" data-market-volume aria-pressed="false">Volume</button><button type="button" data-market-tpo aria-pressed="false">TPO</button><label>Days <select data-profile-days aria-label="Daily profile days"><option value="1">Last 1 day</option><option value="3" selected>Last 3 days</option><option value="5">Last 5 days</option><option value="10">Last 10 days</option><option value="20">Last 20 days</option></select></label></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:9px"><label>Session <select data-market-kind aria-label="Market session"><option value="daily">UTC day</option><option value="tokyo">Tokyo 09:00–15:00</option><option value="london">London 08:00–16:30</option><option value="newyork">New York 08:00–17:00</option><option value="rth">RTH reference (New York)</option></select></label><label>Previous <select data-market-days aria-label="Previous sessions"><option value="1">1</option><option value="5" selected>5</option><option value="10">10</option><option value="20">20</option></select></label></div>
    <div data-rth-options hidden style="display:flex;gap:8px;align-items:center;margin-top:8px"><label>RTH start <input data-rth-start aria-label="RTH start" type="time" value="08:20"></label><label>End <input data-rth-end aria-label="RTH end" type="time" value="13:30"></label><span>America/New_York</span></div>
    <div data-market-info style="margin-top:9px;line-height:1.6;color:#d7e1ef" role="status">Select an overlay to calculate levels from closed candles.</div>
    <div class="indicator-note">Profiles use available closed candles grouped by UTC day; today's profile is developing. Volume is a tick-volume estimate; TPO uses candle ranges and time brackets. Daily profiles are snapshots, not historical signals. Session times are configurable conventions, not broker hours. Incomplete boundary candles are excluded; holidays and gaps are not automatically verified.</div>`;
  document.body.append(marketPanel);
  const marketEl=name=>marketPanel.querySelector('[data-'+name+']');
  let marketSnapshot=null,marketKey='';
  marketButton.onclick=()=>{marketPanel.hidden=!marketPanel.hidden;if(!marketPanel.hidden)placePopup(marketPanel,marketButton);};
  marketEl('close').onclick=()=>{marketPanel.hidden=true;};
  const profileOn=name=>marketEl(name).getAttribute('aria-pressed')==='true';
  function refreshMarket(){marketKey='';marketEl('rth-options').hidden=marketEl('market-kind').value!=='rth';if(context)recalculateMarket(context.data,context.tf);requestUpdate?.();}
  for(const name of ['market-poc','market-ob','market-session','market-kind','market-days','rth-start','rth-end','profile-days'])marketEl(name).onchange=refreshMarket;
  for(const name of ['market-volume','market-tpo'])marketEl(name).onclick=()=>{marketEl(name).setAttribute('aria-pressed',String(!profileOn(name)));refreshMarket();};
  const panel=el('section','indicator-panel');panel.hidden=true;panel.id='indicatorPanel';panel.setAttribute('aria-label','Indicator settings');trigger.setAttribute('aria-controls',panel.id);
  const heading=el('div','indicator-head');heading.append(el('strong','','Indicators · chart settings'));
  const close=el('button','','×');close.title='Close settings';close.onclick=()=>setOpen(false);heading.append(close);panel.append(heading);
  const workspace=el('div','indicator-workspace'),library=el('nav','indicator-library'),editor=el('div','indicator-editor');workspace.append(library,editor);panel.append(workspace);
  const buttons=new Map(),selectors=new Map();
  for(const kind of Object.keys(names)){
    const row=el('div','indicator-library-row'),select=el('button','',names[kind]);select.title=tips[kind];
    select.onclick=()=>openEditor(kind);selectors.set(kind,select);
    const add=el('button');add.onclick=()=>setEnabled(kind,!config[kind].enabled);buttons.set(kind,add);row.append(select,add);library.append(row);
  }
  panel.append(el('div','indicator-note','Each layer has independent settings and colors. VWAP uses daily or weekly periods. Changes are saved immediately.'));
  const status=el('div','indicator-status');status.setAttribute('role','status');panel.append(status);document.body.append(panel);
  const legend=el('div','indicator-legend');document.querySelector('.chart-wrap').append(legend);
  function activeFrame(kind=selectedKind){return config[kind].frames.find(f=>f.id===editing[kind])||config[kind].frames[0];}
  function openEditor(kind,id){selectedKind=kind;if(id)editing[kind]=id;renderEditor();setOpen(true);syncUI();}
  function editField(parent,frame,key,labelText,type='number',attrs={}){
    const cfg=settingsFor(selectedKind,frame),label=el('label','',labelText),input=el('input');input.type=type;Object.assign(input,attrs);
    if(type==='checkbox')input.checked=Boolean(cfg[key]);else input.value=cfg[key];
    input.setAttribute('aria-label',`${names[selectedKind]} ${frameName(frame)} ${labelText}`);
    input.onchange=()=>{
      if(!input.checkValidity()){input.reportValidity();return;}
      frame.options[key]=type==='checkbox'?input.checked:type==='number'?Number(input.value):input.value;
      if(key==='alertEnabled')primeAlert(selectedKind,frame);
      persist();recalculate();syncAlerts();
    };label.append(input);parent.append(label);
  }
  function editSelect(parent,frame,key,labelText,values){
    const label=el('label','',labelText),select=el('select');select.setAttribute('aria-label',labelText);
    for(const [value,text] of values){const op=el('option','',text);op.value=value;select.append(op);}
    select.value=settingsFor(selectedKind,frame)[key];select.onchange=()=>{frame.options[key]=select.value;if(key==='alertRule')primeAlert(selectedKind,frame);persist();recalculate();syncAlerts();};label.append(select);parent.append(label);
  }
  function renderEditor(){
    editor.replaceChildren();const kind=selectedKind,frame=activeFrame(kind),list=config[kind].frames;
    const title=el('div','indicator-editor-title');title.append(el('strong','',names[kind]));
    const toggle=el('button','',config[kind].enabled?'حذف اندیکاتور':'افزودن به چارت');toggle.setAttribute('aria-pressed',String(config[kind].enabled));toggle.onclick=()=>setEnabled(kind,!config[kind].enabled);title.append(toggle);editor.append(title);
    const layerList=el('div','indicator-layer-list');
    for(const item of list){
      const chip=el('button','',frameName(item)+(item.visible?'':' · OFF'));chip.setAttribute('aria-pressed',String(frame?.id===item.id));chip.title=kind==='vwap'?'Configure this period independently':'Configure this timeframe independently';chip.onclick=()=>{editing[kind]=item.id;renderEditor();placePanel();};layerList.append(chip);
    }editor.append(layerList);
    if(kind!=='vwap'){
    const addRow=el('div','indicator-add-frame'),choose=el('select');choose.setAttribute('aria-label','تایم‌فریم برای افزودن');
    TF.forEach(tf=>{if(list.some(f=>frameName(f)===tf))return;const op=el('option','',tf);op.value=tf;choose.append(op);});
    const add=el('button','','+ افزودن تایم‌فریم');add.disabled=!choose.options.length||list.length>=9;
    add.onclick=()=>{if(!choose.value)return;const added={id:String(++nextLayerId),tf:choose.value,visible:true,options:{}};list.push(added);editing[kind]=added.id;config[kind].enabled=true;persist();renderEditor();refreshCurrent();};addRow.append(choose,add);editor.append(addRow);
    }
    if(!frame){editor.append(el('p','indicator-help-text','Add a timeframe to continue.'));return;}
    const controls=el('div','indicator-add-frame'),visible=el('label','','نمایش این لایه'),checkbox=el('input');checkbox.type='checkbox';checkbox.checked=frame.visible;checkbox.onchange=()=>{frame.visible=checkbox.checked;persist();refreshCurrent();};visible.append(checkbox);
    if(kind!=='vwap'){
    const tfSelect=el('select');tfSelect.setAttribute('aria-label','تغییر تایم‌فریم لایه');
    for(const value of ['auto0','auto1','auto2',...TF]){const op=el('option','',value.startsWith('auto')?`خودکار ${Number(value.slice(-1))+1}`:value);op.value=value;tfSelect.append(op);}tfSelect.value=frame.tf;
    tfSelect.onchange=()=>{if(list.some(f=>f.id!==frame.id&&f.tf===tfSelect.value)){tfSelect.value=frame.tf;return;}frame.tf=tfSelect.value;persist();renderEditor();refreshCurrent();};
    const remove=el('button','','حذف این TF');remove.onclick=()=>{config[kind].frames=list.filter(f=>f.id!==frame.id);editing[kind]=config[kind].frames[0]?.id;persist();renderEditor();refreshCurrent();};controls.append(visible,tfSelect,remove);
    }else controls.append(visible);
    editor.append(controls);
    const tabs=el('div','indicator-tabs');for(const [id,label] of [['inputs','پارامترها'],['style','رنگ و ظاهر'],['alert','هشدار']]){const b=el('button','',label);b.setAttribute('aria-pressed',String(selectedTab===id));b.onclick=()=>{selectedTab=id;renderEditor();placePanel();};tabs.append(b);}editor.append(tabs);
    const fields=el('div','indicator-fields');editor.append(fields);
    if(selectedTab==='style'){
      if(['channel','vwap'].includes(kind))editField(fields,frame,'color','رنگ','color');else{editField(fields,frame,'bull','رنگ صعود','color');editField(fields,frame,'bear','رنگ نزول','color');}
      editField(fields,frame,'lineWidth','ضخامت','number',{min:.5,max:5,step:.5});
      editSelect(fields,frame,'lineStyle','نوع خط',[['auto','خودکار'],['solid','پیوسته'],['dashed','خط‌چین'],['dotted','نقطه‌چین']]);
      if(['fvg','ob'].includes(kind))editField(fields,frame,'opacity','شدت رنگ (%)','number',{min:0,max:60,step:1});
      if(kind==='vwap'){
        editField(fields,frame,'band1Color','رنگ باند ۲','color');
        editField(fields,frame,'band2Color','رنگ باند ۳','color');
      }
      editField(fields,frame,'showLabels','برچسب‌ها','checkbox');
    }else if(selectedTab==='alert'){
      editField(fields,frame,'alertEnabled',kind==='vwap'?'هشدار این دوره':'هشدار این تایم‌فریم','checkbox');
      if(['fvg','ob'].includes(kind))editSelect(fields,frame,'alertRule','شرط',[['new','ناحیه جدید'],['touch','ورود مجدد به ناحیه']]);
      else fields.append(el('span','','عبور قیمت بسته از '+(kind==='vwap'?'VWAP':'مرزهای کانال')));
      fields.append(el('span','indicator-note','After enabling, alerts use newly closed candles and play a sound inside the application.'));
    }else{
      if(kind==='channel'){editField(fields,frame,'period','پنجره (کندل)','number',{min:10,max:500,step:1});editField(fields,frame,'deviation','ضریب σ','number',{min:.1,max:5,step:.1});}
      if(kind==='vwap'){
        fields.append(el('span','indicator-note',frame.tf==='weekly'?'Week starts Monday 00:00 UTC':'Day starts 00:00 UTC'));
        editField(fields,frame,'showLine','خط مرکزی VWAP','checkbox');
        for(const [n,multiple] of [[1,2],[2,3]]){
          editField(fields,frame,'band'+n+'Enabled','نمایش باند '+multiple,'checkbox');
          editField(fields,frame,'band'+n+'Multiplier','ضریب باند '+multiple+' σ','number',{min:.1,max:10,step:.1});
        }
      }
      if(['fvg','ob'].includes(kind)){editField(fields,frame,'lookback','کندل بررسی','number',{min:30,max:1000,step:1});editField(fields,frame,'maxZones','حداکثر ناحیه','number',{min:1,max:30,step:1});editField(fields,frame,'hideMitigated',kind==='fvg'?'حذف پرشده‌ها':'حذف باطل‌شده‌ها','checkbox');}
      if(kind==='fvg')editField(fields,frame,'minGapPips','حداقل شکاف (pip)','number',{min:0,max:10000,step:.1});
      if(kind==='ob'){editField(fields,frame,'swing','سقف/کف اخیر','number',{min:2,max:50,step:1});editField(fields,frame,'search','جست‌وجوی کندل مخالف','number',{min:1,max:100,step:1});editField(fields,frame,'displacement','قدرت / ATR','number',{min:0,max:5,step:.1});}
    }
    const help=el('details','indicator-help-text'),helpTitle=el('summary','','Calculation guide');help.append(helpTitle,el('p','',tips[kind]));help.addEventListener('toggle',placePanel);editor.append(help);
  }
  function placePopup(popup,button){if(popup.hidden)return;const r=button.getBoundingClientRect(),width=popup.getBoundingClientRect().width;popup.style.left=Math.max(8,Math.min(r.left,window.innerWidth-width-8))+'px';popup.style.top=Math.max(8,Math.min(r.bottom+5,window.innerHeight-popup.offsetHeight-8))+'px';}
  function setOpen(open){panel.hidden=!open;trigger.setAttribute('aria-expanded',String(open));if(open){alertPanel.hidden=true;alarmButton.setAttribute('aria-expanded','false');renderEditor();placePanel();}}
  function placePanel(){placePopup(panel,trigger);placePopup(alertPanel,alarmButton);}
  trigger.onclick=()=>setOpen(panel.hidden);
  window.addEventListener('resize',placePanel);
  document.addEventListener('click',e=>{
    const path=e.composedPath();
    if(!panel.hidden&&![panel,trigger,legend,alertPanel].some(node=>path.includes(node)))setOpen(false);
    if(!alertPanel.hidden&&![alertPanel,alarmButton].some(node=>path.includes(node))){alertPanel.hidden=true;paintAlarm();}
  });
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){setOpen(false);alertPanel.hidden=true;paintAlarm();}});
  function setEnabled(kind,value){config[kind].enabled=value;persist();syncUI();renderEditor();refreshCurrent();}
  function syncUI(){
    trigger.classList.toggle('has-indicators',active().length>0);trigger.dataset.count=active().length;
    legend.replaceChildren();
    for(const kind of Object.keys(names)){
      const enabled=config[kind].enabled,b=buttons.get(kind);b.textContent=enabled?'−':'+';b.title=enabled?'Remove from chart':'Add to chart';b.setAttribute('aria-pressed',String(enabled));selectors.get(kind).setAttribute('aria-pressed',String(selectedKind===kind));
      if(!enabled)continue;
      const item=el('div','indicator-legend-row');item.append(el('span','',names[kind]));
      for(const spec of frameSpecs(kind)){
        const chip=el('button','indicator-frame-chip'),swatch=el('span','indicator-swatch');swatch.style.background=spec.cfg.color||spec.cfg.bull;chip.append(swatch,el('span','',spec.label));chip.title=`Configure ${names[kind]} for ${spec.tf}`;chip.onclick=()=>openEditor(kind,spec.frame.id);item.append(chip);
      }
      const edit=el('button','','⚙');edit.title='Configure indicator';edit.onclick=()=>openEditor(kind);item.append(edit);
      const remove=el('button','','×');remove.title=`Remove ${names[kind]} from chart`;remove.setAttribute('aria-label',remove.title);remove.onclick=()=>setEnabled(kind,false);item.append(remove);legend.append(item);
    }syncAlerts();
  }
  const alertPanel=el('section','indicator-alert-panel');alertPanel.hidden=true;alertPanel.id='indicatorAlertPanel';alarmButton.setAttribute('aria-controls',alertPanel.id);
  const alertHistory=[],alertSeen=new Map();let toastTimer,alertKind='channel';
  const toast=el('div','indicator-toast');toast.hidden=true;document.querySelector('.chart-wrap').append(toast);document.body.append(alertPanel);
  function paintAlarm(){alarmButton.innerHTML=alarmIcon+'<span>Alert</span>'+chevron;alarmButton.style.color='';alarmButton.setAttribute('aria-expanded',String(!alertPanel.hidden));alarmButton.title='Configure sound alerts and indicator/timeframe alerts';}
  window.syncAlertToolbar=paintAlarm;
  function primeAlert(kind,frame){
    const key=kind+':'+frame.id,cfg=settingsFor(kind,frame),tf=dataFrame(frame);
    const bars=closedCandles(datasets.get(kind==='vwap'?'vwap:'+dataFrame(frame):dataFrame(frame))),bar=bars.at(-1);
    if(!cfg.alertEnabled||!context||!bar){alertSeen.delete(key);return;}
    alertSeen.set(key,context.sym+':'+tf+':'+cfg.alertRule+':'+bar.time);
  }
  function syncAlerts(){
    alertPanel.replaceChildren();const title=el('div','indicator-head');title.append(el('strong','','Alert · هشدارها'));const exit=el('button','','×');exit.onclick=()=>{alertPanel.hidden=true;paintAlarm();};title.append(exit);alertPanel.append(title);
    const label=el('label','','هشدار صوتی / NDS'),audio=el('input');audio.type='checkbox';audio.checked=typeof alarmEnabled!=='undefined'&&alarmEnabled;
    audio.onchange=()=>{if(typeof toggleAlarm==='function')toggleAlarm();syncAlerts();};label.append(audio);alertPanel.append(label);
    const test=el('button','','پخش صدای نمونه');test.onclick=()=>{if(typeof playBeep==='function')playBeep(true);};alertPanel.append(test);
    const choices=el('div','indicator-layer-list');
    if(!active().includes(alertKind))alertKind=active()[0]||'channel';
    for(const kind of active()){
      const button=el('button','',names[kind]);button.setAttribute('aria-pressed',String(kind===alertKind));button.onclick=()=>{alertKind=kind;syncAlerts();};choices.append(button);
    }alertPanel.append(choices);
    const list=el('div','indicator-alert-list');
    for(const kind of active().filter(k=>k===alertKind))for(const spec of frameSpecs(kind)){
      const row=el('div','indicator-alert-item'),l=el('label','',names[kind]+' · '+spec.label),check=el('input');check.type='checkbox';check.checked=spec.cfg.alertEnabled===true;check.onchange=()=>{spec.frame.options.alertEnabled=check.checked;primeAlert(kind,spec.frame);persist();renderEditor();recalculate();syncAlerts();};l.append(check);
      const edit=el('button','','تنظیم شرط و ظاهر');edit.onclick=()=>{selectedTab='alert';openEditor(kind,spec.frame.id);};row.append(l,edit);list.append(row);
    }alertPanel.append(list);
    if(!list.childElementCount)alertPanel.append(el('p','indicator-note','First add an indicator and timeframe.'));
    const history=el('div','indicator-alert-history',alertHistory.slice(-4).reverse().join('\n')||'After activation, new alerts appear when a candle closes.');history.style.whiteSpace='pre-line';alertPanel.append(history);paintAlarm();placePopup(alertPanel,alarmButton);
  }
  alarmButton.onclick=()=>{alertPanel.hidden=!alertPanel.hidden;if(!alertPanel.hidden){setOpen(false);syncAlerts();}paintAlarm();};paintAlarm();
  function evaluateAlerts(){
    for(const layer of layers){
      const cfg=layer.cfg,key=layer.kind+':'+layer.frameId,bar=layer.bars.at(-1),previous=layer.bars.at(-2);
      if(!bar||!previous||!cfg.alertEnabled){alertSeen.delete(key);continue;}
      const stamp=context.sym+':'+layer.tf+':'+cfg.alertRule+':'+bar.time;
      const seen=alertSeen.get(key);alertSeen.set(key,stamp);
      if(!seen||seen===stamp||!seen.startsWith(context.sym+':'+layer.tf+':'+cfg.alertRule+':')||typeof alarmEnabled!=='undefined'&&!alarmEnabled)continue;
      let reason='';
      if(layer.points){const a=layer.points.at(-1),b=layer.points.at(-2);if(a&&b&&a.day===b.day&&a.time===bar.time+seconds(layer.tf)&&b.time===previous.time+seconds(layer.tf)){if(previous.close<=b.value&&bar.close>a.value)reason='عبور صعودی از VWAP';else if(previous.close>=b.value&&bar.close<a.value)reason='عبور نزولی از VWAP';}}
      else if(layer.channel){const c=layer.channel,slope=(c.last-c.first)/(cfg.period-1),prev=c.last-slope;if(previous.close<=prev+c.offset&&bar.close>c.last+c.offset)reason='شکست سقف کانال';else if(previous.close>=prev-c.offset&&bar.close<c.last-c.offset)reason='شکست کف کانال';}
      else if(cfg.alertRule==='touch'){if((layer.zones||[]).some(z=>z.start<=bar.time&&bar.high>=z.low&&bar.low<=z.high&&!(previous.high>=z.low&&previous.low<=z.high)))reason='ورود مجدد به ناحیه';}
      else if((layer.zones||[]).some(z=>z.start===bar.time+seconds(layer.tf)))reason='ناحیه جدید';
      if(!reason)continue;
      const message=names[layer.kind]+' · '+context.sym+' · '+layer.label+' · '+reason;
      alertHistory.push(new Date().toLocaleTimeString()+' · '+message);if(alertHistory.length>8)alertHistory.shift();toast.textContent=message;toast.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>{toast.hidden=true;},7000);
      if(typeof playBeep==='function')playBeep();
    }syncAlerts();
  }


  function regression(bars,cfg){
    if(bars.length<cfg.period)return null;
    const sample=bars.slice(-cfg.period),n=sample.length,meanX=(n-1)/2;
    const meanY=sample.reduce((s,b)=>s+b.close,0)/n;
    let covariance=0,variance=0;
    sample.forEach((bar,i)=>{covariance+=(i-meanX)*(bar.close-meanY);variance+=(i-meanX)**2;});
    const slope=covariance/variance,intercept=meanY-slope*meanX;
    const sigma=Math.sqrt(sample.reduce((s,b,i)=>s+(b.close-intercept-slope*i)**2,0)/Math.max(1,n-2));
    return {start:sample[0].time,end:sample[n-1].time,first:intercept,last:intercept+slope*(n-1),offset:cfg.deviation*sigma};
  }
  function vwap(bars,tf,anchor){
    let day=null,sumV=0,mean=0,m2=0;const points=[];
    for(const bar of bars){
      const next=anchor==='weekly'?Math.floor((bar.time+259200)/604800):Math.floor(bar.time/86400);
      if(next!==day){day=next;sumV=0;mean=0;m2=0;}
      const volume=Number(bar.volume),price=(bar.high+bar.low+bar.close)/3;
      if(!Number.isFinite(volume)||volume<=0)continue;
      const delta=price-mean;sumV+=volume;mean+=volume/sumV*delta;m2+=volume*delta*(price-mean);
      points.push({time:bar.time+seconds(tf),value:mean,sigma:Math.sqrt(Math.max(0,m2/sumV)),day});
    }return points;
  }
  function finishZones(zones,bars,cfg,mode){
    const visible=[];
    for(const zone of zones){
      let end=null;
      for(let i=zone.index+1;i<bars.length;i++){
        const bar=bars[i];
        const crossed=mode==='fvg'?(zone.bull?bar.low<=zone.low:bar.high>=zone.high):(zone.bull?bar.close<zone.low:bar.close>zone.high);
        if(crossed){end=bar.time+zone.seconds;break;}
      }
      if(end&&cfg.hideMitigated)continue;
      visible.push({...zone,end});
    }return visible.slice(-cfg.maxZones);
  }
  function gaps(bars,tf,cfg,pip){
    const zones=[],duration=seconds(tf),first=Math.max(2,bars.length-cfg.lookback);
    for(let i=first;i<bars.length;i++){
      const a=bars[i-2],c=bars[i],bull=c.low>a.high,bear=c.high<a.low;
      if(!bull&&!bear)continue;
      const low=bull?a.high:c.high,high=bull?c.low:a.low;
      if(high-low<cfg.minGapPips*pip)continue;
      zones.push({start:c.time+duration,low,high,bull,index:i,seconds:duration});
    }return finishZones(zones,bars,cfg,'fvg');
  }
  function blocks(bars,tf,cfg){
    const zones=[],used=new Set(),duration=seconds(tf),trueRanges=[];
    for(let i=0;i<bars.length;i++){
      const b=bars[i],previous=bars[i-1]?.close??b.open;
      trueRanges.push(Math.max(b.high-b.low,Math.abs(b.high-previous),Math.abs(b.low-previous)));
      if(i<Math.max(14,cfg.swing)||i<bars.length-cfg.lookback)continue;
      const look=bars.slice(i-cfg.swing,i),high=Math.max(...look.map(c=>c.high)),low=Math.min(...look.map(c=>c.low));
      const bull=b.close>high&&b.close>b.open,bear=b.close<low&&b.close<b.open;
      if(!bull&&!bear)continue;
      const atr=trueRanges.slice(i-13,i+1).reduce((a,v)=>a+v,0)/14;
      if(Math.abs(b.close-b.open)<cfg.displacement*atr)continue;
      for(let j=i-1;j>=Math.max(0,i-cfg.search);j--){
        const candidate=bars[j],opposite=bull?candidate.close<candidate.open:candidate.close>candidate.open;
        if(!opposite)continue;
        const id=candidate.time+':'+bull;
        if(!used.has(id)){used.add(id);zones.push({start:b.time+duration,low:candidate.low,high:candidate.high,bull,index:i,seconds:duration});}
        break;
      }
    }return finishZones(zones,bars,cfg,'ob');
  }
  window.calculateReviewOrderBlocks = (bars,allZones=false) => blocks(bars,'M15',{
    lookback:allZones?bars.length:300,maxZones:allZones?bars.length:8,swing:5,search:20,displacement:1,hideMitigated:true
  });
  function closedCandles(data){
    const unique=new Map();
    for(const b of data?.candles||[]){if(b&&['time','open','high','low','close'].every(k=>Number.isFinite(b[k]))&&b.high>=b.low)unique.set(b.time,b);}
    return [...unique.values()].sort((a,b)=>a.time-b.time).slice(0,-1);
  }
  const sessionFormatters=new Map();
  function sessionStamp(time,zone){
    if(!sessionFormatters.has(zone))sessionFormatters.set(zone,new Intl.DateTimeFormat('en-GB',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}));
    const values=Object.fromEntries(sessionFormatters.get(zone).formatToParts(new Date(time*1000)).map(part=>[part.type,part.value]));
    return {day:`${values.year}-${values.month}-${values.day}`,minute:Number(values.hour)*60+Number(values.minute)};
  }
  function sessionSpec(){
    const kind=marketEl('market-kind').value,predefined={daily:['UTC',0,1440],tokyo:['Asia/Tokyo',540,900],london:['Europe/London',480,990],newyork:['America/New_York',480,1020]};
    if(kind!=='rth')return {kind,zone:predefined[kind][0],start:predefined[kind][1],end:predefined[kind][2]};
    const minute=value=>{const match=/^(\d{2}):(\d{2})$/.exec(value);return match?Number(match[1])*60+Number(match[2]):NaN;};
    return {kind,zone:'America/New_York',start:minute(marketEl('rth-start').value),end:minute(marketEl('rth-end').value)};
  }
  function recalculateMarket(data,tf){
    const enabled=['market-poc','market-ob','market-session'].some(name=>marketEl(name).checked)||profileOn('market-volume')||profileOn('market-tpo');
    if(!enabled){marketSnapshot=null;marketKey='';marketEl('market-info').textContent='Select an overlay to calculate levels from closed candles.';return;}
    const bars=closedCandles(data),spec=sessionSpec(),days=Number(marketEl('market-days').value),duration=seconds(tf),last=bars.at(-1);
    if(!last||!Number.isFinite(spec.start)||!Number.isFinite(spec.end)||spec.end<=spec.start){marketSnapshot=null;marketEl('market-info').textContent=last?'Enter valid RTH times within one local day.':'No closed chart candles available.';return;}
    const key=[context?.sym,tf,bars.length,last.time,last.close,spec.kind,spec.start,spec.end,days,...['market-poc','market-ob','market-session'].map(name=>marketEl(name).checked),profileOn('market-volume'),profileOn('market-tpo'),marketEl('profile-days').value].join(':');
    if(key===marketKey)return;marketKey=key;
    const groups=new Map();
    for(const bar of bars){
      const stamp=sessionStamp(bar.time,spec.zone);
      if(stamp.minute<spec.start||stamp.minute*60+duration>spec.end*60)continue;
      let group=groups.get(stamp.day);if(!group){group={day:stamp.day,candles:[],start:bar.time,end:bar.time+duration,partial:bar===bars[0]&&stamp.minute>spec.start};groups.set(stamp.day,group);}
      group.candles.push(bar);group.end=bar.time+duration;
    }
    const allGroups=[...groups.values()],asOf=sessionStamp(last.time+duration,spec.zone);
    const completed=allGroups.filter(group=>!group.partial&&(group.day<asOf.day||(group.day===asOf.day&&asOf.minute>=spec.end))).slice(-days);
    const entry=last.close;let closest=null,nearestBlock=null;
    if(marketEl('market-poc').checked)for(const group of completed){const profile=calculateFixedRangeVolumeProfile(group.candles,48,.7);if(profile?.total&&(!closest||Math.abs(profile.poc-entry)<Math.abs(closest.price-entry)))closest={price:profile.poc,group};}
    if(marketEl('market-ob').checked){
      const cutoff=completed[0]?.start??bars[0].time,first=Math.max(0,bars.findIndex(bar=>bar.time>=cutoff)-35),source=bars.slice(first);
      const zones=blocks(source,tf,{lookback:source.length,maxZones:source.length,swing:5,search:20,displacement:1,hideMitigated:true}).filter(zone=>zone.start>=cutoff);
      const distance=zone=>entry<zone.low?zone.low-entry:entry>zone.high?zone.high-entry:0;
      for(const zone of zones)if(!nearestBlock||Math.abs(distance(zone))<Math.abs(nearestBlock.distance))nearestBlock={...zone,distance:distance(zone)};
    }
    const tr=bars.slice(-15).map((bar,index,array)=>index?Math.max(bar.high-bar.low,Math.abs(bar.high-array[index-1].close),Math.abs(bar.low-array[index-1].close)):null).slice(1);
    const atr=tr.length===14?tr.reduce((sum,value)=>sum+value,0)/14:null;
    const dist=value=>`${value>=0?'+':''}${value.toFixed(2)}${atr>0?' ('+(value/atr).toFixed(2)+' ATR)':''}`;
    const details=[`${context.sym} ${tf} · last closed ${entry.toFixed(2)} · ${new Date((last.time+duration)*1000).toISOString().slice(0,16)} UTC (as provided)`];
    if(last.time+duration>Math.floor(Date.now()/1000)+60)details.push('WARNING: candle time is ahead of the system clock. Verify MT5/broker timestamps; session and POC times may be shifted.');
    if(marketEl('market-poc').checked)details.push(closest?`Nearest POC ${closest.price.toFixed(2)} · ${closest.group.day} ${spec.zone} · ${dist(closest.price-entry)}`:'No complete previous session with volume in loaded history.');
    if(marketEl('market-ob').checked)details.push(nearestBlock?`Nearest ${nearestBlock.bull?'bullish':'bearish'} OB ${nearestBlock.low.toFixed(2)}–${nearestBlock.high.toFixed(2)} · ${dist(nearestBlock.distance)} · confirmed ${new Date(nearestBlock.start*1000).toISOString().slice(0,16)} UTC`:'No active OB in loaded history.');
    details.push(`${completed.length} of ${days} previous sessions available in loaded chart history · ${spec.zone}.`);
    const profileGroups=new Map();
    if(profileOn('market-volume')||profileOn('market-tpo')){
      for(const bar of bars){const day=Math.floor(bar.time/86400);let group=profileGroups.get(day);if(!group){group={day,start:bar.time,end:bar.time+duration,candles:[]};profileGroups.set(day,group);}group.candles.push(bar);group.end=bar.time+duration;}
    }
    const selector=marketEl('profile-days'),selected=selector.value;
    if(profileGroups.size){
      const values=[...profileGroups.keys()].slice(-20).reverse().map(day=>new Date(day*86400000).toISOString().slice(0,10));
      const choices=[...['1','3','5','10','20'].map(value=>[value,`Last ${value} day${value==='1'?'':'s'}`]),...values.map(value=>['day:'+value,value+' UTC'])];
      selector.replaceChildren(...choices.map(([value,label])=>{const option=el('option','',label);option.value=value;return option;}));
      selector.value=choices.some(([value])=>value===selected)?selected:'3';
    }
    const selection=selector.value,profileDays=selection.startsWith('day:')?1:Number(selection),matching=[...profileGroups.values()].filter(group=>!selection.startsWith('day:')||new Date(group.day*86400000).toISOString().slice(0,10)===selection.slice(4));
    const dailyProfiles=matching.slice(-profileDays).map(group=>({
      ...group,
      volume:profileOn('market-volume')?calculateFixedRangeVolumeProfile(group.candles,48,.7):null,
      tpo:profileOn('market-tpo')?calculateTimePriceOpportunity(group.candles,{periodMinutes:30,sourceSeconds:duration,pip:Number(data.pip_size),point:Number(data.point)}):null
    }));
    if(dailyProfiles.length)details.push(`${dailyProfiles.length} of ${profileDays} UTC days shown · the current day is developing · first loaded day may be partial.`);
    if(profileOn('market-volume')&&dailyProfiles.length&&!dailyProfiles.some(group=>group.volume?.total))details.push('No tick volume available for the selected days.');
    marketEl('market-info').replaceChildren(...details.map(text=>{const row=el('div','',text);return row;}));
    marketSnapshot={closest,nearestBlock,groups:marketEl('market-session').checked?allGroups.slice(-30):[],dailyProfiles};
  }
  function recalculate(){
    layers=[];const messages=[];
    for(const kind of active()){
      for(const spec of frameSpecs(kind)){
        const {cfg,tf,index}=spec;
        const data=datasets.get(spec.dataKey);if(!data)continue;
        const bars=closedCandles(data);if(!bars.length){messages.push(`${tf}: کندل بسته موجود نیست`);continue;}
        const base={kind,tf,index,cfg,label:spec.label,frameId:spec.frame.id,bars};
        if(kind==='channel'){
          const channel=regression(bars,cfg);
          if(channel)layers.push({...base,channel});else messages.push(`${tf}: کانال به ${cfg.period} کندل بسته نیاز دارد`);
        }else if(kind==='vwap'){
          const points=vwap(bars,tf,spec.frame.tf);if(points.length)layers.push({...base,points});else messages.push(`${tf}: حجم معتبر برای VWAP موجود نیست`);
        }else{
          const pip=Number(data.pip_size)||Number(data.point)||.0001;
          const zones=kind==='fvg'?gaps(bars,tf,cfg,pip):blocks(bars,tf,cfg);
          layers.push({...base,zones});
        }
      }
    }
    status.textContent=[...new Set([...errors.values(),...messages])].join(' · ')||(!context?'ابتدا یک نماد و تایم‌فریم انتخاب کنید.':active().length?'لایه‌ها از کندل‌های بسته محاسبه شدند.':'اندیکاتور موردنظر را اضافه کنید.');
    syncUI();requestUpdate?.();placePanel();
  }
  function refreshCurrent(){if(context)update(context.data,context.sym,context.tf);else{syncUI();status.textContent='ابتدا یک نماد و تایم‌فریم انتخاب کنید.';}}
  async function update(data,sym,tf){
    const sameView=context?.sym===sym&&context?.tf===tf;
    context={data,sym,tf};const current=++sequence;
    recalculateMarket(data,tf);
    if(!sameView){datasets=new Map();errors.clear();layers=[];requestUpdate?.();}
    // Keep the last complete overlay visible while its replacement is loading.
    const visible=new Set(active().flatMap(kind=>frameSpecs(kind).map(spec=>kind+':'+spec.frame.id)));
    const kept=layers.filter(layer=>visible.has(layer.kind+':'+layer.frameId));
    if(kept.length!==layers.length){layers=kept;requestUpdate?.();}
    syncUI();
    const display=window.ndsChartView?.getDisplayContext?.();
    mapping=(display?.bars||data.candles||[]).map(bar=>({time:bar.time,sourceTime:bar.sourceTime??bar.time}));
    if(typeof chart==='undefined'||!chart||typeof cSeries==='undefined'||!cSeries)return;
    if(attachedTo!==cSeries){if(attachedTo)try{attachedTo.detachPrimitive(primitive);}catch(_){}cSeries.attachPrimitive(primitive);attachedTo=cSeries;}
    if(!active().length){recalculate();return;}
    const needed=[...new Set(active().flatMap(kind=>frameSpecs(kind).map(spec=>spec.dataKey)))];
    status.textContent='دریافت کندل‌های تایم‌فریم‌های انتخاب‌شده…';
    const results=await Promise.allSettled(needed.map(async frame=>{
      if(frame===tf)return {tf:frame,data};
      const anchored=frame.startsWith('vwap:'),sourceTf=anchored?frame.slice(5):frame;
      const key=sym+':'+frame,cached=cache.get(key);
      if(cached&&Date.now()-cached.time<15000)return {tf:frame,data:cached.data};
      const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
      try{
        const first=data.candles?.[0]?.time||Math.floor(Date.now()/1000)-604800;
        const endpoint=anchored?'/api/indicator-vwap':'/api/candles';
        const response=await fetch(`${endpoint}?sym=${encodeURIComponent(sym)}&tf=${encodeURIComponent(sourceTf)}&from=${first}&_=${Date.now()}`,{cache:'no-store',signal:controller.signal});
        if(!response.ok)throw new Error(`HTTP ${response.status}`);
        const payload=await response.json();
        if(!Array.isArray(payload.candles)||!payload.candles.length)throw new Error('داده هنوز آماده نیست');
        cache.set(key,{data:payload,time:Date.now()});if(cache.size>60)cache.delete(cache.keys().next().value);
        return {tf:frame,data:payload};
      }finally{clearTimeout(timer);}
    }));
    if(current!==sequence||sym!==selSym||tf!==selTf)return;
    const nextDatasets=new Map(),nextErrors=new Map();
    results.forEach((result,i)=>{
      const frame=needed[i];
      if(result.status==='fulfilled')nextDatasets.set(result.value.tf,result.value.data);
      else{
        if(sameView&&datasets.has(frame))nextDatasets.set(frame,datasets.get(frame));
        nextErrors.set(frame,frame+': '+(result.reason?.message||'خطای دریافت')+(nextDatasets.has(frame)?' · آخرین داده حفظ شد':''));
      }
    });
    datasets=nextDatasets;errors.clear();for(const [key,value] of nextErrors)errors.set(key,value);
    recalculate();
    evaluateAlerts();
  }
  const rgba=(hex,alpha)=>{const n=parseInt(hex.slice(1),16);return `rgba(${n>>16},${n>>8&255},${n&255},${alpha})`;};
  function coordinate(time){
    if(!mapping.length)return null;
    let lo=0,hi=mapping.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(mapping[mid].sourceTime<time)lo=mid+1;else hi=mid;}
    const bar=mapping[Math.min(lo,mapping.length-1)];
    return chart.timeScale().timeToCoordinate(bar.time);
  }
  function draw(target){
    if((!layers.length&&!marketSnapshot)||!mapping.length)return;
    target.useMediaCoordinateSpace(({context:ctx,mediaSize})=>{
      ctx.save();ctx.font='10px Segoe UI';ctx.lineWidth=1.2;
      const labels=[];
      const segment=(a,b,c,d,stroke,dash=[])=>{if([a,b,c,d].some(v=>!Number.isFinite(v)))return;ctx.strokeStyle=stroke;ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(a,b);ctx.lineTo(c,d);ctx.stroke();};
      if(marketSnapshot){
        for(const group of marketSnapshot.groups){const x1=coordinate(group.start),x2=coordinate(group.end);if(x1==null||x2==null||x2<0||x1>mediaSize.width)continue;ctx.fillStyle='rgba(110,150,215,0.07)';ctx.fillRect(x1,0,Math.max(2,x2-x1),mediaSize.height);}
        for(const group of marketSnapshot.dailyProfiles||[]){
          const left=coordinate(group.start),right=coordinate(group.end);if(!Number.isFinite(left)||!Number.isFinite(right)||right<0||left>mediaSize.width||right<=left)continue;
          const profiles=[{name:'Volume',data:group.volume,color:'#8dcbb9',poc:'#ffd166',field:'volume'},{name:'TPO',data:group.tpo,color:'#af9cdb',poc:'#ceabff',field:'count'}].filter(item=>item.data?.total);
          const column=Math.min(120,(right-left)*.36/profiles.length);
          profiles.forEach((item,index)=>{
            const x=left+index*column,peak=Math.max(...item.data.bins.map(bin=>bin[item.field]||0));
            for(const bin of item.data.bins){const top=cSeries.priceToCoordinate(bin.high),bottom=cSeries.priceToCoordinate(bin.low);if(!Number.isFinite(top)||!Number.isFinite(bottom)||bottom<0||top>mediaSize.height)continue;ctx.fillStyle=rgba(item.color,.52);ctx.fillRect(x,top,peak?column*(bin[item.field]||0)/peak:0,Math.max(1,bottom-top));}
            for(const [name,value] of [['POC',item.data.poc],['VAH',item.data.vah],['VAL',item.data.val]]){const y=cSeries.priceToCoordinate(value);segment(left,y,right,y,item.poc,name==='POC'?[]:[3,4]);if(name==='POC')labels.push({x:left+3,y:y-3,text:`${item.name} POC ${value.toFixed(2)}`,color:item.poc});}
          });
        }
        const right=coordinate(mapping.at(-1).sourceTime);
        if(marketSnapshot.closest){const item=marketSnapshot.closest,x1=coordinate(item.group.end),y=cSeries.priceToCoordinate(item.price);segment(x1,y,right,y,'#d4a8ff',[5,3]);if(x1!=null&&right!=null)labels.push({x:Math.max(x1,right-150),y,text:`POC ${item.group.day} ${item.price.toFixed(2)} · snapshot`,color:'#d4a8ff'});}
        if(marketSnapshot.nearestBlock){const zone=marketSnapshot.nearestBlock,x1=coordinate(zone.start),y1=cSeries.priceToCoordinate(zone.high),y2=cSeries.priceToCoordinate(zone.low);if([x1,right,y1,y2].every(Number.isFinite)){const tint=zone.bull?'#28d6a0':'#ff7185',left=Math.max(0,Math.min(x1,right)),width=Math.max(2,Math.min(mediaSize.width,right)-left);ctx.setLineDash([]);ctx.fillStyle=rgba(tint,.15);ctx.strokeStyle=rgba(tint,.85);ctx.fillRect(left,y1,width,Math.max(1,y2-y1));ctx.strokeRect(left,y1,width,Math.max(1,y2-y1));labels.push({x:left+4,y:y1+12,text:`Nearest ${zone.bull?'bullish':'bearish'} OB · snapshot`,color:tint});}}
      }
      for(const layer of layers){
        const cfg=layer.cfg,automatic=layer.index%3===1?[6,3]:layer.index%3===2?[2,3]:[];
        const dash=cfg.lineStyle==='solid'?[]:cfg.lineStyle==='dashed'?[6,3]:cfg.lineStyle==='dotted'?[2,3]:automatic;
        ctx.lineWidth=cfg.lineWidth;
        if(layer.channel){
          const c=layer.channel,x1=coordinate(c.start),x2=coordinate(c.end);
          if(x1==null||x2==null)continue;
          for(const offset of [-c.offset,0,c.offset])segment(x1,cSeries.priceToCoordinate(c.first+offset),x2,cSeries.priceToCoordinate(c.last+offset),cfg.color,dash);
          if(cfg.showLabels)labels.push({x:x2,y:cSeries.priceToCoordinate(c.last+c.offset),text:`Channel ${layer.tf}`,color:cfg.color});
        }
        if(layer.points){
          const traces=[];
          if(cfg.showLine)traces.push({multiple:0,tint:cfg.color,dash});
          if(cfg.band1Enabled)for(const sign of [-1,1])traces.push({multiple:sign*cfg.band1Multiplier,tint:cfg.band1Color,dash:[5,3]});
          if(cfg.band2Enabled)for(const sign of [-1,1])traces.push({multiple:sign*cfg.band2Multiplier,tint:cfg.band2Color,dash:[2,3]});
          for(const trace of traces){
            ctx.strokeStyle=trace.tint;ctx.setLineDash(trace.dash);ctx.beginPath();let previous=null;
            for(const point of layer.points){
              if(point.time<mapping[0].sourceTime)continue;
              const x=coordinate(point.time),y=cSeries.priceToCoordinate(point.value+trace.multiple*point.sigma);
              if(x==null||y==null)continue;
              if(!previous||previous.day!==point.day)ctx.moveTo(x,y);else ctx.lineTo(x,y);
              previous=point;
            }ctx.stroke();
          }
          const last=layer.points.at(-1);if(last&&cfg.showLabels)labels.push({x:coordinate(last.time),y:cSeries.priceToCoordinate(last.value),text:'VWAP '+layer.label,color:cfg.color});
        }
        for(const zone of layer.zones||[]){
          if(zone.end&&zone.end<mapping[0].sourceTime)continue;
          const x1=coordinate(zone.start),x2=zone.end?coordinate(zone.end):chart.timeScale().timeToCoordinate(mapping[mapping.length-1].time);
          const y1=cSeries.priceToCoordinate(zone.high),y2=cSeries.priceToCoordinate(zone.low);
          if([x1,x2,y1,y2].some(v=>v==null||!Number.isFinite(v))||Math.max(x1,x2)<0||Math.min(x1,x2)>mediaSize.width||Math.max(y1,y2)<0||Math.min(y1,y2)>mediaSize.height)continue;
          const tint=zone.bull?cfg.bull:cfg.bear,left=Math.max(-1,Math.min(x1,x2)),width=Math.max(2,Math.min(mediaSize.width,Math.max(x1,x2))-left);
          ctx.setLineDash(dash);ctx.fillStyle=rgba(tint,cfg.opacity/100);ctx.strokeStyle=rgba(tint,.75);
          ctx.fillRect(left,y1,width,Math.max(1,y2-y1));ctx.strokeRect(left,y1,width,Math.max(1,y2-y1));
          if(cfg.showLabels)labels.push({x:Math.max(3,left+3),y:y1+11,text:`${layer.kind==='ob'?'OB':'FVG'} ${layer.tf} ${zone.bull?'↑':'↓'}${zone.end?' · پایان':''}`,color:tint});
        }
      }
      ctx.setLineDash([]);const occupied=[];
      for(const label of labels){
        if(label.x==null||label.y==null||label.y< -15||label.y>mediaSize.height+15)continue;
        const width=ctx.measureText(label.text).width+8;
        const x=Math.max(3,Math.min(label.x,mediaSize.width-width-3));let y=Math.max(13,Math.min(label.y,mediaSize.height-5));
        for(let tries=0;tries<8&&occupied.some(p=>Math.abs(p.y-y)<13&&x<p.x+p.width&&x+width>p.x);tries++)y-=13;
        if(y<12)continue;occupied.push({x,y,width});
        ctx.fillStyle='#111d';ctx.fillRect(x-2,y-11,width,14);ctx.fillStyle=label.color;ctx.fillText(label.text,x+2,y);
      }ctx.restore();
    });
  }
  const primitive={attached:parameters=>{requestUpdate=parameters.requestUpdate;},detached:()=>{requestUpdate=null;},updateAllViews(){},paneViews:()=>[{renderer:()=>({draw})}]};
  window.ndsIndicators={update};syncUI();
})();
