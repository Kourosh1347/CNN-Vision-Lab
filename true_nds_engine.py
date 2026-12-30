import numpy as np
import pandas as pd
from scipy.signal import argrelextrema

class NDS_Nodal_Engine:
    def __init__(self, polynomial_degree=3, k=1.0):
        self.degree = polynomial_degree
        self.k = float(k)
        if not np.isfinite(self.k) or self.k <= 0:
            raise ValueError("NDS curvature k must be finite and greater than zero")

    def fit_continuous_wave(self, prices):
        """
        Stage 1: Least-squares continuous fit
        f(t) = a0 + a1*t + a2*t^2 + a3*t^3
        """
        t = np.arange(len(prices))
        # Fit polynomial
        coeffs = np.polyfit(t, prices, self.degree)
        poly = np.poly1d(coeffs)
        
        # Stage 2: First-derivative critical points (f'(t) = 0)
        poly_deriv = poly.deriv()
        roots = poly_deriv.roots
        
        # Filter real roots within our time window
        real_roots = [r.real for r in roots if np.iscomplex(r) == False and 0 <= r.real <= len(prices)-1]
        
        nodes = []
        # Stage 3: adaptive dead zone, with t measured in candle indices.
        N = len(prices)
        sigma = float(np.std(prices, ddof=1)) if N > 1 else 0.0
        epsilon = self.k * sigma / (N ** 2)
        poly_deriv2 = poly_deriv.deriv()
        self.last_debug = {"N": N, "sigma": sigma, "epsilon": epsilon,
                           "k": self.k, "coefficients": coeffs.tolist(), "candidates": []}
        
        for rt in real_roots:
            second_deriv = poly_deriv2(rt)
            accepted = abs(second_deriv) > epsilon
            self.last_debug["candidates"].append({
                "t": float(rt), "price": float(poly(rt)),
                "f_prime": float(poly_deriv(rt)), "f_second": float(second_deriv),
                "type": "PEAK" if second_deriv < 0 else "TROUGH",
                "status": "PASS_HESS" if accepted else "FAIL_HESS",
            })
            if second_deriv < -epsilon:
                node_type = "PEAK"
            elif second_deriv > epsilon:
                node_type = "TROUGH"
            else:
                continue
            nodes.append({"t": rt, "price": poly(rt), "type": node_type})
                
        return nodes, poly
        
    def amplitude_confirmation(self, df, theoretical_nodes, future_bars=0):
        """
        Stage 4: Causal amplitude confirmation against realized high/low
        """
        if df is None or len(df) == 0:
            return []
        confirmed_nodes = []
        highs = df['high'].to_numpy(dtype=float)
        lows = df['low'].to_numpy(dtype=float)
        for n in theoretical_nodes:
            idx = max(0, min(len(df) - 1, int(round(n["t"]))))
            start_idx = max(0, idx - 2)
            end_idx = min(len(df) - 1, idx + max(0, int(future_bars)))
            if n["type"] == "PEAK":
                window_vals = highs[start_idx:end_idx + 1]
                if not np.isfinite(window_vals).any():
                    continue
                pos = start_idx + int(np.nanargmax(window_vals))
                realized_price = float(highs[pos])
            else:
                window_vals = lows[start_idx:end_idx + 1]
                if not np.isfinite(window_vals).any():
                    continue
                pos = start_idx + int(np.nanargmin(window_vals))
                realized_price = float(lows[pos])
            confirmed_nodes.append({
                "idx": df.index[pos],
                "price": realized_price,
                "type": n["type"]
            })
        return confirmed_nodes

    def validate_hook_retracement(self, leg1, leg2, tolerance=0.05):
        """
        Stage 8: The 0.86 Hook-Retracement Constraint
        H_retrace = 0.86 * H
        """
        if abs(leg1) <= 1e-12:
            return False
        retracement_ratio = abs(leg2) / abs(leg1)
        return abs(retracement_ratio - 0.86) <= tolerance
        
    def calculate_nsi(self, displacements, k=2):
        """
        Stage 7: Nodal Symmetry Index (NSI)
        NSI = (1/n) * SUM | dN_i - S(dN_{i-k}) |
        """
        n = len(displacements)
        if n <= k: return 1.0
        
        nsi_sum = 0
        for i in range(k, n):
            nsi_sum += abs(abs(displacements[i]) - abs(displacements[i-k]))
        return nsi_sum / n
        
    def identify_Z_point(self, df, lookback=300):
        """
        From NDS Strategy: Z must be the absolute extremum in a 300-candle lookback.
        """
        if df is None or len(df) == 0:
            raise ValueError("DataFrame is empty")
        tail = df.iloc[-max(1, int(lookback)):]
        lows = tail['low'].dropna()
        highs = tail['high'].dropna()
        if lows.empty or highs.empty:
            raise ValueError("No finite high/low values in lookback window")
        return lows.idxmin(), highs.idxmax()
        
    def calculate_garch_stop_loss(self, df, entry_price, direction="BUY", k_multiplier=2):
        """
        From Advanced Money Management Strategy: 
        Stop Loss using GARCH volatility. P_stop = P_entry +/- k*sigma
        """
        returns = df['close'].pct_change().dropna()
        sigma_t = returns.std() * entry_price
        
        if direction == "BUY":
            return entry_price - (k_multiplier * sigma_t)
        else:
            return entry_price + (k_multiplier * sigma_t)
            
    def calculate_target(self, entry_price, leg_displacement, direction="BUY", ratio=0.86):
        """
        From Advanced Money Management & Booklet:
        P_target = P_entry * exp(direction * ratio * displacement)
        """
        sign = 1 if direction == "BUY" else -1
        return entry_price * np.exp(sign * ratio * leg_displacement)

    def check_two_candle_confirmation(self, df, n3_time, direction="SELL"):
        """
        Alireza's Strict Confirmation Rule from Transcripts (Video 1-11):
        At N3, do NOT enter blindly. Wait for at least 2 consecutive candles
        closing in the opposite direction.
        
        If direction == 'SELL' (Bull cycle completed, looking for reversal DOWN):
           Wait for 2 consecutive bearish candles (close < open).
        If direction == 'BUY' (Bear cycle completed, looking for reversal UP):
           Wait for 2 consecutive bullish candles (close > open).
        """
        time_col = "time_raw" if "time_raw" in df.columns else "time"
        times = df[time_col].values
        matches = np.where(times == n3_time)[0]
        if len(matches) == 0:
            return False, "N3_NOT_FOUND"
        
        n3_idx = matches[0]
        post_n3 = df.iloc[n3_idx + 1:]
        
        if len(post_n3) < 2:
            return False, "FORMING (Waiting for 2 confirmation candles)"
            
        c1 = post_n3.iloc[0]
        c2 = post_n3.iloc[1]
        
        if direction == "SELL":
            # Looking for short reversal: 2 consecutive bearish closes
            if (c1['close'] < c1['open']) and (c2['close'] < c2['open']):
                return True, "CONFIRMED_SELL"
            return False, "WAITING_BEARISH_CONFIRMATION"
        else:
            # Looking for long reversal: 2 consecutive bullish closes
            if (c1['close'] > c1['open']) and (c2['close'] > c2['open']):
                return True, "CONFIRMED_BUY"
            return False, "WAITING_BULLISH_CONFIRMATION"
