"""
download_history_all.py
Downloads MT5 history for many symbols and timeframes into:

    history/
        {SYMBOL}_{TF}.csv           (time, open, high, low, close, tick_volume, spread, real_volume, time_raw)
        download_manifest.csv       (symbol, broker_symbol, timeframe, status, rows, first, last)
        symbol_specs.csv            (symbol, broker_symbol, point, digits, tick_size, contract_size, ...)

Usage (MetaTrader 5 terminal must be open and logged in):
    python download_history_all.py
    python download_history_all.py --symbols XAUUSD EURUSD DJ30 --timeframes M10 H1 H4 D1
    python download_history_all.py --force            # re-download files that already exist
    python download_history_all.py --out D:\\nds\\history

Notes:
- File names use the symbol name you ask for. If your broker uses a suffix (XAUUSDm, EURUSD.a ...)
  the script finds the broker symbol automatically and records it in the manifest.
- The brokers limit how many old bars they keep. The script stops a timeframe after several
  consecutive empty chunks and keeps whatever it already got.
"""
import argparse
import os
import sys
import time
from datetime import datetime, timedelta, timezone

import pandas as pd
from history_download_service import (
    MANIFEST_COLUMNS,
    SPEC_COLUMNS,
    closed_history,
    merge_csv_records,
    safe_read_csv,
    safe_symbol_filename,
)

try:
    import MetaTrader5 as mt5
except ImportError:
    sys.exit("MetaTrader5 package is missing. Install it with:  pip install MetaTrader5")

DEFAULT_SYMBOLS = [
    "XAUUSD", "XAGUSD", "EURUSD", "GBPUSD", "USDJPY",
    "AUDUSD", "USDCAD", "DJ30", "NAS100", "BTCUSD",
]
DEFAULT_TIMEFRAMES = ["M1", "M5", "M10", "M15", "M30", "H1", "H4", "D1"]

# timeframe -> (MT5 constant name, years back to try, days per request chunk)
TF_CONFIG = {
    "M1":  ("TIMEFRAME_M1", 1, 7),
    "M5":  ("TIMEFRAME_M5", 3, 30),
    "M10": ("TIMEFRAME_M10", 5, 60),
    "M15": ("TIMEFRAME_M15", 5, 90),
    "M30": ("TIMEFRAME_M30", 6, 180),
    "H1":  ("TIMEFRAME_H1", 8, 365),
    "H4":  ("TIMEFRAME_H4", 10, 730),
    "D1":  ("TIMEFRAME_D1", 15, 3650),
}
MAX_EMPTY_CHUNKS = 4


def resolve_symbol(base):
    """Return the broker symbol name for `base`, or None."""
    info = mt5.symbol_info(base)
    if info is not None:
        return base
    candidates = mt5.symbols_get(f"{base}*") or mt5.symbols_get(f"*{base}*") or []
    if not candidates:
        return None
    candidates = sorted(candidates, key=lambda s: len(s.name))
    return candidates[0].name


def download_timeframe(broker_symbol, tf_name, years_override=None):
    const_name, years, chunk_days = TF_CONFIG[tf_name]
    timeframe = getattr(mt5, const_name)
    years = years_override or years
    end = datetime.now(timezone.utc)
    start_limit = end - timedelta(days=int(years * 365))
    frames = []
    empty_in_row = 0
    current_end = end
    while current_end > start_limit:
        current_start = max(current_end - timedelta(days=chunk_days), start_limit)
        rates = mt5.copy_rates_range(broker_symbol, timeframe, current_start, current_end)
        if rates is not None and len(rates) > 0:
            frames.append(pd.DataFrame(rates))
            empty_in_row = 0
        else:
            empty_in_row += 1
            if empty_in_row >= MAX_EMPTY_CHUNKS:
                break
        current_end = current_start
        time.sleep(0.05)
    if not frames:
        return None
    df = pd.concat(frames, ignore_index=True)
    df = df.drop_duplicates(subset="time").sort_values("time").reset_index(drop=True)
    df = closed_history(df, tf_name, end.timestamp())
    df["time_raw"] = df["time"]
    return df


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--symbols", nargs="+", default=DEFAULT_SYMBOLS)
    ap.add_argument("--timeframes", nargs="+", default=DEFAULT_TIMEFRAMES, choices=list(TF_CONFIG))
    ap.add_argument("--years", type=float, default=None, help="override years back for every timeframe")
    ap.add_argument("--out", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "history"))
    ap.add_argument("--force", action="store_true", help="re-download existing files")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    if not mt5.initialize():
        sys.exit(f"MT5 initialize failed: {mt5.last_error()}")
    print("Connected:", mt5.terminal_info().name if mt5.terminal_info() else "MT5")

    manifest, specs = [], []
    for base in args.symbols:
        broker = resolve_symbol(base)
        if broker is None:
            print(f"[{base}] not found on this broker, skipped")
            manifest.append(dict(symbol=base, broker_symbol="", timeframe="", status="NO_SYMBOL", rows=0, first="", last=""))
            continue
        mt5.symbol_select(broker, True)
        info = mt5.symbol_info(broker)
        if info is not None:
            specs.append(dict(
                symbol=base, broker_symbol=broker, point=info.point, digits=info.digits,
                tick_size=info.trade_tick_size, tick_value=info.trade_tick_value,
                contract_size=info.trade_contract_size, volume_min=info.volume_min,
                volume_step=info.volume_step, volume_max=info.volume_max,
            ))
        print(f"[{base}] broker symbol: {broker}")
        safe_base = safe_symbol_filename(base)
        for tf in args.timeframes:
            path = os.path.join(args.out, f"{safe_base}_{tf}.csv")
            if os.path.exists(path) and not args.force:
                df = safe_read_csv(path)
                status = "OK(existing; unverified)" if len(df) else "NO_DATA"
                print(f"  {tf}: existing file not verified, {len(df)} rows (use --force to refresh)")
            else:
                df = download_timeframe(broker, tf, args.years)
                if df is None or df.empty:
                    print(f"  {tf}: no data")
                    manifest.append(dict(symbol=base, broker_symbol=broker, timeframe=tf, status="NO_DATA", rows=0, first="", last=""))
                    continue
                df.to_csv(path, index=False)
                status = "OK"
                print(f"  {tf}: {len(df)} rows saved")
            if df is None or df.empty or "time" not in df.columns:
                manifest.append(dict(symbol=base, broker_symbol=broker, timeframe=tf, status="NO_DATA", rows=0, first="", last=""))
                continue
            first = pd.to_datetime(df["time"].iloc[0], unit="s")
            last = pd.to_datetime(df["time"].iloc[-1], unit="s")
            manifest.append(dict(symbol=base, broker_symbol=broker, timeframe=tf,
                                 status=status, rows=len(df), first=first, last=last))
    mt5.shutdown()

    merge_csv_records(os.path.join(args.out, "download_manifest.csv"), manifest, ("symbol", "timeframe"), MANIFEST_COLUMNS)
    merge_csv_records(os.path.join(args.out, "symbol_specs.csv"), specs, ("symbol",), SPEC_COLUMNS)
    ok = sum(1 for m in manifest if m["status"].startswith("OK"))
    print(f"\nDone: {ok} files ready in {args.out}")


if __name__ == "__main__":
    main()
