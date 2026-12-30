// Renko is built from candle closes. Source timestamps remain separate from
// equally spaced display slots, including several bricks from one candle.
(() => {
  const BASE = 946684800;
  const defaults = {style:'candles', method:'atr', period:14, multiplier:1, fixedPips:10};
  let saved;
  try {saved=JSON.parse(localStorage.getItem('nds-chart-view-v1')||'null');}catch(_){}
  const options={...defaults,...saved};
  options.style=['candles','renko','heikin_ashi','point_figure'].includes(options.style)?options.style:'candles';
  options.method=options.method==='fix'?'fix':'atr';
  const positive=(n,fallback)=>Number.isFinite(Number(n))&&Number(n)>0?Number(n):fallback;
  options.period=Math.max(1,Math.min(500,Math.round(positive(options.period,14))));
  options.multiplier=positive(options.multiplier,1);
  options.fixedPips=positive(options.fixedPips,10);
  const sessions=new Map();
  let display=[], source=[], activeKey='', lastViewKey='', currentSize=0, renderedStyle='candles';
  const times=new Map();
  options.reversal=Math.max(1,Math.min(20,Math.round(Number(saved?.reversal)||3)));
  let pointFigureAttached=false, candlePalette=null;
  const priceColumns=()=>renderedStyle==='renko'||renderedStyle==='point_figure';
  function buildPointFigure(candles,size,reversal) {
    if(!candles.length||!Number.isFinite(size)||size<=0)return [];
    const columns=[],anchor=Math.floor(candles[0].close/size)*size;
    let extreme=anchor,direction=0;
    const add=(side,first,last,bar)=>{
      if(columns.length>=20000)throw new Error('Too many P&F columns; increase box size.');
      columns.push({time:BASE+columns.length*60,direction:side,bottom:Math.min(first,last),top:Math.max(first,last),
        sourceTime:bar.time,sourceStartTime:columns.length?columns[columns.length-1].sourceTime:candles[0].time});
      direction=side;extreme=last;
    };
    for(const bar of candles){
      const up=anchor+Math.floor((bar.close-anchor)/size+1e-8)*size;
      const down=anchor+Math.ceil((bar.close-anchor)/size-1e-8)*size;
      if(!direction){
        if(up>=extreme+size-size*1e-8)add(1,extreme+size,up,bar);
        else if(down<=extreme-size+size*1e-8)add(-1,extreme-size,down,bar);
      }else if(direction>0){
        if(up>extreme+size*1e-8){columns[columns.length-1].top=up;extreme=up;columns[columns.length-1].sourceTime=bar.time;}
        else if(down<=extreme-reversal*size+size*1e-8)add(-1,extreme-size,down,bar);
      }else{
        if(down<extreme-size*1e-8){columns[columns.length-1].bottom=down;extreme=down;columns[columns.length-1].sourceTime=bar.time;}
        else if(up>=extreme+reversal*size-size*1e-8)add(1,extreme+size,up,bar);
      }
    }
    return columns.map(col=>({...col,open:col.direction>0?col.bottom:col.top,close:col.direction>0?col.top:col.bottom,
      low:col.bottom-size*.5,high:col.top+size*.5}));
  }
  const pointFigurePrimitive={
    paneViews:()=>[{renderer:()=>({draw:target=>{
      if(renderedStyle!=='point_figure'||!currentSize)return;
      target.useMediaCoordinateSpace(({context:ctx,mediaSize})=>{
        const width=Math.max(2,Math.min(18,chart.timeScale().options().barSpacing*.66));
        let shapes=0;ctx.save();ctx.lineWidth=1.5;
        for(const col of display){
          const x=chart.timeScale().timeToCoordinate(col.time);
          if(x==null||x<-width||x>mediaSize.width+width)continue;
          ctx.strokeStyle=col.direction>0
            ? (typeof settings!=='undefined'?settings.up:candlePalette?.upColor)||'#00A693'
            : (typeof settings!=='undefined'?settings.dn:candlePalette?.downColor)||'#CC3333';
          const count=Math.round((col.top-col.bottom)/currentSize)+1;
          for(let i=0;i<count;i++){
            const price=col.bottom+i*currentSize,y=cSeries.priceToCoordinate(price);
            if(y==null||y< -20||y>mediaSize.height+20)continue;
            if(++shapes>30000)break;
            const next=cSeries.priceToCoordinate(price+currentSize);
            const h=Math.max(2,Math.abs((next??y+width)-y)*.72),w=width;
            ctx.beginPath();
            if(col.direction>0){ctx.moveTo(x-w/2,y-h/2);ctx.lineTo(x+w/2,y+h/2);ctx.moveTo(x-w/2,y+h/2);ctx.lineTo(x+w/2,y-h/2);}
            else ctx.ellipse(x,y,w/2,h/2,0,0,Math.PI*2);
            ctx.stroke();
          }
        }
        ctx.restore();
      });
    }})}],updateAllViews(){}
  };

  function atr(candles,period) {
    // Wilder's smoothing, using closed candles only (the final bar is live).
    const closed=candles.slice(0,-1);
    if(closed.length<period)return null;
    let value=0;
    for(let i=0;i<closed.length;i++) {
      const bar=closed[i],previous=closed[i-1]?.close??bar.open;
      const tr=Math.max(bar.high-bar.low,Math.abs(bar.high-previous),Math.abs(bar.low-previous));
      if(i<period){value+=tr;if(i===period-1)value/=period;}
      else value=(value*(period-1)+tr)/period;
    }
    return value;
  }

  function buildHeikinAshi(candles) {
    const result=[];
    for(const bar of candles) {
      const previous=result[result.length-1];
      const close=(bar.open+bar.high+bar.low+bar.close)/4;
      const open=previous?(previous.open+previous.close)/2:(bar.open+bar.close)/2;
      result.push({...bar,open,close,high:Math.max(bar.high,open,close),
        low:Math.min(bar.low,open,close),sourceTime:bar.time,sourceStartTime:bar.time});
    }
    return result;
  }

  function build(candles,size) {
    if(!candles.length||!Number.isFinite(size)||size<=0)return [];
    let level=candles[0].close,direction=0,start=candles[0].time;
    let wickHigh=level,wickLow=level;
    const bricks=[],epsilon=size*1e-8;
    const add=(open,close,bar)=>{
      if(bricks.length>=20000)throw new Error('Too many Renko bricks; increase FIX pips or the ATR multiplier.');
      bricks.push({time:BASE+bricks.length*60,open,close,
        high:Math.max(open,close),low:Math.min(open,close),
        sourceTime:bar.time,sourceStartTime:start});
      start=bar.time;
    };
    for(const bar of candles) {
      const firstNew=bricks.length;
      wickHigh=Math.max(wickHigh,bar.high);wickLow=Math.min(wickLow,bar.low);
      const price=bar.close;
      if(direction>=0) {
        if(price-level>=size-epsilon) {
          while(price-level>=size-epsilon){add(level,level+size,bar);level+=size;direction=1;}
        }else if(direction===1&&level-price>=2*size-epsilon) {
          add(level-size,level-2*size,bar);level-=2*size;direction=-1;
          while(level-price>=size-epsilon){add(level,level-size,bar);level-=size;}
        }else if(direction===0&&level-price>=size-epsilon) {
          while(level-price>=size-epsilon){add(level,level-size,bar);level-=size;direction=-1;}
        }
      }else if(level-price>=size-epsilon) {
        while(level-price>=size-epsilon){add(level,level-size,bar);level-=size;}
      }else if(price-level>=2*size-epsilon) {
        add(level+size,level+2*size,bar);level+=2*size;direction=1;
        while(price-level>=size-epsilon){add(level,level+size,bar);level+=size;}
      }
      if(bricks.length>firstNew) {
        // OHLC does not reveal the intrabar tick path. Assign the opposite
        // excursion to the first brick and the outer extreme to the last;
        // never duplicate a source candle's full wick on every emitted brick.
        const first=bricks[firstNew],last=bricks[bricks.length-1];
        if(direction>0){first.low=Math.min(first.low,wickLow);last.high=Math.max(last.high,wickHigh);}
        else {first.high=Math.max(first.high,wickHigh);last.low=Math.min(last.low,wickLow);}
        wickHigh=wickLow=level;
      }
    }
    if(bricks.length){const last=bricks[bricks.length-1];last.high=Math.max(last.high,wickHigh);last.low=Math.min(last.low,wickLow);}
    return bricks;
  }

  function shadeSharedBricks(bricks) {
    const palette=cSeries.options();
    const darken=(color,factor)=>{
      const hex=String(color).replace(/^#/, '');
      const full=hex.length===3?hex.split('').map(c=>c+c).join(''):hex;
      if(!/^[0-9a-f]{6}$/i.test(full))return color;
      return '#'+[0,2,4].map(i=>Math.round(parseInt(full.slice(i,i+2),16)*factor).toString(16).padStart(2,'0')).join('');
    };
    const shades=[0.78,0.48].map(factor=>({up:darken(palette.upColor,factor),down:darken(palette.downColor,factor)}));
    // Shade only repeated timestamps; single bricks retain the chart palette.
    let group=0;
    for(let first=0;first<bricks.length;) {
      let end=first+1;
      while(end<bricks.length&&bricks[end].sourceTime===bricks[first].sourceTime)end++;
      if(end-first>1) {
        const shade=shades[group++%shades.length];
        for(let i=first;i<end;i++) {
          const bar=bricks[i],color=bar.close>=bar.open?shade.up:shade.down;
          bar.color=color;bar.borderColor=color;bar.wickColor=color;
        }
      }
      first=end;
    }
  }

  function mapTime(time,edge='last') {
    if(!priceColumns())return time;
    if(!display.length||!Number.isFinite(time)||time<source[0]?.time||time>source[source.length-1]?.time)return null;
    if(renderedStyle==='point_figure'){
      let left=0,right=display.length;
      while(left<right){const mid=(left+right)>>1;if(display[mid].sourceTime<time)left=mid+1;else right=mid;}
      return display[Math.min(left,display.length-1)].time;
    }
    // The first edge is for range boundaries; chart nodes use the last edge.
    // A source candle may emit several bricks with the same timestamp.
    let lo=0,hi=display.length;
    if(edge==='first') {
      while(lo<hi){const mid=(lo+hi)>>1;if(display[mid].sourceTime<time)lo=mid+1;else hi=mid;}
      if(display[lo]?.sourceTime===time)return display[lo].time;
      return display[Math.max(0,lo-1)].time;
    }
    while(lo<hi){const mid=(lo+hi)>>1;if(display[mid].sourceTime<=time)lo=mid+1;else hi=mid;}
    return display[Math.max(0,lo-1)].time;
  }
  function mapPoints(points,startTime=null) {
    const result=new Map();
    for(const point of points||[]) {
      // All nodes, including Z / F1 start, use the final brick at their source time.
      const time=mapTime(point.time,'last');
      if(Number.isFinite(time))result.set(time,{...point,time});
    }
    return [...result.values()].sort((a,b)=>a.time-b.time);
  }
  function mapOverlays(overlays) {
    if(!priceColumns())return overlays;
    return (overlays||[]).map(overlay=>{
      const startTime=overlay.points?.[0]?.time;
      return {...overlay,
      points:mapPoints(overlay.points,startTime),markers:Array.isArray(overlay.markers)?mapPoints(overlay.markers,startTime):undefined,
      latest_time:mapTime(overlay.latest_time),
      paths:(overlay.paths||[]).map(path=>Array.isArray(path)?mapPoints(path,startTime):({...path,points:mapPoints(path.points,startTime)}))
    };});
  }
  function label(time,type) {
    if(!priceColumns())return null;
    const stamp=times.get(time);if(!stamp)return '';
    const date=new Date(stamp*1000),iso=date.toISOString();
    if(type===0)return iso.slice(0,4);
    if(type===1)return date.toLocaleDateString('en-GB',{month:'short',year:'2-digit',timeZone:'UTC'});
    if(type===2)return iso.slice(5,10);
    return iso.slice(11,type===4?19:16);
  }
  function timeLabel(time) {
    const stamp=priceColumns()?times.get(time):time;
    return Number.isFinite(stamp)?new Date(stamp*1000).toISOString().slice(0,16).replace('T',' '):'';
  }
  function controls() {
    document.getElementById('btnCandles')?.setAttribute('aria-pressed',String(options.style==='candles'));
    document.getElementById('btnRenko')?.setAttribute('aria-pressed',String(options.style==='renko'));
    document.getElementById('btnHeikinAshi')?.setAttribute('aria-pressed',String(options.style==='heikin_ashi'));
    document.getElementById('btnPointFigure')?.setAttribute('aria-pressed',String(options.style==='point_figure'));
    const reversalFields=document.getElementById('pointFigureFields');if(reversalFields)reversalFields.hidden=options.style!=='point_figure';
    document.getElementById('btnRenkoAtr')?.setAttribute('aria-pressed',String(options.method==='atr'));
    document.getElementById('btnRenkoFix')?.setAttribute('aria-pressed',String(options.method==='fix'));
    const panel=document.getElementById('renkoControls');if(panel)panel.hidden=!['renko','point_figure'].includes(options.style);
    const a=document.getElementById('renkoAtrFields'),f=document.getElementById('renkoFixFields');
    if(a)a.hidden=options.method!=='atr';if(f)f.hidden=options.method!=='fix';
    for(const [id,key] of [['renkoPeriod','period'],['renkoMultiplier','multiplier'],['renkoFixedPips','fixedPips'],['pointFigureReversal','reversal']]) {
      const input=document.getElementById(id);if(input&&document.activeElement!==input)input.value=options[key];
    }
  }
  function change(values) {
    if(values.style&&!['candles','renko','heikin_ashi','point_figure'].includes(values.style))return;
    Object.assign(options,values);controls();
    try{localStorage.setItem('nds-chart-view-v1',JSON.stringify(options));}catch(_){}
    if(typeof selSym!=='undefined'&&selSym&&selTf)openChart(selSym,selTf);
  }
  function updateNumbers() {
    const p=document.getElementById('renkoPeriod'),m=document.getElementById('renkoMultiplier'),f=document.getElementById('renkoFixedPips');
    const invalid=[p,m,f].some(input=>!input.checkValidity()||!Number.isFinite(Number(input.value))||Number(input.value)<=0);
    if(invalid){[p,m,f].find(input=>!input.checkValidity()||Number(input.value)<=0)?.reportValidity();return;}
    const reversal=document.getElementById('pointFigureReversal');
    if(reversal&&!reversal.checkValidity()){reversal.reportValidity();return;}
    change({period:Math.round(Number(p.value)),multiplier:Number(m.value),fixedPips:Number(f.value),reversal:Number(reversal?.value||3)});
  }
  function render(data,sym,tf) {
    const incoming=data.candles||[],pip=positive(data.pip_size,positive(data.point,.0001));
    activeKey=`${sym}:${tf}`;renderedStyle=options.style;
    source=incoming;currentSize=0;
    let message='',error=null;
    if(['renko','point_figure'].includes(options.style)) {
      const sessionKey=`${activeKey}:${options.style}:${options.method}:${options.period}:${options.multiplier}:${options.fixedPips}:${options.reversal}`;
      let session=sessions.get(sessionKey);
      if(!session){session={history:new Map(),size:0};sessions.set(sessionKey,session);}
      for(const bar of incoming)session.history.set(bar.time,bar);
      // Keep the initial anchor during live refresh, even when server history rolls.
      source=[...session.history.values()].sort((a,b)=>a.time-b.time);
      const raw=options.method==='fix'?options.fixedPips*pip:atr(source,options.period)*options.multiplier;
      if(!session.size&&Number.isFinite(raw)&&raw>0)session.size=Math.max(positive(data.point,pip/10),Math.round(raw/positive(data.point,pip/10))*positive(data.point,pip/10));
      currentSize=session.size;
      try {display=currentSize?(options.style==='point_figure'?buildPointFigure(source,currentSize,options.reversal):build(source,currentSize)):[];if(options.style==='renko')shadeSharedBricks(display);}catch(e){display=[];error=e.message;}
      message=error||(!currentSize?`Need ${options.period} closed candles for ATR.`:
        `Box ${(currentSize/pip).toFixed(2)} pips · ${options.method.toUpperCase()}${options.method==='atr'?` (${options.period}) × ${options.multiplier}`:''} · ${display.length} bricks · OHLC wick estimate`);
      if(currentSize&&!display.length&&!error)message+=' · no completed brick; reduce box size';
    }else if(options.style==='heikin_ashi') {
      const sessionKey=`${activeKey}:heikin_ashi`;
      let session=sessions.get(sessionKey);
      if(!session){session={history:new Map()};sessions.set(sessionKey,session);}
      for(const bar of incoming)session.history.set(bar.time,bar);
      source=[...session.history.values()].sort((a,b)=>a.time-b.time);
      display=buildHeikinAshi(source);
    }else display=incoming;
    times.clear();for(const bar of display)times.set(bar.time,bar.sourceTime??bar.time);
    const viewKey=`${activeKey}:${options.style}:${options.method}:${options.period}:${options.multiplier}:${options.fixedPips}:${options.reversal}:${currentSize}`;
    const changed=viewKey!==lastViewKey;lastViewKey=viewKey;
    // Remove time based overlays before swapping coordinate systems.
    if(changed) {
      window.chartMarkers?.setMarkers([]);
    }
    chart.applyOptions({timeScale:{tickMarkFormatter:label},localization:{timeFormatter:timeLabel}});
    if(!pointFigureAttached){const o=cSeries.options();candlePalette={upColor:o.upColor,downColor:o.downColor,borderUpColor:o.borderUpColor,borderDownColor:o.borderDownColor,wickUpColor:o.wickUpColor,wickDownColor:o.wickDownColor};}
    cSeries.applyOptions({...candlePalette,wickVisible:renderedStyle!=='point_figure',
      priceFormat:{type:'price',precision:Math.min(10,Math.max(0,Math.round(-Math.log10(positive(data.point,.00001))))),minMove:positive(data.point,.00001)}});
    if(renderedStyle==='point_figure'){
      cSeries.applyOptions({upColor:'transparent',downColor:'transparent',borderUpColor:'transparent',borderDownColor:'transparent',wickUpColor:'transparent',wickDownColor:'transparent'});
      if(!pointFigureAttached){cSeries.attachPrimitive(pointFigurePrimitive);pointFigureAttached=true;}
      message=error||(currentSize?`Point & Figure · Box ${(currentSize/pip).toFixed(2)} pips · ${options.method.toUpperCase()} · Reversal ${options.reversal} · ${display.length} columns · Source: Close`:message);
    }else if(pointFigureAttached){cSeries.detachPrimitive(pointFigurePrimitive);pointFigureAttached=false;}
    cSeries.setData(display);
    const notice=document.getElementById('renkoStatus');if(notice){notice.textContent=message;notice.title='Bricks use candle closes; wicks estimate source OHLC excursions. The live candle may change. ATR box size is held for this session and setting.';}
    const drawKey=priceColumns()?`${tf}:${options.style.toUpperCase()}:${options.method}:${options.period}:${options.multiplier}:${currentSize}:${options.reversal}`:
      options.style==='heikin_ashi'?`${tf}:HEIKIN_ASHI`:tf;
    if(window.updateDrawingTools)window.updateDrawingTools({...data,candles:display,
      profileCandles:options.style!=='candles'?source:null,drawingKey:drawKey},sym,tf);
    controls();return changed;
  }
  window.ndsChartView={render,mapTime,mapPoints,mapOverlays,controls,updateNumbers,buildRenko:build,
    getDisplayContext:()=>({style:renderedStyle,bars:display,source}),
    setCandlePalette:(up,down)=>{candlePalette={upColor:up,downColor:down,borderUpColor:up,borderDownColor:down,wickUpColor:up,wickDownColor:down};if(!pointFigureAttached)cSeries.applyOptions(candlePalette);},
    setStyle:style=>change({style}),setMethod:method=>change({method}),
    isRenko:()=>options.style==='renko',isCandles:()=>options.style==='candles'};
})();
