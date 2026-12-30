import os
import time
from datetime import datetime, timedelta, timezone

import MetaTrader5 as mt5
import pandas as pd

from history_download_service import closed_history, safe_symbol_filename

SYMBOL = "US30"
TIMEFRAME = mt5.TIMEFRAME_M15
YEARS = 5
MAX_EMPTY_CHUNKS = 4


def download_deep_history():
    print(f"Initializing MT5 to download {YEARS} years of {SYMBOL} history...")
    if not mt5.initialize():
        print("MT5 Init Failed:", mt5.last_error())
        return

    try:
        symbol_info = mt5.symbol_info(SYMBOL)
        if symbol_info is None:
            print(f"Symbol {SYMBOL} not found.")
            return
        mt5.symbol_select(SYMBOL, True)

        end_date = datetime.now(timezone.utc)
        start_date = end_date - timedelta(days=YEARS * 365)
        all_rates = []
        empty_chunks = 0
        current_end = end_date
        print(f"Fetching from {start_date.date()} to {end_date.date()} in 30-day chunks...")

        while current_end > start_date:
            current_start = max(current_end - timedelta(days=30), start_date)
            rates = mt5.copy_rates_range(SYMBOL, TIMEFRAME, current_start, current_end)
            if rates is not None and len(rates) > 0:
                all_rates.append(pd.DataFrame(rates))
                empty_chunks = 0
                print(f"  Got {len(rates)} candles for {current_start.date()} to {current_end.date()}")
            else:
                empty_chunks += 1
                print(f"  No data returned for {current_start.date()} to {current_end.date()} (Broker limit reached?)")
                if empty_chunks >= MAX_EMPTY_CHUNKS:
                    break
            current_end = current_start
            time.sleep(0.1)
    finally:
        mt5.shutdown()

    if all_rates:
        df = pd.concat(all_rates, ignore_index=True)
        df = df.drop_duplicates(subset=["time"]).sort_values("time").reset_index(drop=True)
        df = closed_history(df, "M15", end_date.timestamp())
        df["time_raw"] = df["time"]

        out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "history")
        os.makedirs(out_dir, exist_ok=True)
        save_path = os.path.join(out_dir, f"{safe_symbol_filename(SYMBOL)}_M15.csv")
        df.to_csv(save_path, index=False)
        print("=" * 50)
        print(f"DOWNLOAD COMPLETE: {len(df)} closed candles saved to {save_path}")
        print("=" * 50)
    else:
        print("Failed to download any history.")


if __name__ == "__main__":
    download_deep_history()
