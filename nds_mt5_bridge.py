#!/usr/bin/env python3
"""
CNN Vision Lab - Live MT5 Bridge, XRAY Inspection & GASF/CNN Server
===================================================================
Lightweight read-only market data server for:
- Live MT5 candlesticks (Candles, Renko, Heikin Ashi, Point & Figure)
- Chart drawing tools and indicators (VWAP, Regression Channel, FVG, OB)
- XRAY polynomial / V3 node inspection
- GASF / CNN prediction, similarity search, sample capture, and Colab export
- MT5 historical data downloader
"""

import json
import math
import os
import sys
import threading
import time
import urllib.parse
import webbrowser
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import MetaTrader5 as mt5
import numpy as np
import pandas as pd

from history_download_service import HistoryDownloadService

_DIR = os.path.dirname(os.path.abspath(__file__))
MT5_LOCK = threading.RLock()
STATE_LOCK = threading.RLock()
HISTORY_DOWNLOAD = HistoryDownloadService(mt5, os.path.join(_DIR, "history"), mt5_lock=MT5_LOCK)
AMT_SERVICE = None
AMT_SERVICE_LOCK = threading.Lock()
OUTCOME_SERVICE = None
OUTCOME_SERVICE_LOCK = threading.Lock()
SETTINGS_FILE = os.path.join(_DIR, "nds_dashboard_settings.json")
PORT = int(os.environ.get("CNN_VISION_PORT", "8083"))
UPDATE_SEC = 10


def broker_point(symbol, required=False):
    import csv
    with MT5_LOCK:
        info = mt5.symbol_info(symbol)
    point = float(info.point) if info and info.point else None
    specs = Path(_DIR, 'history', 'symbol_specs.csv')
    if point is None and specs.is_file():
        with specs.open(encoding='utf-8-sig', newline='') as file:
            for row in csv.DictReader(file):
                if symbol.casefold() in (row.get('symbol', '').casefold(), row.get('broker_symbol', '').casefold()):
                    point = float(row['point'])
                    break
    if point is None and required and symbol.upper() != 'XAUUSD':
        raise ValueError(f'Broker point size unavailable for {symbol}. Connect MT5 or download history with symbol specifications.')
    point = point or 0.01
    if not 0 < point < float('inf'):
        raise ValueError('Invalid broker point size.')
    return point

TIMEFRAMES = [
    (mt5.TIMEFRAME_M1, "M1", 2000),
    (mt5.TIMEFRAME_M3, "M3", 1500),
    (mt5.TIMEFRAME_M5, "M5", 1000),
    (mt5.TIMEFRAME_M10, "M10", 800),
    (mt5.TIMEFRAME_M12, "M12", 800),
    (mt5.TIMEFRAME_M15, "M15", 800),
    (mt5.TIMEFRAME_M30, "M30", 500),
    (mt5.TIMEFRAME_H1, "H1", 500),
    (mt5.TIMEFRAME_H4, "H4", 500),
]

STATIC_JS_ROUTES = {
    "/language.js",
    "/renko_chart.js",
    "/chart_drawing_tools.js",
    "/nds_debug.js",
    "/gasf_view.js",
    "/murrey_math.js",
    "/gasf_visual.js",
    "/live_cubic.js",
    "/history_download.js",
    "/chart_indicators.js",
    "/goa_panel.js",
    "/goa_report.js",
    "/amt_learning.js",
    "/amt_chart.js",
    "/market_kmeans.js",
    "/market_outcomes.js",
}


def get_amt_service():
    global AMT_SERVICE
    with AMT_SERVICE_LOCK:
        if AMT_SERVICE is None:
            from amt_learning import AMTLearningService
            AMT_SERVICE = AMTLearningService(HISTORY_DOWNLOAD, os.path.join(_DIR, "history"))
        return AMT_SERVICE


def get_outcome_service():
    global OUTCOME_SERVICE
    with OUTCOME_SERVICE_LOCK:
        if OUTCOME_SERVICE is None:
            from market_outcomes import OutcomeService
            OUTCOME_SERVICE = OutcomeService(os.path.join(_DIR, 'history'))
        return OUTCOME_SERVICE

GLOBAL_STATUS = {}
GLOBAL_CANDLES = {}
SCAN_REVISION = 0
LAST_SCAN_SEC = 0.0

SETTINGS_LOCK = threading.Lock()
NDS_CURVATURE_K = 1.0

VWAP_DATA_CACHE = {}
VWAP_DATA_LOCK = threading.Lock()


def load_settings():
    global NDS_CURVATURE_K
    try:
        with open(SETTINGS_FILE, "r", encoding="utf-8") as f:
            saved = json.load(f)
        if not isinstance(saved, dict):
            return
        curvature_k = float(saved.get("nds_curvature_k", NDS_CURVATURE_K))
        if np.isfinite(curvature_k) and curvature_k > 0:
            NDS_CURVATURE_K = curvature_k
    except (OSError, ValueError, TypeError, json.JSONDecodeError):
        pass


def current_settings():
    with SETTINGS_LOCK:
        return {"nds_curvature_k": NDS_CURVATURE_K}


def save_settings(curvature_k):
    global NDS_CURVATURE_K
    with SETTINGS_LOCK:
        value = float(curvature_k)
        if not np.isfinite(value) or value <= 0:
            raise ValueError("Curvature k must be finite and greater than zero")
        NDS_CURVATURE_K = value
        payload = {"nds_curvature_k": NDS_CURVATURE_K}
        with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2)
        return payload


load_settings()


def fetch(symbol: str, tf: int, n: int):
    with MT5_LOCK:
        rates = mt5.copy_rates_from_pos(symbol, tf, 0, n)
    if rates is None or len(rates) == 0:
        return None
    df = pd.DataFrame(rates)
    df["time_raw"] = df["time"]
    df["time"] = pd.to_datetime(df["time"], unit="s")
    return df


def get_dash_html():
    html_path = os.path.join(_DIR, "dashboard.html")
    with open(html_path, "r", encoding="utf-8") as f:
        return f.read()


def indicator_vwap_data(symbol, tf, first):
    """Read OHLC history from a complete weekly anchor; never submit orders."""
    timeframe = next((value for value, label, _ in TIMEFRAMES if label == tf), None)
    with MT5_LOCK:
        symbol_exists = bool(symbol) and mt5.symbol_info(symbol) is not None
    if timeframe is None or not symbol_exists:
        raise ValueError("Invalid indicator symbol/timeframe")
    now = int(time.time())
    first = int(first)
    if not now - 366 * 86400 <= first <= now + 2 * 86400:
        raise ValueError("Indicator history must start within the last year")
    day = first // 86400
    start = (day - (day + 3) % 7) * 86400  # Monday 00:00 UTC.
    key = (symbol, tf, start)
    with VWAP_DATA_LOCK:
        cached = VWAP_DATA_CACHE.get(key)
        if cached and now - cached[0] < 10:
            return cached[1]
        with MT5_LOCK:
            rates = mt5.copy_rates_range(
                symbol,
                timeframe,
                datetime.fromtimestamp(start, timezone.utc),
                datetime.fromtimestamp(max(now, first) + 86400, timezone.utc),
            )
        if rates is None or not len(rates):
            raise RuntimeError("VWAP history is unavailable in MT5")
        candles = [
            {
                "time": int(row["time"]),
                "open": float(row["open"]),
                "high": float(row["high"]),
                "low": float(row["low"]),
                "close": float(row["close"]),
                "volume": float(row["tick_volume"]),
            }
            for row in rates
        ]
        result = {"candles": candles, "anchor_start": start, "symbol": symbol, "tf": tf}
        if len(VWAP_DATA_CACHE) > 60:
            VWAP_DATA_CACHE.clear()
        VWAP_DATA_CACHE[key] = (now, result)
        return result


class APIServer(BaseHTTPRequestHandler):
    def log_message(self, format, *args):
        print(f"[HTTP] {self.address_string()} - {format % args}")

    def _send_json(self, payload, status=200, allow_nan=True):
        body = json.dumps(payload, ensure_ascii=False, allow_nan=allow_nan, default=str).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _check_post_json(self, max_length):
        origin = self.headers.get("Origin")
        if origin and origin not in (f"http://127.0.0.1:{PORT}", f"http://localhost:{PORT}"):
            raise ValueError("Untrusted request origin")
        if not self.headers.get("Content-Type", "").startswith("application/json"):
            raise ValueError("JSON request required")
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= max_length:
            raise ValueError("Invalid request length")
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == '/api/market-outcomes/spec':
            try:
                import csv
                symbol = urllib.parse.parse_qs(parsed.query).get('symbol', [''])[0].strip()
                if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
                    raise ValueError('Select a valid broker symbol.')
                with MT5_LOCK:
                    info = mt5.symbol_info(symbol)
                    account = mt5.account_info()
                if info and info.point and info.trade_tick_size:
                    spec = {'point': float(info.point), 'digits': int(info.digits),
                            'tick_size': float(info.trade_tick_size), 'tick_value': float(info.trade_tick_value),
                            'currency': str(account.currency) if account else '', 'source': 'broker'}
                else:
                    with open(Path(_DIR, 'history', 'symbol_specs.csv'), encoding='utf-8-sig', newline='') as source:
                        row = next((item for item in csv.DictReader(source) if symbol.casefold() in (item.get('symbol', '').casefold(), item.get('broker_symbol', '').casefold())), None)
                    if not row:
                        raise ValueError(f'{symbol} broker specifications are unavailable.')
                    spec = {'point': float(row['point']), 'digits': int(row['digits']),
                            'tick_size': float(row['tick_size']), 'tick_value': float(row['tick_value']),
                            'currency': '', 'source': 'saved'}
                spec['suggested_pip_size'] = spec['point'] * (10 if spec['digits'] in (3, 5) else 1)
                self._send_json(spec, 200, allow_nan=False)
            except Exception as error:
                self._send_json({'error': str(error)}, 503)
            return

        if path == '/api/market-outcomes/status':
            self._send_json(get_outcome_service().status(), 200, allow_nan=False)
            return

        if path == '/api/market-outcomes/live':
            try:
                query = urllib.parse.parse_qs(parsed.query)
                symbol = query.get('symbol', [''])[0].strip()
                timeframe = query.get('timeframe', ['M15'])[0].strip().upper()
                timeframe_value = next((value for value, name, _ in TIMEFRAMES if name == timeframe), None)
                if timeframe_value is None:
                    raise ValueError('Unsupported chart timeframe.')
                state = get_outcome_service().status()
                if not state.get('result') or state['result']['symbol'].casefold() != symbol.casefold() or state['result'].get('timeframe', 'M15') != timeframe:
                    raise ValueError('Train the outcome model for the selected symbol and timeframe first.')
                with MT5_LOCK:
                    terminal = mt5.terminal_info()
                    rates = mt5.copy_rates_from_pos(symbol, timeframe_value, 1, 800) if terminal and terminal.connected else None
                    profile_rates = mt5.copy_rates_from_pos(symbol, mt5.TIMEFRAME_M15, 1, 800) if terminal and terminal.connected and timeframe != 'M15' else None
                if rates is None or len(rates) == 0:
                    raise ValueError(f'MT5 is disconnected or {symbol} {timeframe} candles are unavailable.')
                if timeframe != 'M15' and (profile_rates is None or len(profile_rates) == 0):
                    raise ValueError(f'{symbol} M15 profile candles are unavailable.')
                result = get_outcome_service().live(rates, profile_rates)
                from amt_learning import TIMEFRAME_SECONDS
                result['age_seconds'] = max(0, int(time.time()) - result['latest_time'] - TIMEFRAME_SECONDS[timeframe])
                self._send_json(result, 200, allow_nan=False)
            except Exception as error:
                self._send_json({'error': str(error)}, 400, allow_nan=False)
            return

        if path == "/api/amt-learning/status":
            try:
                self._send_json(get_amt_service().status(), 200, allow_nan=False)
            except Exception as error:
                self._send_json({"error": str(error)}, 500)
            return

        if path == "/api/amt-learning/levels":
            try:
                from amt_learning import latest_levels
                query = urllib.parse.parse_qs(parsed.query)
                symbol = query.get('symbol', ['XAUUSD'])[0].strip()
                timeframe = query.get('timeframe', ['M15'])[0].strip().upper()
                if timeframe not in {item[1] for item in TIMEFRAMES}:
                    raise ValueError('Select a supported chart timeframe.')
                session_value = query.get('session', ['1'])[0]
                ib = int(query.get('ib', ['60'])[0])
                from gasf_similar import history_path
                try:
                    data_path = history_path(symbol)
                except FileNotFoundError:
                    job_id = None
                    deadline = time.monotonic() + 180
                    while time.monotonic() < deadline:
                        try:
                            data_path = history_path(symbol)
                            break
                        except FileNotFoundError:
                            state = HISTORY_DOWNLOAD.status()
                            if job_id is not None and state.get('job_id') == job_id and not state.get('running') and state.get('error'):
                                raise ValueError(f"Could not download {symbol} M15 history: {state['error']}")
                            if not state.get('running'):
                                state = HISTORY_DOWNLOAD.start([symbol], ['M15'], force=False, years=1)
                                job_id = state.get('job_id')
                            time.sleep(0.5)
                    else:
                        raise TimeoutError(f'Timed out while downloading {symbol} M15 history from MetaTrader 5.')
                recommendation = None
                if session_value == 'auto':
                    suffix = '' if timeframe == 'M15' else '_' + timeframe
                    report_path = Path(_DIR, 'history', 'amt_learning_report_' + urllib.parse.quote(symbol.upper(), safe='') + suffix + '.json')
                    if not report_path.is_file() and symbol.upper() == 'XAUUSD' and timeframe == 'M15':
                        report_path = Path(_DIR, 'history', 'amt_learning_report.json')
                    if report_path.is_file():
                        try:
                            report = json.loads(report_path.read_text(encoding='utf-8'))
                            recommendation = report.get('session_recommendation')
                        except (OSError, ValueError, TypeError):
                            recommendation = None
                    session = int(recommendation['best_session_start_utc_hour']) if recommendation else 1
                    if recommendation and 'ib_minutes' in recommendation:
                        ib = int(recommendation['ib_minutes'])
                else:
                    session = int(session_value)
                point = broker_point(symbol, required=True)
                result = latest_levels(data_path, session, ib, symbol=symbol, row_size=point * 50)
                result['session_recommendation'] = recommendation
                result['recommendation_available'] = bool(recommendation)
                self._send_json(result, 200, allow_nan=False)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/":
            try:
                body = get_dash_html().encode("utf-8")
            except OSError as error:
                self._send_json({"error": str(error)}, 500)
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if path in STATIC_JS_ROUTES:
            try:
                with open(os.path.join(_DIR, path[1:]), "rb") as source:
                    content = source.read()
            except OSError:
                self.send_response(404)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "application/javascript; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Content-Length", str(len(content)))
            self.end_headers()
            self.wfile.write(content)
            return

        if path == "/lwc.js":
            lwc_path = os.path.join(_DIR, "lwc.js")
            if os.path.exists(lwc_path):
                with open(lwc_path, "rb") as f:
                    content = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/javascript; charset=utf-8")
                self.send_header("Content-Length", str(len(content)))
                self.end_headers()
                self.wfile.write(content)
            else:
                self.send_response(404)
                self.end_headers()
            return

        if path == "/api/status":
            with STATE_LOCK:
                payload = {
                    "_meta": {"scan_sec": LAST_SCAN_SEC, "scan_revision": SCAN_REVISION},
                    "data": dict(GLOBAL_STATUS),
                }
            self._send_json(payload)
            return

        if path == "/api/candles":
            qs = urllib.parse.parse_qs(parsed.query)
            sym = qs.get("sym", [""])[0]
            tf = qs.get("tf", [""])[0]
            with STATE_LOCK:
                data = GLOBAL_CANDLES.get(f"{sym}_{tf}", {"candles": []})
            self._send_json(data)
            return

        if path == "/api/market-kmeans":
            try:
                from market_kmeans import cluster_market

                qs = urllib.parse.parse_qs(parsed.query)
                symbol = qs.get("symbol", [""])[0].strip()
                timeframe = qs.get("timeframe", [""])[0].strip().upper()
                if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
                    raise ValueError("Select a valid market symbol.")
                if timeframe not in {item[1] for item in TIMEFRAMES}:
                    raise ValueError("Select a supported chart timeframe.")
                clusters = int(qs.get("k", ["4"])[0])
                lookback = int(qs.get("lookback", ["500"])[0])
                with STATE_LOCK:
                    chart = GLOBAL_CANDLES.get(f"{symbol}_{timeframe}", {})
                    candles = list(chart.get("candles", []))
                result = cluster_market(candles, clusters, lookback)
                result.update({"symbol": symbol, "timeframe": timeframe})
                self._send_json(result, 200, allow_nan=False)
            except (ValueError, TypeError, OverflowError) as error:
                self._send_json({"error": str(error)}, 400)
            except Exception as error:
                self._send_json({"error": str(error)}, 503)
            return

        if path == "/api/settings":
            self._send_json(current_settings())
            return

        if path == "/api/nds-debug":
            from nds_debug import inspect_nodes

            qs = urllib.parse.parse_qs(parsed.query)
            try:
                sym, tf = qs.get("sym", [""])[0], qs.get("tf", [""])[0]
                start_time = int(qs["start_time"][0]) if "start_time" in qs else None
                mode = qs.get("mode", ["v3"])[0]
                if mode not in ("live", "v3"):
                    raise ValueError("mode must be live or v3")
                inspector = inspect_nodes
                extra = {}
                if mode == "v3":
                    from nodes_v3_debug import inspect_nodes as inspector

                    extra["score"] = int(qs.get("score", ["2"])[0])
                with STATE_LOCK:
                    chart = GLOBAL_CANDLES.get(f"{sym}_{tf}", {})
                result = inspector(
                    chart,
                    current_settings()["nds_curvature_k"],
                    start_time,
                    int(qs.get("offset", [0])[0]),
                    int(qs.get("window", [21])[0]),
                    **extra,
                )
                self._send_json(result, 200, allow_nan=False)
            except (ValueError, TypeError, KeyError, IndexError, np.linalg.LinAlgError) as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/indicator-vwap":
            qs = urllib.parse.parse_qs(parsed.query)
            try:
                payload = indicator_vwap_data(
                    qs.get("sym", [""])[0],
                    qs.get("tf", [""])[0],
                    qs.get("from", [int(time.time()) - 7 * 86400])[0],
                )
                self._send_json(payload, 200, allow_nan=False)
            except (ValueError, TypeError) as error:
                self._send_json({"error": str(error)}, 400)
            except Exception as error:
                self._send_json({"error": str(error)}, 503)
            return

        if path == "/api/gasf-visual-history":
            try:
                from gasf_similar import history, history_path

                qs = urllib.parse.parse_qs(parsed.query)
                source = qs.get("source", ["downloaded"])[0]
                symbol = qs.get("symbol", ["XAUUSD"])[0].strip()
                if qs.get("timeframe", ["M15"])[0].upper() != "M15":
                    raise ValueError("Visual Review requires M15 history.")
                data_path = history_path(symbol, source)
                frame, _, atr = history(data_path)
                try:
                    point = broker_point(symbol, required=True)
                except ValueError:
                    point = None
                rows = [
                    {
                        "time": int(row.time),
                        "open": float(row.open),
                        "high": float(row.high),
                        "low": float(row.low),
                        "close": float(row.close),
                        "volume": float(getattr(row, "tick_volume", 0)),
                        "atr": float(atr[index]) if np.isfinite(atr[index]) else None,
                    }
                    for index, row in enumerate(frame.itertuples())
                ]
                self._send_json(
                    {
                        "symbol": symbol,
                        "timeframe": "M15",
                        "point": point,
                        "source": str(data_path.relative_to(_DIR)),
                        "bars": rows,
                    },
                    200,
                )
            except (OSError, ValueError, KeyError) as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/gasf-training-examples":
            try:
                from gasf_similar import history, history_path

                qs = urllib.parse.parse_qs(parsed.query)
                symbol = qs.get('symbol', ['XAUUSD'])[0].strip()
                if qs.get('timeframe', ['M15'])[0].upper() != 'M15':
                    raise ValueError('Training examples require M15 history.')
                frame, _, atr = history(history_path(symbol))
                close = frame["close"].to_numpy(dtype=float)
                candidates = {"Buy": [], "Sell": [], "Neutral": []}
                for end in range(31, len(frame) - 20):
                    if not np.isfinite(atr[end]) or atr[end] <= 0:
                        continue
                    move = close[end + 20] - close[end]
                    threshold = 0.5 * atr[end]
                    label = "Buy" if move > threshold else "Sell" if -move > threshold else "Neutral"
                    candidates[label].append(end)
                examples = []
                for label, indices in candidates.items():
                    if not indices:
                        continue
                    end = indices[len(indices) // 2]
                    bars = frame.iloc[end - 31 : end + 21]
                    examples.append({
                        "label": label,
                        "end_time": int(frame.iloc[end]["time"]),
                        "entry": float(close[end]),
                        "future_close": float(close[end + 20]),
                        "atr": float(atr[end]),
                        "threshold": float(0.5 * atr[end]),
                        "bars": [
                            {
                                "time": int(row.time),
                                "open": float(row.open),
                                "high": float(row.high),
                                "low": float(row.low),
                                "close": float(row.close),
                            }
                            for row in bars.itertuples()
                        ],
                    })
                if not examples:
                    raise ValueError("Not enough valid historical candles for examples.")
                self._send_json({"examples": examples, "window": 32, "horizon": 20, "cost": 0}, 200)
            except (OSError, ValueError, KeyError) as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/gasf-history-info":
            try:
                import pandas as pd
                qs = urllib.parse.parse_qs(parsed.query)
                symbol = qs.get('symbol', [''])[0].strip()
                if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
                    raise ValueError('Invalid symbol.')
                if qs.get('timeframe', ['M15'])[0].upper() != 'M15':
                    raise ValueError('History summary currently requires M15 candles.')
                from gasf_similar import history_path
                try:
                    data_path = history_path(symbol)
                except FileNotFoundError:
                    legacy = Path(_DIR, 'XAUUSD_M15_History.csv')
                    if symbol.upper() != 'XAUUSD' or not legacy.is_file():
                        raise
                    data_path = legacy
                frame = pd.read_csv(data_path, usecols=['time', 'open', 'high', 'low', 'close'])
                for name in ('time', 'open', 'high', 'low', 'close'):
                    frame[name] = pd.to_numeric(frame[name], errors='coerce')
                frame = frame.dropna(subset=['time', 'open', 'high', 'low', 'close'])
                frame = frame[np.isfinite(frame[['time', 'open', 'high', 'low', 'close']].to_numpy(dtype=float)).all(axis=1)]
                frame = frame.sort_values('time').drop_duplicates('time').reset_index(drop=True)
                if frame.empty:
                    raise ValueError('No valid M15 history rows found.')
                times = frame.time.to_numpy(dtype=np.int64)
                self._send_json({
                    'symbol': symbol,
                    'timeframe': 'M15',
                    'bars': int(len(frame)),
                    'first_time': int(times[0]),
                    'last_time': int(times[-1]),
                    'source': str(data_path.relative_to(_DIR)),
                }, 200)
            except (OSError, ValueError, KeyError) as error:
                self._send_json({'error': str(error)}, 400)
            return

        if path == "/api/symbol-point":
            try:
                symbol = urllib.parse.parse_qs(parsed.query).get('symbol', [''])[0].strip()
                if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
                    raise ValueError('Invalid symbol.')
                self._send_json({'symbol': symbol, 'point': broker_point(symbol, required=True)}, 200)
            except (ValueError, OSError) as error:
                self._send_json({'error': str(error)}, 400)
            return

        if path == "/api/selected-gasf-model":
            try:
                from selected_gasf_predict import MODEL, get_model, model_path, weight_summary
                qs = urllib.parse.parse_qs(parsed.query)
                symbol = qs.get('symbol', ['XAUUSD'])[0]
                path_for_symbol = model_path(symbol)
                if not path_for_symbol.is_file() and not (symbol.strip().upper() == 'XAUUSD' and MODEL.is_file()):
                    self._send_json({'available': False, 'model': None, 'weight_summary': None}, 200)
                    return
                metadata, weights = get_model(symbol)
                self._send_json({'available': True, 'model': metadata, 'weight_summary': weight_summary(metadata, weights)}, 200)
            except Exception as error:
                self._send_json({'error': str(error)}, 400)
            return

        if path == "/api/goa-notebook":
            try:
                from goa_notebook import build_goa_notebook
                from history_download_service import safe_symbol_filename
                qs = urllib.parse.parse_qs(parsed.query)
                symbol = qs.get('symbol', [''])[0].strip()
                if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
                    raise ValueError('Invalid symbol.')
                timeframe = qs.get('timeframe', ['M15'])[0].upper()
                if timeframe not in {item[1] for item in TIMEFRAMES}:
                    raise ValueError('Select a supported chart timeframe.')
                adr = float(qs.get('adr_multiplier', ['0.1'])[0])
                budget = int(qs.get('budget', ['6'])[0])
                population = int(qs.get('population', ['3'])[0])
                epochs = int(qs.get('epochs', ['1'])[0])
                if not math.isfinite(adr) or not 0 < adr <= 2 or not 3 <= budget <= 50 or not 2 <= population <= budget or not 1 <= epochs <= 20:
                    raise ValueError('Invalid ADR percentage, trial budget, population or epochs.')
                history_dir = Path(_DIR, 'history')
                history_path = next((item for item in history_dir.glob('*.csv') if item.name.casefold() == (safe_symbol_filename(symbol) + '_' + timeframe + '.csv').casefold()), None)
                if history_path is None and symbol.upper() == 'XAUUSD' and timeframe == 'M15':
                    history_path = Path(_DIR, 'XAUUSD_M15_History.csv')
                if history_path is None or not history_path.is_file():
                    raise ValueError(f'Download {symbol} {timeframe} history first using History Download.')
                notebook = build_goa_notebook(symbol, history_path.read_bytes(), adr, budget, population, epochs, timeframe=timeframe)
                body = json.dumps(notebook, ensure_ascii=False).encode('utf-8')
                filename = 'GOA_Research_' + urllib.parse.quote(symbol, safe='') + '_' + timeframe + '.ipynb'
                self.send_response(200)
                self.send_header('Content-Type', 'application/x-ipynb+json')
                self.send_header('Content-Disposition', f'attachment; filename="{filename}"')
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except (OSError, ValueError, OverflowError) as error:
                self._send_json({'error': str(error)}, 400)
            return

        if path == "/api/colab-ab-notebook":
            try:
                qs = urllib.parse.parse_qs(parsed.query)
                symbol = qs.get('symbol', ['XAUUSD'])[0].strip()
                if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
                    raise ValueError('Invalid broker symbol')
                if qs.get('timeframe', ['M15'])[0].upper() != 'M15':
                    raise ValueError('Training currently requires M15 candles.')
                round_trip_cost = float(qs.get('round_trip_cost_price', ['0.30'])[0])
                if not math.isfinite(round_trip_cost) or not 0 <= round_trip_cost <= 1000:
                    raise ValueError('Round-trip cost must be from 0 to 1000 quote-price units.')
                amt_session = int(qs.get('amt_session_start_utc_hour', ['1'])[0])
                amt_ib = int(qs.get('amt_ib_minutes', ['60'])[0])
                if not 0 <= amt_session <= 23 or amt_ib not in (30, 60, 90, 120):
                    raise ValueError('Invalid AMT session or Initial Balance setting.')
                point = broker_point(symbol, required=True)
                notebook = json.loads(Path(_DIR, 'CNN_Vision_Lab_AB_Colab.ipynb').read_text(encoding='utf-8'))
                for cell in notebook['cells']:
                    source = ''.join(cell.get('source', []))
                    if '# CNN_COMPARISON_SYMBOL' in source:
                        cell['source'] = ['# CNN_COMPARISON_SYMBOL\n', 'SYMBOL = ' + repr(symbol) + '\n', 'TPO_POINT = ' + repr(point) + '\n', 'AMT_ROW_SIZE = TPO_POINT * 50\n', 'ROUND_TRIP_COST_PRICE = ' + repr(round_trip_cost) + '\n', 'AMT_SESSION_START_UTC_HOUR = ' + repr(amt_session) + '\n', 'AMT_IB_MINUTES = ' + repr(amt_ib) + '\n', "print('Symbol:', SYMBOL, '| AMT row size:', AMT_ROW_SIZE, '| AMT session:', AMT_SESSION_START_UTC_HOUR, ':00 UTC | Initial Balance:', AMT_IB_MINUTES, 'min | assumed round-trip cost:', ROUND_TRIP_COST_PRICE)\n"]
                body = json.dumps(notebook, ensure_ascii=False).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/x-ipynb+json')
                self.send_header('Content-Disposition', 'attachment; filename="CNN_Vision_Lab_AMT_Colab.ipynb"')
                self.send_header('Cache-Control', 'no-store')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except (OSError, ValueError, KeyError) as error:
                self._send_json({'error': str(error)}, 500)
            return

        if path == "/api/colab-notebook":
            try:
                import base64
                import gzip

                qs = urllib.parse.parse_qs(parsed.query)
                symbol = qs.get('symbol', ['XAUUSD'])[0].strip()
                if not symbol or len(symbol) > 128 or any(ord(char) < 32 for char in symbol):
                    raise ValueError('Invalid broker symbol')
                if qs.get('timeframe', ['M15'])[0].upper() != 'M15':
                    raise ValueError('Training currently requires M15 candles.')
                selected = qs.get('features', ['close,upper,lower,body'])[0].split(',')
                from train_selected_features import supported_feature, cubic_window
                if not selected or any(not supported_feature(feature) for feature in selected):
                    raise ValueError('Invalid training features')
                if len(selected) != len(set(selected)):
                    raise ValueError('Training features, including cubic windows, must be unique.')
                amt_session = int(qs.get('amt_session_start_utc_hour', ['1'])[0])
                amt_ib = int(qs.get('amt_ib_minutes', ['60'])[0])
                if not 0 <= amt_session <= 23 or amt_ib not in (30, 60, 90, 120):
                    raise ValueError('Invalid AMT session or Initial Balance setting.')
                auto_cubic = qs.get('auto_cubic', ['0'])[0]
                adr_multiplier = float(qs.get('adr_multiplier', ['0.1'])[0])
                round_trip_cost = float(qs.get('round_trip_cost_price', ['0.30'])[0])
                if not math.isfinite(adr_multiplier) or not 0 < adr_multiplier <= 2:
                    raise ValueError('ADR multiplier must be greater than 0 and at most 2.')
                if not math.isfinite(round_trip_cost) or not 0 <= round_trip_cost <= 1000:
                    raise ValueError('Round-trip cost must be from 0 to 1000 quote-price units.')
                if auto_cubic not in ('0', '1') or (auto_cubic == '1' and not 1 <= sum(cubic_window(item) is not None for item in selected) <= 3):
                    raise ValueError('Automatic Cubic search requires one to three Cubic inputs.')
                if qs.get('normalization', ['atr3'])[0] != 'atr3':
                    raise ValueError('Selected-feature training requires fixed ATR normalization')
                notebook = json.loads(Path(_DIR, "CNN_Vision_Lab_Colab.ipynb").read_text(encoding="utf-8"))
                history_dir = Path(_DIR, 'history')
                history_path = next((item for item in history_dir.glob('*.csv') if item.name.casefold() == (symbol + '_M15.csv').casefold()), None)
                if history_path is None and symbol.upper() == 'XAUUSD':
                    history_path = Path(_DIR, 'XAUUSD_M15_History.csv')
                if history_path is None or not history_path.is_file():
                    raise ValueError(f'Download {symbol} M15 history first using History Download.')
                point = broker_point(symbol, required=('tpo' in selected or 'amt' in selected)) or 0.01
                raw_history = history_path.read_bytes()
                encoded = base64.b64encode(gzip.compress(raw_history)).decode("ascii")
                found_history = found_features = False
                for cell in notebook["cells"]:
                    source = "".join(cell.get("source", []))
                    if cell.get("cell_type") == "markdown" and source.startswith("# CNN Vision Lab"):
                        cell["source"] = [
                            source.replace(
                                "Upload the MT5 history CSV when requested.",
                                "The MT5 history is included in this notebook.",
                            )
                        ]
                    if cell.get("cell_type") == "markdown" and source.startswith("## 1. Upload the MT5 history"):
                        cell["source"] = [
                            "## 1. Prepare the MT5 history\n\n"
                            f"The {symbol} M15 history is included in this notebook. "
                            "Uploading it to Colab shares that data with Google.\n"
                        ]
                    if cell.get("cell_type") == "code" and "uploaded = files.upload()" in source:
                        cell["source"] = [
                            "import base64, gzip\n",
                            "Path('history_input.csv').write_bytes(gzip.decompress(base64.b64decode("
                            + repr(encoded)
                            + ")))\n",
                            "print(" + repr(symbol + " M15 history ready.") + ")\n",
                        ]
                        found_history = True
                    if cell.get('cell_type') == 'code' and '# CNN_FEATURES_SELECTION' in source:
                        cell['source'] = ['# CNN_FEATURES_SELECTION\n', 'SYMBOL = ' + repr(symbol) + '\n', 'TPO_POINT = ' + repr(point) + '\n', 'AMT_ROW_SIZE = TPO_POINT * 50\n', 'AUTO_CUBIC = ' + repr(auto_cubic == '1') + '\n', 'ADR_MULTIPLIER = ' + repr(adr_multiplier) + '\n', 'ROUND_TRIP_COST_PRICE = ' + repr(round_trip_cost) + '\n', 'AMT_SESSION_START_UTC_HOUR = ' + repr(amt_session) + '\n', 'AMT_IB_MINUTES = ' + repr(amt_ib) + '\n', 'FEATURES = ' + repr(selected) + '\n', "print('Symbol:', SYMBOL, '| TPO point:', TPO_POINT, '| Features:', ', '.join(FEATURES), '| Auto Cubic:', AUTO_CUBIC, '| ADR multiplier:', ADR_MULTIPLIER, '| AMT row size:', AMT_ROW_SIZE, '| AMT session:', AMT_SESSION_START_UTC_HOUR, ':00 UTC | Initial Balance:', AMT_IB_MINUTES, 'min | assumed round-trip cost:', ROUND_TRIP_COST_PRICE)\n"]
                        found_features = True
                if not found_history or not found_features:
                    raise ValueError("History input cell not found in Colab notebook")
                body = json.dumps(notebook, ensure_ascii=False).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/x-ipynb+json")
                self.send_header("Content-Disposition", 'attachment; filename="CNN_Vision_Lab_Colab.ipynb"')
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
            except (OSError, ValueError, KeyError) as error:
                self._send_json({"error": str(error)}, 500)
            return

        if path in ("/api/history-download/options", "/api/history-download/status"):
            try:
                result = HISTORY_DOWNLOAD.options() if path.endswith("/options") else HISTORY_DOWNLOAD.status()
                self._send_json(result, 200)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        self.send_response(404)
        self.end_headers()

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path

        if path == '/api/market-outcomes':
            try:
                payload = self._check_post_json(4096)
                if not isinstance(payload, dict):
                    raise ValueError('Invalid request.')
                symbol = payload.get('symbol', '')
                if not isinstance(symbol, str) or not symbol.strip():
                    raise ValueError('Select a valid broker symbol.')
                payload['row_size'] = broker_point(symbol.strip(), required=True) * 50
                timeframe = payload.get('timeframe', 'M15')
                if not isinstance(timeframe, str) or timeframe.upper() not in {item[1] for item in TIMEFRAMES}:
                    raise ValueError('Select a supported chart timeframe.')
                self._send_json(get_outcome_service().start(payload, symbol.strip(), timeframe.upper()), 200, allow_nan=False)
            except (ValueError, TypeError, OverflowError) as error:
                self._send_json({'error': str(error)}, 400)
            return

        if path == "/api/amt-learning":
            try:
                payload = self._check_post_json(4096)
                if not isinstance(payload, dict):
                    raise ValueError("Invalid request.")
                session = payload.get('session_start_utc_hour', 1)
                ib = payload.get('ib_minutes', 60)
                if (type(session) is not int and session != 'auto') or type(ib) is not int:
                    raise ValueError('Session must be an hour or auto, and IB must be an integer.')
                symbol = payload.get('symbol', '')
                if not isinstance(symbol, str) or not symbol.strip():
                    raise ValueError('Select a valid broker symbol.')
                timeframe = payload.get('timeframe', 'M15')
                if not isinstance(timeframe, str) or timeframe.upper() not in {item[1] for item in TIMEFRAMES}:
                    raise ValueError('Select a supported chart timeframe.')
                self._send_json(get_amt_service().start(symbol.strip(), session, ib, row_size=broker_point(symbol.strip(), required=True) * 50, timeframe=timeframe.upper()), 200)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/symbols/add":
            try:
                payload = self._check_post_json(2048)
                symbol = payload.get("symbol")
                if not isinstance(symbol, str) or not symbol.strip() or len(symbol) > 128:
                    raise ValueError("Enter a valid broker symbol")
                symbol = symbol.strip()
                with MT5_LOCK:
                    if mt5.symbol_info(symbol) is None:
                        raise ValueError("Symbol not found. Enter the exact broker symbol, including any suffix.")
                    if not mt5.symbol_select(symbol, True):
                        raise ValueError("MetaTrader 5 could not add this symbol: " + str(mt5.last_error()))
                self._send_json({"symbol": symbol}, 200)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/gasf-similar":
            try:
                from gasf_similar import find_similar

                payload = self._check_post_json(30000)
                self._send_json(find_similar(payload), 200, allow_nan=False)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/selected-gasf-model":
            try:
                from selected_gasf_predict import import_model, get_model, weight_summary
                payload = self._check_post_json(7000000)
                metadata = import_model(payload.get('data'))
                _, weights = get_model(metadata['symbol'])
                self._send_json({'model': metadata, 'weight_summary': weight_summary(metadata, weights)}, 200)
            except Exception as error:
                self._send_json({'error': str(error)}, 400)
            return

        if path == "/api/selected-gasf-predict":
            try:
                from selected_gasf_predict import predict
                payload = self._check_post_json(250000)
                self._send_json(predict(payload), 200, allow_nan=False)
            except Exception as error:
                self._send_json({'error': str(error)}, 400)
            return

        if path == "/api/gasf-predict":
            try:
                from gasf_predict import predict

                payload = self._check_post_json(30000)
                self._send_json(predict(payload), 200, allow_nan=False)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/gasf-samples":
            try:
                from gasf_samples import save_sample

                payload = self._check_post_json(3000000)
                self._send_json(save_sample(_DIR, payload), 200)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path in ("/api/history-download", "/api/history-download/status", "/api/history-download/options"):
            try:
                if path.endswith("/status"):
                    result = HISTORY_DOWNLOAD.status()
                elif path.endswith("/options"):
                    result = HISTORY_DOWNLOAD.options()
                else:
                    payload = self._check_post_json(65536)
                    result = HISTORY_DOWNLOAD.start(
                        payload.get("symbols", []),
                        payload.get("timeframes", []),
                        payload.get("force", False),
                        payload.get("years"),
                    )
                self._send_json(result, 200)
            except Exception as error:
                self._send_json({"error": str(error)}, 400)
            return

        if path == "/api/settings":
            try:
                payload = self._check_post_json(4096)
                if not isinstance(payload, dict):
                    raise ValueError("Settings must be a JSON object")
                curvature_k = payload.get("nds_curvature_k", current_settings()["nds_curvature_k"])
                result = save_settings(curvature_k)
                self._send_json(result, 200)
            except (ValueError, TypeError, UnicodeDecodeError, json.JSONDecodeError) as error:
                self._send_json({"error": str(error)}, 400)
            except OSError as error:
                self._send_json({"error": str(error)}, 500)
            return

        self.send_response(404)
        self.end_headers()


def start_server():
    server = ThreadingHTTPServer(("127.0.0.1", PORT), APIServer)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    print(f"\n[HTTP] CNN Vision Lab running at: http://127.0.0.1:{PORT}\n")


def scan_all():
    global GLOBAL_STATUS, GLOBAL_CANDLES, SCAN_REVISION
    try:
        with MT5_LOCK:
            all_syms = mt5.symbols_get()
    except Exception:
        return 0
    if not all_syms:
        return 0

    watch = [s.name for s in all_syms if s.visible]
    temp_status = {}
    candle_count = 0

    for sym in watch:
        temp_status[sym] = {}
        symbol_charts = {}
        try:
            with MT5_LOCK:
                symbol_info = mt5.symbol_info(sym)
            point_size = float(symbol_info.point) if symbol_info and symbol_info.point else 0.00001
            digits = symbol_info.digits if symbol_info else 5
        except Exception:
            point_size = 0.00001
            digits = 5
        pip_size = point_size * (10 if digits in (3, 5) else 1)

        for tf_val, tf_label, n_candles in TIMEFRAMES:
            df = fetch(sym, tf_val, n_candles)
            if df is not None:
                candles = []
                for row in df.itertuples(index=False):
                    volume_value = getattr(row, "tick_volume", getattr(row, "real_volume", 0.0))
                    if pd.isna(volume_value):
                        volume_value = getattr(row, "real_volume", 0.0)
                    spread_value = getattr(row, "spread", 0.0)
                    candle = {
                        "time": int(row.time_raw),
                        "open": float(row.open),
                        "high": float(row.high),
                        "low": float(row.low),
                        "close": float(row.close),
                        "volume": float(volume_value) if pd.notna(volume_value) else 0.0,
                        "spread": float(spread_value) if pd.notna(spread_value) else 0.0,
                    }
                    for optional_feature in ("delta", "cvd", "tpo"):
                        value = getattr(row, optional_feature, None)
                        if value is not None and pd.notna(value):
                            candle[optional_feature] = float(value)
                    candles.append(candle)

                symbol_charts[tf_label] = {
                    "candles": candles,
                    "point": point_size,
                    "pip_size": pip_size,
                }
                temp_status[sym][tf_label] = {
                    "bars": len(candles),
                    "last_bar_time": candles[-1]["time"] if candles else None,
                }
                candle_count += 1
            else:
                with STATE_LOCK:
                    GLOBAL_CANDLES.pop(f"{sym}_{tf_label}", None)
            time.sleep(0.01)

        with STATE_LOCK:
            GLOBAL_CANDLES.update({f"{sym}_{tf}": chart for tf, chart in symbol_charts.items()})

    active_syms = set(watch)
    with STATE_LOCK:
        for key in list(GLOBAL_CANDLES):
            sym = key.rsplit("_", 1)[0]
            if sym not in active_syms:
                GLOBAL_CANDLES.pop(key, None)

        GLOBAL_STATUS = temp_status
        SCAN_REVISION += 1
    return candle_count


def main():
    global LAST_SCAN_SEC
    print("=" * 60)
    print("  CNN Vision Lab  |  Live Chart, XRAY & GASF Desk")
    print("=" * 60)

    with MT5_LOCK:
        ok = mt5.initialize()
        err = mt5.last_error() if not ok else None
    if not ok:
        print(f"[ERROR] MT5 init failed: {err}")
        return 1

    start_server()
    webbrowser.open(f"http://127.0.0.1:{PORT}")

    try:
        while True:
            t0 = time.time()
            with MT5_LOCK:
                term_ok = mt5.terminal_info() is not None
            if not term_ok and not HISTORY_DOWNLOAD.status().get("running"):
                with MT5_LOCK:
                    mt5.shutdown()
                    time.sleep(3)
                    mt5.initialize()

            try:
                with MT5_LOCK:
                    n_syms = len([s for s in (mt5.symbols_get() or []) if s.visible])
            except Exception:
                n_syms = 0

            print(
                f"[{datetime.now().strftime('%H:%M:%S')}] Fetching {n_syms} symbols x {len(TIMEFRAMES)} TF ...",
                end=" ",
                flush=True,
            )
            n_charts = scan_all()
            with STATE_LOCK:
                LAST_SCAN_SEC = round(time.time() - t0, 1)
                scan_sec = LAST_SCAN_SEC
            print(f"done in {scan_sec}s [{n_charts} charts]")

            time.sleep(max(1, UPDATE_SEC - scan_sec))
    except KeyboardInterrupt:
        print("\n[STOPPED] Server shutdown.")
    finally:
        with MT5_LOCK:
            mt5.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
