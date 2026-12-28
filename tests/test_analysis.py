"""Checks on the published catalogue, and on small ones made by hand where the answer is plain."""

import json
import struct

import numpy as np
import pytest

from getar.analysis import analyze, cities, sequences
from getar.catalog import Catalog, load, load_wide
from getar.cli import CATALOG, SITE_DATA
from getar.export import pack, write_site

YEAR = 365.25


@pytest.fixture(scope="module")
def catalog():
    return load(CATALOG)


@pytest.fixture(scope="module")
def findings():
    return analyze(load_wide(CATALOG))


def handmade(*events: tuple[float, float, float, float, float]) -> Catalog:
    """Rows of day, longitude, latitude, depth and magnitude."""
    days, lon, lat, depth, mag = (np.array(column, dtype=float) for column in zip(*sorted(events), strict=True))
    names = np.array([f"e{index}" for index in range(len(days))])
    return Catalog(names, days, lon, lat, depth, mag, np.full(len(days), "mww"), names)


# ---------- Made by hand ----------


def test_aftershocks_are_counted_by_distance_time_and_size():
    # The zone of a magnitude 7.0 reaches 71 km, and one degree of latitude is 111 km.
    rows = sequences(
        handmade(
            (100, 120, 0, 10, 7.0),
            (101, 120, 0.5, 10, 5.0),
            (102, 120, 0.5, 10, 4.9),  # too small
            (103, 120, 0.7, 10, 5.5),  # too far
            (104, 120, 0, 90, 5.5),  # straight below, but too far
            (99, 120, 0, 10, 5.5),  # before
            (100 + 366, 120, 0, 10, 5.5),  # too late
            (100 + 364, 120, 0, 10, 5.2),
            (3000, 120, 0, 10, 5.0),
        )
    )
    assert [(row["mag"], row["radius"], row["aftershocks"], row["largest"]) for row in rows] == [(7.0, 71, 2, 5.2)]


def test_an_earthquake_near_a_larger_one_is_not_counted_again():
    rows = sequences(
        handmade(
            (100, 120, 0, 10, 8.0),
            (200, 120.5, 0, 10, 7.2),  # an aftershock
            (50, 120, 0.3, 10, 7.1),  # a foreshock
            (210, 120, 0, 600, 7.3),  # far below, so on its own
            (3000, 120, 0, 10, 5.0),
        )
    )
    assert [(row["mag"], row["aftershocks"]) for row in rows] == [(8.0, 1), (7.3, 0)]


def test_aftershocks_past_the_edge_of_the_map_count_but_mainshocks_there_do_not():
    rows = sequences(
        handmade((1, 120, 6.9, 10, 7.0), (2, 120, 7.2, 10, 5.0), (3, 130, 8, 10, 7.5), (900, 120, 0, 10, 5))
    )
    assert [(row["mag"], row["aftershocks"]) for row in rows] == [(7.0, 1)]


def test_the_last_year_is_left_out():
    assert sequences(handmade((1000, 120, 0, 10, 7.0), (1300, 120, 0, 10, 5.0))) == []


def test_a_fit_stops_before_a_shock_of_nearly_the_same_size():
    rng = np.random.default_rng(4)
    omori = 0.1 * 3650 ** rng.uniform(0, 1, 300)  # p = 1
    second = 40 + 0.1 * 3650 ** rng.uniform(0, 1, 300)
    events = [(100 + t, 120, 0, 10, 5.0) for t in (*omori, *second[second < 365])]
    row = sequences(handmade((100, 120, 0, 10, 7.5), (140, 120, 0, 10, 6.5), (3000, 120, 0, 10, 5.0), *events))[0]
    assert row["decay"]["end"] == 40
    assert row["decay"]["p"] == pytest.approx(1, abs=0.12)


def test_cities_count_what_is_close_shallow_and_large_enough():
    # Makassar is at 119.41 E, 5.15 S.
    events = handmade(
        (YEAR, 119.41, -5.15, 10, 5.0),
        (2 * YEAR, 119.41, -4.3, 10, 6.1),  # 95 km
        (3 * YEAR, 119.41, -4.2, 10, 7.0),  # 106 km
        (4 * YEAR, 119.41, -5.15, 70, 7.0),
        (5 * YEAR, 119.41, -5.15, 10, 4.9),
    )
    makassar = next(row for row in cities(events) if row["name"] == "Makassar")
    assert makassar["history"] == [[1.0, 5.0], [2.0, 6.1]]
    assert makassar["largest"]["mag"] == 6.1
    assert makassar["largest"]["distance"] == pytest.approx(95, abs=2)


# ---------- The published catalogue ----------


def test_known_earthquakes_are_the_largest_near_their_city(findings):
    largest = {city["name"]: city["largest"] for city in findings["cities"]}
    for name, day, mag in [
        ("Palu", "2018-09-28", 7.5),
        ("Yogyakarta", "2006-05-26", 6.3),
        ("Mataram", "2018-08-05", 6.9),
        ("Mamuju", "2021-01-14", 6.2),
    ]:
        assert (largest[name]["time"][:10], largest[name]["mag"]) == (day, mag)


def test_the_sentence_about_palu_is_true(findings):
    palu = next(city for city in findings["cities"] if city["name"] == "Palu")["history"]
    before = [mag for year, mag in palu if 1990 + year < 2018.7]
    assert max(before) == 6.6


def test_counts_add_up(catalog, findings):
    assert sum(findings["depths"].values()) == findings["events"] == len(catalog)
    assert sum(year["all"] for year in findings["byYear"]) == len(catalog)
    assert sum(year["m5"] + year["m55"] for year in findings["byYear"]) == np.sum(catalog.mag > 4.95)
    for name, low, high in (("shallow", 0, 70), ("intermediate", 70, 300), ("deep", 300, 1000)):
        inside = (catalog.depth >= low) & (catalog.depth < high)
        assert findings["depths"][name] == np.sum(inside)
        assert findings["sizes"]["groups"][name]["reached"] == [
            np.sum(inside & (catalog.mag > 5.95)),
            np.sum(inside & (catalog.mag > 6.95)),
        ]


def test_deep_and_shallow_groups_hold_the_right_earthquakes(findings):
    rows = findings["sequences"]
    groups = findings["aftershocksByDepth"]
    assert groups["shallow"]["counts"] == sorted(row["aftershocks"] for row in rows if row["depth"] < 70)
    assert groups["deep"]["counts"] == sorted(row["aftershocks"] for row in rows if row["depth"] >= 300)


def test_shuffled_dates_show_what_chance_does(findings):
    clusters = findings["clusters"]
    assert clusters["inWindowsShuffled"] < clusters["inWindows"]
    assert clusters["triggered"] > 3 * clusters["falseShare"]


def test_every_decay_shown_is_settled(findings):
    fitted = [row for row in findings["sequences"] if "decay" in row]
    assert len(fitted) >= 5
    for row in fitted:
        decay = row["decay"]
        assert 0.2 < decay["low"] <= decay["p"] <= decay["high"] < 3
        assert decay["high"] - decay["low"] <= 0.5


def test_packed_events_can_be_read_back(catalog):
    n = len(catalog)
    body = pack(catalog)
    assert len(body) == n * 11
    index = int(np.argmax(catalog.mag))
    read = struct.unpack_from
    assert read("<f", body, index * 4)[0] == pytest.approx(catalog.days[index], abs=0.001)
    assert read("<H", body, n * 4 + index * 2)[0] / 100 + 94 == pytest.approx(catalog.lon[index], abs=0.006)
    assert read("<H", body, n * 6 + index * 2)[0] / 100 - 12 == pytest.approx(catalog.lat[index], abs=0.006)
    assert read("<H", body, n * 8 + index * 2)[0] / 10 == pytest.approx(catalog.depth[index], abs=0.001)
    assert body[n * 10 + index] == 91


def close(fresh, published, where="findings"):
    """The same structure and numbers. Fits can differ in their last digit between machines."""
    if isinstance(fresh, dict):
        assert fresh.keys() == published.keys(), where
        for key in fresh:
            close(fresh[key], published[key], f"{where}.{key}")
    elif isinstance(fresh, list):
        assert len(fresh) == len(published), where
        for index, pair in enumerate(zip(fresh, published, strict=True)):
            close(*pair, f"{where}[{index}]")
    elif isinstance(fresh, float):
        assert fresh == pytest.approx(published, rel=0.02, abs=0.02), where
    else:
        assert fresh == published, where


def test_the_published_site_data_matches_the_catalogue(catalog, findings, tmp_path):
    write_site(catalog, findings, tmp_path)
    for file in ("events.bin", "details.txt"):
        assert (tmp_path / file).read_bytes() == (SITE_DATA / file).read_bytes(), "run `getar analyze` again"
    close(*(json.loads((folder / "findings.json").read_text("utf-8")) for folder in (tmp_path, SITE_DATA)))
