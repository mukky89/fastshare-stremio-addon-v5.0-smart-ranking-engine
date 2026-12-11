'use strict';

// Christmas look from 1 December to 6 January (Slovak time): a winter
// background for the addon in Stremio, for the TV channel pages and for the
// settings page, with snow falling on the settings page. XMAS_THEME=on or off
// overrides the dates. The image is drawn by scripts/xmas-background.js.

const XMAS_BACKGROUND_PATH = '/xmas-bg.png';
const MONTH_DAY = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Bratislava', month: 'numeric', day: 'numeric' });

function isChristmasSeason(date = new Date(), env = process.env) {
  const forced = String(env.XMAS_THEME || '').trim().toLowerCase();
  if (forced === 'on') return true;
  if (forced === 'off') return false;
  const parts = Object.fromEntries(MONTH_DAY.formatToParts(date).map(part => [part.type, Number(part.value)]));
  return parts.month === 12 || (parts.month === 1 && parts.day <= 6);
}

function seasonalBackground(baseUrl, date = new Date(), env = process.env) {
  return baseUrl && isChristmasSeason(date, env) ? `${baseUrl}${XMAS_BACKGROUND_PATH}` : undefined;
}

// Snow: two layers of dots, tiles of 200 and 300 px, moved by 600 px so both
// loop without a jump.
const SNOW_DOTS = [
  '3px 3px at 20px 30px', '2px 2px at 90px 140px', '4px 4px at 160px 80px',
  '2px 2px at 60px 190px', '3px 3px at 180px 170px', '2px 2px at 130px 20px'
].map(spot => `radial-gradient(${spot},#fff 50%,transparent 51%)`).join(',');

function seasonalPageCss(date = new Date(), env = process.env) {
  if (!isChristmasSeason(date, env)) return '';
  return [
    `html{background:#0a1022 url(${XMAS_BACKGROUND_PATH}) center bottom/cover fixed}`,
    'body{background:transparent}',
    'body::before{content:"";position:fixed;inset:0;z-index:-1;background:linear-gradient(180deg,rgba(5,10,28,.45),rgba(5,10,28,.8))}',
    `html::before,html::after{content:"";position:fixed;inset:0;pointer-events:none;z-index:9;background-image:${SNOW_DOTS};background-size:200px 200px;animation:fs-snow 16s linear infinite;opacity:.55}`,
    'html::after{background-size:300px 300px;animation-duration:26s;opacity:.35}',
    '@keyframes fs-snow{from{background-position:0 0}to{background-position:40px 600px}}',
    '@media (prefers-reduced-motion:reduce){html::before,html::after{animation:none}}',
    '.box{background:rgba(12,18,38,.84);border:1px solid rgba(255,255,255,.08)}',
    'input,select,textarea{background:rgba(16,22,44,.92)}',
    'button{background:#c62828}button:hover{background:#e53935}',
    'h1::after{content:"🎄"}'
  ].join('');
}

module.exports = { XMAS_BACKGROUND_PATH, isChristmasSeason, seasonalBackground, seasonalPageCss };
