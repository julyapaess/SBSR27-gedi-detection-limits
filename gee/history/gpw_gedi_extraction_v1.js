// ============================================================
// GPW x GEDI — pair extraction
// Pantanal | 2019-2022 | one CSV per quarter
//
// Quality criteria are NOT applied as masks here. They are exported as
// columns, so filtering and the per-step N table happen later in Python
// and nothing has to be reprocessed when the criteria change.
//
// Run the diagnostics block first and adjust the constants.
// Export is split by quarter to keep file size manageable.
// ============================================================

// ---------- Constants ----------
var YEARS = [2019, 2020, 2021, 2022];
// Cap per month. High enough not to truncate small months; stratifiedSample
// returns only what exists. Note the Pantanal exceeds this cap in most
// months, so the export is a random sample, not a census.
var SAMPLES_PER_MONTH = 200000;
var FIRE_BITMASK = false;       // see the fire diagnostics below
var SEED = 2026;

var GEDI  = 'LARSE/GEDI/GEDI02_A_002_MONTHLY';
var GPW   = 'projects/global-pasture-watch/assets/gsvh-30m/v1/short-veg-height_m';
var LULC  = 'projects/mapbiomas-public/assets/brazil/lulc/collection11/mapbiomas_brazil_collection11_coverage_v3';
var WATER = 'projects/mapbiomas-public/assets/brazil/water/collection5/mapbiomas_brazil_collection5_water_monthly_v4';
// Monthly fire, Collection 5 (Landsat, 1985-2025). Single IMAGE with one band
// per year, burned_monthly_YYYY, whose pixel value is the month of burning.
var FIRE  = 'projects/mapbiomas-public/assets/brazil/fire/collection5/mapbiomas_fire_collection5_monthly_burned_v1';

// Sentinel-2 alternative, 2019 onwards, useful as a cross-check:
// 'projects/mapbiomas-public/assets/brazil/fire/monitor/mapbiomas_fire_monthly_burned_v1'

// Desired GEDI bands. Missing ones are dropped automatically by
// availableBands(), so the script does not break across product versions.
var GEDI_BANDS = [
  'rh50', 'rh75', 'rh85', 'rh95', 'rh98',
  'quality_flag', 'degrade_flag', 'sensitivity', 'solar_elevation',
  'beam', 'selected_algorithm', 'elev_lowestmode', 'num_detectedmodes'
];

// ---------- Geometry ----------
var pantanal = ee.FeatureCollection('projects/ee-arcplan/assets/bap_pantanal_planalto')
  .filter(ee.Filter.eq('name_pt_br', 'Pantanal'));

// The boundary is simplified (100 m, below the effective pixel) only to cut
// vertices, and then RASTERISED once and used as a mask. Sampling can then
// use the cheap bounding box: no points are drawn outside the biome and no
// point-in-polygon test is needed afterwards.
var geom = pantanal.geometry().simplify(100);
var bbox = geom.bounds();
var biomeMask = ee.Image(0).byte()
  .paint(ee.FeatureCollection([ee.Feature(geom)]), 1)
  .selfMask();

Map.centerObject(pantanal, 6);

// Small window for console tests: returns in seconds, unlike the full biome.
var TEST_BOX = ee.Geometry.Rectangle([-57.2, -18.2, -56.7, -17.7]);

// ============================================================
// Diagnostics — run once, then comment out
// ============================================================
print('GEDI bands',
  ee.Image(ee.ImageCollection(GEDI).filterBounds(geom).first()).bandNames());
print('LULC bands', ee.Image(LULC).bandNames().slice(0, 5));
print('WATER size and first indices',
  ee.ImageCollection(WATER).size(),
  ee.ImageCollection(WATER).limit(3).aggregate_array('system:index'));
print('FIRE bands', ee.Image(FIRE).bandNames().slice(0, 5));
// Pixel values of the 2020 fire band inside the Pantanal. Values 0-12 mean the
// band stores the month of burning and FIRE_BITMASK stays false. Larger values
// (up to 4095) mean a 12-bit mask and FIRE_BITMASK must be set to true.
print('FIRE values in 2020', ee.Image(FIRE).select('burned_monthly_2020')
  .reduceRegion({reducer: ee.Reducer.frequencyHistogram(), geometry: geom,
                 scale: 300, maxPixels: 1e9, bestEffort: true}));

// ============================================================
// Helpers
// ============================================================

function availableBands(img) {
  return ee.List(GEDI_BANDS).filter(ee.Filter.inList('item', img.bandNames()));
}

function twoDigits(m) { return (m < 10 ? '0' : '') + m; }

// Surface water for one month; index pattern water_monthly_YYYY_MM
function waterOfMonth(year, month) {
  var id = 'water_monthly_' + year + '_' + twoDigits(month);
  var col = ee.ImageCollection(WATER).filter(ee.Filter.eq('system:index', id));
  var img = ee.Image(ee.Algorithms.If(col.size().gt(0),
    ee.Image(col.first()).select(0), ee.Image(0)));
  return img.gt(0).rename('water_month').unmask(0);
}

// Number of months with water in the year, 0 to 12. Separates permanently
// flooded pixels from seasonally flooded ones.
function waterFrequency(year) {
  var col = ee.ImageCollection(WATER)
    .filter(ee.Filter.stringContains('system:index', 'water_monthly_' + year + '_'));
  return ee.Image(ee.Algorithms.If(col.size().gt(0),
      col.map(function (i) { return i.select(0).gt(0); }).sum(),
      ee.Image(0)))
    .rename('water_freq').unmask(0);
}

function fireBand(year) {
  return ee.Image(FIRE).select('burned_monthly_' + year).unmask(0);
}

function fireInYear(year) {
  return fireBand(year).gt(0).rename('fire_year');
}

function fireInMonth(year, month) {
  var b = fireBand(year);
  var burned = FIRE_BITMASK
    ? b.bitwiseAnd(Math.pow(2, month - 1)).gt(0)
    : b.eq(month);
  return burned.rename('fire_month');
}

// Month of the most recent burning within the year (0 = did not burn)
function burnMonth(year) {
  return fireBand(year).rename('burn_month').toByte();
}

// Months between burning and the GEDI shot, within the same calendar year
// (12 = no fire before the shot). Separates biomass removal from regrowth.
// Intervals crossing years need the "time since last fire" product instead.
function monthsSinceFire(year, month) {
  if (FIRE_BITMASK) {
    var acc = ee.Image(12);
    for (var m = 1; m <= month; m++) {
      acc = acc.where(fireInMonth(year, m).gt(0), ee.Image(month - m));
    }
    return acc.rename('months_since_fire').toByte();
  }
  var b = fireBand(year);
  var valid = b.gt(0).and(b.lte(month));
  return ee.Image(12).where(valid, ee.Image(month).subtract(b))
    .rename('months_since_fire').toByte();
}

// GPW height for one year: pixel value plus 3x3 mean and standard deviation.
// The window absorbs GEDI geolocation error (15-20 m against a 30 m pixel);
// the standard deviation is the homogeneity filter used in the analysis.
function gpwOfYear(year) {
  var raw = ee.ImageCollection(GPW)
    .filterDate(year + '-01-01', (year + 1) + '-01-01')
    .first().select('height');
  // product nodata (-32768) must be masked BEFORE the 3x3 window, otherwise
  // it contaminates the neighbourhood mean and standard deviation
  raw = raw.updateMask(raw.gt(-3000));
  var gpw = raw.multiply(0.1).rename('GPW');   // catalogue scale factor
  var window = gpw.reduceNeighborhood({
    reducer: ee.Reducer.mean().combine(ee.Reducer.stdDev(), '', true),
    kernel: ee.Kernel.square(1, 'pixels')
  });                                          // GPW_mean, GPW_stdDev
  return gpw.addBands(window);
}

function lulcOfYear(year) {
  return ee.Image(LULC).select('classification_' + year).rename('mapbiomas');
}

// ============================================================
// Monthly extraction
// ============================================================
function pairsOfMonth(year, month, gpw, lulc, waterFreq, fireYear, region) {
  region = region || bbox;
  var start = ee.Date.fromYMD(year, month, 1);
  // filterBounds on the BOX is cheap; the fine cut comes from the raster mask
  var col = ee.ImageCollection(GEDI).filterDate(start, start.advance(1, 'month'))
    .filterBounds(region);

  return ee.FeatureCollection(ee.Algorithms.If(col.size().eq(0),
    ee.FeatureCollection([]),
    (function () {
      var proj = ee.Image(col.first()).select('rh98').projection();
      var gedi = col.mosaic().setDefaultProjection(proj);
      gedi = gedi.select(availableBands(gedi));

      // class band: 1 wherever a valid footprint exists inside the biome
      var cls = ee.Image.constant(1).toByte().rename('cls')
        .updateMask(gedi.select('rh98').mask())
        .updateMask(biomeMask);

      var stack = gedi
        .addBands(gpw)
        .addBands(lulc)
        .addBands(waterFreq)
        .addBands(fireYear)
        .addBands(waterOfMonth(year, month))
        .addBands(fireInMonth(year, month))
        .addBands(monthsSinceFire(year, month))
        .addBands(burnMonth(year))
        .addBands(cls);

      // stratifiedSample draws only from unmasked pixels of the class band.
      // Image.sample with numPixels would draw over the whole region and drop
      // masked hits afterwards, losing orders of magnitude of footprints.
      return stack.stratifiedSample({
        numPoints: SAMPLES_PER_MONTH,
        classBand: 'cls',
        region: region,
        projection: proj,
        seed: SEED,
        geometries: true,
        dropNulls: true,
        tileScale: 16
      }).map(function (f) {
        return f.set({ year: year, month: month });
      });
    })()
  ));
}

// ============================================================
// Export
// ============================================================
var COLUMNS = GEDI_BANDS.concat([
  'GPW', 'GPW_mean', 'GPW_stdDev',
  'mapbiomas', 'water_month', 'water_freq',
  'fire_month', 'fire_year', 'burn_month', 'months_since_fire',
  'year', 'month', '.geo'
]);

// Quarterly export: 4 tasks per year, 16 in total. Each costs about a quarter
// of a yearly task and fails on its own without taking the year down.
var QUARTERS = [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]];

YEARS.forEach(function (year) {
  var gpw = gpwOfYear(year);        // yearly layers computed once and reused
  var lulc = lulcOfYear(year);
  var waterFreq = waterFrequency(year);
  var fireYear = fireInYear(year);

  QUARTERS.forEach(function (months, i) {
    var quarter = ee.FeatureCollection([]);
    months.forEach(function (month) {
      quarter = quarter.merge(
        pairsOfMonth(year, month, gpw, lulc, waterFreq, fireYear, bbox));
    });

    Export.table.toDrive({
      collection: quarter,
      description: 'GPW_GEDI_pairs_' + year + '_Q' + (i + 1),
      folder: 'GPW_GEDI_pairs',
      fileFormat: 'CSV',
      selectors: COLUMNS
    });
  });
});

// ============================================================
// Console test — run before launching the exports
// ============================================================
// Uses TEST_BOX, not the biome, so it answers in seconds. Do NOT call .size()
// here: it forces the full computation and hits the interactive time limit.
// The definitive N is the number of rows in the exported CSV.
var test = pairsOfMonth(2020, 8, gpwOfYear(2020), lulcOfYear(2020),
                        waterFrequency(2020), fireInYear(2020), TEST_BOX);
print('test features', test.limit(3));

// ============================================================
// Fallback — one month per task
// ============================================================
// If a quarter times out, list the missing months here and export them alone.
var SINGLE_MONTHS = [];   // e.g. [[2020, 8], [2020, 10]]
SINGLE_MONTHS.forEach(function (pair) {
  var year = pair[0], month = pair[1];
  Export.table.toDrive({
    collection: pairsOfMonth(year, month, gpwOfYear(year), lulcOfYear(year),
                             waterFrequency(year), fireInYear(year), bbox),
    description: 'GPW_GEDI_pairs_' + year + '_' + twoDigits(month),
    folder: 'GPW_GEDI_pairs',
    fileFormat: 'CSV',
    selectors: COLUMNS
  });
});
