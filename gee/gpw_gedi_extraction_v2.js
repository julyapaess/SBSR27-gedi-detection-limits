// =====================================================================
// GPW x GEDI: extração dos pares footprint-pixel (versão 2)
// Pantanal | 2019 a 2022 | um CSV por trimestre
// =====================================================================
//
// O QUE O SCRIPT FAZ
// Para cada footprint do GEDI (L2A, produto mensal rasterizado) dentro do
// Pantanal, grava em uma linha de CSV: as métricas do GEDI, a altura do GPW
// no mesmo ano, a classe do MapBiomas, a água e o fogo do mês e do ano, e a
// elevação de referência. Cada linha é um footprint.
//
// O QUE O SCRIPT NÃO FAZ
// Nenhum critério de qualidade é aplicado aqui. Os indicadores (quality_flag,
// sensitivity, algoritmo etc.) são exportados como colunas, e os filtros são
// aplicados depois, no Python. Assim, mudar um filtro nunca obriga a refazer
// a exportação, e o notebook consegue contar quantos footprints cada filtro
// remove.
//
// COMO RODAR (nesta ordem)
//   1. RUN_DIAGNOSTICS = true: confere bandas e codificações e ajusta as
//      constantes, se preciso.
//   2. RUN_TEST = true: extrai um mês em uma janela pequena e imprime
//      alguns footprints. Serve para conferir as colunas antes de gastar
//      horas de processamento.
//   3. RUN_EXPORT = true: cria as tarefas de exportação na aba Tasks.
//      Cada tarefa ainda precisa ser iniciada com "Run".
// As chaves ficam na seção 1. Usar chaves, em vez de comentar e descomentar
// blocos, evita criar as 16 tarefas por engano.
//
// SAÍDA
// Pasta GPW_GEDI_pairs_v2 no "Meu Drive" de quem roda o script (o GEE não
// exporta para drives compartilhados). Arquivos GPW_GEDI_pairs_AAAA_Tn.csv,
// com n = trimestre (o padrão que o notebook procura). Depois de todas as
// tarefas terminarem, a pasta é movida para SBSR 27/GPW_GEDI/V2.
// Os nomes das colunas ficam em inglês; o notebook v4 os traduz.
//
// PRINCÍPIOS DE GEE ADOTADOS (cada um é explicado onde aparece no código)
//   a. Recortar barato: filtrar pela caixa envolvente (bbox) e cortar o
//      limite fino com uma máscara raster, em vez de testar ponto a ponto
//      se cada footprint está dentro do polígono.
//   b. Amostrar só onde há dado: stratifiedSample sobre uma banda que só
//      existe onde há footprint, em vez de sortear pontos na região inteira
//      e descartar os que caem fora.
//   c. Tratar o "sem dado" antes de qualquer janela: mascarar o nodata do
//      GPW antes da média 3x3, para ele não contaminar os vizinhos.
//   d. Operações de vizinhança na grade certa: o GEE calcula na grade do
//      pedido (aqui, a do GEDI); a janela do GPW é fixada na grade do GPW.
//   e. Não perder linhas por causa de uma coluna: com dropNulls, um único
//      valor vazio descarta o footprint inteiro. Onde "sem dado" é
//      informação (GPW sobre água), grava-se um valor sentinela (-1).
//   f. Calcular uma vez, reaproveitar: camadas anuais são montadas uma vez
//      por ano, fora do laço dos meses.
//   g. Dividir a exportação: um arquivo por trimestre. Uma tarefa que falha
//      não derruba o ano inteiro, e há um plano B mês a mês.
//   h. Não forçar cálculos no console: nada de .size() ou .getInfo() sobre o
//      bioma inteiro; o teste usa uma janela pequena e .limit().
//   i. Não quebrar com versões diferentes dos produtos: as bandas do GEDI
//      são selecionadas só se existirem.
//
// MUDANÇAS EM RELAÇÃO À VERSÃO 1 (marcadas com [v2] no código)
//   1. GPW sem dado é gravado como -1, em vez de ficar mascarado. Na v1, o
//      dropNulls descartava todo footprint sobre o nodata do GPW, que o
//      produto atribui à água estável. A referência de piso sobre água
//      ficava restrita à água que o GPW NÃO considera estável (margens,
//      baías pequenas). O notebook já exige GPW > 0 na análise da
//      vegetação, então o -1 só serve para a referência de piso.
//   2. A janela 3x3 do GPW é calculada na grade do próprio GPW (cerca de
//      30 m, janela de cerca de 90 m). Na v1, ela era calculada na grade do
//      GEDI (25 m), ou seja, uma janela de cerca de 75 m sobre pixels do
//      GPW repetidos.
//   3. Nova coluna months_since_fire24: meses desde a última queimada,
//      olhando também o ano anterior. Na v1, só o mesmo ano era visto.
//   4. Novas colunas para o filtro de relevo (modelos de elevação de
//      referência do GEDI e o Copernicus GLO-30, independente) e para
//      entender a escolha do algoritmo do GEDI (pft_class, region_class).
//   5. Arquivos com _T no nome (como o notebook espera) e em pasta separada.
//   6. Não cria a tarefa de 2019 T1, que sairia vazia (o GEDI começa em
//      abril de 2019).
//   7. Chaves RUN_DIAGNOSTICS, RUN_TEST e RUN_EXPORT no lugar de blocos
//      comentados.
//
// Autoria: mjt e Claude, 25-set-2026 (v1); 18-out-2026 (v2).
// =====================================================================


// =====================================================================
// 1. CONSTANTES E CHAVES
// =====================================================================

// Chaves de execução (ver "COMO RODAR" no cabeçalho)
var RUN_DIAGNOSTICS = false;
var RUN_TEST = false;
var RUN_EXPORT = true;

var YEARS = [2019, 2020, 2021, 2022];

// Primeiro mês com dados do GEDI. Meses anteriores não geram tarefas. [v2]
var GEDI_FIRST_YEAR = 2019;
var GEDI_FIRST_MONTH = 4;

// Limite de footprints sorteados por mês. É alto para não cortar meses com
// poucos dados (stratifiedSample devolve só o que existe). No Pantanal, a
// maioria dos meses passa desse limite, então a exportação é uma AMOSTRA
// aleatória, não um censo. Consequência: a proporção amostrada varia de mês
// para mês, e a contagem de footprints por mês no CSV não representa o
// número de disparos do GEDI naquele mês.
var SAMPLES_PER_MONTH = 200000;

// Codificação do produto de fogo: false se cada banda anual guarda o mês da
// queimada (valores 0 a 12); true se guarda uma máscara de 12 bits. O
// diagnóstico (seção 3) mostra qual é o caso.
var FIRE_BITMASK = false;

// Semente do sorteio: com a mesma semente, a mesma amostra é repetida.
var SEED = 2026;

// Valor gravado onde o GPW não tem dado (água estável no produto). [v2]
// Negativo de propósito: nenhuma altura real é negativa, então não há como
// confundir com uma medida.
var GPW_NODATA = -1;

// Produtos usados
var GEDI  = 'LARSE/GEDI/GEDI02_A_002_MONTHLY';
var GPW   = 'projects/global-pasture-watch/assets/gsvh-30m/v1/short-veg-height_m';
var LULC  = 'projects/mapbiomas-public/assets/brazil/lulc/collection11/mapbiomas_brazil_collection11_coverage_v3';
var WATER = 'projects/mapbiomas-public/assets/brazil/water/collection5/mapbiomas_brazil_collection5_water_monthly_v4';
// Fogo mensal, Coleção 5 (Landsat, 1985 a 2025): uma única IMAGEM com uma
// banda por ano (burned_monthly_AAAA), cujo valor é o mês da queimada.
var FIRE  = 'projects/mapbiomas-public/assets/brazil/fire/collection5/mapbiomas_fire_collection5_monthly_burned_v1';
// Alternativa com Sentinel-2 (a partir de 2019), útil como verificação:
// 'projects/mapbiomas-public/assets/brazil/fire/monitor/mapbiomas_fire_monthly_burned_v1'
var DEM   = 'COPERNICUS/DEM/GLO30';   // [v2] modelo de elevação independente

// Bandas desejadas do GEDI. As que não existirem na versão do produto são
// descartadas por availableBands() (princípio i), e o script não quebra.
var GEDI_BANDS = [
  'rh50', 'rh75', 'rh85', 'rh95', 'rh98',
  'quality_flag', 'degrade_flag', 'sensitivity', 'solar_elevation',
  'beam', 'selected_algorithm', 'elev_lowestmode', 'num_detectedmodes',
  // [v2] Elevação de referência que acompanha o L2A. Comparada com
  // elev_lowestmode (elevação do solo detectado pelo GEDI), permite
  // descartar footprints em que o GEDI tomou outra coisa por solo.
  'digital_elevation_model', 'digital_elevation_model_srtm',
  // [v2] Tipo de vegetação e região usados pelo GEDI para escolher o
  // conjunto de parâmetros (algoritmo) de cada disparo.
  'pft_class', 'region_class',
  // [v2] Indicadores do próprio GEDI que custam pouco e ajudam nos filtros:
  // surface_flag: 1 quando a elevação detectada está dentro de 300 m do
  //   modelo de elevação de referência (0 sugere que o "solo" é outra coisa);
  // elevation_bias_flag: 1 quando o disparo pode ter viés de elevação;
  // landsat_water_persistence: porcentagem do tempo com água no pixel, pela
  //   série Landsat. Serve como segunda referência de água, independente do
  //   MapBiomas Água, para a referência de piso.
  'surface_flag', 'elevation_bias_flag', 'landsat_water_persistence'
];


// =====================================================================
// 2. GEOMETRIA
// =====================================================================

var pantanal = ee.FeatureCollection('projects/ee-arcplan/assets/bap_pantanal_planalto')
  .filter(ee.Filter.eq('name_pt_br', 'Pantanal'));

// Princípio a. O limite é simplificado (tolerância de 100 m, menor que um
// pixel efetivo) só para reduzir o número de vértices. Depois ele é
// RASTERIZADO uma única vez e usado como máscara. A amostragem pode então
// usar a caixa envolvente, que é barata: nenhum ponto é sorteado fora do
// bioma, e nenhum teste ponto-no-polígono é necessário.
var geom = pantanal.geometry().simplify(100);
var bbox = geom.bounds();
var biomeMask = ee.Image(0).byte()
  .paint(ee.FeatureCollection([ee.Feature(geom)]), 1)
  .selfMask();

Map.centerObject(pantanal, 6);

// Janela pequena para o teste no console (seção 7): responde em segundos.
var TEST_BOX = ee.Geometry.Rectangle([-57.2, -18.2, -56.7, -17.7]);


// =====================================================================
// 3. DIAGNÓSTICO (rodar uma vez antes de exportar)
// =====================================================================
// Confere se os produtos têm o formato que o script supõe. Se alguma saída
// for diferente do esperado, ajuste as constantes da seção 1.

if (RUN_DIAGNOSTICS) {
  // Lista de bandas do GEDI. [v2] Mostra quais das bandas novas existem.
  print('Bandas do GEDI',
    ee.Image(ee.ImageCollection(GEDI).filterBounds(geom).first()).bandNames());
  print('Bandas do MapBiomas (as 5 primeiras)', ee.Image(LULC).bandNames().slice(0, 5));
  // Esperado: system:index no padrão water_monthly_AAAA_MM.
  print('Água: número de imagens e primeiros nomes',
    ee.ImageCollection(WATER).size(),
    ee.ImageCollection(WATER).limit(3).aggregate_array('system:index'));
  print('Bandas do fogo (as 5 primeiras)', ee.Image(FIRE).bandNames().slice(0, 5));
  // Valores da banda de fogo de 2020 no Pantanal. Valores de 0 a 12: a banda
  // guarda o mês da queimada, e FIRE_BITMASK fica false. Valores maiores
  // (até 4095): máscara de 12 bits, e FIRE_BITMASK deve ser true.
  // A escala de 300 m e o bestEffort mantêm o cálculo leve: aqui só
  // interessa saber quais valores existem, não contá-los com precisão.
  print('Valores do fogo em 2020', ee.Image(FIRE).select('burned_monthly_2020')
    .reduceRegion({reducer: ee.Reducer.frequencyHistogram(), geometry: geom,
                   scale: 300, maxPixels: 1e9, bestEffort: true}));
  // [v2] A coluna months_since_fire24 precisa da banda do ano anterior ao
  // primeiro ano analisado. Esperado: true.
  print('Existe a banda de fogo do ano anterior ao primeiro ano?',
    ee.Image(FIRE).bandNames().contains('burned_monthly_' + (YEARS[0] - 1)));
}


// =====================================================================
// 4. FUNÇÕES AUXILIARES
// =====================================================================

// Seleciona apenas as bandas de GEDI_BANDS que existem na imagem (princípio i).
function availableBands(img) {
  return ee.List(GEDI_BANDS).filter(ee.Filter.inList('item', img.bandNames()));
}

function twoDigits(m) { return (m < 10 ? '0' : '') + m; }

// ---------- Água (MapBiomas Água, mensal) ----------

// Água no mês do disparo: 1 = água, 0 = não água.
// Se a imagem do mês não existir, devolve 0 em vez de falhar. O
// ee.Algorithms.If é usado só nesses casos, porque obriga o GEE a avaliar
// os dois lados e é mais lento que operações de imagem comuns.
function waterOfMonth(year, month) {
  var id = 'water_monthly_' + year + '_' + twoDigits(month);
  var col = ee.ImageCollection(WATER).filter(ee.Filter.eq('system:index', id));
  var img = ee.Image(ee.Algorithms.If(col.size().gt(0),
    ee.Image(col.first()).select(0), ee.Image(0)));
  return img.gt(0).rename('water_month').unmask(0);
}

// Número de meses com água no ano, de 0 a 12. Separa água permanente (12)
// de alagamento sazonal. O notebook usa 12 meses + água no mês do disparo
// como referência de piso.
function waterFrequency(year) {
  var col = ee.ImageCollection(WATER)
    .filter(ee.Filter.stringContains('system:index', 'water_monthly_' + year + '_'));
  return ee.Image(ee.Algorithms.If(col.size().gt(0),
      col.map(function (i) { return i.select(0).gt(0); }).sum(),
      ee.Image(0)))
    .rename('water_freq').unmask(0);
}

// ---------- Fogo (MapBiomas Fogo, mensal) ----------

// Banda de um ano. O unmask(0) transforma "sem queimada" (pixel mascarado)
// em 0, para o dropNulls não descartar footprints que nunca queimaram
// (princípio e).
function fireBand(year) {
  return ee.Image(FIRE).select('burned_monthly_' + year).unmask(0);
}

// Queimou em algum mês do ano do disparo (antes OU depois do disparo).
function fireInYear(year) {
  return fireBand(year).gt(0).rename('fire_year');
}

// Queimou no mês do disparo.
function fireInMonth(year, month) {
  var b = fireBand(year);
  var burned = FIRE_BITMASK
    ? b.bitwiseAnd(Math.pow(2, month - 1)).gt(0)
    : b.eq(month);
  return burned.rename('fire_month');
}

// Mês da queimada registrado no ano (0 = não queimou). Se o pixel queimou
// mais de uma vez no ano, o produto guarda um único mês.
function burnMonth(year) {
  return fireBand(year).rename('burn_month').toByte();
}

// Meses entre a queimada e o disparo, só dentro do mesmo ano (12 = não
// queimou antes do disparo naquele ano). Mantida para comparação com a v1.
// Limitação: uma queimada em outubro do ano anterior aparece como 12.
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

// [v2] Meses entre a queimada mais recente e o disparo, olhando o ano do
// disparo (até o mês do disparo) e o ano anterior inteiro.
//   0      = queimou no mês do disparo (antes ou depois dele: o produto de
//            fogo é mensal, então não dá para saber)
//   1 a 23 = queimou tantos meses antes do disparo
//   99     = não queimou nesse período
// Exemplo: disparo em fevereiro de 2021 e queimada em outubro de 2020 dá
// 2 + 12 - 10 = 4 meses.
// Primeiro grava o ano anterior; depois, onde houve queimada no ano do
// disparo (mais recente), sobrescreve. Feito para a codificação "mês da
// queimada" (FIRE_BITMASK = false); com máscara de bits, repete a coluna
// da v1.
function monthsSinceFire24(year, month) {
  if (FIRE_BITMASK) {
    return monthsSinceFire(year, month).rename('months_since_fire24');
  }
  var cur = fireBand(year);
  var prev = fireBand(year - 1);
  var out = ee.Image(99)
    .where(prev.gt(0), ee.Image(month + 12).subtract(prev));
  out = out.where(cur.gt(0).and(cur.lte(month)), ee.Image(month).subtract(cur));
  return out.rename('months_since_fire24').toByte();
}

// ---------- GPW (altura mediana da vegetação, anual) ----------

// Para um ano: altura no pixel (GPW), média (GPW_mean) e desvio padrão
// (GPW_stdDev) na janela 3x3. A janela absorve o erro de posição do GEDI
// (cerca de 15 a 20 m, contra um pixel de 30 m). O desvio padrão mede a
// heterogeneidade da vegetação em volta do footprint.
function gpwOfYear(year) {
  var raw = ee.ImageCollection(GPW)
    .filterDate(year + '-01-01', (year + 1) + '-01-01')
    .first().select('height');

  // [v2] Princípio d. Guarda a grade original do GPW. Operações de
  // vizinhança são calculadas na grade de quem pede o resultado; aqui quem
  // pede é a amostragem, na grade do GEDI (25 m). Sem fixar a grade, a
  // janela "3x3 pixels" seria de pixels do GEDI.
  var gpwProj = raw.projection();

  // Princípio c. O nodata do produto (-32768) é mascarado ANTES da janela.
  // Se ficasse como número, entraria na média e no desvio padrão dos
  // vizinhos e geraria alturas absurdas nas bordas da água.
  raw = raw.updateMask(raw.gt(-3000));
  var gpw = raw.multiply(0.1).rename('GPW');   // fator de escala do catálogo (decímetros para metros)

  var window = gpw.reduceNeighborhood({
    reducer: ee.Reducer.mean().combine(ee.Reducer.stdDev(), '', true),
    kernel: ee.Kernel.square(1, 'pixels')        // 3x3 pixels
  }).reproject(gpwProj);                         // [v2] 3x3 pixels do GPW, não do GEDI
  // O reproject é normalmente desaconselhado no GEE (força o cálculo em uma
  // grade fixa e pode ficar caro). Aqui ele é necessário, porque o
  // resultado de uma janela depende da grade, e a grade correta é a do GPW.

  // [v2] Princípio e. Depois da janela, o que continua sem dado (água
  // estável) recebe GPW_NODATA em vez de ficar mascarado. Assim o dropNulls
  // não descarta esses footprints, e o notebook pode usá-los como
  // referência de piso.
  return gpw.addBands(window).unmask(GPW_NODATA);
}

// ---------- MapBiomas (cobertura e uso, anual) ----------

function lulcOfYear(year) {
  return ee.Image(LULC).select('classification_' + year).rename('mapbiomas');
}

// ---------- Elevação independente (Copernicus GLO-30) ----------

// [v2] O GLO-30 é uma coleção de folhas. Filtrar pela caixa antes do mosaico
// evita carregar folhas do mundo inteiro (princípio a). O mosaico perde a
// grade original, então ela é recolocada com setDefaultProjection, tirada
// da primeira folha.
var demCol = ee.ImageCollection(DEM).filterBounds(bbox).select('DEM');
var demGlo30 = demCol.mosaic()
  .setDefaultProjection(ee.Image(demCol.first()).projection())
  .rename('dem_glo30');


// =====================================================================
// 5. EXTRAÇÃO DE UM MÊS
// =====================================================================
// Recebe as camadas anuais já prontas (princípio f) e devolve uma coleção
// com um ponto por footprint sorteado.

function pairsOfMonth(year, month, gpw, lulc, waterFreq, fireYear, region) {
  region = region || bbox;
  var start = ee.Date.fromYMD(year, month, 1);
  // Princípio a: filterBounds pela caixa, que é barato. O corte fino vem da
  // máscara raster do bioma.
  var col = ee.ImageCollection(GEDI).filterDate(start, start.advance(1, 'month'))
    .filterBounds(region);

  // Mês sem imagens do GEDI: devolve uma coleção vazia em vez de falhar.
  return ee.FeatureCollection(ee.Algorithms.If(col.size().eq(0),
    ee.FeatureCollection([]),
    (function () {
      // Mosaico do mês, mantendo a grade do GEDI (25 m). Sem o
      // setDefaultProjection, o mosaico ficaria sem grade definida.
      var proj = ee.Image(col.first()).select('rh98').projection();
      var gedi = col.mosaic().setDefaultProjection(proj);
      gedi = gedi.select(availableBands(gedi));

      // Banda de classe para o sorteio: vale 1 onde existe footprint válido
      // dentro do bioma e fica mascarada no resto.
      var cls = ee.Image.constant(1).toByte().rename('cls')
        .updateMask(gedi.select('rh98').mask())
        .updateMask(biomeMask);

      // Todas as variáveis empilhadas em uma única imagem: um único sorteio
      // lê todas as colunas no mesmo ponto.
      var stack = gedi
        .addBands(gpw)
        .addBands(lulc)
        .addBands(waterFreq)
        .addBands(fireYear)
        .addBands(waterOfMonth(year, month))
        .addBands(fireInMonth(year, month))
        .addBands(monthsSinceFire(year, month))
        .addBands(monthsSinceFire24(year, month))   // [v2]
        .addBands(burnMonth(year))
        .addBands(demGlo30)                          // [v2]
        .addBands(cls);

      // Princípio b. stratifiedSample sorteia apenas entre os pixels não
      // mascarados da banda de classe, ou seja, só onde há footprint.
      // Image.sample com numPixels sortearia na região inteira e descartaria
      // depois os pontos sem footprint, perdendo ordens de grandeza de dados.
      // projection: o sorteio é feito na grade do GEDI, um ponto por pixel
      // de footprint; as outras camadas são lidas nesse ponto.
      // dropNulls: descarta o footprint se QUALQUER coluna estiver vazia. Na
      // v2, GPW, água e fogo não ficam mais vazios (princípio e), então ele
      // só remove registros realmente incompletos.
      // tileScale: divide o processamento em blocos menores para não estourar
      // a memória; fica mais lento, mas não falha.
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


// =====================================================================
// 6. EXPORTAÇÃO
// =====================================================================

// Colunas do CSV, nesta ordem. Uma banda do GEDI que não exista no produto
// sai como coluna vazia, sem quebrar a exportação.
var COLUMNS = GEDI_BANDS.concat([
  'GPW', 'GPW_mean', 'GPW_stdDev',
  'mapbiomas', 'water_month', 'water_freq',
  'fire_month', 'fire_year', 'burn_month', 'months_since_fire',
  'months_since_fire24', 'dem_glo30',             // [v2]
  'year', 'month', '.geo'
]);

// Princípio g: uma tarefa por trimestre, 15 no total. Cada tarefa custa
// cerca de um quarto de uma anual, e uma falha atinge só três meses.
var QUARTERS = [[1, 2, 3], [4, 5, 6], [7, 8, 9], [10, 11, 12]];

// [v2] Meses anteriores ao início do GEDI são retirados, e trimestres que
// ficam vazios não geram tarefa.
function monthsWithGedi(year, months) {
  return months.filter(function (m) {
    return year > GEDI_FIRST_YEAR || (year === GEDI_FIRST_YEAR && m >= GEDI_FIRST_MONTH);
  });
}

if (RUN_EXPORT) {
  YEARS.forEach(function (year) {
    // Princípio f: camadas anuais montadas uma vez e reaproveitadas nos meses.
    var gpw = gpwOfYear(year);
    var lulc = lulcOfYear(year);
    var waterFreq = waterFrequency(year);
    var fireYear = fireInYear(year);

    QUARTERS.forEach(function (months, i) {
      var valid = monthsWithGedi(year, months);
      if (valid.length === 0) {
        return;                                   // [v2] 2019 T1: sem GEDI
      }
      var quarter = ee.FeatureCollection([]);
      valid.forEach(function (month) {
        quarter = quarter.merge(
          pairsOfMonth(year, month, gpw, lulc, waterFreq, fireYear, bbox));
      });

      Export.table.toDrive({
        collection: quarter,
        description: 'GPW_GEDI_pairs_' + year + '_T' + (i + 1),   // [v2] _T, como o notebook espera
        folder: 'GPW_GEDI_pairs_v2',                               // [v2] separado dos arquivos da v1
        fileFormat: 'CSV',
        selectors: COLUMNS
      });
    });
  });
}


// =====================================================================
// 7. TESTE NO CONSOLE E PLANO B
// =====================================================================

// ---------- Teste (rodar antes de exportar) ----------
// Princípio h. Usa a janela pequena (TEST_BOX), não o bioma, e por isso
// responde em segundos. NÃO use .size() aqui: ele força o cálculo completo
// e estoura o tempo limite do console. O número definitivo de footprints é
// o número de linhas do CSV exportado.
// O que conferir nos pontos impressos:
//   - todas as colunas da lista COLUMNS aparecem;
//   - GPW = -1 aparece em pontos sobre água (segundo print);
//   - months_since_fire24 tem valores entre 0 e 23 ou 99;
//   - dem_glo30 e digital_elevation_model têm valores próximos de
//     elev_lowestmode (diferença de poucos metros no Pantanal).
if (RUN_TEST) {
  var test = pairsOfMonth(2021, 2, gpwOfYear(2021), lulcOfYear(2021),
                          waterFrequency(2021), fireInYear(2021), TEST_BOX);
  print('Teste do fogo: footprints que queimaram nos 24 meses anteriores',
        test.filter(ee.Filter.lt('months_since_fire24', 99)).limit(3));
}

// ---------- Plano B: um mês por tarefa ----------
// Se um trimestre falhar por tempo, liste aqui os meses que faltaram e rode
// o script com RUN_EXPORT = false. Com a lista vazia, nada acontece.
// O arquivo sai com o mês no nome (GPW_GEDI_pairs_AAAA_MM); o notebook v4
// aceita esse padrão.
var SINGLE_MONTHS = [];   // exemplo: [[2020, 8], [2020, 10]]
SINGLE_MONTHS.forEach(function (pair) {
  var year = pair[0], month = pair[1];
  Export.table.toDrive({
    collection: pairsOfMonth(year, month, gpwOfYear(year), lulcOfYear(year),
                             waterFrequency(year), fireInYear(year), bbox),
    description: 'GPW_GEDI_pairs_' + year + '_' + twoDigits(month),
    folder: 'GPW_GrEDI_pairs_v2',
    fileFormat: 'CSV',
    selectors: COLUMNS
  });
});

// =====================================================================
// Fim do script
// =====================================================================
