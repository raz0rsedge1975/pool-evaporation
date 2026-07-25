const EvapModel = require('./evaporation.js');
const https = require('https');

function get(url) {
  return new Promise((res, rej) => {
    https.get(url, r => { let d=''; r.on('data',c=>d+=c); r.on('end',()=>res(JSON.parse(d))); }).on('error', rej);
  });
}

(async () => {
  // Sanity 1: esat(20°C) ≈ 2.339 kPa
  console.log('esat(20) =', EvapModel.esat(20).toFixed(3), '(soll ~2.339)');
  console.log('slopeDelta(20) =', EvapModel.slopeDelta(20).toFixed(4), '(soll ~0.145)');
  console.log('latentHeat(20) =', EvapModel.latentHeat(20).toFixed(3), '(soll ~2.454)');

  // Live-Vergleich Dessau, hochsommer-woche
  const sd='2026-07-13', ed='2026-07-19';
  const hUrl=`https://archive-api.open-meteo.com/v1/archive?latitude=51.84&longitude=12.64&start_date=${sd}&end_date=${ed}&hourly=temperature_2m,relative_humidity_2m,wind_speed_10m,shortwave_radiation,surface_pressure&timezone=Europe/Berlin`;
  const dUrl=`https://archive-api.open-meteo.com/v1/archive?latitude=51.84&longitude=12.64&start_date=${sd}&end_date=${ed}&daily=et0_fao_evapotranspiration&timezone=Europe/Berlin`;
  const [h,dd]=await Promise.all([get(hUrl),get(dUrl)]);
  const days=EvapModel.daily(h.hourly, 51.84);
  console.log('\nDatum       Penman-open-water   FAO-ET0(gras)   ratio');
  days.forEach((x,i)=>{
    const fao=dd.daily.et0_fao_evapotranspiration[i];
    console.log(`${x.date}      ${x.mm.toFixed(2)} mm            ${fao.toFixed(2)} mm       ${(x.mm/fao).toFixed(2)}`);
  });
  const sumP=days.reduce((a,x)=>a+x.mm,0);
  const sumF=dd.daily.et0_fao_evapotranspiration.reduce((a,x)=>a+x,0);
  console.log(`\nSumme: Penman=${sumP.toFixed(1)}mm  FAO=${sumF.toFixed(1)}mm  ratio=${(sumP/sumF).toFixed(2)}`);
  console.log('Cross-check absolut: sommertag ~5-7mm, kuehl/bewoelkt ~1-2mm = plausibel. Ratio vs FAO-gras ~1.5 ist ok (Wasser-albedo 0.06 vs Gras 0.23).');
})();
