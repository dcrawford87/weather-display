'use strict';
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const stage = $('stage'), frame = $('frame');

/* ---------- saved settings ---------- */
const load = (k, d) => { try { return JSON.parse(localStorage.getItem('wx.' + k)) || d; } catch (e) { return d; } };
const save = (k, v) => { try { localStorage.setItem('wx.' + k, JSON.stringify(v)); } catch (e) {} };
const usLocale = /-US$/i.test(navigator.language || '');
let prefs = load('prefs', { units: usLocale ? 'us' : 'metric', clock: usLocale ? '12' : '24' });
prefs = Object.assign({ motion: '2', off: '5', turn: 'auto' }, prefs);  // wake on motion 0-3, minutes until the screen turns off (0 is never)
let place = load('place', null);
let cache = load('cache', null);          // {at, key, data}
let tall = false;                          // portrait
let wx = null, failed = false, busy = false, retry = 0;

/* ---------- data source: swap these two functions to use another provider ---------- */
const getJSON = url => new Promise((ok, no) => {
  const x = new XMLHttpRequest();
  x.open('GET', url); x.timeout = 20000;
  x.onload = () => { try { x.status === 200 ? ok(JSON.parse(x.responseText)) : no(Object.assign(new Error('HTTP'), { status: x.status })); } catch (e) { no(e); } };
  x.onerror = x.ontimeout = () => no(new Error('network'));
  x.send();
});
const live = {
  forecast: (p, units) => getJSON('https://api.open-meteo.com/v1/forecast?latitude=' + p.lat + '&longitude=' + p.lon +
    '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
    '&hourly=temperature_2m,precipitation_probability,weather_code,is_day' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,sunrise,sunset,precipitation_probability_max,uv_index_max' +
    '&timezone=auto&timeformat=unixtime&forecast_days=5' +
    (units === 'us' ? '&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch' : '')),
  search: q => getJSON('https://geocoding-api.open-meteo.com/v1/search?count=6&language=en&format=json&name=' + encodeURIComponent(q))
    .then(r => (r.results || []).map(p => ({ name: p.name, region: [p.admin1, p.country].filter(Boolean).join(', '), lat: p.latitude, lon: p.longitude })))
};
const source = window.WX_SAMPLE || live;

/* ---------- weather codes ---------- */
const CODES = { 0: ['Clear', 'clear'], 1: ['Mostly clear', 'clear'], 2: ['Partly cloudy', 'partly'], 3: ['Overcast', 'cloud'], 45: ['Fog', 'fog'], 48: ['Freezing fog', 'fog'],
  51: ['Light drizzle', 'rain'], 53: ['Drizzle', 'rain'], 55: ['Heavy drizzle', 'rain'], 56: ['Freezing drizzle', 'sleet'], 57: ['Freezing drizzle', 'sleet'],
  61: ['Light rain', 'rain'], 63: ['Rain', 'rain'], 65: ['Heavy rain', 'rain'], 66: ['Freezing rain', 'sleet'], 67: ['Freezing rain', 'sleet'],
  71: ['Light snow', 'snow'], 73: ['Snow', 'snow'], 75: ['Heavy snow', 'snow'], 77: ['Snow grains', 'snow'],
  80: ['Light showers', 'rain'], 81: ['Showers', 'rain'], 82: ['Heavy showers', 'rain'], 85: ['Snow showers', 'snow'], 86: ['Heavy snow showers', 'snow'],
  95: ['Thunderstorm', 'storm'], 96: ['Thunderstorm, hail', 'storm'], 97: ['Heavy thunderstorm', 'storm'], 99: ['Thunderstorm, hail', 'storm'] };
const words = (c, day) => day && c === 0 ? 'Sunny' : day && c === 1 ? 'Mostly sunny' : code(c)[0];
const code = c => CODES[c] || ['Unknown', 'cloud'];

/* ---------- icons, drawn in a 64 x 64 box ---------- */
const CLOUD = 'M18 46a11 11 0 0 1-1-21.900A15 15 0 0 1 46 22a12 12 0 0 1 1 24z';
const rays = [0, 45, 90, 135, 180, 225, 270, 315].map(a => `<path d="M32 5v7" transform="rotate(${a} 32 32)" stroke="#ffd34d" stroke-width="4.500" stroke-linecap="round"/>`).join('');
const sun = `<circle cx="32" cy="32" r="14" fill="#ffd34d"/>${rays}`;
const moon = '<path d="M41 45A19 19 0 0 1 30 10a22 22 0 1 0 24 30 19 19 0 0 1-13 5z" fill="#f3e9c6"/>';
const cl = (fill, dy) => `<path d="${CLOUD}" fill="${fill}" transform="translate(0 ${dy})"/>`;
const drop = (x, y) => `<path d="M${x} ${y}l-3.500 9" stroke="#7fcfff" stroke-width="4" stroke-linecap="round"/>`;
const flake = (x, y) => `<circle cx="${x}" cy="${y}" r="3" fill="#fff"/>`;
const ICON = {
  clear: d => d ? sun : moon,
  partly: d => `<g transform="translate(${d ? '18 -4' : '20 -2'}) scale(.720)">${d ? sun : moon}</g>` + cl('#f2f6f9', 7),
  cloud: () => `<g transform="translate(16 2) scale(.750)">${cl('#a9bac6', 0)}</g>` + cl('#f2f6f9', 7),
  fog: () => cl('#d6dfe5', -5) + '<path d="M12 49h34M20 57h34" stroke="#d6dfe5" stroke-width="4" stroke-linecap="round"/>',
  rain: () => cl('#d6dfe5', -5) + drop(22, 47) + drop(34, 47) + drop(46, 47),
  sleet: () => cl('#d6dfe5', -5) + drop(22, 47) + flake(33, 52) + drop(46, 47),
  snow: () => cl('#e6edf2', -5) + flake(20, 48) + flake(32, 56) + flake(44, 48),
  storm: () => cl('#b5bfd0', -5) + '<path d="M35 36l-10 14h8l-3 12 13-17h-8l4-9z" fill="#ffd34d"/>'
};
/* Raindrop or snowflake beside a chance of precipitation. Dry-looking hours go by temperature. */
const snowy = (c, temp) => { const k = code(c)[1]; return k === 'snow' || k === 'sleet' || (k !== 'rain' && k !== 'storm' && temp <= (prefs.units === 'us' ? 32 : 0)); };
const DROP = '<path d="M8 1C8 1 2.500 7.500 2.500 11a5.500 5.500 0 0 0 11 0C13.500 7.500 8 1 8 1z" fill="#9fdcff"/>';
const FLAKE = '<g stroke="#fff" stroke-width="1.800" stroke-linecap="round" fill="none">' + [0, 60, 120].map(a => `<path d="M8 1v14M5.700 2.600L8 4.900l2.300-2.300M5.700 13.400L8 11.100l2.300 2.300" transform="rotate(${a} 8 8)"/>`).join('') + '</g>';
const icon = (c, day) => ICON[code(c)[1]](day);

/* ---------- the bears. Each stands at 0,0, faces us or walks left, and is about 120 tall ---------- */
const oval = (x, y, rx, ry, fill, more) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${more || ''}/>`;
const both = f => f(-1) + f(1);
const stroke = (d, color, width) => `<path d="${d}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const INK = '#2b1d18';
// coats: fur, shaded fur, muzzle and belly
const BROWN = ['#8f5a36', '#754627', '#dcb184'], HONEY = ['#b97a45', '#9a6133', '#efcf9f'], BLACK = ['#3b3438', '#2a2428', '#b08d72'], POLAR = ['#fffdf7', '#d3dfe8', '#e9eef0'], DUSKY = ['#6b4636', '#563629', '#b08a6c'];
const bearHead = (c, eyes) => both(i => oval(i * 25, -107, 12, 12, c[0]) + oval(i * 25, -106, 6, 6, c[2])) + oval(0, -84, 36, 31, c[0]) + oval(0, -73, 17, 13, c[2]) +
  oval(0, -80, 7, 4.5, INK) + stroke('M0 -76v5M-7 -69q3.500 4 7 0q3.500 4 7 0', INK, 2.2) + (eyes || both(i => oval(i * 14, -90, 3.6, 4.2, INK) + oval(i * 14 + 1.2, -91.5, 1.2, 1.2, '#fff')));
const bearBody = c => oval(0, -32, 40, 33, c[0]) + oval(0, -28, 24, 23, c[2]) + both(i => oval(i * 28, -8, 17, 10, c[1]) + oval(i * 30, -8, 8, 5.500, c[2]));
const bearArm = (c, i, turn) => oval(i * 34, -40, 10, 21, c[1], `transform="rotate(${turn} ${i * 32} -56)"`);
const walking = c => [-22, 46].map(x => `<rect x="${x - 9}" y="-36" width="18" height="36" rx="8" fill="${c[1]}"/>`).join('') + oval(58, -60, 8, 8, c[1]) + oval(4, -54, 57, 29, c[0]) + oval(-26, -62, 29, 25, c[0]) +
  [-42, 28].map(x => `<rect x="${x - 10}" y="-42" width="20" height="42" rx="9" fill="${c[0]}"/>`).join('') + oval(-50, -84, 8, 9, c[1]) + oval(-64, -64, 24, 21, c[0]) + oval(-81, -57, 14, 10, c[2]) + oval(-92, -61, 5, 4, INK) + oval(-70, -70, 3.2, 3.8, INK);
const BEARS = {
  // sunglasses
  clear: () => bearBody(HONEY) + both(i => bearArm(HONEY, i, i * -14)) + bearHead(HONEY, stroke('M-31 -93H31', '#1c2733', 4) + both(i => `<rect x="${i < 0 ? -28 : 4}" y="-97" width="24" height="16" rx="7" fill="#1c2733"/>`) + stroke('M-22 -92l6 0M10 -92l6 0', '#7fa3bd', 2.5)),
  // out for a walk
  partly: () => walking(BROWN),
  // a panda with its bamboo
  cloud: () => { const c = ['#f7f5ef', '#2f2b30', '#f7f5ef']; return oval(0, -32, 40, 33, c[0]) + both(i => oval(i * 28, -8, 17, 10, c[1]) + oval(i * 25, -107, 12, 12, c[1])) + oval(0, -84, 36, 31, c[0]) +
    both(i => oval(i * 15, -88, 9, 11, c[1], `transform="rotate(${i * 28} ${i * 15} -88)"`) + oval(i * 14, -89, 3, 3.5, '#fff')) + oval(0, -77, 6, 4, INK) + stroke('M-6 -69q3 4 6 0q3 4 6 0', INK, 2.2) +
    stroke('M34 -4L10 -74', '#7fb24e', 7) + stroke('M28 -22l5 -2M21 -42l5 -2', '#5c8d35', 3) + '<path d="M22 -40q20-18 30-8q-12 12-30 8zM15 -58q-2-20 12-24q4 14-12 24z" fill="#8fc45a"/>' + bearArm(c, -1, -34) + bearArm(c, 1, 30); },
  // up to its shoulders in the mist, waving
  fog: () => bearArm(BROWN, 1, 205) + bearBody(BROWN) + bearArm(BROWN, -1, 14) + bearHead(BROWN),
  // under an umbrella
  rain: () => bearBody(BROWN) + stroke('M42 -34L4 -178', '#e9edf0', 4) + bearArm(BROWN, -1, 14) + bearHead(BROWN) + '<path d="M-62 -122Q-52 -176 4 -178T70 -122q-11-10-22 0q-11-10-22 0q-11-10-22 0q-11-10-22 0q-11-10-22 0q-11-10-22 0z" fill="#e2574c"/><path d="M-18 -122Q-16 -164 4 -178Q24 -164 26 -122q-11-10-22 0q-11-10-22 0z" fill="#f27c6d"/>' + stroke('M4 -178v-7', '#e9edf0', 4) + bearArm(BROWN, 1, -28),
  // a polar bear in a scarf
  snow: () => bearBody(POLAR) + both(i => bearArm(POLAR, i, i * -14)) + bearHead(POLAR) + '<path d="M14 -56l20 32l-15 6l-14-34z" fill="#b93a3a"/><path d="M-31 -64Q0 -44 31 -64l3 11Q0 -32 -34 -53z" fill="#d94b4b"/>',
  // keeping out of it in a cave
  storm: () => '<path d="M-104 6Q-98 -78 -46 -112Q0 -136 48 -108Q98 -76 106 6z" fill="#59607c"/><path d="M-46 -112Q0 -136 48 -108Q70 -94 84 -70Q30 -104 -20 -92Q-60 -84 -84 -52Q-72 -92 -46 -112z" fill="#6c7492"/><path d="M-66 6Q-68 -88 0 -90T66 6z" fill="#14182a"/>' +
    `<g transform="translate(0 6) scale(.78)">${bearBody(BROWN)}${bearHead(BROWN, both(i => oval(i * 14, -90, 6.5, 7.5, '#fff') + oval(i * 14 - 1, -89, 3, 3.6, INK)))}${both(i => bearArm(BROWN, i, i * 42))}</g>`,
  // a mother and cub heading home
  dusk: () => { const c = ['#3d2a4a', '#33223f', '#4a3558']; return walking(c) + `<g transform="translate(112 0) scale(.55)">${walking(c)}</g>`; },
  // fast asleep
  night: () => oval(62, -22, 9, 9, DUSKY[1]) + oval(8, -30, 60, 31, DUSKY[0]) + oval(40, -9, 24, 10, DUSKY[1]) + both(i => oval(-46 + i * 19, -47, 9, 9, DUSKY[1])) + oval(-46, -25, 31, 25, DUSKY[0]) + oval(-52, -15, 14, 10, DUSKY[2]) + oval(-53, -20, 6, 4, INK) +
    stroke('M-70 -28q5 5 10 0M-42 -28q5 5 10 0', INK, 2.6) + oval(-14, -7, 20, 8, DUSKY[1]) + '<g fill="none" stroke="#dfe7f5" stroke-linecap="round" stroke-linejoin="round"><path d="M-14 -74h11l-11 13h11" stroke-width="3.500"/><path d="M6 -98h15l-15 18h15" stroke-width="4" opacity=".8"/><path d="M32 -128h19l-19 23h19" stroke-width="4.500" opacity=".6"/></g>'
};
BEARS.sleet = BEARS.rain;
function bear(sky, kind, day) {
  const who = sky === 'dusk' ? 'dusk' : !day && (kind === 'clear' || kind === 'partly' || kind === 'cloud') ? 'night' : kind;
  // clear of the words in both layouts, and of the lightning
  const [x, y, size] = tall ? [who === 'dusk' || who === 'storm' ? 420 : 660, 606, who === 'dusk' ? .95 : who === 'storm' ? .8 : who === 'rain' || who === 'sleet' ? .85 : 1] : [who === 'storm' ? 700 : who === 'dusk' ? 858 : 850, 386, who === 'rain' || who === 'sleet' ? 1.05 : 1.2];
  return `<g transform="translate(${x} ${y}) scale(${size})">${BEARS[who]()}</g>`;
}

/* ---------- the landscape behind the numbers ---------- */
function scene(sky, kind, day) {
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const many = (n, f) => Array.from({ length: n }, f).join('');
  const puff = (x, y, s, o) => `<path d="${CLOUD}" transform="translate(${x} ${y}) scale(${s})" fill="var(--cloud)" opacity="${o}"/>`;
  let s = '<defs><linearGradient id="sk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--s1)"/><stop offset="1" style="stop-color:var(--s2)"/></linearGradient></defs>';
  const w = tall ? 800 : 1280, down = tall ? 220 : 0;         // portrait has a taller sky, with the sun lower down
  $('scene').setAttribute('viewBox', tall ? '0 0 800 1280' : '0 0 1280 800');
  s += `<rect width="${w}" height="${420 + down}" fill="url(#sk)"/>`;
  if (!day && (kind === 'clear' || kind === 'partly')) s += many(60, () => `<circle cx="${rnd() * w | 0}" cy="${rnd() * (300 + down) | 0}" r="${(rnd() * 1.4 + .6).toFixed(1)}" fill="#fff" opacity="${(rnd() * .6 + .3).toFixed(2)}"/>`);
  s += `<g transform="${tall ? 'translate(-80 235)' : ''}">`;
  if (kind === 'clear' || kind === 'partly') s += sky === 'dusk' ? `<circle cx="770" cy="${tall ? 265 : 318}" r="58" fill="#ffe0a3"/>`
    : day ? '<circle cx="770" cy="118" r="50" fill="#ffe27a"/>' : '<path transform="translate(715 52) scale(1.800)" d="M41 45A19 19 0 0 1 30 10a22 22 0 1 0 24 30 19 19 0 0 1-13 5z" fill="#f3e9c6"/>';
  if (kind === 'partly') s += puff(690, 92, 3, .75) + (tall ? '' : puff(480, 10, 2, .4));
  s += `</g><g transform="${tall ? 'translate(-250 60)' : ''}">`;
  if (kind !== 'partly' && kind !== 'clear') s += puff(430, -60, 5, .26) + puff(690, -50, 6, .3) + puff(980, 20, 5, .2) + puff(-60, -30, 5, .16);
  s += `</g><g transform="translate(0 ${down})">`;
  s += '<path d="M0 356C120 330 220 336 330 340S500 292 640 296s260 60 640 58v66H0z" fill="var(--h1)"/>';
  s += '<path d="M0 366c170-24 330-10 520 8s420 10 760-8v60H0z" fill="var(--h2)"/></g>';
  s += bear(sky, kind, day);
  if (kind === 'fog') s += `<path transform="translate(0 ${down})" d="M0 334q160-14 320 0t320 0 320 0 320 0v24H0zM0 368h1280v24H0z" fill="var(--cloud)" opacity=".5"/>`;
  if (kind === 'rain' || kind === 'storm' || kind === 'sleet') s += `<path d="${many(90, () => `M${rnd() * w | 0} ${rnd() * (350 + down) | 0}l-7 24`)}" stroke="#d7ecf8" stroke-width="2" opacity=".32" stroke-linecap="round"/>`;
  if (kind === 'snow' || kind === 'sleet') s += many(80, () => `<circle cx="${rnd() * w | 0}" cy="${rnd() * (380 + down) | 0}" r="${(rnd() * 3 + 1.5).toFixed(1)}" fill="#fff" opacity=".6"/>`);
  if (kind === 'storm') s += `<path transform="${tall ? 'translate(-215 245)' : ''}" d="M880 130l-46 92h36l-24 84 76-112h-40l34-64z" fill="#ffe27a"/>`;
  stage.dataset.sky = sky;
  $('scene').innerHTML = s;
}
function skyFor(kind, day, now) {
  if (kind === 'storm') return 'storm';
  if (kind === 'clear' || kind === 'partly') {
    const near = wx.daily.sunrise.concat(wx.daily.sunset).some(t => t && Math.abs(t - now) < 2100);
    return near ? 'dusk' : day ? 'clear' : 'night';
  }
  if (!day) return 'cloudnight';
  return kind === 'snow' ? 'snow' : kind === 'rain' || kind === 'sleet' ? 'rain' : 'cloud';
}

/* ---------- times, always in the chosen location's own time zone ---------- */
const nowSec = () => window.WX_NOW ? window.WX_NOW() : Date.now() / 1000;
const at = t => new Date((t + (wx ? wx.utc_offset_seconds : -new Date().getTimezoneOffset() * 60)) * 1000);
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayNo = t => Math.floor(at(t) / 864e5);
function clock(t) {
  const d = at(t), h = d.getUTCHours(), m = ('0' + d.getUTCMinutes()).slice(-2);
  return prefs.clock === '24' ? [('0' + h).slice(-2) + ':' + m, ''] : [(h % 12 || 12) + ':' + m, h < 12 ? 'AM' : 'PM'];
}
const time = t => clock(t).join(' ').trim();
const hour = t => { const h = at(t).getUTCHours(); return prefs.clock === '24' ? ('0' + h).slice(-2) + ':00' : (h % 12 || 12) + (h < 12 ? ' AM' : ' PM'); };
const deg = v => v == null ? '–' : (Math.round(v) || 0) + '°';
const pct = v => v == null ? '–' : Math.round(v) + '%';

/* ---------- drawing ---------- */
let shown = '';
function tick() {
  const t = nowSec(), c = clock(t), d = at(t);
  const s = c[0] + c[1] + dayNo(t);
  if (s !== shown) {
    const newHour = shown && c[0].slice(-2) === '00';
    shown = s;
    $('clock').innerHTML = c[0] + (c[1] ? `<small>${c[1]}</small>` : '');
    $('date').textContent = `${DAY[d.getUTCDay()]}, ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`;
    if (wx) newHour ? render() : sky();
  }
}
function sky() {
  const c = wx.current, k = code(c.weather_code)[1], s = skyFor(k, c.is_day, nowSec()), key = s + k + c.is_day + tall;
  if (sky.key !== key) { sky.key = key; scene(s, k, c.is_day); }
}
const W = 86, X0 = 82, DAYS = 3;               // how many days to show after today
function render() {
  const has = !!wx;
  $('now').hidden = $('ground').hidden = !has;
  $('placeName').textContent = place ? place.name + (place.region ? ', ' + place.region.split(', ')[0] : '') : 'Set location';
  $('message').hidden = has || !place;
  if (!has) {
    $('message').textContent = !failed ? 'Getting the forecast…'
      : busy ? 'The weather service is turning requests away right now. Trying again in 15 minutes.' : new Date().getFullYear() < 2025
      ? 'Can’t get the forecast because this display’s clock is wrong. Check its Wi-Fi and its date and time settings.'
      : 'Can’t reach the weather service. Check the Wi-Fi connection. Trying again every minute.';
    if (!sky.key) { sky.key = 'none'; scene('cloud', 'cloud', 1); }
    return;
  }
  const c = wx.current, d = wx.daily, h = wx.hourly, now = nowSec();
  sky();
  let today = d.time.findIndex(t => dayNo(t) === dayNo(now)); if (today < 0) today = 0;
  const speed = prefs.units === 'us' ? ' mph' : ' km/h';
  const compass = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(c.wind_direction_10m / 45) % 8];
  $('temp').innerHTML = (Math.round(c.temperature_2m) || 0) + '<sup>°</sup>';
  $('cond').textContent = words(c.weather_code, c.is_day);
  $('feels').textContent = 'Feels like ' + deg(c.apparent_temperature);
  $('hilo').textContent = `High ${deg(d.temperature_2m_max[today])}, low ${deg(d.temperature_2m_min[today])}`;
  $('facts').innerHTML = [
    ['Wind', compass + ' ' + Math.round(c.wind_speed_10m) + speed],
    ['Gusts', Math.round(c.wind_gusts_10m) + speed],
    ['Humidity', pct(c.relative_humidity_2m)],
    ['UV index', d.uv_index_max[today] == null ? '–' : Math.round(d.uv_index_max[today])],
    ['Sunrise', d.sunrise[today] ? time(d.sunrise[today]) : '–'],
    ['Sunset', d.sunset[today] ? time(d.sunset[today]) : '–']
  ].map(r => `<dt>${r[0]}</dt><dd>${esc(r[1])}</dd>`).join('');

  let from = h.time.findIndex(t => t + 3600 > now); if (from < 0) from = h.time.length - 1;
  const hrs = h.time.map((t, i) => ({ t, v: h.temperature_2m[i], p: h.precipitation_probability[i], c: h.weather_code[i], d: h.is_day[i] })).slice(from).filter(o => o.v != null && dayNo(o.t) <= dayNo(now) + DAYS);
  const vs = hrs.map(o => o.v), lo = Math.min(...vs), span = Math.max(Math.max(...vs) - lo, 8);
  const x = i => X0 + i * W, y = v => 170 - (v - lo) / span * 56;
  const line = hrs.map((o, i) => i ? `C${x(i) - W / 2} ${y(hrs[i - 1].v).toFixed(1)} ${x(i) - W / 2} ${y(o.v).toFixed(1)} ${x(i)} ${y(o.v).toFixed(1)}` : `M${x(0)} ${y(o.v).toFixed(1)}`).join('');
  const w = X0 * 2 + (hrs.length - 1) * W, big = tall ? 1.2 : 1, step = W * big; // portrait has room for a larger strip
  $('hours').innerHTML = `<svg width="${w * big}" height="${214 * big}" viewBox="0 0 ${w} 214"><path d="${line}" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="3"/>` + hrs.map((o, i) => {
    const first = i && at(o.t).getUTCHours() === 0;
    return `<text class="${first ? 'd' : ''}" x="${x(i)}" y="30">${i ? first ? DAY[at(o.t).getUTCDay()].slice(0, 3) : hour(o.t) : 'Now'}</text>` +
      `<svg x="${x(i) - 23}" y="38" width="46" height="46" viewBox="0 0 64 64">${icon(o.c, o.d)}</svg>` +
      `<circle cx="${x(i)}" cy="${y(o.v).toFixed(1)}" r="5" fill="#fff"/><text class="t" x="${x(i) + 4}" y="${(y(o.v) - 10).toFixed(1)}">${deg(o.v)}</text>` +
      (o.p >= 10 ? `<svg x="${x(i) - (o.p >= 100 ? 38 : 33)}" y="186" width="19" height="19" viewBox="0 0 16 16">${snowy(o.c, o.v) ? FLAKE : DROP}</svg><text class="p" x="${x(i) + 11}" y="203">${pct(o.p)}</text>` : '');
  }).join('') + '</svg>';

  $('days').innerHTML = d.time.slice(today + 1, today + 1 + DAYS).map((t, i) => { const j = i + today + 1, c = d.weather_code[j], p = d.precipitation_probability_max[j];
    return `<button data-t="${t}"><div class="c"><svg viewBox="0 0 64 64">${icon(c, 1)}</svg>` +
      `<div class="n"><b>${DAY[at(t).getUTCDay()]}</b>${words(c, 1)}<i>${p >= 10 ? pct(p) + ' ' + (snowy(c, d.temperature_2m_max[j]) ? 'snow' : 'rain') : ''}</i></div>` +
      `<div class="r">${deg(d.temperature_2m_max[j])}<span>${deg(d.temperature_2m_min[j])}</span></div></div></button>`; }).join('');
  $('hours').onscroll = () => {
    const o = hrs[Math.min(hrs.length - 1, Math.max(0, Math.round($('hours').scrollLeft / step)))];
    for (const b of $('days').children) b.className = dayNo(+b.dataset.t) === dayNo(o.t) ? 'on' : '';
  };
  $('days').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const i = b.className === 'on' ? 0 : hrs.findIndex(o => dayNo(o.t) === dayNo(+b.dataset.t)); // tapping it again goes back to now
    $('hours').scrollTo({ left: Math.max(0, i) * step, behavior: 'smooth' });
  };
  $('hours').onscroll();
  status();
}
function status() {
  if (!cache) return;
  const old = (nowSec() * 1000 - cache.at) / 60000;
  $('status').textContent = (failed ? 'Can’t reach the weather service. Last updated ' : 'Updated ') + time(cache.at / 1000) +
    (old > 1440 ? ', ' + Math.floor(old / 1440) + ' days ago' : '');
  $('status').className = failed ? 'bad' : '';
}

/* ---------- fetching: every 15 minutes, or every minute while the connection is down ---------- */
const keyOf = () => place && [place.lat, place.lon, prefs.units].join();
function refresh() {
  clearTimeout(retry);
  if (!place) return;
  const key = keyOf();
  source.forecast(place, prefs.units).then(data => {
    if (key !== keyOf()) return;
    if (!data.current || !data.hourly || !data.daily) throw new Error('bad data');
    wx = data; failed = false; cache = { at: nowSec() * 1000, key, data }; save('cache', cache);
  }).catch(e => { if (key === keyOf()) { failed = true; busy = e.status >= 400; } }).then(() => {
    if (key !== keyOf()) return;
    clearTimeout(retry); retry = setTimeout(refresh, failed && !busy ? 60000 : 900000);
    const keep = $('hours').scrollLeft; render(); $('hours').scrollLeft = keep; shown = ''; tick(); healthy();
  });
}
function start() {
  wx = cache && cache.key === keyOf() ? cache.data : null; failed = false; shown = '';
  render(); tick(); refresh();
}

/* ---------- location and settings panel ---------- */
let hits = [], timer = 0, asked = 0;
const say = t => { $('results').innerHTML = ''; const p = document.createElement('p'); p.textContent = t; $('results').append(p); };
function openPanel() {
  $('panel').hidden = false; $('q').value = ''; hits = [];
  $('close').hidden = !place;
  say(place ? 'Current location: ' + [place.name, place.region].filter(Boolean).join(', ') : 'Type your city or ZIP code to get started.');
  marks(); explain();
}
function closePanel() { if (!place || $('panel').hidden) return false; $('q').blur(); $('panel').hidden = true; asked++; return true; }
function marks() { document.querySelectorAll('.seg').forEach(s => [...s.children].forEach(b => b.className = b.dataset.v === prefs[s.dataset.pref] ? 'on' : '')); }
function find() {
  const q = $('q').value.trim(), n = ++asked;
  if (q.length < 2) return;
  source.search(q).then(r => {
    if (n !== asked) return;
    hits = r;
    if (!r.length) return say(window.WX_SAMPLE ? 'This preview only knows a few cities. Try Boston, Denver, Miami, Seattle or London.' : 'No match. Try just the city name, without the state or province.');
    $('results').innerHTML = r.map((p, i) => `<button data-i="${i}"><b>${esc(p.name)}</b>${esc(p.region)}</button>`).join('');
  }).catch(() => { if (n === asked) say('Can’t reach the search service. Check the Wi-Fi connection.'); });
}
$('place').onclick = openPanel;
$('close').onclick = closePanel;
$('q').oninput = () => { clearTimeout(timer); asked++; timer = setTimeout(find, 350); };
$('q').onkeydown = e => { if (e.key === 'Enter') { clearTimeout(timer); find(); } };
$('results').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  place = hits[b.dataset.i]; save('place', place); closePanel(); $('hours').scrollLeft = 0; start();
};
document.querySelectorAll('.seg').forEach(s => s.onclick = e => {
  const b = e.target.closest('button'); if (!b || prefs[s.dataset.pref] === b.dataset.v) return;
  prefs[s.dataset.pref] = b.dataset.v; save('prefs', prefs); marks();
  if (s.dataset.pref === 'turn') return sendTurn();
  if (s.dataset.pref === 'motion' || s.dataset.pref === 'off') sendPower(); else start();
});
window.wxBack = closePanel;               // Android's Back button

/* ---------- talking to the Android shell, which downloads new versions of this page ---------- */
const shell = window.WxShell;
function healthy() { if (shell) shell.ok(); }              // without this within a minute, the shell goes back to the previous version
const sendPower = () => shell && shell.power && shell.power(+prefs.motion, +prefs.off);
/* Says what is keeping the screen on, while the settings are open. */
function explain() {
  if ($('panel').hidden || !shell || !shell.status) return;
  const s = JSON.parse(shell.status()), ago = s.motionAgo;
  const ask = s.screenOff === false && prefs.off !== '0';
  $('power').firstChild.textContent = ask ? 'Other apps can keep the screen on. Let Weather turn it off anyway:'
    : prefs.motion === '0' ? '' : !s.watching ? 'The camera isn’t available. Another app may be using it.'
    : ago < 0 ? 'No motion seen yet.' : 'Motion last seen ' + (ago < 3 ? 'just now' : ago < 60 ? ago + ' seconds ago' : Math.floor(ago / 60) + ' min ago') + '. Each time restarts the countdown.';
  $('allow').hidden = !ask;
}
setInterval(explain, 1000);
$('allow').onclick = () => shell.allowScreenOff();
const turner = shell && shell.orientation ? v => shell.orientation(v) : window.WX_TURN;
const sendTurn = () => turner && turner(prefs.turn);
document.querySelector('[data-pref=turn]').hidden = !turner;
window.wxNoCamera = () => { prefs.motion = '0'; save('prefs', prefs); marks(); };
window.wxBusy = () => !$('panel').hidden;                  // the shell waits before switching versions
window.wxAppUpdate = () => { $('update').hidden = false; }; // a new Android app is downloaded and needs a tap
$('update').onclick = () => shell && shell.install();

/* ---------- fit the 1280 x 800 (or 800 x 1280) layout to whatever screen it is on ---------- */
function fit() {
  const w = frame.clientWidth, h = frame.clientHeight, was = tall;
  tall = h > w;
  const W1 = tall ? 800 : 1280, H1 = tall ? 1280 : 800, s = Math.min(w / W1, h / H1);
  stage.style.transform = `translate(${(w - W1 * s) / 2}px,${(h - H1 * s) / 2}px) scale(${s})`;
  stage.className = tall ? 'tall' : '';
  if (tall !== was) { if (wx) { render(); $('hours').scrollLeft = 0; } else if (sky.key) { sky.key = ''; render(); } }
}
addEventListener('resize', fit); fit();
addEventListener('online', refresh);
document.addEventListener('visibilitychange', () => { if (document.hidden) return; tick(); if (!cache || failed || nowSec() * 1000 - cache.at > 600000) refresh(); });
setInterval(tick, 1000);
window.wxReload = () => { if (window.WX_PLACE) place = window.WX_PLACE; cache = null; start(); };
if (!place && window.WX_PLACE) place = window.WX_PLACE;
start();
if (!place) { openPanel(); healthy(); }
sendPower(); sendTurn();
}
