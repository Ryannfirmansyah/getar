"""Seismicity statistics: completeness, the Gutenberg-Richter law, clustering and aftershock decay.

Magnitudes are used as published, rounded to one decimal, so every method works with bins of 0.1.
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from scipy.optimize import minimize
from scipy.spatial import cKDTree
from scipy.stats import chi2

BIN = 0.1
EARTH_RADIUS_KM = 6371.0


def _tenths(values: np.ndarray | float) -> np.ndarray:
    """Magnitudes as whole tenths. Comparing 4.7 with 4.7 is not safe in floating point."""
    return np.rint(np.asarray(values, dtype=float) * 10).astype(int)


def at_least(mag: np.ndarray, threshold: float) -> np.ndarray:
    return _tenths(mag) >= _tenths(threshold)


# ---------- Completeness and the Gutenberg-Richter law ----------


def completeness(mag: np.ndarray, correction: float = 0.2) -> float:
    """Magnitude above which the catalogue is thought to be complete.

    Maximum curvature: the most common magnitude, plus the correction of 0.2 that Woessner and
    Wiemer (2005) found necessary, because this method alone tends to be too optimistic.
    """
    if len(mag) == 0:
        raise ValueError("Completeness needs at least one magnitude")
    values, counts = np.unique(_tenths(mag), return_counts=True)
    return round(values[np.argmax(counts)] / 10 + correction, 1)


@dataclass(frozen=True)
class GutenbergRichter:
    """log10 N(>=M) = a - b M, for magnitudes from `mc` upwards."""

    b: float
    b_error: float
    a: float
    mc: float
    count: int

    def expected(self, mag: np.ndarray | float) -> np.ndarray:
        """Number of events of at least this magnitude, over the whole period."""
        return 10 ** (self.a - self.b * (np.asarray(mag, dtype=float) - BIN / 2))


def gutenberg_richter(mag: np.ndarray, mc: float) -> GutenbergRichter:
    """Maximum likelihood estimate of Aki (1965) with Utsu's correction for binned magnitudes,
    and the standard error of Shi and Bolt (1982)."""
    used = np.asarray(mag, dtype=float)[at_least(mag, mc)]
    n = len(used)
    if n < 2 or np.ptp(used) == 0:
        raise ValueError(f"Not enough different magnitudes of {mc} or more to fit the law")
    mean = used.mean()
    b = np.log10(np.e) / (mean - (mc - BIN / 2))
    error = np.log(10) * b**2 * np.sqrt(np.sum((used - mean) ** 2) / (n * (n - 1)))
    return GutenbergRichter(b=float(b), b_error=float(error), a=float(np.log10(n) + b * (mc - BIN / 2)), mc=mc, count=n)


# ---------- Clusters ----------


def gardner_knopoff_window(mag: np.ndarray | float) -> tuple[np.ndarray, np.ndarray]:
    """Distance (km) and time (days) in which smaller events belong to an event of this size.

    Table of Gardner and Knopoff (1974) in the form used by van Stiphout et al. (2012).
    """
    mag = np.asarray(mag, dtype=float)
    distance = 10 ** (0.1238 * mag + 0.983)
    days = np.where(mag >= 6.5, 10 ** (0.032 * mag + 2.7389), 10 ** (0.5409 * mag - 0.547))
    return distance, days


def positions(lon: np.ndarray, lat: np.ndarray, depth: np.ndarray) -> np.ndarray:
    """Cartesian coordinates in km from the centre of the Earth."""
    radius = EARTH_RADIUS_KM - np.asarray(depth, dtype=float)
    lon, lat = np.radians(lon), np.radians(lat)
    return np.column_stack(
        [radius * np.cos(lat) * np.cos(lon), radius * np.cos(lat) * np.sin(lon), radius * np.sin(lat)]
    )


def decluster(days: np.ndarray, lon: np.ndarray, lat: np.ndarray, depth: np.ndarray, mag: np.ndarray) -> np.ndarray:
    """Index of the mainshock that each event belongs to; a mainshock points at itself.

    Events are visited from the largest down. Each one that is still free becomes a mainshock and takes
    every smaller free event in its window, before and after it. The original method uses the distance
    between epicentres. Here it is the distance between the sources themselves: under Indonesia an
    earthquake 600 km down is not an aftershock of a shallow one that happens to lie above it.
    """
    points = positions(lon, lat, depth)
    tree = cKDTree(points)
    distance, duration = gardner_knopoff_window(mag)
    owner = np.full(len(days), -1)
    # Equal magnitudes: the earlier event is the mainshock.
    for index in np.lexsort((days, -np.asarray(mag, dtype=float))):
        if owner[index] >= 0:
            continue
        near = np.asarray(tree.query_ball_point(points[index], distance[index]))
        member = near[(owner[near] < 0) & (np.abs(days[near] - days[index]) <= duration[index])]
        owner[member] = index
    return owner


@dataclass(frozen=True)
class PoissonTest:
    """Compares the spread of counts with that of events that ignore each other."""

    mean: float
    dispersion: float
    p_value: float


def poisson_dispersion(counts: np.ndarray) -> PoissonTest:
    """Variance over mean of equal time bins. It is 1 for a Poisson process and higher for clusters."""
    counts = np.asarray(counts, dtype=float)
    mean = counts.mean()
    if len(counts) < 2 or mean == 0:
        raise ValueError("The test needs at least two bins and one event")
    statistic = np.sum((counts - mean) ** 2) / mean
    freedom = len(counts) - 1
    return PoissonTest(float(mean), float(statistic / freedom), float(chi2.sf(statistic, freedom)))


def closest_parent(
    days: np.ndarray, points: np.ndarray, mag: np.ndarray, b: float = 1.0, dimension: float = 1.6
) -> np.ndarray:
    """How close each event is to the earlier one that is most likely to have triggered it.

    Zaliapin and Ben-Zion (2013): time in years, times distance in km to the power of the fractal
    dimension of the hypocentres, times 10^(-b M) of the earlier event, as a base-10 logarithm. Low
    means close. The first event has no parent and gets infinity.
    """
    order = np.argsort(days, kind="stable")
    days, points, mag = np.asarray(days)[order], points[order], np.asarray(mag)[order]
    result = np.full(len(days), np.inf)
    for index in range(1, len(days)):
        # Ten years back is enough: a parent from before that is never the closest in a catalogue this dense.
        first = np.searchsorted(days, days[index] - 3652.5)
        if first == index:
            continue
        years = np.maximum(days[index] - days[first:index], 1e-5) / 365.25
        # Locations are uncertain by several km, so events are never treated as closer than 5 km.
        km = np.maximum(np.linalg.norm(points[first:index] - points[index], axis=1), 5.0)
        result[index] = np.min(np.log10(years) + dimension * np.log10(km) - b * mag[first:index])
    back = np.empty_like(result)
    back[order] = result
    return back


# ---------- Aftershocks ----------


#: The range searched for p. An interval that reaches one of these ends says that the data did not settle p.
P_LIMITS = (0.2, 3.0)


@dataclass(frozen=True)
class Omori:
    """Rate of aftershocks t days after the mainshock: k / (t + c)^p."""

    k: float
    c: float
    p: float
    p_low: float
    p_high: float
    count: int
    start: float
    end: float

    def rate(self, t: np.ndarray) -> np.ndarray:
        return self.k / (np.asarray(t, dtype=float) + self.c) ** self.p

    @property
    def settled(self) -> bool:
        """False when the search for p ran into the end of its range."""
        return self.p_low > P_LIMITS[0] and self.p_high < P_LIMITS[1]

    def cumulative(self, t: np.ndarray) -> np.ndarray:
        """Expected number of aftershocks from `start` up to t."""
        return self.k * _omori_integral(self.start, np.asarray(t, dtype=float), self.c, self.p)


def _omori_integral(start: float, end: np.ndarray | float, c: float, p: float) -> np.ndarray:
    """Integral of (t + c)^-p. Written with expm1, so that it stays exact as p passes through 1."""
    low, ratio = np.log(start + c), np.log((np.asarray(end, dtype=float) + c) / (start + c))
    x = (1 - p) * ratio
    return np.exp((1 - p) * low) * ratio * np.where(np.abs(x) < 1e-12, 1.0, np.expm1(x) / np.where(x == 0, 1, x))


def fit_omori(times: np.ndarray, start: float, end: float) -> Omori:
    """Maximum likelihood fit of the Omori-Utsu law (Ogata, 1983) to times in days after the mainshock.

    `start` leaves out the first hours, when small aftershocks are lost in the noise of larger ones.
    The interval of p is where the likelihood stays within the 95% limit of its maximum.
    """
    times = np.sort(np.asarray(times, dtype=float))
    times = times[(times >= start) & (times <= end)]
    n = len(times)
    if n < 20:
        raise ValueError("A decay fit needs at least 20 aftershocks")

    def negative(log_c: float, p: float) -> float:
        # For given c and p the best k has a closed form, which leaves two unknowns.
        c = np.exp(log_c)
        return float(-(n * np.log(n / _omori_integral(start, end, c, p)) - p * np.sum(np.log(times + c)) - n))

    limits = [(np.log(1e-4), np.log(30)), P_LIMITS]
    fits = [
        minimize(lambda x: negative(x[0], x[1]), guess, bounds=limits, method="L-BFGS-B")
        for guess in ([np.log(0.05), 1.0], [np.log(1.0), 1.2], [np.log(0.01), 0.8])
    ]
    best = min(fits, key=lambda fit: fit.fun)
    log_c, p = best.x

    def profile(value: float) -> float:
        inner = minimize(lambda x: negative(x[0], value), [log_c], bounds=limits[:1], method="L-BFGS-B")
        return float(inner.fun)

    ceiling = best.fun + chi2.ppf(0.95, 1) / 2
    low = _edge(profile, p, P_LIMITS[0], ceiling)
    high = _edge(profile, p, P_LIMITS[1], ceiling)
    c = float(np.exp(log_c))
    return Omori(float(n / _omori_integral(start, end, c, p)), c, float(p), low, high, n, start, end)


def _edge(profile, inside: float, outside: float, ceiling: float) -> float:
    """Bisects for the value where the likelihood leaves the confidence limit."""
    if profile(outside) <= ceiling:
        return outside
    for _ in range(40):
        middle = (inside + outside) / 2
        if profile(middle) <= ceiling:
            inside = middle
        else:
            outside = middle
    return float((inside + outside) / 2)


def distance_km(lon: np.ndarray, lat: np.ndarray, lon0: float, lat0: float) -> np.ndarray:
    """Great-circle distance along the surface."""
    lon, lat, lon0, lat0 = np.radians(lon), np.radians(lat), np.radians(lon0), np.radians(lat0)
    h = np.sin((lat - lat0) / 2) ** 2 + np.cos(lat) * np.cos(lat0) * np.sin((lon - lon0) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * np.arcsin(np.sqrt(h))
