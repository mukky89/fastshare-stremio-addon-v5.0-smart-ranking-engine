'use strict';

// Server-wide switches, read from the environment on every call so a Railway
// variable change (or a test) takes effect without code changes.

// Webshare is off unless WEBSHARE=on: without VIP it only hands out free links
// (~300 kB/s, no byte ranges) that Stremio cannot play.
function webshareEnabled() {
  return String(process.env.WEBSHARE || '').toLowerCase() === 'on';
}

// SPLIT_SOURCES=on: the installed addon keeps board rows and TV, and film and
// series sources come from a second install ("⚡ FastShare zdroje"), so they
// can sit after another addon in Stremio's install order.
function splitSources() {
  return String(process.env.SPLIT_SOURCES || '').toLowerCase() === 'on';
}

// Which part of the addon a config token installs: 'sources' (film and series
// streams only), 'rows' (board rows, meta and TV while split is on) or 'all'.
function addonPart(cfg = {}) {
  if (cfg && cfg.part === 'sources') return 'sources';
  return splitSources() ? 'rows' : 'all';
}

module.exports = { webshareEnabled, splitSources, addonPart };
