#!/usr/bin/env python3
"""Independent cross-check solver for "Kirik Kopru".

Usage: python kopru_capraz.py <folder>
Reads kilit.csv, basim.csv, b-zinciri-transferler.csv; prints one JSON line.
Standard library only. Layers 1-3 use exact integers; layer 4 uses Fraction.
"""
import csv
import io
import json
import os
import re
import sys
from datetime import datetime, timezone, timedelta
from fractions import Fraction

NOTES = []


def note(msg):
    if msg not in NOTES:
        NOTES.append(msg)


# ---------------------------------------------------------------- parsing
def read_csv(path, required):
    name = os.path.basename(path)
    with open(path, 'rb') as f:
        raw = f.read()
    if raw.startswith(b'\xef\xbb\xbf'):
        note(f'{name}: UTF-8 BOM stripped')
        raw = raw[3:]
    if raw.startswith(b'\xff\xfe') or raw.startswith(b'\xfe\xff'):
        note(f'{name}: UTF-16 encoding detected')
        text = raw.decode('utf-16')
    else:
        try:
            text = raw.decode('utf-8')
        except UnicodeDecodeError:
            note(f'{name}: not valid UTF-8, decoded as latin-1')
            text = raw.decode('latin-1')
    if '\r\n' in text:
        note(f'{name}: CRLF line endings')
    if '\r' in text.replace('\r\n', ''):
        note(f'{name}: bare CR line endings')
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    first = text.split('\n', 1)[0]
    delim = ','
    if first.count(';') > first.count(',') and first.count(';') >= len(required) - 1:
        delim = ';'
        note(f'{name}: semicolon delimiter')
    elif first.count('\t') > first.count(','):
        delim = '\t'
        note(f'{name}: tab delimiter')
    if '"' in text:
        note(f'{name}: quoted fields present')
    rdr = csv.reader(io.StringIO(text), delimiter=delim)
    header = None
    rows = []
    blank = 0
    ws = 0
    for rec in rdr:
        if not rec or all(c.strip() == '' for c in rec):
            blank += 1
            continue
        stripped = [c.strip() for c in rec]
        if stripped != rec:
            ws += 1
        if header is None:
            header = [h.strip().lstrip('﻿').lower() for h in stripped]
            idx = {}
            for r in required:
                if r not in header:
                    raise SystemExit(f'{name}: missing column {r!r} in header {header}')
                idx[r] = header.index(r)
            if len(set(header)) != len(header):
                note(f'{name}: duplicate header names {header}')
            continue
        # repeated header line inside the data
        if [c.lower() for c in stripped] == header:
            note(f'{name}: repeated header line skipped')
            continue
        if len(stripped) < len(header):
            note(f'{name}: short row skipped: {rec}')
            continue
        if len(stripped) > len(header):
            note(f'{name}: row with extra columns (extra ignored): {rec[:6]}')
        rows.append({r: stripped[idx[r]] for r in required})
    if blank:
        note(f'{name}: {blank} blank line(s) skipped')
    if ws:
        note(f'{name}: {ws} row(s) had surrounding whitespace')
    return rows


TS_RE = re.compile(
    r'^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?\s*'
    r'(Z|z|UTC|[+-]\d{2}(?::?\d{2})?)?$')
_tz_seen = set()


def parse_ts(s, ctx):
    """Return absolute instant as integer microseconds since epoch (exact)."""
    s0 = s
    s = s.strip()
    m = TS_RE.match(s)
    if not m:
        # unix epoch seconds / millis?
        if re.fullmatch(r'\d{9,13}(\.\d+)?', s):
            note(f'{ctx}: numeric epoch timestamp(s) seen e.g. {s0!r}')
            v = Fraction(s)
            if v > 10**11:
                v /= 1000
            return int(v * 10**6)
        raise SystemExit(f'{ctx}: cannot parse timestamp {s0!r}')
    y, mo, d, h, mi, se, frac, tz = m.groups()
    se = int(se or 0)
    us = 0
    if frac:
        us = int((frac + '000000')[:6])
        if len(frac) > 6 and int(frac[6:]) != 0:
            note(f'{ctx}: sub-microsecond timestamp precision truncated')
    if tz is None:
        off = 0
        _tz_seen.add('naive')
    elif tz in ('Z', 'z', 'UTC'):
        off = 0
        _tz_seen.add('Z')
    else:
        sign = 1 if tz[0] == '+' else -1
        t = tz[1:].replace(':', '')
        hh = int(t[:2])
        mm = int(t[2:4]) if len(t) > 2 else 0
        off = sign * (hh * 60 + mm)
        _tz_seen.add(tz)
    dt = datetime(int(y), int(mo), int(d), int(h), int(mi), 0, tzinfo=timezone.utc)
    base = int(dt.timestamp())
    return (base + se - off * 60) * 10**6 + us


def parse_int(s, ctx):
    t = s.strip().replace('_', '')
    if re.fullmatch(r'[+-]?\d+', t):
        return int(t)
    # tolerate "123.000" / scientific with integral value, but note it
    try:
        fr = Fraction(t)
    except Exception:
        raise SystemExit(f'{ctx}: cannot parse integer amount {s!r}')
    if fr.denominator != 1:
        note(f'{ctx}: non-integer amount {s!r} truncated toward zero')
    else:
        note(f'{ctx}: non-plain integer amount format e.g. {s!r}')
    return int(fr)


def norm_addr(a, ctx):
    t = a.strip()
    low = t.lower()
    if t != low:
        _case_hits[ctx] = _case_hits.get(ctx, 0) + 1
    if not re.fullmatch(r'0x[0-9a-f]{40}', low):
        _bad_addr[ctx] = _bad_addr.get(ctx, 0) + 1
    return low


def norm_id(i, ctx):
    t = i.strip()
    low = t.lower()
    if t != low:
        _case_hits[ctx] = _case_hits.get(ctx, 0) + 1
    return low


_case_hits = {}
_bad_addr = {}


def fmt_tokens(units):
    """units: integer in 6-decimal smallest unit -> token string."""
    neg = units < 0
    units = abs(units)
    whole, frac = divmod(units, 10**6)
    s = str(whole)
    if frac:
        s += '.' + f'{frac:06d}'.rstrip('0')
    return ('-' if neg else '') + s


# ---------------------------------------------------------------- main
def main():
    if len(sys.argv) < 2:
        raise SystemExit('usage: kopru_capraz.py <folder>')
    folder = sys.argv[1]
    kil = read_csv(os.path.join(folder, 'kilit.csv'),
                   ['transfer_id', 'from', 'amount_wei', 'timestamp'])
    bas = read_csv(os.path.join(folder, 'basim.csv'),
                   ['transfer_id', 'to', 'amount', 'timestamp'])
    trf = read_csv(os.path.join(folder, 'b-zinciri-transferler.csv'),
                   ['from', 'to', 'amount', 'timestamp'])

    # ---- locks
    locks = {}          # id -> (ts, wei, rowno)
    dup_locks = 0
    neg = 0
    for n, r in enumerate(kil):
        tid = norm_id(r['transfer_id'], 'kilit.transfer_id')
        norm_addr(r['from'], 'kilit.from')
        wei = parse_int(r['amount_wei'], 'kilit.amount_wei')
        if wei < 0:
            neg += 1
        ts = parse_ts(r['timestamp'], 'kilit.timestamp')
        if tid in locks:
            dup_locks += 1
            if locks[tid][:2] != (ts, wei):
                note(f'kilit: duplicate transfer_id {tid} with DIFFERENT data; keeping first')
            continue
        locks[tid] = (ts, wei, n)
    if dup_locks:
        note(f'kilit: {dup_locks} duplicate lock row(s) ignored (first kept)')

    # ---- mints
    mints = []          # (ts, rowno, tid, to, amount)
    by_tid = {}
    for n, r in enumerate(bas):
        tid = norm_id(r['transfer_id'], 'basim.transfer_id')
        to = norm_addr(r['to'], 'basim.to')
        amt = parse_int(r['amount'], 'basim.amount')
        if amt < 0:
            neg += 1
        ts = parse_ts(r['timestamp'], 'basim.timestamp')
        m = (ts, n, tid, to, amt)
        mints.append(m)
        by_tid.setdefault(tid, []).append(m)
    # exact-duplicate mint rows (same everything) - report only; they are
    # counted as repeated mints per the spec's literal wording.
    seen = set()
    exact_dup = 0
    for m in mints:
        k = m[0], m[2], m[3], m[4]
        if k in seen:
            exact_dup += 1
        seen.add(k)
    if exact_dup:
        note(f'basim: {exact_dup} row(s) identical to an earlier row (treated as real repeated mints)')

    # ---- transfers
    xfers = []          # (ts, rowno, frm, to, amt)
    selfx = 0
    for n, r in enumerate(trf):
        frm = norm_addr(r['from'], 'transfer.from')
        to = norm_addr(r['to'], 'transfer.to')
        amt = parse_int(r['amount'], 'transfer.amount')
        if amt < 0:
            neg += 1
        if frm == to:
            selfx += 1
        ts = parse_ts(r['timestamp'], 'transfer.timestamp')
        xfers.append((ts, n, frm, to, amt))
    if selfx:
        note(f'transfers: {selfx} self-transfer(s) (no effect on taint)')
    if neg:
        note(f'{neg} negative amount(s) seen')
    for k, v in _case_hits.items():
        note(f'{k}: {v} value(s) not lowercase (normalized)')
    for k, v in _bad_addr.items():
        note(f'{k}: {v} malformed address(es)')
    note('timezone forms seen: ' + ','.join(sorted(_tz_seen)))
    if 'naive' in _tz_seen:
        note('WARNING: timestamps without offset treated as UTC')

    # ---- first mint per tid (earliest ts, tie -> row order)
    for tid in by_tid:
        by_tid[tid].sort(key=lambda m: (m[0], m[1]))
    orphan_tids = [t for t in by_tid if t not in locks]
    orphan_rows = sum(len(by_tid[t]) for t in orphan_tids)
    note(f'counts: locks={len(locks)} mints={len(mints)} transfers={len(xfers)} '
         f'orphan_mint_ids={len(orphan_tids)} orphan_mint_rows={orphan_rows}')

    # ---- Layer 1
    WINDOW = 60 * 60 * 10**6
    late = 0
    never = 0
    late_after = 0
    before_lock = 0
    exactly60 = 0
    for tid, (lts, wei, _) in locks.items():
        ms = by_tid.get(tid)
        if not ms:
            never += 1
            late += 1
            continue
        d = ms[0][0] - lts
        if d < 0:
            before_lock += 1
        if d == WINDOW:
            exactly60 += 1
        if d > WINDOW:
            late_after += 1
            late += 1
    note(f'L1: never_minted={never} first_mint_late={late_after} '
         f'first_mint_exactly_60min(on time)={exactly60} first_mint_before_lock={before_lock}')

    # ---- Layer 2: extra mints (2nd+) of the same tid.
    # Spec says "same transfer id minted more than once" - does not require a
    # lock. Compute both; answer uses all tids (literal), note the variant.
    l2_all = 0
    l2_locked = 0
    multi = 0
    for tid, ms in by_tid.items():
        if len(ms) > 1:
            multi += 1
            s = sum(m[4] for m in ms[1:])
            l2_all += s
            if tid in locks:
                l2_locked += s
    note(f'L2: multi-minted ids={multi}; extra sum all ids={fmt_tokens(l2_all)}, '
         f'locked ids only={fmt_tokens(l2_locked)}'
         + (' (DIFFER!)' if l2_all != l2_locked else ' (same)'))

    # ---- Layer 3: minted exactly once, amount < expected
    l3 = 0
    under = 0
    over = 0
    for tid, ms in by_tid.items():
        if len(ms) != 1 or tid not in locks:
            continue
        exp = locks[tid][1] // 10**12
        got = ms[0][4]
        if got < exp:
            l3 += exp - got
            under += 1
        elif got > exp:
            over += 1
    note(f'L3: under-minted singles={under}, over-minted singles={over} (over ignored)')

    # ---- Layer 4: pro-rata taint tracing
    # Events: all mints (legit ones add clean balance, excess ones add tainted
    # balance) + all B-chain transfers, sorted by (absolute ts, kind, row).
    # Tie rule: at equal timestamps mints come before transfers (funds must
    # arrive before they can be spent); within a kind, file row order.
    excess_ids = set()
    excess_total = 0
    events = []
    for tid, ms in by_tid.items():
        for i, m in enumerate(ms):
            is_ex = (tid not in locks) or i > 0
            if is_ex:
                excess_total += m[4]
            events.append((m[0], 0, m[1], m[3], None, m[4], is_ex))
    for x in xfers:
        events.append((x[0], 1, x[1], x[3], x[2], x[4], False))

    def run(evs):
        bal = {}
        taint = {}
        short = 0
        short_amt = 0
        for ts, kind, row, to, frm, amt, is_ex in evs:
            if kind == 0:
                bal[to] = bal.get(to, 0) + amt
                if is_ex:
                    taint[to] = taint.get(to, 0) + amt
                continue
            if frm == to:
                continue
            b = bal.get(frm, 0)
            t = taint.get(frm, 0)
            if b < amt:
                short += 1
                short_amt += amt - b
            if t:
                if b <= amt:
                    moved = t
                else:
                    moved = Fraction(t) * amt / b
                taint[frm] = t - moved
                taint[to] = taint.get(to, 0) + moved
            bal[frm] = max(0, b - amt)
            bal[to] = bal.get(to, 0) + amt
        return bal, taint, short, short_amt

    events.sort(key=lambda e: (e[0], e[1], e[2]))
    bal, taint, short, short_amt = run(events)
    ranked = sorted(((v, k) for k, v in taint.items() if v > 0), reverse=True)
    ans4 = ranked[0][1] if ranked else ''
    tot = sum(taint.values())
    note(f'L4: excess mint total={fmt_tokens(excess_total)}; taint conserved='
         f'{tot == excess_total} (end total={float(tot) / 1e6:.6f})')
    note('L4 top3: ' + '; '.join(f'{k}={float(v) / 1e6:.6f}' for v, k in ranked[:3]))
    if len(ranked) > 1 and ranked[0][0] == ranked[1][0]:
        note('L4 WARNING: tie for top tainted balance')
    if len(ranked) > 1:
        note(f'L4 margin top1/top2 = {float(ranked[0][0] / ranked[1][0]):.4f}')
    if short:
        note(f'L4: {short} transfer(s) exceeded sender known balance '
             f'(total shortfall {fmt_tokens(short_amt)}); ratio capped at 1')

    # Sensitivity: alternative tie orders and "taint-only" (sender balance =
    # tainted only, i.e. ignore clean money) to see if answer is robust.
    alt = {}
    ev2 = sorted(events, key=lambda e: (e[0], -e[1], e[2]))  # transfers first
    alt['transfers_first_on_tie'] = run(ev2)[1]
    ev3 = sorted(events, key=lambda e: (e[0], e[2] if e[1] else e[2] + 0.5, e[1]))
    alt['interleave_by_row'] = run(ev3)[1]
    for name, tt in alt.items():
        r2 = max(((v, k) for k, v in tt.items() if v > 0), default=(0, ''))
        if r2[1] != ans4:
            note(f'L4 SENSITIVITY: variant {name} gives {r2[1]}')
    if all(max(((v, k) for k, v in tt.items() if v > 0), default=(0, ''))[1] == ans4
           for tt in alt.values()):
        note('L4: answer stable under alternative tie orderings')
    final_holder_is_mint_target = ans4 in {m[3] for m in mints}
    note(f'L4: answer address also receives mints directly: {final_holder_is_mint_target}')

    out = {
        '1': str(late),
        '2': fmt_tokens(l2_all),
        '3': fmt_tokens(l3),
        '4': ans4,
        'notes': NOTES,
    }
    print(json.dumps(out, ensure_ascii=False))


if __name__ == '__main__':
    main()
