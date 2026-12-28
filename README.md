# Getar

37 years of earthquakes in and around Indonesia, on a map you can cut open.

**[Open the site](https://ryannfirmansyah.github.io/getar/)**

![The map with a line across the Molucca Sea, and below it the slice, where two plates sink away from each other](docs/molucca.png)

Draw a line on the map and the page shows the Earth cut open along it, with both axes on the same scale. Each dot is an earthquake. Together they draw the plates that sink under the islands: steep under Java, on both sides of the Molucca Sea, and curved like a bowl under the Banda Sea.

Below the map, the page answers questions with the same data, and says where the data stops being able to answer.

| Question | What 67,168 earthquakes say |
| --- | --- |
| Are there more earthquakes than before? | No. The list holds 2.5 times as many a year as in the early 1990s because the network catches smaller ones. |
| Is a trend in the list a trend in the Earth? | Not always. Magnitudes 5.0 to 5.4 drop by half in 1995 while larger ones go on, which points to a change in how sizes were worked out. |
| How many are aftershocks? | Fewer than the classic method says. It finds 62%, and still 56% after the dates are shuffled. A stricter test finds 27% from magnitude 5 up, where chance gives 5%. |
| Do deep earthquakes have aftershocks? | Few. Half of the shallow ones of magnitude 7 or more had at least 12 of magnitude 5. Of the 11 deep ones, 6 had none. |
| How fast do aftershocks fade? | By Omori's rule, with p between 0.8 and 1.3 for the 8 sequences that settle it. |

It does not predict earthquakes. For warnings in Indonesia, use [BMKG](https://www.bmkg.go.id).

## How it works

```
USGS catalogue ──► getar download ──► getar build ──► getar analyze ──► site
                   one CSV a year     DuckDB checks    statistics        WebGL map,
                                      and Parquet      with NumPy        depth slice,
                                                       and SciPy         SVG charts
```

- **The catalogue is checked before it is used.** `getar download` compares every file with the service's own count, and `getar build` keeps one row per event and stops when a year is missing or a value is impossible.
- **The statistics are written out, not taken from a library**, and each one is tested on artificial catalogues where the right answer is known: completeness, b-value, two ways to find clusters, dispersion and the decay of aftershocks. See [`stats.py`](src/getar/stats.py).
- **Findings are tested against chance.** The cluster methods also run on copies of the catalogue with shuffled dates. What they still find there is not real.
- **The map runs without a server or a map service.** All earthquakes are one file of 739 KB, 11 bytes each. They go to the graphics card once, and the filters run there.
- **The site has no framework.** It is TypeScript and one font.

## Run it

You need [uv](https://docs.astral.sh/uv/) and Node.js 22 or newer. The catalogue is in the repository, so the site works right away:

```
cd site
npm install
npm run dev
```

To fetch the newest earthquakes and compute everything again:

```
uv run getar all
```

Most numbers on the page follow the data. The table above and a few sentences describe this edition, so read them again after an update. The tests check the ones that a computer can check.

## Tests

```
uv run pytest                              # statistics and catalogue
cd site
npm test                                   # geometry, the published files and the sentences
npx playwright install chromium            # once
npm run build && npm run test:e2e          # the page in a browser, with accessibility checks
```

## Limits

- Small events are missing in the early years, and magnitudes 5.0 to 5.4 changed in 1995, so comparisons over time start in 1995 or at magnitude 5.5.
- A third of the depths are values that analysts fill in (10, 33 or 35 km). They show as flat rows in each slice.
- The catalogue mixes magnitude scales. The size law uses only moment magnitudes for that reason, and its b-values are not a base for hazard estimates.
- Which events count as aftershocks depends on the method, and no method can tell for a single earthquake.

## Sources

Earthquakes: [ANSS Comprehensive Catalog](https://earthquake.usgs.gov/data/comcat/), U.S. Geological Survey, public domain. Coastlines: [Natural Earth](https://www.naturalearthdata.com), public domain. Plate boundaries: Bird, P. (2003), *An updated digital model of plate boundaries*, converted by [Hugo Ahlenius](https://github.com/fraxen/tectonicplates) under the Open Data Commons Attribution License.

The code is under the [MIT license](LICENSE).
