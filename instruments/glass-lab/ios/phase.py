"""Fit the light displacement of a capsule's straight sides on the phase plate."""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.optimize import least_squares


def estimate(image, scale, height):
    # Average over two complete periods along the flat edge. Follow phase
    # from the flat center outward to unwrap displacements over half a period.
    radius = height // 2
    x, y = image.width // 2, image.height // 2
    span = 64 * scale
    gray = np.asarray(image.convert("RGB"), dtype=float).mean(axis=2)
    patch = gray[y - radius * scale:y, x - span:x + span]
    inset = (np.arange(len(patch)) + .5) / scale
    horizontal = (np.arange(2 * span) + .5 - span) / scale
    phase = 2 * np.pi * (horizontal / 64 + (inset[:, None] - radius) / 104)
    wave = (patch * np.exp(-1j * phase)).mean(axis=1) * 2j
    shift = np.unwrap(np.angle(wave)[::-1])[::-1] * 104 / (2 * np.pi)

    # Ignore the outer highlight where reflection competes with transmission.
    mask = inset >= 1.2

    def residual(params):
        width, travel = params
        t = np.clip(1 - inset[mask] / width, 0, 1)
        return travel * (1 - np.sqrt(1 - t * t)) - shift[mask]

    fit = least_squares(residual, [15, 30], bounds=(0.1, np.inf))
    if not fit.success or not np.isfinite(shift).all() or np.min(np.abs(wave[mask])) < 1:
        raise ValueError("Unresolved phase")
    return (*fit.x, np.sqrt(np.mean(fit.fun**2)))


if __name__ == "__main__":
    root = Path(sys.argv[1])
    config = json.loads((root / "specimens.json").read_text())
    if config.get("plate") != "phase":
        raise ValueError("Expected a phase capture directory")
    print("Material, height, source, edge width, travel, RMS residual (points)")
    for case in config["objects"]:
        for source in ("ios", "munari"):
            with Image.open(root / "crops" / f"{case['key']}-{source}.png") as image:
                values = estimate(image, config["scale"], case["height"])
            print(case["ios"], case["height"], source, *np.round(values, 3), sep=", ")
