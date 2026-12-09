# Data

No input data are versioned in this repository. The paired GEDI × GPW tables are large (16 CSV tiles of 140 to 214 MB) and are derived from public datasets, which can be regenerated with the Earth Engine script in `gee/`.

| Dataset | Use | Source |
|---|---|---|
| GEDI L2A Elevation and Height Metrics, version 2 (monthly rasterized, `LARSE/GEDI/GEDI02_A_002_MONTHLY`) | RH98, beam, quality flags | Dubayah et al. (2021), doi:10.5067/GEDI/GEDI02_A.002; mission description in Dubayah et al. (2020), doi:10.1016/j.srs.2020.100002 |
| Global Pasture Watch short vegetation height (GSVH), v1 | Mapped vegetation height | Hunter et al. (2025), Global Pasture Watch |
| MapBiomas Brazil, Collection 11, land use and land cover | Class strata | https://brasil.mapbiomas.org; Souza et al. (2020), doi:10.3390/rs12172735 |
| MapBiomas Water, Collection 5 | Permanent water (sensor floor), water covariates | https://brasil.mapbiomas.org |
| MapBiomas Fire, Collection 5 | Fire covariates | https://brasil.mapbiomas.org |
| Pantanal boundary (BAP) | Study area | Private Earth Engine asset of the authors |

Expected local layout for the notebook:

```
$GPW_BASE_DIR/
  GPW_GEDI_pairs_v2/GPW_GEDI_pairs_*.csv
  cache/            (created by the notebook)
  output_sbsr/      (created by the notebook)
```
