"""Writes the files that the website reads."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np

from .catalog import BOUNDS, Catalog


def pack(catalog: Catalog) -> bytes:
    """The columns the map needs, one after another, little-endian.

    days as float32, then longitude and latitude in hundredths of a degree from the south-west corner
    and depth in tenths of a kilometre as uint16, then magnitude in tenths as uint8. A hundredth of a
    degree is about a kilometre, far finer than the location error of these earthquakes.
    """
    west, south, _, _ = BOUNDS
    columns = (
        catalog.days.astype("<f4"),
        np.rint((catalog.lon - west) * 100).astype("<u2"),
        np.rint((catalog.lat - south) * 100).astype("<u2"),
        np.rint(catalog.depth * 10).astype("<u2"),
        np.rint(catalog.mag * 10).astype("u1"),
    )
    return b"".join(column.tobytes() for column in columns)


def write_site(catalog: Catalog, findings: dict[str, Any], folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "events.bin").write_bytes(pack(catalog))
    # Only read when someone opens an earthquake, one line per event in the same order.
    details = (f"{event}\t{place}" for event, place in zip(catalog.id, catalog.place, strict=True))
    (folder / "details.txt").write_text("\n".join(details), encoding="utf-8", newline="\n")
    west, south, east, north = BOUNDS
    findings = findings | {"bounds": {"west": west, "south": south, "east": east, "north": north}}
    text = json.dumps(findings, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    (folder / "findings.json").write_text(text, encoding="utf-8", newline="\n")
