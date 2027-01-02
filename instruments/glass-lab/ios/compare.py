"""Compare fixed glass crops in sRGB. Requires NumPy, Pillow and SciPy."""
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter


def load(folder, key, layer):
    with Image.open(folder / f"{key}-{layer}.png") as image:
        return np.asarray(image.convert("RGB"), dtype=float)


def edge_strength(image):
    # Compare finite differences at the same coordinates. A moved stroke
    # no longer lines up even if both images contain equally strong edges.
    y, x = np.gradient(image, axis=(0, 1))
    return np.hypot(y, x)


def compare(spec, before, after):
    scale = spec["scale"]
    height = spec["cropHeight"] * scale
    width = spec["width"] * scale
    y, x = np.mgrid[:height, :width] + 0.5
    for item in spec["objects"]:
        key = item["key"]
        native = load(after, key, "ios")
        old = load(before, key, "munari")
        new = load(after, key, "munari")
        assert native.shape == old.shape == new.shape == (height, width, 3)
        assert np.array_equal(load(before,key,"background"),load(after,key,"background"))
        assert np.array_equal(load(before,key,"ios"),native)
        radius = item["height"] / 2
        span = item["width"] / 2 - radius
        dx = np.maximum(0, np.abs(x / scale - item["x"]) - span)
        d = np.hypot(dx, (y - height / 2) / scale) - radius
        inside = d < 0
        center = d < -0.2 * radius
        rim = inside & ~center
        outside = (d >= 0) & (d < 0.25 * radius)
        target = edge_strength(native)

        def scores(image):
            error = np.abs(image - native)
            return [float(error[region].mean()) for region in (inside, center, rim, outside)] + [
                float(np.abs(edge_strength(image) - target)[inside].mean())
            ]

        # Give extra blur the benefit of picking the best width for each case.
        ys, xs = np.where(inside)
        box = np.s_[ys.min():ys.max()+1,xs.min():xs.max()+1]
        original = old[box]
        reference = native[box]
        mask = inside[box]
        def blur_score(sigma):
            blurred = gaussian_filter(original, sigma * scale, axes=(0, 1))
            return float(np.abs(blurred-reference)[mask].mean())
        control = min(blur_score(s) for s in [0,.25,.5,1,1.5,2,3,5,8])
        print(json.dumps(dict(sample=key, before=scores(old), after=scores(new), best_blur=control)))


if __name__ == "__main__":
    config, before, after = map(Path,sys.argv[1:])
    compare(json.loads(config.read_text()),before,after)
