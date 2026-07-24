/*
 * evaporation.js — Penman (1948) open-water evaporation.
 * Stündliche Berechnung, Aggregation über den Tag.
 *
 * Läuft im Browser (global EvapModel) UND unter Node (module.exports)
 * → damit gegen die Physik getestet werden kann.
 *
 * Einheiten:
 *   T   : °C   (Lufttemperatur 2m)
 *   RH  : %    (rel. Luftfeuchte 2m)
 *   u10 : km/h (Windgeschwindigkeit 10m)
 *   Rs  : W/m² (Globalstrahlung, shortwave)
 *   P   : hPa  (Luftdruck an der Oberfläche)
 * Rückgabe je Stunde: mm Verdunstung in dieser Stunde.
 */
(function (root) {
  'use strict';

  // Sättigungsdampfdruck [kPa] nach Tetens
  function esat(T) {
    return 0.6108 * Math.exp((17.27 * T) / (T + 237.3));
  }

  // Steigung der Sättigungsdampfdruckkurve Δ [kPa/°C]
  function slopeDelta(T) {
    const es = esat(T);
    return (4098 * es) / Math.pow(T + 237.3, 2);
  }

  // Latente Verdampfungswärme λ [MJ/kg]
  function latentHeat(T) {
    return 2.501 - 0.002361 * T;
  }

  // Psychrometerkonstante γ [kPa/°C]
  function gamma(P_kPa, lambda) {
    const cp = 1.013e-3;   // MJ/(kg·°C)
    const eps = 0.622;
    return (cp * P_kPa) / (eps * lambda);
  }

  // Wind 10m -> 2m (FAO-56 logarithmisches Profil)
  function wind10to2(u10_ms) {
    return u10_ms * (4.87 / Math.log(67.8 * 10 - 5.42));
  }

  /*
   * Verdunstung EINER Stunde in mm.
   * Ra_Wm2: extraterrestrische Strahlung dieser Stunde (fuer clear-sky Rs0),
   *         optional -> wenn fehlt, wird Rnl vereinfacht geschaetzt.
   */
  function hourlyEvap(T, RH, u10_kmh, Rs_Wm2, P_hPa, Ra_Wm2) {
    const P_kPa = (P_hPa && P_hPa > 0 ? P_hPa : 1013.25) / 10;
    const lambda = latentHeat(T);
    const delta = slopeDelta(T);
    const g = gamma(P_kPa, lambda);

    // Dampfdruckdefizit
    const es = esat(T);
    const ea = es * (Math.max(0, Math.min(100, RH)) / 100);
    const vpd = Math.max(0, es - ea); // kPa

    // Wind: km/h -> m/s -> 2m
    const u10_ms = (u10_kmh || 0) / 3.6;
    const u2 = Math.max(0, wind10to2(u10_ms));

    // --- Nettostrahlung Rn [MJ/m² pro Stunde] (FAO-56 stundenweise) ---
    // Solar in W/m² -> MJ/m²/h : *3600/1e6 = *0.0036
    const albedo = 0.06;                       // Wasser (statt 0.23 Gras)
    const Rs_MJ = (Rs_Wm2 > 0 ? Rs_Wm2 : 0) * 0.0036;
    const Rns = (1 - albedo) * Rs_MJ;          // kurzwellig netto

    // langwellige Netto-Ausstrahlung Rnl (FAO-56 Gl.39, stundenweise):
    // Rnl = sigma*(T+273.16)^4 * (0.34-0.14*sqrt(ea)) * (1.35*Rs/Rs0 - 0.35)
    const sigmaHour = 2.043e-10;               // MJ/(m2*h*K4)  (= 4.903e-9/24)
    const Tk4 = Math.pow(T + 273.16, 4);
    const emiss = Math.max(0, 0.34 - 0.14 * Math.sqrt(Math.max(0, ea)));
    // clear-sky ratio Rs/Rs0: aus extraterr. Strahlung wenn vorhanden
    let cloud;
    const Ra_MJ = (Ra_Wm2 > 0 ? Ra_Wm2 : 0) * 0.0036;
    const Rs0 = Ra_MJ > 0 ? 0.75 * Ra_MJ : 0;  // clear-sky solar
    if (Rs0 > 0.01 && Rs_MJ > 0) {
      cloud = Math.min(1, Math.max(0.25, Rs_MJ / Rs0));
    } else {
      cloud = 0.5;                             // nachts / kein Ra: mittlerer Wert
    }
    const Rnl = sigmaHour * Tk4 * emiss * (1.35 * cloud - 0.35);
    let Rn = Rns - Math.max(0, Rnl);

    // Energieterm (radiation) -> mm/h.  Rn/lambda [MJ/m2 / MJ/kg = mm]
    const radTerm = (delta / (delta + g)) * (Rn / lambda);

    // Aerodynamischer Term (Penman open water, McMahon et al. 2013, HESS)
    // Ea = f(u)*(es-ea) mit f(u)=2.626+1.381*u2  -> direkt in mm/day
    // (vpd in kPa). /24 fuer Stundenanteil. Dieser Koeffizient ist fuer
    // freie Wasserflaechen kalibriert; der aeltere 1948er-Wert (6.43*(1+0.536u))
    // ueberschaetzt Pools deutlich (ratio ~1.5x statt ~1.1-1.3x FAO-ET0).
    const Ea_day = (2.626 + 1.381 * u2) * vpd;    // mm/day
    const Ea_hour = Ea_day / 24;                   // mm/h
    // Gewichtung: aerodyn. Term direkt in mm (kein /lambda mehr noetig)
    const aeroTerm = (g / (delta + g)) * Ea_hour;

    let E = radTerm + aeroTerm;   // mm/h
    if (!isFinite(E)) E = 0;
    return Math.max(0, E);        // keine negative "verdunstung" (kondensation ignoriert)
  }

  // Extraterrestrische Strahlung Ra [W/m2] fuer Breitengrad/Tag/Stunde.
  // FAO-56 stundenweise (Gl.28,uebertragen). lat in Grad, doy day-of-year,
  // hourLocal 0..23 lokale Stunde (Mitte der Stunde = +0.5).
  function extraterrestrialWm2(lat, doy, hourLocal) {
    const Gsc = 1367;                                  // Solarkonstante W/m2
    const phi = lat * Math.PI / 180;
    const dr = 1 + 0.033 * Math.cos(2 * Math.PI * doy / 365);   // inverse rel. Distanz
    const decl = 0.409 * Math.sin(2 * Math.PI * doy / 365 - 1.39); // Deklination
    // Stundenwinkel (Sonnenmittag = 0). +0.5 = Stundenmitte.
    const omega = (Math.PI / 12) * ((hourLocal + 0.5) - 12);
    const cosZ = Math.sin(phi) * Math.sin(decl) + Math.cos(phi) * Math.cos(decl) * Math.cos(omega);
    if (cosZ <= 0) return 0;                            // Sonne unter Horizont
    return Gsc * dr * cosZ;
  }

  function dayOfYear(dateStr) {
    const d = new Date(dateStr + 'T00:00:00Z');
    const start = new Date(Date.UTC(d.getUTCFullYear(), 0, 0));
    return Math.floor((d - start) / 86400000);
  }

  /*
   * Aggregiert stündliche Arrays zu Tageswerten.
   * Input: hourly = {time:[], temperature_2m:[], relative_humidity_2m:[],
   *                  wind_speed_10m:[], shortwave_radiation:[], surface_pressure:[]}
   * lat: Breitengrad (fuer extraterr. Strahlung / Wolkenkorrektur)
   * Output: [{date, mm}]
   */
  function daily(hourly, lat) {
    const t = hourly.time || [];
    const days = {};
    const L = (typeof lat === 'number' && isFinite(lat)) ? lat : 51;
    for (let i = 0; i < t.length; i++) {
      const date = t[i].slice(0, 10);
      const hourLocal = parseInt(t[i].slice(11, 13), 10) || 0;
      const Ra = extraterrestrialWm2(L, dayOfYear(date), hourLocal);
      const e = hourlyEvap(
        num(hourly.temperature_2m, i),
        num(hourly.relative_humidity_2m, i),
        num(hourly.wind_speed_10m, i),
        num(hourly.shortwave_radiation, i),
        num(hourly.surface_pressure, i),
        Ra
      );
      days[date] = (days[date] || 0) + e;
    }
    return Object.keys(days).sort().map(d => ({ date: d, mm: days[d] }));
  }

  function num(arr, i) {
    const v = arr && arr[i];
    return (v === null || v === undefined || isNaN(v)) ? 0 : v;
  }

  const api = { esat, slopeDelta, latentHeat, gamma, wind10to2, hourlyEvap, daily, extraterrestrialWm2, dayOfYear };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.EvapModel = api;
})(typeof window !== 'undefined' ? window : globalThis);
