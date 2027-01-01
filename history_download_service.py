"""Background MT5 history downloader used by the dashboard."""
from __future__ import annotations
import os, re, tempfile, threading, time
from datetime import datetime, timedelta, timezone
import pandas as pd

TF_CONFIG = {
    'M1': ('TIMEFRAME_M1', 1, 7), 'M3': ('TIMEFRAME_M3', 3, 30), 'M5': ('TIMEFRAME_M5', 3, 30),
    'M10': ('TIMEFRAME_M10', 5, 60), 'M12': ('TIMEFRAME_M12', 5, 60), 'M15': ('TIMEFRAME_M15', 5, 90), 'M30': ('TIMEFRAME_M30', 6, 180),
    'H1': ('TIMEFRAME_H1', 8, 365), 'H4': ('TIMEFRAME_H4', 10, 730),
    'D1': ('TIMEFRAME_D1', 15, 3650),
}
TF_SECONDS = {'M1': 60, 'M3': 180, 'M5': 300, 'M10': 600, 'M12': 720, 'M15': 900, 'M30': 1800,
              'H1': 3600, 'H4': 14400, 'D1': 86400}
MANIFEST_COLUMNS = ['symbol', 'broker_symbol', 'timeframe', 'status', 'rows', 'first', 'last']
SPEC_COLUMNS = ['symbol', 'broker_symbol', 'point', 'digits', 'tick_size', 'tick_value', 'contract_size', 'volume_min', 'volume_step', 'volume_max']


def closed_history(frame, timeframe, as_of):
    return frame[frame['time'] + TF_SECONDS[timeframe] <= int(as_of)].reset_index(drop=True)


def safe_symbol_filename(symbol):
    cleaned = re.sub(r'[\\/:*?"<>|]+', '_', str(symbol).strip())
    return cleaned or 'SYMBOL'


def safe_read_csv(path):
    if not os.path.exists(path) or os.path.getsize(path) == 0:
        return pd.DataFrame()
    try:
        return pd.read_csv(path)
    except (pd.errors.EmptyDataError, OSError):
        return pd.DataFrame()


def merge_csv_records(path, new_rows, key_cols, columns):
    existing = safe_read_csv(path)
    frames = [df for df in (existing, pd.DataFrame(new_rows)) if not df.empty]
    if frames:
        merged = pd.concat(frames, ignore_index=True)
        for col in columns:
            if col not in merged.columns:
                merged[col] = ''
        merged = merged[columns].drop_duplicates(subset=list(key_cols), keep='last')
    else:
        merged = pd.DataFrame(columns=columns)
    merged.to_csv(path, index=False)


class HistoryDownloadService:
    def __init__(self, mt5, out_dir, mt5_lock=None):
        self.mt5, self.out_dir = mt5, out_dir
        self.mt5_lock = mt5_lock or threading.RLock()
        self.lock = threading.RLock()
        self.state = {'running': False, 'job_id': 0, 'total': 0, 'done': 0,
                      'current': '', 'status': 'idle', 'rows': 0, 'error': '', 'details': []}

    def options(self):
        names = []
        with self.mt5_lock:
            items = self.mt5.symbols_get() or ()
        for item in items:
            if getattr(item, 'visible', True): names.append(str(item.name))
        with self.mt5_lock:
            terminal = self.mt5.terminal_info()
        return {'symbols': sorted(set(names)), 'timeframes': list(TF_CONFIG), 'output': self.out_dir,
                'max_bars': getattr(terminal, 'maxbars', None)}

    def start(self, symbols, timeframes, force=False, years=None):
        if not isinstance(symbols, (list, tuple)) or not isinstance(timeframes, (list, tuple)):
            raise ValueError('نمادها و تایم‌فریم‌ها باید به‌صورت لیست ارسال شوند')
        symbols = [str(s).strip() for s in symbols if str(s).strip()]
        timeframes = [str(t).upper() for t in timeframes if str(t).upper() in TF_CONFIG]
        if years is not None:
            if isinstance(years, bool) or not isinstance(years, int) or not 1 <= years <= 30:
                raise ValueError('History years must be a whole number between 1 and 30.')
        if not symbols or not timeframes: raise ValueError('حداقل یک نماد و تایم‌فریم انتخاب کنید')
        with self.lock:
            if self.state['running']: raise ValueError('دانلود دیگری در حال اجراست')
            self.state.update(running=True, job_id=self.state['job_id']+1, total=len(symbols)*len(timeframes), done=0,
                              current='', status='در صف دانلود', rows=0, error='', details=[])
            job = self.state['job_id']
        threading.Thread(target=self._run, args=(job, symbols, timeframes, bool(force), years), daemon=True, name='nds-history-download').start()
        return self.status()

    def status(self):
        with self.lock: return dict(self.state)

    def _resolve(self, base):
        with self.mt5_lock:
            if self.mt5.symbol_info(base) is not None: return base
            candidates = self.mt5.symbols_get(f'{base}*') or self.mt5.symbols_get(f'*{base}*') or []
        return sorted(candidates, key=lambda s: len(s.name))[0].name if candidates else None

    def _download(self, broker, tf, years=None):
        const_name, default_years, chunk_days = TF_CONFIG[tf]
        years = default_years if years is None else years
        end, limit = datetime.now(timezone.utc), datetime.now(timezone.utc)-timedelta(days=years*365)
        frames, empty, current_end = [], 0, end
        tf_const = getattr(self.mt5, const_name)
        while current_end > limit:
            current_start=max(current_end-timedelta(days=chunk_days),limit)
            with self.mt5_lock:
                rates=self.mt5.copy_rates_range(broker,tf_const,current_start,current_end)
            chunk = pd.DataFrame(rates) if rates is not None and len(rates) else pd.DataFrame()
            if not chunk.empty and 'time' in chunk:
                chunk = chunk[(chunk['time'] >= int(current_start.timestamp())) & (chunk['time'] <= int(current_end.timestamp()))]
            if not chunk.empty: frames.append(chunk);empty=0
            else:
                empty+=1
                if empty>=4: break
            current_end=current_start;time.sleep(.04)
        if not frames:return None
        df=pd.concat(frames,ignore_index=True).drop_duplicates(subset='time').sort_values('time').reset_index(drop=True)
        df=closed_history(df,tf,end.timestamp())
        df['time_raw']=df['time'];return df

    def _run(self, job, symbols, timeframes, force, years=None):
        os.makedirs(self.out_dir, exist_ok=True);manifest=[];specs=[]
        try:
            for base in symbols:
                broker=self._resolve(base)
                if broker is not None:
                    with self.mt5_lock:
                        self.mt5.symbol_select(broker,True)
                        info=self.mt5.symbol_info(broker)
                    if info and not any(x.get('broker_symbol')==broker for x in specs):
                        specs.append(dict(symbol=base,broker_symbol=broker,point=info.point,digits=info.digits,tick_size=info.trade_tick_size,tick_value=info.trade_tick_value,contract_size=info.trade_contract_size,volume_min=info.volume_min,volume_step=info.volume_step,volume_max=info.volume_max))
                safe_base = safe_symbol_filename(base)
                for tf in timeframes:
                    with self.lock:self.state['current']=f'{base} · {tf}';self.state['status']='در حال دانلود'
                    path=os.path.join(self.out_dir,f'{safe_base}_{tf}.csv')
                    if broker is None:
                        manifest.append(dict(symbol=base,broker_symbol='',timeframe=tf,status='NO_SYMBOL',rows=0,first='',last=''))
                    else:
                        existing=os.path.exists(path) and not force
                        if existing: df=safe_read_csv(path);status='OK(existing; unverified)'
                        else:
                            df=self._download(broker,tf,years);status='OK'
                            previous=safe_read_csv(path)
                            if os.path.exists(path) and os.path.getsize(path) and previous.empty:
                                raise ValueError(f'Existing history is empty or unreadable; not overwriting: {path}')
                            if not previous.empty:
                                if 'time' not in previous.columns:
                                    raise ValueError(f'Existing history has no time column: {path}')
                                if df is None or df.empty:
                                    df=previous;status='OK(existing; no new data)'
                                else:
                                    df=pd.concat([previous,df],ignore_index=True).drop_duplicates(subset='time',keep='last').sort_values('time').reset_index(drop=True)
                        if df is None or df.empty or 'time' not in df.columns:
                            manifest.append(dict(symbol=base,broker_symbol=broker,timeframe=tf,status='NO_DATA',rows=0,first='',last=''))
                        else:
                            if not existing and status == 'OK':
                                fd, temporary = tempfile.mkstemp(prefix='.history-', suffix='.csv', dir=self.out_dir)
                                os.close(fd)
                                try:
                                    df.to_csv(temporary,index=False)
                                    os.replace(temporary,path)
                                finally:
                                    if os.path.exists(temporary): os.remove(temporary)
                            manifest.append(dict(symbol=base,broker_symbol=broker,timeframe=tf,status=status,rows=len(df),first=pd.to_datetime(df.time.iloc[0],unit='s'),last=pd.to_datetime(df.time.iloc[-1],unit='s')))
                            with self.lock:self.state['rows']+=len(df)
                    with self.lock:
                        self.state['done']+=1
                        self.state['details'].append(dict(manifest[-1]))
            merge_csv_records(os.path.join(self.out_dir,'download_manifest.csv'), manifest, ('symbol', 'timeframe'), MANIFEST_COLUMNS)
            merge_csv_records(os.path.join(self.out_dir,'symbol_specs.csv'), specs, ('symbol',), SPEC_COLUMNS)
            with self.lock:self.state['status']='پایان دانلود';self.state['current']=''
        except Exception as exc:
            with self.lock:self.state['error']=str(exc);self.state['status']='خطا'
        finally:
            with self.lock:self.state['running']=False
