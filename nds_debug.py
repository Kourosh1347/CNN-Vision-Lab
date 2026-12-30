"""Read-only inspection of the live polynomial engine; never changes signals."""
import numpy as np
from true_nds_engine import NDS_Nodal_Engine


def inspect_nodes(chart, k, start_time=None, offset=0, window=20):
    candles = list(chart.get("candles", []))
    if len(candles) < 4:
        return {"candles": [], "error": "At least four candles are needed for a cubic fit"}
    count = min(300, len(candles))
    start = max(0, len(candles) - count)
    if start_time is not None:
        start = next((i for i, bar in enumerate(candles) if bar["time"] >= start_time), start)
    start = min(max(0, start), len(candles) - count)
    scope = candles[start:start + count]
    window = min(count, max(4, min(100, window)))
    offset = max(0, min(offset, count - window))
    engine = NDS_Nodal_Engine(polynomial_degree=3, k=k)

    def fit(begin, length):
        try:
            prices = np.array([bar["close"] for bar in candles[begin:begin + length]], dtype=float)
        except KeyError as exc:
            raise ValueError(f"Missing candle field: {exc}") from exc
        if not np.isfinite(prices).all():
            raise ValueError("Non-finite close prices")
        _, polynomial = engine.fit_continuous_wave(prices)
        details = dict(engine.last_debug)
        details["candidates"] = [{**node, "index": begin - start + node["t"]}
                                 for node in details["candidates"]]
        return details, polynomial

    selected, polynomial = fit(start + offset, window)
    selected["offset"] = offset
    selected["curve"] = [{"index": float(offset + t), "value": float(polynomial(t))}
                         for t in np.linspace(0, window - 1, 160)]
    window_fits = []
    fit_lengths = [length for length in (9, 13, 21) if length <= count]
    fit_offset = min(offset, max(0, count - max(fit_lengths))) if fit_lengths else 0
    for length in fit_lengths:
        details, fitted = fit(start + fit_offset, length)
        details.update({"N": length, "offset": fit_offset})
        details["curve"] = [{"index": float(fit_offset + t), "value": float(fitted(t))}
                             for t in np.linspace(0, length - 1, 120)]
        for candidate in details["candidates"]:
            candidate.update({"window": length, "window_start": fit_offset,
                              "window_end": fit_offset + length - 1,
                              "window_end_time": scope[fit_offset + length - 1]["time"]})
        window_fits.append(details)
    if "polynomial_candidates" in chart:
        rolling = []
        for item in chart.get("polynomial_candidates", []):
            if not start <= item["index"] < start + count:
                continue
            rolling.append({**item,
                            "index": float(item["index"] - start),
                            "window_start": int(item["window_start"] - start),
                            "window_end": int(item["window_end"] - start)})
        overlay = [{**item, "index": float(item["index"] - start)}
                   for item in chart.get("polynomial_overlay", [])
                   if start <= item["index"] < start + count]
    else:
        rolling = []
        by_window = {9: [], 13: [], 21: []}
        for length in (9, 13, 21):
            if count < length:
                continue
            win_starts = list(range(0, count - length + 1, 5))
            if win_starts[-1] != count - length:
                win_starts.append(count - length)
            for ws in win_starts:
                details, _ = fit(start + ws, length)
                we = ws + length - 1
                we_time = scope[we]["time"]
                for cand in details["candidates"]:
                    in_mid = 0.2 * (length - 1) <= cand["t"] <= 0.8 * (length - 1)
                    status = "CANDIDATE" if cand["status"] == "PASS_HESS" and in_mid else ("EDGE_ROOT" if cand["status"] == "PASS_HESS" else cand["status"])
                    item = {**cand, "window": length, "window_start": ws, "window_end": we,
                            "window_end_time": we_time, "sigma": details["sigma"],
                            "epsilon": details["epsilon"], "status": status}
                    rolling.append(item)
                    if status == "CANDIDATE":
                        by_window[length].append(item)
        overlay = []
        for base in by_window[9]:
            supports = [9]
            for length in (13, 21):
                if any(c["type"] == base["type"] and abs(c["index"] - base["index"]) <= 3.0 for c in by_window[length]):
                    supports.append(length)
            overlay.append({
                **base,
                "score": len(supports),
                "support_windows": supports,
                "status": "OVERLAY_PASS" if len(supports) >= 2 else "LOW_CONSENSUS",
            })
    positions = {bar["time"]: i for i, bar in enumerate(scope)}
    final = [{**node, "index": positions[node["time"]]}
             for node in chart.get("polynomial_swings", []) if node["time"] in positions]
    return {"candles": scope, "start": start, "total": len(candles),
            "start_time": scope[0]["time"], "k": k, "selected": selected,
            "rolling": rolling, "overlay": overlay, "final": final,
            "window_fits": window_fits,
            "rolling_windows": [9, 13, 21], "step": 5,
            "note": "Rolling candidates show the live engine's W=9/13/21 fits (step=5); final nodes require W9 plus at least one same-type W13/W21 match within three bars. Windows use later candles, so these are delayed confirmations."}
