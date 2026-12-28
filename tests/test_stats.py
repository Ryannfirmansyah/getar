"""The methods are tested on catalogues made from known laws: the answer must come back out."""

import numpy as np
import pytest

from getar import stats


def synthetic_magnitudes(rng: np.random.Generator, n: int, b: float, mc: float) -> np.ndarray:
    """Exponential magnitudes, binned the way catalogues are."""
    return np.round(mc - stats.BIN / 2 + rng.exponential(np.log10(np.e) / b, n), 1)


@pytest.mark.parametrize("b", [0.7, 1.0, 1.4])
def test_b_value_is_recovered(b):
    rng = np.random.default_rng(1)
    fits = [stats.gutenberg_richter(synthetic_magnitudes(rng, 2000, b, 4.5), 4.5) for _ in range(200)]
    values = np.array([fit.b for fit in fits])
    # Binning leaves a small known bias, well under two percent.
    assert values.mean() == pytest.approx(b, rel=0.02)
    # The stated error matches the real spread of the estimates.
    assert np.mean([fit.b_error for fit in fits]) == pytest.approx(values.std(), rel=0.15)


def test_b_value_does_not_depend_on_events_below_completeness():
    rng = np.random.default_rng(2)
    mags = synthetic_magnitudes(rng, 5000, 1.0, 4.5)
    extra = np.full(3000, 4.2)
    assert stats.gutenberg_richter(np.concatenate([mags, extra]), 4.5).b == stats.gutenberg_richter(mags, 4.5).b


def test_expected_counts_match_the_catalogue():
    mags = synthetic_magnitudes(np.random.default_rng(3), 50_000, 1.0, 4.5)
    fit = stats.gutenberg_richter(mags, 4.5)
    assert fit.expected(4.5) == pytest.approx(50_000)
    assert fit.expected(5.5) == pytest.approx(np.sum(mags >= 5.45), rel=0.05)


def test_thresholds_survive_floating_point():
    # 0.1 * 47 is 4.7000000000000002, which a plain comparison would lose.
    assert stats.at_least(np.array([4.6, 4.7, 4.8]), 0.1 * 47).tolist() == [False, True, True]


def test_completeness_finds_where_events_go_missing():
    rng = np.random.default_rng(4)
    mags = synthetic_magnitudes(rng, 40_000, 1.0, 3.5)
    seen = mags[rng.random(len(mags)) < np.clip((mags - 3.6) / 0.8, 0, 1)]  # all events are seen from 4.4
    assert stats.completeness(seen) == pytest.approx(4.4, abs=0.2)


def test_completeness_needs_data():
    with pytest.raises(ValueError):
        stats.completeness(np.array([]))


def test_window_matches_the_published_table():
    # Gardner and Knopoff (1974), table 1: magnitude, km, days.
    for mag, km, days in [(4.0, 30, 42), (5.0, 40, 155), (6.0, 54, 510), (7.0, 70, 915), (8.0, 94, 985)]:
        distance, duration = stats.gardner_knopoff_window(mag)
        assert distance == pytest.approx(km, rel=0.08)
        assert duration == pytest.approx(days, rel=0.08)


def test_declustering_separates_by_time_distance_and_depth():
    #               main   after  too late  too far  far below  foreshock
    days = np.array([100.0, 110.0, 1200.0, 105.0, 105.0, 95.0])
    lon = np.array([120.0, 120.1, 120.1, 123.0, 120.0, 120.0])
    lat = np.zeros(6)
    depth = np.array([10.0, 12.0, 10.0, 10.0, 500.0, 15.0])
    mag = np.array([7.0, 5.0, 5.0, 5.0, 5.0, 5.2])
    assert stats.decluster(days, lon, lat, depth, mag).tolist() == [0, 0, 2, 3, 4, 0]


def test_an_aftershock_does_not_collect_its_own():
    # The third event is inside the window of the second but not of the first.
    days = np.array([0.0, 1.0, 2.0])
    lon = np.array([120.0, 120.55, 120.95])
    owner = stats.decluster(days, lon, np.zeros(3), np.full(3, 10.0), np.array([7.0, 6.0, 4.5]))
    assert owner.tolist() == [0, 0, 2]


def test_declustering_makes_a_clustered_catalogue_look_random():
    rng = np.random.default_rng(5)
    years = 40
    main = np.sort(rng.uniform(0, years * 365, 600))
    lon, lat = rng.uniform(95, 140, 600), rng.uniform(-10, 5, 600)
    parts = [(main, lon, lat, np.full(600, 5.5))]
    for index in rng.choice(600, 12, replace=False):
        n = 120
        parts.append(
            (
                main[index] + rng.exponential(15, n),
                lon[index] + rng.normal(0, 0.08, n),
                lat[index] + rng.normal(0, 0.08, n),
                np.full(n, 4.8),
            )
        )
    days, lon, lat, mag = (np.concatenate(column) for column in zip(*parts, strict=True))
    bins = np.arange(0, years * 365 + 1, 73)
    owner = stats.decluster(days, lon, lat, np.full(len(days), 20.0), mag)
    kept = days[owner == np.arange(len(days))]
    assert stats.poisson_dispersion(np.histogram(days, bins)[0]).p_value < 1e-6
    assert stats.poisson_dispersion(np.histogram(kept, bins)[0]).p_value > 0.01


def test_closest_parent_is_the_formula_of_zaliapin_and_ben_zion():
    # Three events on one spot of the globe: 100 km apart, one year apart, after a magnitude 6.
    points = np.array([[6371.0, 0, 0], [6371.0, 100, 0], [6371.0, 100, 1000]])
    result = stats.closest_parent(np.array([0.0, 365.25, 730.5]), points, np.array([6.0, 5.0, 5.0]))
    assert result[0] == np.inf
    assert result[1] == pytest.approx(1.6 * 2 - 6)
    # The third is closer to the large first event than to the small second one, although that came later.
    away = np.log10(np.hypot(100, 1000))
    assert result[2] == pytest.approx(min(np.log10(2) + 1.6 * away - 6, 1.6 * 3 - 5))


def test_closest_parent_ignores_the_order_of_the_rows():
    rng = np.random.default_rng(8)
    days, points, mag = rng.uniform(0, 5000, 300), rng.uniform(0, 500, (300, 3)), rng.uniform(5, 7, 300)
    mixed = rng.permutation(300)
    assert np.allclose(
        stats.closest_parent(days, points, mag)[mixed], stats.closest_parent(days[mixed], points[mixed], mag[mixed])
    )


def test_closest_parent_finds_aftershocks_that_chance_does_not_explain():
    rng = np.random.default_rng(9)
    background = rng.uniform(0, 10_000, 400), rng.uniform(0, 3000, (400, 3))
    parents = rng.integers(0, 400, 200)
    days = np.concatenate([background[0], background[0][parents] + rng.exponential(5, 200)])
    points = np.concatenate([background[1], background[1][parents] + rng.normal(0, 10, (200, 3))])
    mag = np.concatenate([np.full(400, 6.0), np.full(200, 5.0)])
    shuffled = np.concatenate([stats.closest_parent(rng.permutation(days), points, mag) for _ in range(5)])
    limit = np.quantile(shuffled, 0.05)
    found = stats.closest_parent(days, points, mag) < limit
    assert found[400:].mean() > 0.95
    assert found[:400].mean() < 0.12


def omori_times(rng: np.random.Generator, k: float, c: float, p: float, end: float) -> np.ndarray:
    """Draws from the law by inverting its integral."""
    total = k * ((end + c) ** (1 - p) - c ** (1 - p)) / (1 - p)
    u = rng.uniform(0, total, rng.poisson(total))
    return ((u * (1 - p) / k + c ** (1 - p)) ** (1 / (1 - p))) - c


@pytest.mark.parametrize(("c", "p"), [(0.05, 1.1), (0.3, 0.9), (0.1, 1.3)])
def test_omori_law_is_recovered(c, p):
    rng = np.random.default_rng(7)
    fits = [stats.fit_omori(omori_times(rng, 120, c, p, 365), 0.05, 365) for _ in range(40)]
    assert np.mean([fit.p for fit in fits]) == pytest.approx(p, abs=0.04)
    covered = np.mean([fit.p_low <= p <= fit.p_high for fit in fits])
    assert covered >= 0.85
    fit = fits[0]
    assert fit.cumulative(np.array([365.0]))[0] == pytest.approx(fit.count)


def test_omori_integral_is_smooth_where_p_is_one():
    around = [float(stats._omori_integral(0.1, 100.0, 0.05, p)) for p in (1 - 1e-7, 1.0, 1 + 1e-7)]
    assert around[1] == pytest.approx(np.log(100.05 / 0.15))
    assert around[0] == pytest.approx(around[1], rel=1e-5)
    assert around[2] == pytest.approx(around[1], rel=1e-5)


def test_omori_needs_enough_events():
    with pytest.raises(ValueError):
        stats.fit_omori(np.linspace(1, 10, 10), 0.05, 365)


def test_distance():
    assert stats.distance_km(np.array([119.43]), np.array([-5.14]), 119.87, -0.90)[0] == pytest.approx(474, abs=3)


def test_omori_says_when_the_data_does_not_settle_p():
    assert stats.fit_omori(np.geomspace(0.1, 365, 60), 0.1, 365).settled
    # A steady rate has no decay at all, so p runs into the lower end of its range.
    assert not stats.fit_omori(np.linspace(0.2, 365, 60), 0.1, 365).settled
