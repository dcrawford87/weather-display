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

/* ---------- the bear: about 320 tall, feet at 0,0 ---------- */
const INK = '#24140e', FUR = '#98613c', FUR2 = '#7d4c2d', PALE = '#c98f63', TAN = '#ecd2ad';
const both = f => f(-1) + f(1);
const flip = art => art + `<g transform="scale(-1 1)">${art}</g>`;
const shape = (d, fill, w) => `<path d="${d}" fill="${fill}" stroke="${INK}" stroke-width="${w == null ? 6 : w}" stroke-linejoin="round" stroke-linecap="round"/>`;
const line = (d, w, color) => `<path d="${d}" fill="none" stroke="${color || INK}" stroke-width="${w || 5}" stroke-linecap="round" stroke-linejoin="round"/>`;
const blob = (x, y, rx, ry, fill, more) => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" ${more || ''}/>`;
const RIM = `stroke="${INK}" stroke-width="6"`;
const legs = boots => flip(shape('M-70-104Q-80-56-66-28Q-86-22-84-6Q-82 3-66 3H-18Q-8 3-8-8Q-8-20-15-28Q-6-52-3-84z', FUR) + '<path d="M-20-70Q-14-50-22-26L-34-22Q-22-46-32-78z" fill="' + FUR2 + '"/>' +
  (boots ? shape('M-73-50Q-72-36-67-28Q-88-22-86-6Q-84 3-66 3H-18Q-8 3-8-8Q-8-20-14-28L-9-50z', '#f2b632') + line('M-84-5H-10', 4) : line('M-66 0q-3-8 2-13M-48 1q-3-9 2-14', 4)));
const torso = shape('M-46-212Q-70-186-80-146l-7 3 5 8Q-88-100-74-74Q-52-44 0-44T74-74Q88-100 82-135l5-8-7-3Q70-186 46-212z', FUR) +
  `<path d="M40-206Q66-180 74-140Q82-100 68-78Q48-52 4-48Q44-66 54-100Q62-146 40-206z" fill="${FUR2}"/><path d="M-26-186Q-56-150-55-108Q-50-66-3-62Q46-66 52-108Q54-150 26-186Q0-196-26-186z" fill="${PALE}"/>` + line('M-10-160l4 7 5-8 5 8 5-7', 3, FUR);
const ears = flip(blob(-50, -309, 21, 21, FUR, RIM) + blob(-49, -307, 11, 11, FUR2));
const skull = shape('M-60-232l-11 1 6-11Q-76-280-50-304Q-28-324 0-324T50-304Q76-280 65-242l6 11-11-1Q52-196 0-194T-60-232z', FUR) +
  `<path d="M52-296Q70-270 60-238Q48-204 6-199Q42-214 48-244Q54-272 52-296z" fill="${FUR2}"/>` + `<path d="M-11-288Q0-296 11-288Q16-262 30-250Q42-226 26-208Q0-196-26-208Q-42-226-30-250Q-16-262-11-288z" fill="${TAN}"/>`;
const nose = shape('M-16-253Q0-262 16-253Q17-240 0-235Q-17-240-16-253z', '#1c100c', 2) + blob(-6, -251, 5, 2.6, '#8d7a74');
const EYES = {
  open: both(i => blob(i * 26, -271, 10, 13, '#fff', `stroke="${INK}" stroke-width="4"`) + blob(i * 25, -269, 6, 8.5, INK) + blob(i * 25 + 2.5, -273, 2.4, 3, '#fff') + line(`M${i * 17}-294q${i * 10}-7 ${i * 20} 1`, 6)),
  wide: both(i => blob(i * 27, -271, 14, 17, '#fff', `stroke="${INK}" stroke-width="4"`) + blob(i * 26, -269, 5, 6, INK) + line(`M${i * 15}-301q${i * 12}-3 ${i * 22} 7`, 6)),
  shut: both(i => line(`M${i * 26 - 12}-270q12 11 24 0`, 5) + line(`M${i * 17}-291q${i * 10}-6 ${i * 20} 1`, 6)),
  cool: shape('M-52-284Q-28-290-4-284H4Q28-290 52-284Q54-252 30-253Q10-254 6-275H-6Q-10-254-30-253Q-54-252-52-284z', '#17202b', 5) + line('M-40-277l-7 13M-30-278l-8 15M18-277l-6 11', 4, '#7f97ac') + line('M-52-280l-12-4M52-280l12-4', 6)
};
const MOUTHS = {
  smile: shape('M-23-229Q0-219 23-229Q19-203 0-202T-23-229z', '#5c1a20', 4) + blob(0, -209, 10, 5, '#e0706e') + line('M0-236v11', 4),
  calm: line('M0-236v10M-16-226q8 10 16 0q8 10 16 0', 4.5),
  worry: line('M0-236v8', 4) + blob(0, -213, 9, 8, '#5c1a20', `stroke="${INK}" stroke-width="4"`),
  yawn: line('M0-236v7', 4) + blob(0, -214, 14, 15, '#5c1a20', `stroke="${INK}" stroke-width="4"`) + blob(0, -206, 9, 6, '#e0706e')
};
const face = (eyes, mouth) => ears + skull + both(i => blob(i * 46, -243, 9, 6, '#e08c74', 'opacity=".65"')) + nose + MOUTHS[mouth] + EYES[eyes];
// an arm along a path, with a paw at its end
const arm = (d, x, y, turn) => line(d, 48) + blob(x, y, 25, 24, INK) + line(d, 36, FUR) + blob(d[1] === '-' ? -47 : 47, -184, 19, 17, FUR) + blob(x, y, 19.5, 18.5, FUR) + `<g transform="translate(${x} ${y}) rotate(${turn || 0})">${line('M-7-17v9M4-18v9', 4)}</g>`;
const HIP = i => arm(`M${i * 60}-184Q${i * 112}-146 ${i * 72}-100`, i * 66, -98, i * -100);
const DOWN = i => arm(`M${i * 60}-184Q${i * 92}-146 ${i * 88}-108`, i * 87, -100, 180);
const UP = i => arm(`M${i * 60}-182Q${i * 112}-186 ${i * 108}-246`, i * 107, -262, i * 6);
const scarf = shape('M20-196L52-120l-26 8L4-190z', '#b7352c') + line('M30-116l5 13M40-118l5 12', 4) + shape('M-56-212Q0-178 56-212l6 20Q0-152-62-192z', '#d9483b') + line('M-28-198l-4 18M4-193v19M34-199l5 17', 4, '#f3f0e8');
const umbrella = `<g transform="rotate(5 96 -150)">${line('M96-120V-392', 13)}${line('M96-120V-388', 5, '#c9ced6')}${shape('M-66-330Q-40-424 60-430T186-330q-21-17-42 0q-21-17-42 0q-21-17-42 0q-21-17-42 0q-21-17-42 0q-21-17-42 0z', '#d9483b')}<path d="M18-332Q22-398 60-427Q98-398 102-332q-21-14-42 0q-21-14-42 0z" fill="#ee7565"/>${line('M18-330Q22-398 60-430Q98-398 102-330M60-430v-14', 4)}</g>`;
const mug = shape('M4-160h50v44q0 10-10 10H14q-10 0-10-10z', '#3f7fae', 5) + line('M20-168q-5-6 0-12M38-168q-5-6 0-12', 5, 'rgba(255,255,255,.75)');
const lantern = blob(112, -84, 62, 62, '#ffd970', 'opacity=".28"') + line('M96-112Q112-138 128-112', 5) + shape('M94-112h36l6 12H88z', '#45505c', 5) + shape('M92-100h40v38H92z', '#ffe08a', 5) + shape('M88-62h48v10H88z', '#45505c', 5);
const beanie = shape('M-58-298Q-52-352 0-354T58-298z', '#d9483b') + shape('M-64-306Q0-328 64-306l2 18Q0-310-66-288z', '#f3f0e8') + blob(0, -360, 14, 13, '#f3f0e8', RIM);
const nightcap = shape('M-54-300Q-40-352 4-356Q70-362 98-300Q60-326 48-298Q0-322-54-300z', '#5b78b8') + blob(98, -294, 12, 12, '#f3f0e8', RIM) + shape('M-60-306Q0-330 58-304l0 17Q0-310-62-289z', '#f3f0e8');
const stand = (head, arms, extra, boots) => legs(boots) + torso + arms + (extra || '') + head;
const BEARS = {
  clear: stand(face('cool', 'smile'), HIP(1) + UP(-1)),                                       // sunglasses
  partly: stand(face('open', 'smile'), HIP(-1) + UP(1)),                                      // waving
  cloud: stand(face('open', 'calm'), HIP(-1) + mug + arm('M60-184Q122-138 74-128', 66, -130, -85)),   // a hot drink
  fog: stand(face('open', 'calm'), DOWN(-1) + lantern + arm('M60-184Q104-168 112-138', 112, -132, 180)), // a lantern
  rain: umbrella + stand(face('open', 'smile'), HIP(-1) + arm('M60-184Q108-170 101-196', 101, -200, 0), '', true), // umbrella and boots
  snow: stand(face('open', 'smile') + beanie, HIP(-1) + UP(1), scarf),
  storm: stand(face('wide', 'worry'), '') + both(i => arm(`M${i * 60}-184Q${i * 118}-206 ${i * 78}-262`, i * 70, -272, i * -40)),   // paws over its ears
  dusk: stand(face('shut', 'yawn'), both(i => arm(`M${i * 60}-184Q${i * 122}-214 ${i * 104}-290`, i * 100, -306, i * -10))),  // a big stretch, at sunrise or bedtime
  // asleep in a nightcap
  night: shape('M-206-4Q-222-34-206-66Q-130-82-50-66Q-32-34-46-4Q-126 8-206-4z', '#eef1f6') + `<g transform="translate(-116 184) rotate(-9 0 -260)">${face('shut', 'calm')}${nightcap}</g>` +
    flip(blob(-13, -36, 17, 25, FUR, RIM)).replace(/^/, '<g transform="translate(172 0)">') + both(i => blob(i * 13, -34, 8, 11, PALE)) + '</g>' +
    shape('M-74 0Q-84-54-44-74Q20-112 92-84Q146-62 162-26Q170-4 152 0z', '#4f8f86') + line('M-52-40Q10-70 78-52Q124-38 156-14', 5, '#a9d3c6') + shape('M-82-2Q-90-60-46-80q14 10 10 22Q-56-44-52 0z', '#cfe5dd') +
    `<g transform="translate(26 -146)">${line('M0 0h24l-24 28h24', 8, '#eaf0fb')}${line('M42-46h32l-32 38h32', 9, '#eaf0fb')}${line('M94-100h40l-40 48h40', 10, '#eaf0fb')}</g>`
};
BEARS.sleet = BEARS.rain;
function bear(sky, kind, day) {
  const who = sky === 'dusk' ? 'dusk' : !day && (kind === 'clear' || kind === 'partly' || kind === 'cloud') ? 'night' : kind;
  // clear of the words in both layouts, and of the lightning
  const wet = who === 'rain' || who === 'sleet', x = tall ? who === 'storm' ? 480 : 670 : who === 'storm' ? 710 : who === 'dusk' ? 900 : 860;
  const size = tall ? wet ? .36 : who === 'storm' ? .3 : .42 : wet ? .46 : .54;
  return `<g transform="translate(${x} ${tall ? 610 : 386}) scale(${size})">${BEARS[who]}</g>`;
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
