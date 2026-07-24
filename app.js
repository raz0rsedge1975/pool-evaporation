/* app.js — UI-Logik: Geocoding, Datenabruf, Rendering. */
(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const COVER_FACTOR = 0.10; // abgedeckt => 10% Restverdunstung

  // Defaults: letzte 7 Tage (Archive-API hat ~2-5 Tage Verzögerung → Ende = heute-3)
  function isoDate(d) { return d.toISOString().slice(0, 10); }
  const today = new Date();
  const end = new Date(today); end.setDate(end.getDate() - 3);
  const start = new Date(end); start.setDate(start.getDate() - 6);
  $('startDate').value = isoDate(start);
  $('endDate').value = isoDate(end);

  function setStatus(msg, cls) {
    const s = $('status');
    s.textContent = msg || '';
    s.className = cls || '';
  }

  // "lat,lon" direkt erkennen, sonst Open-Meteo Geocoding
  async function geocode(q) {
    const coordMatch = q.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      return { lat: parseFloat(coordMatch[1]), lon: parseFloat(coordMatch[2]), name: `${coordMatch[1]}, ${coordMatch[2]}` };
    }
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=de&format=json`;
    const r = await fetch(url);
    if (!r.ok) throw new Error('Geocoding fehlgeschlagen');
    const j = await r.json();
    if (!j.results || !j.results.length) throw new Error('Ort nicht gefunden');
    const g = j.results[0];
    return {
      lat: g.latitude, lon: g.longitude,
      name: [g.name, g.admin1, g.country_code].filter(Boolean).join(', ')
    };
  }

  async function fetchWeather(lat, lon, sd, ed) {
    const params = new URLSearchParams({
      latitude: lat, longitude: lon,
      start_date: sd, end_date: ed,
      hourly: 'temperature_2m,relative_humidity_2m,wind_speed_10m,shortwave_radiation,surface_pressure',
      timezone: 'auto'
    });
    const url = `https://archive-api.open-meteo.com/v1/archive?${params}`;
    const r = await fetch(url);
    const j = await r.json();
    if (j.error) throw new Error(j.reason || 'Wetter-API Fehler');
    if (!j.hourly || !j.hourly.time || !j.hourly.time.length) throw new Error('Keine Wetterdaten für Zeitraum');
    return j.hourly;
  }

  function render(loc, sd, ed, days, area, covered) {
    const factor = covered ? COVER_FACTOR : 1;
    const rows = days.map(d => ({ date: d.date, mm: d.mm * factor }));
    const totalMm = rows.reduce((a, r) => a + r.mm, 0);
    const n = rows.length || 1;
    const avgMm = totalMm / n;
    const maxMm = Math.max(...rows.map(r => r.mm), 0.001);

    $('resLoc').textContent = loc.name;
    $('resPeriod').textContent = `${sd} bis ${ed} · ${n} Tage · Fläche ${area.toFixed(1)} m²` + (covered ? ' · abgedeckt' : '');
    $('statMmDay').textContent = avgMm.toFixed(2);
    $('statLDay').textContent = (avgMm * area).toFixed(1);
    $('statMmTotal').textContent = totalMm.toFixed(1);
    $('statLTotal').textContent = (totalMm * area).toFixed(0);

    const tb = $('tbody');
    tb.innerHTML = '';
    rows.forEach(r => {
      const tr = document.createElement('tr');
      const w = Math.round((r.mm / maxMm) * 100);
      tr.innerHTML =
        `<td>${r.date}</td>` +
        `<td>${r.mm.toFixed(2)}</td>` +
        `<td>${(r.mm * area).toFixed(1)}</td>` +
        `<td class="barcell"><span class="bar" style="width:${w}%"></span></td>`;
      tb.appendChild(tr);
    });
    $('results').style.display = 'block';
  }

  async function run() {
    const btn = $('calcBtn');
    try {
      const L = parseFloat($('length').value);
      const W = parseFloat($('width').value);
      const q = $('location').value.trim();
      const sd = $('startDate').value;
      const ed = $('endDate').value;
      const covered = $('covered').checked;

      if (!(L > 0) || !(W > 0)) { setStatus('Bitte gültige Länge & Breite eingeben.', 'err'); return; }
      if (!q) { setStatus('Bitte Standort eingeben.', 'err'); return; }
      if (!sd || !ed || sd > ed) { setStatus('Ungültiger Zeitraum.', 'err'); return; }

      btn.disabled = true;
      setStatus('Standort wird gesucht …');
      const loc = await geocode(q);

      setStatus('Wetterdaten werden geladen …');
      const hourly = await fetchWeather(loc.lat, loc.lon, sd, ed);

      setStatus('Verdunstung wird berechnet …');
      const days = EvapModel.daily(hourly, loc.lat);
      const area = L * W;
      render(loc, sd, ed, days, area, covered);
      setStatus(`Fertig — ${days.length} Tage berechnet.`, 'ok');
    } catch (e) {
      setStatus('Fehler: ' + e.message, 'err');
    } finally {
      btn.disabled = false;
    }
  }

  $('calcBtn').addEventListener('click', run);
  $('location').addEventListener('keydown', e => { if (e.key === 'Enter') run(); });
})();
