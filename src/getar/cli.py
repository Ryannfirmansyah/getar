"""Command line: `getar download`, `getar build` and `getar analyze`, or `getar all` for the three in a row."""

from __future__ import annotations

import argparse
import sys
from datetime import UTC, datetime
from pathlib import Path

from .analysis import analyze
from .catalog import CatalogError, build, download, load, load_wide
from .export import write_site

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "raw"
CATALOG = ROOT / "data" / "catalog.parquet"
SITE_DATA = ROOT / "site" / "public" / "data"


def main() -> None:
    parser = argparse.ArgumentParser(prog="getar", description=__doc__)
    parser.add_argument("step", choices=["download", "build", "analyze", "all"])
    step = parser.parse_args().step
    try:
        if step in ("download", "all"):
            download(RAW, datetime.now(UTC).date())
        if step in ("build", "all"):
            print(f"{build(RAW, CATALOG):,} earthquakes in {CATALOG.relative_to(ROOT)}")
        if step in ("analyze", "all"):
            findings = analyze(load_wide(CATALOG))
            write_site(load(CATALOG), findings, SITE_DATA)
            period = f"{findings['first'][:10]} to {findings['last'][:10]}"
            print(f"Findings for {period} in {SITE_DATA.relative_to(ROOT)}")
    except CatalogError as error:
        sys.exit(f"getar: {error}")
