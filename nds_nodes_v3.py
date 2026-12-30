#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
NDS node finder v3  (bug-fixed version of get_polynomial_swings, windows 9 / 15 / 21)

What changed versus the shipped get_polynomial_swings
  1. Roots are NOT processed in np.roots order: all roots are collected, then clustered.
  2. Clustering is done per node type (peaks with peaks, troughs with troughs) with a radius, so a
     nearby opposite-type node is never silently dropped, and no averaging against a drifting
     "last node" happens. The most extreme high/low of the cluster is kept.
  3. Snapping to the realised High/Low is one function (radius `snap`), and a node must be a local
     extreme over the bars that were actually known when it was announced.
  4. Every node carries `known_at` (the bar where its last contributing window ended), so the
     detector can be replayed causally: nodes are fed to the chain in `known_at` order.
  5. The incremental chain enforces: alternation, increasing bar index, no duplicates, and price
     consistency (a peak must be above the previous trough, a trough below the previous peak).
  6. The last window is included. Window/step are parameters, not constants buried in the code.
  7. Confidence score: base detector = smallest window (9); score = 1 + number of the other
     windows (15, 21) that also find a same-type node within +-3 bars. Nodes are labelled, not
     discarded; `min_score` decides which ones enter the chain.

Usage as a report:  python nds_nodes_v3.py --csv DJ30_M15_History.csv
Needs numpy + pandas. Descriptive tool: agreement with a 3-bar pivot reference is NOT trading value.
"""
import argparse
import sys

import numpy as np
import pandas as pd
from numpy.lib.stride_tricks import sliding_window_view


def window_roots(H, L, C, W, step, snap=2):
    """Cubic fit on each window, f'(t)=0 roots in the middle 20-80% of the window.
    Returns list of (idx, price, type, known_at); type +1 peak / -1 trough."""
    n = len(C)
    if n < W:
        return []
    starts = np.arange(0, n - W + 1, step)
    if starts[-1] != n - W:
        starts = np.append(starts, n - W)
    wins = sliding_window_view(C, W)[starts]
    tt = (np.arange(W) - (W - 1) / 2.0) / (W / 2.0)
    P = np.linalg.pinv(np.vander(tt, 4, increasing=True))
    coef = wins @ P.T                                         # (m, 4): c0..c3 in scaled time
    c1, c2, c3 = coef[:, 1], coef[:, 2], coef[:, 3]
    a, b, c = 3 * c3, 2 * c2, c1
    disc = b * b - 4 * a * c
    ok = (disc > 0) & (np.abs(a) > 1e-15)
    sq = np.sqrt(np.where(ok, disc, 0.0))
    out = []
    for sign in (-1.0, 1.0):
        r = np.where(ok, (-b + sign * sq) / np.where(ok, 2 * a, 1.0), np.nan)
        x = r * (W / 2.0) + (W - 1) / 2.0
        f2 = 2 * c2 + 6 * c3 * r
        sel = np.where(ok & (x >= 0.2 * (W - 1)) & (x <= 0.8 * (W - 1)) & (np.abs(f2) > 0))[0]
        for i in sel:
            s = int(starts[i])
            j0 = s + int(round(x[i]))
            lo, hi = max(s, j0 - snap), min(s + W - 1, j0 + snap)
            if f2[i] < 0:
                j = lo + int(np.argmax(H[lo:hi + 1]))
                out.append((j, float(H[j]), 1, s + W - 1))
            else:
                j = lo + int(np.argmin(L[lo:hi + 1]))
                out.append((j, float(L[j]), -1, s + W - 1))
    return out


def cluster(nodes, radius):
    """Per-type clustering. Keeps the most extreme member; known_at = max over members."""
    res = []
    last_by_type = {1: None, -1: None}
    for idx, price, ty, ka in sorted(nodes, key=lambda x: (x[0], x[3])):
        k = last_by_type[ty]
        if k is not None and idx - res[k][0] <= radius:
            ri, rp, rt, rk = res[k]
            if (ty > 0 and price > rp) or (ty < 0 and price < rp):
                res[k] = (idx, price, ty, max(ka, rk))
            else:
                res[k] = (ri, rp, rt, max(ka, rk))
        else:
            res.append((idx, price, ty, ka))
            last_by_type[ty] = len(res) - 1
    return sorted(res)


def build_nodes(H, L, C, windows=(9, 15, 21), step=3, radii=(2, 3, 4), conf_radius=3, snap=2):
    """Base nodes (smallest window) with confirmation info from the other windows."""
    cl = [cluster(window_roots(H, L, C, W, step, snap), r) for W, r in zip(windows, radii)]
    base, others = cl[0], cl[1:]
    idx_by = []
    for oc in others:
        d = {}
        for ty in (1, -1):
            arr = [(x[0], x[3]) for x in oc if x[2] == ty]
            d[ty] = (np.array([x[0] for x in arr]), np.array([x[1] for x in arr]))
        idx_by.append(d)
    out = []
    for idx, price, ty, ka in base:
        confs = []
        for d in idx_by:
            ids, kas = d[ty]
            if len(ids):
                lo = np.searchsorted(ids, idx - conf_radius, "left")
                hi = np.searchsorted(ids, idx + conf_radius, "right")
                confs.append(int(kas[lo:hi].min()) if hi > lo else None)
            else:
                confs.append(None)
        out.append(dict(idx=idx, price=price, type=ty, known1=ka, confs=confs))
    return out


def stream(nodes, min_score, H, L, local_back=4, local_fwd=3):
    """Nodes that qualify for `min_score`, with the bar at which that is known (causal),
    and a local-extreme test using only bars known at that time."""
    res = []
    for nd in nodes:
        confs = nd["confs"]
        if min_score <= 1:
            ka = nd["known1"]
        elif min_score == 2:
            have = [c for c in confs if c is not None]
            if not have:
                continue
            ka = max(nd["known1"], min(have))
        else:
            if any(c is None for c in confs):
                continue
            ka = max(nd["known1"], max(confs))
        a = max(0, nd["idx"] - local_back)
        b = min(nd["idx"] + local_fwd, ka)
        if nd["type"] > 0 and nd["price"] < H[a:b + 1].max() - 1e-12:
            continue
        if nd["type"] < 0 and nd["price"] > L[a:b + 1].min() + 1e-12:
            continue
        res.append((ka, nd["idx"], nd["price"], nd["type"]))
    res.sort()
    return res


class Chain:
    """Incremental alternating chain: increasing idx, no duplicates, price-consistent."""

    def __init__(self):
        self.nodes = []                      # [idx, price, type]

    def add(self, idx, price, ty):
        ch = self.nodes
        if ch and idx <= ch[-1][0]:
            if ty == ch[-1][2] and ((ty > 0 and price > ch[-1][1]) or (ty < 0 and price < ch[-1][1])) \
                    and (len(ch) == 1 or idx > ch[-2][0]):
                ch[-1] = [idx, price, ty]
                return "replace"
            return None
        if ch and ty == ch[-1][2]:
            if (ty > 0 and price > ch[-1][1]) or (ty < 0 and price < ch[-1][1]):
                if len(ch) == 1 or idx > ch[-2][0]:
                    ch[-1] = [idx, price, ty]
                    return "replace"
            return None
        if ch:
            if ty > 0 and price <= ch[-1][1]:
                return None                  # a peak must be above the previous trough
            if ty < 0 and price >= ch[-1][1]:
                return None
        ch.append([idx, price, ty])
        return "append"


def final_chain(nodes, min_score, H, L):
    ch = Chain()
    for ka, idx, price, ty in stream(nodes, min_score, H, L):
        ch.add(idx, price, ty)
    return ch.nodes


# ----------------------------------------------------------------------------- report
def reference(H, L, d=3):
    ref = {1: [], -1: []}
    for i in range(d, len(H) - d):
        if H[i] > H[i - d:i].max() and H[i] > H[i + 1:i + d + 1].max():
            ref[1].append(i)
        if L[i] < L[i - d:i].min() and L[i] < L[i + 1:i + d + 1].min():
            ref[-1].append(i)
    return ref


def agreement(nodes, ref, tol=2):
    mn = mr = 0
    for ty in (1, -1):
        mine = sorted(x[0] for x in nodes if x[2] == ty)
        rf = sorted(ref[ty])
        used = set()
        for m in mine:
            best = None
            for k, r in enumerate(rf):
                if k in used:
                    continue
                if abs(r - m) <= tol and (best is None or abs(r - m) < abs(rf[best] - m)):
                    best = k
            if best is not None:
                used.add(best)
                mn += 1
        mr += len(used)
    return mn / max(len(nodes), 1), mr / max(len(ref[1]) + len(ref[-1]), 1)


def bug_counts(nodes, H, L, atr, k=5):
    n = len(H)
    c = dict(order=0, dup=0, inverted=0, tiny=0, notlocal=0)
    seen = {}
    for i, (j, p, ty) in enumerate(nodes):
        seen[j] = seen.get(j, 0) + 1
        if i > 0:
            pj, pp, pty = nodes[i - 1]
            if j <= pj:
                c["order"] += 1
            if (ty < 0 and p > pp) or (ty > 0 and p < pp):
                c["inverted"] += 1
            if abs(p - pp) < atr:
                c["tiny"] += 1
        a, z = max(0, j - k), min(n, j + k + 1)
        if (ty > 0 and p < H[a:z].max() - 1e-9) or (ty < 0 and p > L[a:z].min() + 1e-9):
            c["notlocal"] += 1
    c["dup"] = sum(v - 1 for v in seen.values() if v > 1)
    return c


def report(name, H, L, C):
    n = len(C)
    if n == 0:
        print(f"\n##### {name}: bars=0 (empty)")
        return
    prev = np.r_[C[0], C[:-1]]
    atr = float(np.maximum.reduce([H - L, np.abs(H - prev), np.abs(L - prev)]).mean())
    ref = reference(H, L)
    nodes = build_nodes(H, L, C)
    print(f"\n##### {name}: bars={n} ATR={atr:.2f} reference pivots={len(ref[1]) + len(ref[-1])} base nodes={len(nodes)}")
    print("%-18s %6s %6s %7s | %5s %4s %8s %5s %8s" % ("min_score", "nodes", "prec", "recall", "order", "dup", "inverted", "tiny", "notlocal"))
    for ms in (1, 2, 3):
        ch = [tuple(x) for x in final_chain(nodes, ms, H, L)]
        p, r = agreement(ch, ref)
        b = bug_counts(ch, H, L, atr)
        print("%-18s %6d %6.3f %7.3f | %5d %4d %8d %5d %8d" % (f"score >= {ms}", len(ch), p, r, b["order"], b["dup"], b["inverted"], b["tiny"], b["notlocal"]))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--csv", required=True)
    ap.add_argument("--group", type=int, default=1, help="aggregate this many bars first (e.g. 6: M5 -> M30)")
    a = ap.parse_args()
    df = pd.read_csv(a.csv)
    df.columns = [c.strip().lower() for c in df.columns]
    o, h, l, c = (df[x].values.astype(float) for x in ("open", "high", "low", "close"))
    if a.group > 1:
        nb = len(c) // a.group
        h = h[:nb * a.group].reshape(nb, a.group).max(1)
        l = l[:nb * a.group].reshape(nb, a.group).min(1)
        c = c[:nb * a.group].reshape(nb, a.group)[:, -1]
    report(a.csv, h, l, c)


if __name__ == "__main__":
    main()
