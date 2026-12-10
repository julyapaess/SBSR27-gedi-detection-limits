# Detection limits of GEDI over short vegetation in the Pantanal

Code, tables and figures for the paper:

> Paes de Souza, J.; Dias Ramos, M.; Teixeira, M. J. **Detection limits of GEDI: comparing lidar and mapped short vegetation height in the Pantanal wetland.** Brazilian Symposium on Remote Sensing (SBSR 2027).

## Objective

GEDI RH98 has a lower bound (sensor floor) below which returns from short vegetation cannot be separated from the ground. This repository estimates that floor over the Pantanal and the vegetation height, as mapped by the Global Pasture Watch short vegetation height product (GPW GSVH), at which GEDI detects the canopy with a given probability, for three short vegetation classes (grassland, pasture and wetland, MapBiomas Collection 11).

## Pipeline

1. **Extraction (Google Earth Engine).** GEDI L2A v2 monthly rasterized footprints are paired with GPW GSVH, MapBiomas LULC, Water and Fire layers inside the Pantanal (BAP) and exported as CSV tiles. Script: `gee/gpw_gedi_extraction_v2.js` (see `gee/README.md`).
2. **Analysis (Python, `notebooks/gpw_gedi_sbsr27_v2.ipynb`).** Sections of the notebook:
   - quality filters (power beams 5, 6, 8 and 11; algorithm 1) and representativeness;
   - sensor floor `L` over permanent water (median + 2 × 1.4826 MAD);
   - censored quantile regression of RH98 on GPW height (Powell estimator);
   - detection curve by isotonic regression and the 75% detection limit;
   - spatial autocorrelation (Moran's I, correlogram) and spatial block bootstrap;
   - drivers of RH98 > L (logistic model), sensitivity analyses, maps and GIS export.
3. **Outputs.** Written to `output_sbsr/<RUN_NAME>/`. The outputs of the final run (`v4`) are in `results/v4/`.

## Main results (paper, Table 1)

| Class | 75% detection limit (m) | Footprints below the limit |
|---|---|---|
| Grassland | 3.00 [2.36, 3.32] | 58% |
| Pasture | 2.84 [2.51, 3.11] | 85% |
| Wetland | 4.34 [3.24, >6] | 96% |

Sensor floor `L` = 2.63 m. Sample: 700,657 footprints, 671,379 in the analysed classes. The point estimates are reproduced by `results/v4/`. The confidence intervals in the paper correspond to the bootstrap with 1.5° blocks (notebook section 9b); the main bootstrap of the notebook uses 1° blocks.

## Repository layout

```
gee/                Earth Engine extraction scripts (history/ holds v1)
notebooks/          final analysis notebook (outputs stripped)
notebooks/history/  earlier notebook versions, kept for traceability
results/v4/         tables and figures of the final run
results/archive/    outputs of earlier runs (v1, v2, v3)
data/README.md      data sources and access
environment.yml     Python environment
```

## How to reproduce

1. Run the Earth Engine script to export the `GPW_GEDI_pairs_v2` CSV tiles (about 3 GB; not versioned here, see `data/README.md`).
2. Create the environment: `conda env create -f environment.yml && conda activate gedi-pantanal`.
3. Point the notebook to the folder that holds `GPW_GEDI_pairs_v2/`: `export GPW_BASE_DIR=/path/to/folder`. On Colab the notebook mounts Google Drive and uses the authors' shared folder; edit `BASE_DIR` in the configuration cell.
4. Run the notebook top to bottom. The bootstrap (section 8) is the slowest step. Seed: 2026.

## Known limitations

- The Earth Engine export is a random sample of footprints per month (at most 200,000), not a census; monthly counts do not represent the number of GEDI shots.
- The extraction uses a study area boundary stored as a private Earth Engine asset; see `gee/README.md`.

## Citation

See `CITATION.cff`. Please cite the paper once published.

## License

Code: MIT (`LICENSE`). Third party data keep their own licenses (`data/README.md`).
