"""Downloads, checks and stores the earthquake catalogue.

The source is the ANSS Comprehensive Catalog, served by the U.S. Geological Survey.
Each year is one request, because the service refuses answers of more than 20,000 rows. A second one
asks for the larger earthquakes in a wider area, so that aftershocks are not cut off at the edge of the map.
"""

from __future__ import annotations

import re
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from pathlib import Path

import duckdb
import numpy as np

SERVICE = "https://earthquake.usgs.gov/fdsnws/event/1"
FIRST_YEAR = 1990
#: West, south, east, north. Wider than the country, so that trenches offshore are complete.
BOUNDS = (94.0, -12.0, 142.0, 7.0)
MIN_MAGNITUDE = 4.0
#: The zone of the largest aftershock sequence reaches 562 km, about five degrees.
WIDE_BOUNDS = (87.0, -19.0, 149.0, 14.0)
WIDE_MAGNITUDE = 5.0
#: Moments are stored as days since this instant.
EPOCH = datetime(1990, 1, 1, tzinfo=UTC)
CATALOG_HEADER = (
    "time,latitude,longitude,depth,mag,magType,nst,gap,dmin,rms,net,id,updated,place,type,"
    "horizontalError,depthError,magError,magNst,status,locationSource,magSource"
)


class CatalogError(RuntimeError):
    """The data does not look the way the analysis expects."""


@dataclass(frozen=True)
class Catalog:
    """The catalogue as columns, ordered by time."""

    id: np.ndarray
    days: np.ndarray
    lon: np.ndarray
    lat: np.ndarray
    depth: np.ndarray
    mag: np.ndarray
    mag_type: np.ndarray
    place: np.ndarray

    def __len__(self) -> int:
        return len(self.days)

    def where(self, mask: np.ndarray) -> Catalog:
        return Catalog(**{name: getattr(self, name)[mask] for name in self.__dataclass_fields__})

    @property
    def years(self) -> np.ndarray:
        """Calendar year (UTC) of each event."""
        moments = np.datetime64(EPOCH.replace(tzinfo=None), "ms") + (self.days * 86_400_000).astype("timedelta64[ms]")
        return moments.astype("datetime64[Y]").astype(int) + 1970


def year_url(year: int, today: date, wide: bool = False, method: str = "query") -> str:
    end = min(date(year + 1, 1, 1), today)
    west, south, east, north = WIDE_BOUNDS if wide else BOUNDS
    query = {
        **({"format": "csv", "orderby": "time-asc"} if method == "query" else {}),
        "starttime": date(year, 1, 1).isoformat(),
        "endtime": end.isoformat(),
        "minlongitude": west,
        "minlatitude": south,
        "maxlongitude": east,
        "maxlatitude": north,
        # Magnitudes are rounded to one decimal later, so the wide request starts half a step lower.
        "minmagnitude": WIDE_MAGNITUDE - 0.05 if wide else MIN_MAGNITUDE,
    }
    return f"{SERVICE}/{method}?{urllib.parse.urlencode(query)}"


def _get(url: str, attempts: int = 4, pause: float = 4.0) -> bytes:
    """Fetches a page, waiting longer after each failure that may pass by itself."""
    for attempt in range(1, attempts + 1):
        try:
            with urllib.request.urlopen(url, timeout=120) as response:
                return response.read()
        except urllib.error.HTTPError as error:
            if error.code < 500 and error.code != 429:
                raise
            problem: Exception = error
        except (urllib.error.URLError, TimeoutError) as error:
            problem = error
        if attempt == attempts:
            raise CatalogError(f"The earthquake service did not answer after {attempts} attempts: {problem}")
        time.sleep(pause * attempt)
    raise AssertionError("unreachable")


def download(folder: Path, today: date, log: Callable[[str], None] = print, get: Callable[[str], bytes] = _get) -> None:
    """Saves two CSV files per year, one for the map and one for the wider area. Finished years are kept;
    the last two are always fetched again, because seismologists go on reviewing recent events."""
    (folder / "wide").mkdir(parents=True, exist_ok=True)
    for year, wide in ((year, wide) for year in range(FIRST_YEAR, today.year + 1) for wide in (False, True)):
        target = folder / "wide" / f"{year}.csv" if wide else folder / f"{year}.csv"
        if target.exists() and year < today.year - 1:
            continue
        log(f"Downloading {year}{', wider area' if wide else ''}")
        body = get(year_url(year, today, wide))
        if not body.startswith(CATALOG_HEADER.encode()):
            raise CatalogError(f"The answer for {year} is not the expected CSV")
        # An answer that was cut off still looks like a CSV file, so the rows are compared with the service's own count.
        rows, expected = body.count(b"\n") - 1, int(get(year_url(year, today, wide, "count")))
        if rows != expected:
            raise CatalogError(f"The answer for {year} has {rows} earthquakes instead of {expected}")
        # Written next to the target first, so that an interrupted run never leaves half a year behind.
        partial = target.with_suffix(".part")
        partial.write_bytes(body)
        partial.replace(target)


# Times are read as plain timestamps in UTC. With a time zone, DuckDB would count years on the clock
# of the computer it runs on.
BUILD = """
create or replace table raw as
select * from read_csv(?, header = true, union_by_name = true, columns = {
    'time': 'TIMESTAMP', 'latitude': 'DOUBLE', 'longitude': 'DOUBLE', 'depth': 'DOUBLE', 'mag': 'DOUBLE',
    'magType': 'VARCHAR', 'nst': 'DOUBLE', 'gap': 'DOUBLE', 'dmin': 'DOUBLE', 'rms': 'DOUBLE', 'net': 'VARCHAR',
    'id': 'VARCHAR', 'updated': 'TIMESTAMP', 'place': 'VARCHAR', 'type': 'VARCHAR', 'horizontalError': 'DOUBLE',
    'depthError': 'DOUBLE', 'magError': 'DOUBLE', 'magNst': 'DOUBLE', 'status': 'VARCHAR',
    'locationSource': 'VARCHAR', 'magSource': 'VARCHAR'
});

create or replace table events as
select
    id,
    epoch_ms(time) / 86400000.0 - 7305 as days,
    longitude as lon,
    latitude as lat,
    -- A few shallow events are placed slightly above sea level.
    round(greatest(depth, 0), 1) as depth,
    round(mag, 1) as mag,
    lower(magType) as mag_type,
    place
from raw
where type = 'earthquake'
  and (
    round(mag, 1) >= $wide_minimum
    or (round(mag, 1) >= $minimum and longitude between $west and $east and latitude between $south and $north)
  )
-- One row per event, in case a later download repeats some.
qualify row_number() over (partition by id order by updated desc) = 1
order by time, id;
"""

#: Each check counts rows that should not exist.
CHECKS = {
    "events without a place, time or size": """
        select count(*) from events
        where days is null or lon is null or lat is null or depth is null or mag is null""",
    "events outside the study area": """
        select count(*) from events
        where lon not between $wide_west and $wide_east or lat not between $wide_south and $wide_north""",
    "impossible depths or magnitudes": "select count(*) from events where depth > 750 or mag > 9.6",
    "years with suspiciously few events": """
        select count(*) from (
            select year(time) as y, count(*) as n from raw group by y having n < 300 and y < year(current_date))""",
    "years missing from the download": """
        select max(year(time)) - $first + 1 - count(distinct year(time)) from raw""",
    "years without a file for the wider area": """
        select count(*) from (
            select year(time) as y from raw group by y
            having count(*) filter (longitude not between $west and $east or latitude not between $south and $north) = 0
        )""",
}


def build(raw: Path, target: Path, first_year: int = FIRST_YEAR) -> int:
    """Turns the yearly files into one checked Parquet file and returns the number of events."""
    files = sorted([*raw.glob("[12]*.csv"), *raw.glob("wide/[12]*.csv")])
    if not files:
        raise CatalogError(f"There are no yearly CSV files in {raw}. Run `getar download` first")
    sides = ("west", "south", "east", "north")
    wanted = {
        "minimum": MIN_MAGNITUDE,
        "wide_minimum": WIDE_MAGNITUDE,
        "first": first_year,
        **dict(zip(sides, BOUNDS, strict=True)),
        **{f"wide_{side}": value for side, value in zip(sides, WIDE_BOUNDS, strict=True)},
    }

    def used(query: str) -> dict[str, float]:
        return {key: value for key, value in wanted.items() if re.search(rf"\${key}\b", query)}

    with duckdb.connect() as db:
        load, clean = BUILD.split(";\n", 1)
        db.execute(load, [[str(file) for file in files]])
        db.execute(clean, used(clean))
        for name, query in CHECKS.items():
            count = db.execute(query, used(query)).fetchone()
            if count is None or count[0]:
                raise CatalogError(f"The catalogue has {count and count[0]} {name}")
        target.parent.mkdir(parents=True, exist_ok=True)
        db.execute("copy events to '{}' (format parquet, compression zstd)".format(str(target).replace("'", "''")))
        row = db.execute("select count(*) from events").fetchone()
        assert row is not None
        return row[0]


def load(path: Path) -> Catalog:
    """The catalogue inside the area of the map."""
    everything = load_wide(path)
    west, south, east, north = BOUNDS
    lon, lat = everything.lon, everything.lat
    return everything.where((lon >= west) & (lon <= east) & (lat >= south) & (lat <= north))


def load_wide(path: Path) -> Catalog:
    """The same, plus the earthquakes of magnitude 5 or more around that area."""
    if not path.exists():
        raise CatalogError(f"{path} does not exist. Run `getar build` first")
    with duckdb.connect() as db:
        columns = db.execute(
            "select id, days, lon, lat, depth, mag, mag_type, place from read_parquet(?) order by days, id",
            [str(path)],
        ).fetchnumpy()
    return Catalog(**{name: np.asarray(values) for name, values in columns.items()})
