"""Applies the methods in `stats` to the catalogue. Every number on the site comes from here."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import numpy as np

from . import stats
from .catalog import BOUNDS, EPOCH, Catalog
from .places import CITIES

DAYS_PER_YEAR = 365.25

#: From this size on, the catalogue is nearly complete in every year.
MC_STEADY = 5.0
#: But in 1995 the yearly number of events of magnitude 5.0 to 5.4 falls by about half from one year to the
#: next, while larger ones go on as before. That is a change in how sizes were measured, so whatever is counted
#: from magnitude 5.0 starts here.
STEADY_SINCE = 1995
SHALLOW, DEEP = 70.0, 300.0
#: Aftershocks are followed for one year, after the first hours in which small ones are drowned out.
DECAY_START, DECAY_END = 0.1, 365.0
#: The fit stops before a later shock that is nearly as large as the first and brings its own aftershocks.
RIVAL_STEP, RIVAL_AFTER = 1.0, 10.0
MAX_P_WIDTH = 0.5
CITY_RADIUS_KM = 100.0
CITY_MAGNITUDE = 5.0
#: Copies of the catalogue with shuffled dates show what the cluster methods find when nothing follows anything.
SHUFFLES = 5
#: Share of the events in the shuffled copies that may pass as triggered.
FALSE_SHARE = 0.05

DEPTH_BANDS = (("shallow", 0.0, SHALLOW), ("intermediate", SHALLOW, DEEP), ("deep", DEEP, 1000.0))


def moment(days: float) -> str:
    """An event's time as ISO 8601 in UTC."""
    return (EPOCH + timedelta(days=float(days))).isoformat(timespec="seconds").replace("+00:00", "Z")


def band(catalog: Catalog, low: float, high: float) -> np.ndarray:
    return (catalog.depth >= low) & (catalog.depth < high)


def _law(fit: stats.GutenbergRichter) -> dict[str, float]:
    return {
        "b": round(fit.b, 3),
        "error": round(fit.b_error, 3),
        "a": round(fit.a, 3),
        "mc": fit.mc,
        "count": fit.count,
    }


def by_year(catalog: Catalog) -> list[dict[str, Any]]:
    """Counts per year, next to the size from which each year is complete. The last year may be unfinished."""
    years = catalog.years
    return [
        {
            "year": int(year),
            "all": int(np.sum(years == year)),
            "m5": int(
                np.sum(
                    stats.at_least(catalog.mag[years == year], 5.0) & ~stats.at_least(catalog.mag[years == year], 5.5)
                )
            ),
            "m55": int(np.sum(stats.at_least(catalog.mag[years == year], 5.5))),
            "mc": stats.completeness(catalog.mag[years == year]),
        }
        for year in np.unique(years)
    ]


def size_law(catalog: Catalog) -> dict[str, Any]:
    """The size distribution by depth, and how much b moves with the choices made.

    The main result uses moment magnitudes only. The catalogue gives those to nearly every event from
    magnitude 5.5, and mixing them with the body-wave scale of the small ones would bend the line.
    """
    tenths = np.rint(catalog.mag * 10).astype(int)
    moment_scale = np.char.startswith(catalog.mag_type.astype(str), "mw")
    late = catalog.years >= STEADY_SINCE
    groups = {name: band(catalog, low, high) for name, low, high in DEPTH_BANDS}
    steps = np.arange(55, tenths.max() + 1)
    choices = (
        ("moment", 5.5, moment_scale),
        ("mixed", 5.0, late),
        ("mixed", 5.3, late),
    )
    return {
        "magnitudes": [step / 10 for step in steps.tolist()],
        "groups": {
            name: {
                "cumulative": [int(np.sum(tenths[mask & moment_scale] >= step)) for step in steps],
                "fit": _law(stats.gutenberg_richter(catalog.mag[mask & moment_scale], 5.5)),
                "reached": [int(np.sum(tenths[mask] >= size)) for size in (60, 70)],
            }
            for name, mask in groups.items()
        },
        "sensitivity": [
            {
                "scale": scale,
                "mc": mc,
                **{
                    name: _law(stats.gutenberg_richter(catalog.mag[mask & chosen], mc)) for name, mask in groups.items()
                },
            }
            for scale, mc, chosen in choices
        ],
    }


def clustering(catalog: Catalog, wide: Catalog) -> dict[str, Any]:
    """How much of the catalogue is aftershocks, how much of that is coincidence, and whether the rest is random."""
    random = np.random.default_rng(1990)

    def in_windows(days: np.ndarray) -> float:
        owner = stats.decluster(days, catalog.lon, catalog.lat, catalog.depth, catalog.mag)
        return float(np.mean(owner != np.arange(len(catalog))))

    points = stats.positions(wide.lon, wide.lat, wide.depth)
    shuffled = [stats.closest_parent(random.permutation(wide.days), points, wide.mag) for _ in range(SHUFFLES)]
    limit = float(np.quantile(np.concatenate(shuffled), FALSE_SHARE))
    triggered = (stats.closest_parent(wide.days, points, wide.mag) < limit)[inside(wide)]
    large = catalog.where(stats.at_least(catalog.mag, MC_STEADY))

    since = float((datetime(STEADY_SINCE, 1, 1, tzinfo=UTC) - EPOCH).days)
    quarters = np.arange(since, catalog.days[-1], DAYS_PER_YEAR / 4)
    tests = []
    for size in (5.0, 5.5, 6.0):
        chosen = stats.at_least(large.mag, size) & (large.days >= since)
        row: dict[str, Any] = {"magnitude": size}
        for name, mask in (("before", chosen), ("after", chosen & ~triggered)):
            result = stats.poisson_dispersion(np.histogram(large.days[mask], quarters)[0])
            row[name] = {
                "events": int(np.sum(mask)),
                "dispersion": round(result.dispersion, 2),
                "p": float(f"{result.p_value:.2g}"),
            }
        tests.append(row)
    return {
        "inWindows": round(in_windows(catalog.days), 3),
        "inWindowsShuffled": round(float(np.mean([in_windows(random.permutation(catalog.days)) for _ in range(3)])), 3),
        "triggered": round(float(np.mean(triggered)), 3),
        "falseShare": FALSE_SHARE,
        "tests": tests,
    }


def inside(catalog: Catalog) -> np.ndarray:
    west, south, east, north = BOUNDS
    return (catalog.lon >= west) & (catalog.lon <= east) & (catalog.lat >= south) & (catalog.lat <= north)


def rupture_length(mag: float) -> float:
    """Length of the fault that breaks, in km (Utsu, 1961). Aftershocks fill roughly this area."""
    return float(10 ** (0.5 * mag - 1.8))


def zone(mag: float) -> float:
    """Distance in km within which later events count as aftershocks."""
    return max(rupture_length(mag), float(stats.gardner_knopoff_window(mag)[0]))


def sequences(wide: Catalog) -> list[dict[str, Any]]:
    """Every earthquake of magnitude 7 or more on the map with a full year of data after it, and its aftershocks.

    One that lies within the zone and the year of a larger one belongs to that sequence and is not counted
    again. Aftershocks are looked for in the wider catalogue, because some zones reach past the map.
    """
    days, mag = wide.days, wide.mag
    points = stats.positions(wide.lon, wide.lat, wide.depth)
    large = np.flatnonzero(stats.at_least(mag, 7.0))
    result = []
    for index in large[inside(wide)[large] & (days[large] <= days[-1] - DECAY_END)]:
        apart = np.linalg.norm(points[large] - points[index], axis=1)
        larger = (mag[large] > mag[index]) | ((mag[large] == mag[index]) & (days[large] < days[index]))
        reach_of = np.array([zone(size) for size in mag[large]])
        if np.any(larger & (apart <= reach_of) & (np.abs(days[large] - days[index]) <= DECAY_END)):
            continue

        reach = zone(mag[index])
        elapsed = days - days[index]
        near = np.linalg.norm(points - points[index], axis=1) <= reach
        followed = near & (elapsed > 0) & (elapsed <= DECAY_END) & stats.at_least(mag, MC_STEADY)
        rivals = elapsed[followed & stats.at_least(mag, mag[index] - RIVAL_STEP) & (elapsed > RIVAL_AFTER)]
        end = float(rivals.min()) if len(rivals) else DECAY_END
        row: dict[str, Any] = {
            "id": str(wide.id[index]),
            "time": moment(days[index]),
            "place": str(wide.place[index]),
            "mag": float(mag[index]),
            "depth": round(float(wide.depth[index]), 1),
            "radius": round(reach),
            "aftershocks": int(np.sum(followed)),
            "largest": float(mag[followed].max()) if followed.any() else None,
        }
        times = np.sort(elapsed[followed & (elapsed >= DECAY_START)])
        try:
            # The rival itself, at exactly `end`, stays out.
            fit = stats.fit_omori(times[times < end], DECAY_START, end)
        except ValueError:
            fit = None
        # A wide interval means that the data cannot tell a slow decay from a fast one.
        if fit and fit.settled and fit.p_high - fit.p_low <= MAX_P_WIDTH:
            row["decay"] = {
                "k": round(fit.k, 3),
                "c": round(fit.c, 4),
                "p": round(fit.p, 2),
                "low": round(fit.p_low, 2),
                "high": round(fit.p_high, 2),
                "end": round(end, 1),
                "times": [round(float(t), 3) for t in times],
            }
        result.append(row)
    return result


def aftershocks_by_depth(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Aftershocks of large earthquakes near the surface compared with those far below it."""
    groups = {
        "shallow": [r for r in rows if r["depth"] < SHALLOW],
        "deep": [r for r in rows if r["depth"] >= DEEP],
    }
    return {
        name: {
            "events": len(members),
            "median": float(np.median([row["aftershocks"] for row in members])),
            "none": sum(row["aftershocks"] == 0 for row in members),
            "counts": sorted(row["aftershocks"] for row in members),
        }
        for name, members in groups.items()
    }


def cities(catalog: Catalog) -> list[dict[str, Any]]:
    """What has been recorded close to each city: when, how large, and the largest of all."""
    result = []
    for name, (lon, lat) in CITIES.items():
        away = stats.distance_km(catalog.lon, catalog.lat, lon, lat)
        close = (away <= CITY_RADIUS_KM) & (catalog.depth < SHALLOW) & stats.at_least(catalog.mag, CITY_MAGNITUDE)
        row: dict[str, Any] = {
            "name": name,
            "lon": lon,
            "lat": lat,
            "history": [
                [round(float(day) / DAYS_PER_YEAR, 2), float(mag)]
                for day, mag in zip(catalog.days[close], catalog.mag[close], strict=True)
            ],
            "largest": None,
        }
        if close.any():
            top = np.flatnonzero(close)[np.argmax(catalog.mag[close])]
            row["largest"] = {
                "id": str(catalog.id[top]),
                "mag": float(catalog.mag[top]),
                "time": moment(catalog.days[top]),
                "distance": round(float(away[top])),
            }
        result.append(row)
    return result


def analyze(wide: Catalog) -> dict[str, Any]:
    """All findings, from the catalogue including the wider area."""
    catalog = wide.where(inside(wide))
    large = sequences(wide.where(stats.at_least(wide.mag, MC_STEADY)))
    fixed = np.isin(catalog.depth, (10.0, 33.0, 35.0))
    return {
        "events": len(catalog),
        "first": moment(catalog.days[0]),
        "last": moment(catalog.days[-1]),
        "years": round(float(catalog.days[-1]) / DAYS_PER_YEAR, 2),
        "steadyMagnitude": MC_STEADY,
        "steadySince": STEADY_SINCE,
        "assumedDepths": round(float(np.mean(fixed)), 3),
        "depths": {name: int(np.sum(band(catalog, low, high))) for name, low, high in DEPTH_BANDS},
        "byYear": by_year(catalog),
        "sizes": size_law(catalog),
        "clusters": clustering(catalog, wide.where(stats.at_least(wide.mag, MC_STEADY))),
        "sequences": large,
        "aftershocksByDepth": aftershocks_by_depth(large),
        "cities": cities(catalog),
        "cityRadius": CITY_RADIUS_KM,
        "cityMagnitude": CITY_MAGNITUDE,
    }
