import av, numpy as np, json, sys
from pathlib import Path
from PIL import Image

if not __debug__:
    raise RuntimeError("Frame checks need assertions enabled")
root = Path(sys.argv[1])
if (root / "cases.json").exists():
    raise FileExistsError("Use a fresh capture folder")
ids = [int(sys.argv[2])]
S, W, H = 3, 402, 874
logs = {n: json.loads((root / f"run{n}.json").read_text()) for n in ids}
frames = {n: {int(f[0]): f for f in log["frames"]} for n, log in logs.items()}
lookup = {}
episodes = {}
samples = {n: [] for n in ids}
for n, log in logs.items():
    assert log["screen"] == [W, H, S] and n == log["run"]
    sets = {}
    for e in log["events"]:
        sets.setdefault(int(e[0]), []).append(e)
    assert len(sets) == 6, (n, len(sets))
    for k, es in sets.items():
        assert es[0][5] == 0 and es[-1][5] == 3 and all(m[5] == 1 for m in es[1:-1])
        e = es[0]
        i = int(e[11])
        start = e[1]
        end = es[-1][1]
        kind = "segments" if i < 3 else "button" if i in (3, 4) else "slider"
        x0 = 0
        cx = 201 + x0
        cy = 200 + i * 112
        assert abs(e[3] - cx) <= 1 and abs(e[4] - cy) < 0.5, (n, k, kind, e, cx)
        assert 0 <= e[7] <= e[1] + 0.0001 and e[2] < e[1] + 0.001
        if kind == "slider":
            assert abs(e[13] - 0.5) < 0.0001
        if kind == "segments":
            assert e[14] == 1
        reverse = False
        name = "F%d-%d" % (n, k)
        keys = [
            tag
            for tag, f in frames[n].items()
            if f[1] >= start - 0.12 and f[1] < end + 0.52
        ]
        assert len(keys) > 2
        for tag in keys:
            assert (n, tag) not in lookup
            lookup[n, tag] = name
        episodes[name] = dict(
            name=name,
            app=n,
            seq=k,
            kind=kind,
            row=i,
            reverse=reverse,
            down=start,
            up=end,
            x0=x0,
            center=cy,
            keys=keys,
            events=es,
            base=log["events"].index(e),
            video=[],
        )
        (root / "data" / name / "native").mkdir(parents=True, exist_ok=True)


def plane(p):
    return np.frombuffer(p, dtype=np.uint8).reshape(-1, p.line_size)


def rgb(v, x, y, w, h):
    assert (
        v.format.name == "yuv420p"
        and v.colorspace == 1
        and v.color_range == 1
        and x % 2 == y % 2 == 0
    )
    lum, blue, red = [plane(p) for p in v.planes]
    l = (lum[y : y + h, x : x + w].astype("f") - 16) / 219

    def chroma(p):
        cut = p[y // 2 : y // 2 + h // 2, x // 2 : x // 2 + w // 2]
        return (
            np.asarray(
                Image.fromarray(cut).resize((w, h), Image.Resampling.BILINEAR),
                dtype="f",
            )
            - 128
        ) / 224

    b = chroma(blue)
    r = chroma(red)
    return np.clip(
        np.rint(
            np.stack(
                (l + 1.5748 * r, l - 0.187324 * b - 0.468124 * r, l + 1.8556 * b), -1
            )
            * 255
        ),
        0,
        255,
    ).astype("uint8")


def tag(y, r, n):
    a = (
        y[(r - 1) * S : (r + 1) * S, 9 * S : (9 + n * 16) * S]
        .reshape(2 * S, n, 16 * S)[:, :, 6 * S : 10 * S]
        .mean((0, 2))
    )
    if np.any((a < 146) & (a > 90)):
        return None
    return int((a > 120).astype(np.int64) @ 2 ** np.arange(n))


def position(y, line):
    bright = np.where(y[line * S : (line + 1) * S].mean(0) > 155)[0]
    if len(bright) < 8 or len(bright) > 28 or bright[-1] - bright[0] > 26:
        return None
    return float(bright[0] + bright[-1] + 1) / (2 * S)


def clock(t, n):
    return 1.6 - abs((t - logs[n]["epoch"]) % 3.2 - 1.6)


stream = av.open(str(root / "screen.mov"))
st = stream.streams.video[0]
st.codec_context.thread_count = 4
assert (st.codec_context.width, st.codec_context.height) == (S * W, S * H)
for j, v in enumerate(stream.decode(video=0)):
    y = plane(v.planes[0])[: S * H, : S * W]
    hdr = tag(y, 80, 8)
    if not hdr or hdr - 160 not in ids:
        continue
    n = hdr - 160
    mark = tag(y, 102, 24)
    if mark is None or (mark >> 21) != 5:
        continue
    c = mark & 65535
    if (n, c) not in lookup:
        continue
    name = lookup[n, c]
    info = episodes[name]
    f = frames[n][c]
    seq = (mark >> 16) & 15
    held = (mark >> 20) & 1
    assert [seq, held] == f[4:6], (name, f[4:6], seq, held)
    ct = float(y[135 * S : 137 * S, 130 * S : 220 * S].mean())
    assert ct < 82 or ct > 165
    mx = position(y, 124)
    px = position(y, 829)
    if mx is not None and 0.08 < clock(f[3], n) < 1.52:
        residual = ((mx - 41) / 200 - clock(f[3], n)) * (
            1 if clock(f[3] + 0.002, n) > clock(f[3], n) else -1
        )
        est = f[3] + residual - v.time
        samples[n].append(est)
    else:
        est = None
    left = 23 * S
    top = (info["center"] - 56) * S
    pic = rgb(v, left - 1, top, 1068 + 2, 336)[:, 1:1069]
    idx = len(info["video"])
    Image.fromarray(pic).save(
        root / "data" / name / "native" / f"{idx:03}.png", compress_level=1
    )
    info["video"].append([c, j, v.time, int(f[9]), int(ct > 120), px, est, mx])

offsets = {}
for n, values in samples.items():
    assert len(values) > 25
    offset = float(np.median(values))
    residuals = abs(np.array(values) - offset) * 1000
    offsets[n] = dict(
        offset=offset,
        max=float(max(residuals)),
        p95=float(np.quantile(residuals, 0.95)),
        samples=len(values),
    )
    print("launch", n, offsets[n], flush=True)


def elapsed(t, start):
    return round(1000 * (t - start), 6)


bench = {}
for key, d in episodes.items():
    n = d["app"]
    raw = d["video"]
    start = d["down"]
    clk = offsets[n]["offset"]
    assert len(raw) > 10, (key, len(raw))
    ids = [r[0] for r in raw]
    gaps = sorted(set(d["keys"]) - set(ids))
    d["missing"] = gaps
    assert ids == sorted(ids)
    assert all(r[1] + 1 == s[1] for r, s in zip(raw, raw[1:])), key
    moments = [elapsed(v[2] + clk, start) for v in raw]
    assert moments[0] < -40 and moments[-1] > elapsed(d["up"], start) + 420
    assert all(s <= t for s, t in zip(moments, moments[1:])), key
    events = [
        [
            elapsed(r[1], start),
            r[3] - 201,
            r[4] - d["center"],
            int(r[5]),
            elapsed(r[2], start),
        ]
        for r in d["events"]
    ]
    delivered = [sum(1 for a in events if a[0] <= t) for t in moments]
    limit = [max(0, min(v[3] - d["base"], k)) for v, k in zip(raw, delivered)]
    assert limit == sorted(limit) and limit[0] == 0 and limit[-1] == len(events)
    d["trace"] = dict(time=moments, consumed=limit, inputs=events)
    d["delivery"] = delivered
    print(
        key,
        d["kind"],
        len(ids),
        len(set(ids)),
        "missing",
        gaps,
        "prefix",
        sum(a != b for a, b in zip(limit, delivered)),
        "contact",
        sum(bool(v[4]) != (v[3] - d["base"] == 1) for v in raw),
        flush=True,
    )
    bench[key] = dict(
        kind=d["kind"],
        reverse=d["reverse"],
        trace=d["trace"],
        words=logs[n]["words"] if d["kind"] == "segments" and d["row"] != 1 else None,
        mask="pause" if d["row"] == 1 else None,
        start=(d["events"][0][14] / 2 if d["kind"] == "segments" else None),
        x0=d["x0"],
        order="first" if d["seq"] == 1 else "other",
        launch=n,
        residual=offsets[n]["max"],
    )
(root / "timing.json").write_text(json.dumps(dict(episodes=episodes, clocks=offsets)))
assert all(not e["missing"] for e in episodes.values()), "Missing display updates"
assert all(x["p95"] <= 6 and x["max"] <= 15 for x in offsets.values()), offsets
(root / "cases.json").write_text(json.dumps(bench))
