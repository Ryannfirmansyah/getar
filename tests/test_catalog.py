from datetime import date

import numpy as np
import pytest

from getar.catalog import CATALOG_HEADER, CHECKS, CatalogError, build, download, load, load_wide, year_url


def row(event="us1", time="2001-01-01T00:00:00.000Z", lat=-1.0, lon=120.0, depth=10.0, mag=5.0, **extra) -> str:
    fields = {
        "updated": "2020-01-01T00:00:00.000Z",
        "type": "earthquake",
        "magType": "mb",
        "place": "1 km N of Here",
    } | extra
    return (
        f"{time},{lat},{lon},{depth},{mag},{fields['magType']},,,,,us,{event},{fields['updated']},"
        f'"{fields["place"]}",{fields["type"]},,,,,reviewed,us,us'
    )


def write_years(folder, *rows_by_year):
    """Files with enough ordinary events to pass the checks, plus the rows of the test."""
    (folder / "wide").mkdir(parents=True)
    for year, rows in rows_by_year:
        filler = [row(f"f{year}{i}", f"{year}-06-{i % 28 + 1:02}T00:00:{i % 60:02}.000Z") for i in range(300)]
        (folder / f"{year}.csv").write_text("\n".join([CATALOG_HEADER, *filler, *rows]) + "\n")
        around = row(f"w{year}", f"{year}-06-01T00:00:00.000Z", lat=10.0)
        (folder / "wide" / f"{year}.csv").write_text("\n".join([CATALOG_HEADER, around, *filler[:3]]) + "\n")


def test_build_cleans_the_catalogue(tmp_path):
    write_years(
        tmp_path / "raw",
        (2001, [
            row("sea", depth=-0.4, mag=6.04),
            row("blast", type="explosion"),
            row("small", mag=3.94),
            row("twice", mag=5.1, updated="2019-01-01T00:00:00.000Z"),
            row("twice", mag=5.3, updated="2021-01-01T00:00:00.000Z"),
            row("edge", mag=3.95),
            row("quote", place='5 km S of ""Kota"", Indonesia'),
        ]),
    )  # fmt: skip
    assert build(tmp_path / "raw", tmp_path / "catalog.parquet", 2001) == 305
    catalog = load(tmp_path / "catalog.parquet")
    found = {event: index for index, event in enumerate(catalog.id)}
    assert "blast" not in found
    assert "small" not in found
    assert catalog.depth[found["sea"]] == 0
    assert catalog.mag[found["sea"]] == 6.0
    assert catalog.mag[found["twice"]] == 5.3  # the later review wins
    assert catalog.mag[found["edge"]] == 4.0
    assert catalog.place[found["quote"]] == '5 km S of "Kota", Indonesia'
    assert np.all(np.diff(catalog.days) >= 0)


def test_moments_are_days_since_1990_in_utc(tmp_path):
    write_years(
        tmp_path / "raw",
        (1990, [row("noon", "1990-01-02T12:00:00.000Z"), row("last", "1990-12-31T23:59:59.000Z")]),
    )
    build(tmp_path / "raw", tmp_path / "c.parquet")
    catalog = load(tmp_path / "c.parquet")
    assert catalog.days[catalog.id == "noon"][0] == pytest.approx(1.5)
    assert catalog.years[catalog.id == "last"][0] == 1990


def test_build_refuses_a_broken_catalogue(tmp_path):
    write_years(tmp_path / "raw", (2001, [row("far", lon=80.0)]))
    with pytest.raises(CatalogError, match="outside the study area"):
        build(tmp_path / "raw", tmp_path / "c.parquet", 2001)
    assert not (tmp_path / "c.parquet").exists()


@pytest.mark.parametrize("years", [(2001, 2003), (2002, 2003)], ids=["in the middle", "at the start"])
def test_build_notices_a_missing_year(tmp_path, years):
    write_years(tmp_path / "raw", *((year, []) for year in years))
    with pytest.raises(CatalogError, match="missing from the download"):
        build(tmp_path / "raw", tmp_path / "c.parquet", 2001)


def test_build_notices_a_missing_file_for_the_wider_area(tmp_path):
    write_years(tmp_path / "raw", (2001, []), (2002, []))
    (tmp_path / "raw" / "wide" / "2002.csv").unlink()
    with pytest.raises(CatalogError, match="without a file for the wider area"):
        build(tmp_path / "raw", tmp_path / "c.parquet", 2001)


def test_the_wider_area_holds_only_larger_events_and_stays_off_the_map(tmp_path):
    write_years(tmp_path / "raw", (2001, [row("north5", lat=8.0, mag=4.96), row("north4", lat=8.0, mag=4.9)]))
    build(tmp_path / "raw", tmp_path / "c.parquet", 2001)
    wide, inside = load_wide(tmp_path / "c.parquet"), load(tmp_path / "c.parquet")
    assert "north5" in wide.id
    assert "north4" not in wide.id
    assert "north5" not in inside.id
    assert len(inside) == 300


def test_build_needs_files(tmp_path):
    with pytest.raises(CatalogError, match="getar download"):
        build(tmp_path, tmp_path / "c.parquet")


def test_every_check_is_a_count():
    assert all("count(" in query for query in CHECKS.values())


def test_download_keeps_finished_years_and_refreshes_recent_ones(tmp_path):
    asked = []

    def get(url):
        if "/count?" in url:
            return b"0"
        asked.append(url)
        return (CATALOG_HEADER + "\n").encode()

    (tmp_path / "wide").mkdir()
    for year in (1990, 1994, 1995):
        (tmp_path / f"{year}.csv").write_text("kept")
        (tmp_path / "wide" / f"{year}.csv").write_text("kept")
    download(tmp_path, date(1995, 3, 1), log=lambda _: None, get=get)
    years = [url.split("starttime=")[1][:4] for url in asked]
    assert years == [year for year in ("1991", "1992", "1993", "1994", "1995") for _ in range(2)]
    assert ["minlatitude=-19.0" in url for url in asked] == [False, True] * 5
    assert (tmp_path / "1990.csv").read_text() == "kept"
    assert not list(tmp_path.glob("*.part"))


def test_download_rejects_an_error_page(tmp_path):
    with pytest.raises(CatalogError, match="not the expected CSV"):
        download(tmp_path, date(1990, 5, 1), log=lambda _: None, get=lambda _: b"<html>Busy</html>")
    assert not list(tmp_path.rglob("*.csv"))


def test_download_notices_an_answer_that_was_cut_off(tmp_path):
    def get(url):
        return b"2" if "/count?" in url else f"{CATALOG_HEADER}\n{row()}\n".encode()

    with pytest.raises(CatalogError, match="has 1 earthquakes instead of 2"):
        download(tmp_path, date(1990, 5, 1), log=lambda _: None, get=get)
    assert not list(tmp_path.rglob("*.csv"))


def test_the_last_year_stops_today():
    assert "endtime=2026-03-01" in year_url(2026, date(2026, 3, 1))
    assert "endtime=2026-01-01" in year_url(2025, date(2026, 3, 1))
