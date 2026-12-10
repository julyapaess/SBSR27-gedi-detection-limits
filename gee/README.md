# Earth Engine scripts

- `history/gpw_gedi_extraction_v1.js`: first extraction (v1 pairs).
- `gpw_gedi_extraction_v2.js`: extraction used by the final notebook. It samples GEDI L2A monthly footprints (2019 to 2022, up to 200,000 per month, seed 2026) and writes one CSV per quarter (`GPW_GEDI_pairs_v2/GPW_GEDI_pairs_YYYY_Tn.csv`, 15 tasks). No quality filter is applied in Earth Engine; filters are applied in the notebook. Run order and the changes from v1 are documented in the script header (comments in Portuguese).

The scripts read the study area from `projects/ee-arcplan/assets/bap_pantanal_planalto`, a private asset. To run them elsewhere, replace it with any Pantanal boundary (for example the official biome limits).
