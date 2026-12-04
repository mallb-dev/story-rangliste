#!/usr/bin/env node
/**
 * RAWG-Abgleich für games.json
 *
 * - sucht jeden Titel in RAWG, speichert rawgId, rawgSlug und Cover-URL
 * - vergleicht Erscheinungsjahr und Plattformen mit RAWG
 * - überschreibt KEINE Angaben, sondern schreibt Abweichungen ins Feld "pruefen"
 *   (Einträge mit Präfix "RAWG:" werden bei jedem Lauf neu erzeugt, manuelle bleiben)
 * - erzeugt pruefliste.md (+ GitHub Step Summary)
 *
 * Umgebungsvariablen:
 *   RAWG_API_KEY   (Pflicht, kommt aus dem Repository-Secret)
 *   NUR_NEUE=1     nur Titel ohne rawgId abgleichen
 *
 * Hinweis bestätigen: den exakten „RAWG: …“-Text in das Feld "bestaetigt" (Array) kopieren,
 * dann wird er bei künftigen Läufen nicht mehr gemeldet.
 *
 * Manuelle Zuordnung: Feld "rawgSlugFix" im Spiel setzen (z. B. "the-last-of-us-part-i"),
 * dann wird genau dieses RAWG-Spiel verwendet und nicht gesucht.
 */
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const GAMES = join(ROOT, 'games.json');
const LISTE = join(ROOT, 'pruefliste.md');
const KEY = process.env.RAWG_API_KEY;
const NUR_NEUE = process.env.NUR_NEUE === '1' || process.env.NUR_NEUE === 'true';
const API = 'https://api.rawg.io/api';

if (!KEY) {
  console.error('Fehler: RAWG_API_KEY ist nicht gesetzt (Repository-Secret anlegen).');
  process.exit(1);
}

// RAWG-Plattformnamen -> Namen in games.json
function mapPlatform(name) {
  const n = name.toLowerCase();
  if (n === 'pc') return 'PC';
  if (n.includes('xbox series')) return 'Xbox Series X|S';
  if (n === 'xbox one') return 'Xbox One';
  if (n === 'playstation 4') return 'PS4';
  if (n === 'playstation 5') return 'PS5';
  if (/switch\s*2/.test(n)) return 'Nintendo Switch 2';
  if (n === 'nintendo switch') return 'Nintendo Switch';
  if (n.includes('quest')) return 'Meta Quest 3';
  return null; // andere Plattformen interessieren nicht
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, params = {}) {
  const url = new URL(API + path);
  url.searchParams.set('key', KEY);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'story-rangliste-sync' } });
    if (res.ok) return res.json();
    if (res.status === 404) return null;
    if (res.status === 429 || res.status >= 500) { await sleep(1500 * attempt); continue; }
    throw new Error(`RAWG ${res.status} für ${path}`);
  }
  throw new Error(`RAWG nicht erreichbar: ${path}`);
}

const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10', xi: '11', xii: '12', xiii: '13', xiv: '14', xv: '15', xvi: '16' };
function norm(s) {
  return s.toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim().split(' ')
    .map((w) => ROMAN[w] || w)
    .filter((w) => !['the', 'a', 'of', 'and'].includes(w))
    .join(' ');
}
// Zusätze wie „(2018)“ oder „(itch)“ im RAWG-Namen ignorieren
const stripParen = (s) => s.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
function similarity(a, b) {
  const A = norm(stripParen(a)), B = norm(stripParen(b));
  if (A === B) return 1;
  const ta = new Set(A.split(' ')), tb = new Set(B.split(' '));
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const jacc = inter / new Set([...ta, ...tb]).size;
  const contains = A.includes(B) || B.includes(A) ? 0.15 : 0;
  return Math.min(0.95, jacc + contains);
}
const yearOf = (r) => (r && r.released ? Number(r.released.slice(0, 4)) : null);

function score(game, cand) {
  const sim = similarity(game.title, cand.name);
  const y = yearOf(cand);
  const dy = y == null ? 5 : Math.abs(y - game.year);
  let s = sim * 100 - Math.min(dy, 10) * 4;
  // Remake/Remaster: die neue Version muss passen, das Original (frühes Jahr) abwerten
  if (game.typ && y != null && y < game.year - 1) s -= 40;
  if (y == null) s -= 10; // Einträge ohne Datum sind meist Dubletten
  if (/itch|\bdemo\b|prologue|soundtrack|\bdlc\b/i.test(cand.name + ' ' + cand.slug)) s -= 30;
  if (/-\d+$/.test(cand.slug) && sim < 1) s -= 5; // Dubletten-Slugs wie „deltarune-3“
  s += Math.min(12, 3 * Math.log10((cand.added || 0) + 1)); // Haupteinträge sind deutlich populärer
  return { s, sim, dy, y };
}

async function findMatch(game) {
  if (game.rawgSlugFix) {
    const d = await api(`/games/${encodeURIComponent(game.rawgSlugFix)}`);
    if (!d) return { status: 'nicht_gefunden', grund: `rawgSlugFix „${game.rawgSlugFix}“ existiert nicht` };
    return { status: 'ok', cand: d, sicher: true, fix: true };
  }
  const data = await api('/games', { search: game.title, page_size: '15', search_precise: 'true' });
  const results = (data && data.results) || [];
  if (!results.length) return { status: 'nicht_gefunden', grund: 'keine Suchtreffer' };
  const ranked = results.map((c) => ({ c, ...score(game, c) })).sort((a, b) => b.s - a.s);
  const best = ranked[0];
  if (best.sim < 0.5) return { status: 'nicht_gefunden', grund: `bester Treffer „${best.c.name}“ (${best.y ?? '?'}) passt nicht` };
  const gruende = [];
  if (best.sim < 1) gruende.push(`Name weicht ab („${best.c.name}“)`);
  if (best.dy > 1) gruende.push(`Jahr ${best.y ?? '?'} statt ${game.year}`);
  const second = ranked[1];
  if (second && best.s - second.s < 8 && second.sim >= 0.8) gruende.push(`ähnlicher Kandidat „${second.c.name}“ (${second.y ?? '?'})`);
  if (game.typ && best.y != null && best.y < game.year - 1) gruende.push(`${game.typ}: evtl. Original statt Neuauflage zugeordnet`);
  return { status: 'ok', cand: best.c, sicher: gruende.length === 0, gruende };
}

function compare(game, cand) {
  const notes = [];
  const y = yearOf(cand);
  if (y == null) notes.push('RAWG: kein Erscheinungsdatum hinterlegt');
  else if (y !== game.year) notes.push(`RAWG: Jahr ${y} (Liste ${game.year})`);

  const rawgPlats = new Set((cand.platforms || []).map((p) => mapPlatform(p.platform.name)).filter(Boolean));
  const rawgHatSwitch2 = rawgPlats.has('Nintendo Switch 2');
  const fehlt = game.platforms.filter((p) => {
    if (p === 'Meta Quest 3') return false; // RAWG führt Quest nicht zuverlässig
    if (p === 'Nintendo Switch 2' && !rawgHatSwitch2) return false; // bei RAWG evtl. noch nicht erfasst
    return !rawgPlats.has(p);
  });
  const extra = [...rawgPlats].filter((p) => !game.platforms.includes(p));
  if (fehlt.length) notes.push(`RAWG: Plattform nicht bei RAWG gelistet: ${fehlt.join(', ')}`);
  if (extra.length) notes.push(`RAWG: zusätzlich bei RAWG gelistet: ${extra.join(', ')}`);
  return notes;
}

async function main() {
  const db = JSON.parse(readFileSync(GAMES, 'utf8'));
  const report = { nichtGefunden: [], unsicher: [], jahr: [], plattform: [], manuell: [] };
  let n = 0;

  for (const game of db.games) {
    const manual = (game.pruefen || []).filter((p) => !p.startsWith('RAWG:'));
    if (NUR_NEUE && game.rawgId) {
      collect(report, game, game.pruefen || []);
      continue;
    }
    n++;
    process.stdout.write(`[${n}] ${game.title} … `);
    let res;
    try {
      res = await findMatch(game);
    } catch (e) {
      console.log('FEHLER', e.message);
      res = { status: 'nicht_gefunden', grund: e.message };
    }
    const rawgNotes = [];
    if (res.status !== 'ok') {
      game.rawgId = null; game.rawgSlug = null;
      rawgNotes.push(`RAWG: nicht gefunden – ${res.grund}`);
      console.log('nicht gefunden');
    } else {
      const c = res.cand;
      game.rawgId = c.id;
      game.rawgSlug = c.slug;
      game.cover = c.background_image || null;
      if (!res.sicher) rawgNotes.push(`RAWG: unsichere Zuordnung (${c.slug}) – ${res.gruende.join('; ')}`);
      if (!game.cover) rawgNotes.push('RAWG: kein Cover vorhanden');
      rawgNotes.push(...compare(game, c));
      console.log(`${c.slug}${res.sicher ? '' : ' (unsicher)'}`);
    }
    // bestätigte RAWG-Hinweise (Feld "bestaetigt") nicht erneut melden
    const ok = new Set(game.bestaetigt || []);
    game.pruefen = [...manual, ...rawgNotes.filter((n) => !ok.has(n))];
    collect(report, game, game.pruefen);
    await sleep(250);
  }

  writeFileSync(GAMES, JSON.stringify(db, null, 2) + '\n');
  const md = renderReport(report, db.games.length);
  writeFileSync(LISTE, md);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  console.log('\n' + md);
}

function collect(report, game, notes) {
  const label = `${game.title} (${game.year}) \`${game.id}\``;
  for (const p of notes) {
    if (p.startsWith('RAWG: nicht gefunden')) report.nichtGefunden.push([label, p]);
    else if (p.startsWith('RAWG: unsichere')) report.unsicher.push([label, p]);
    else if (p.startsWith('RAWG: Jahr') || p.startsWith('RAWG: kein Erscheinungs')) report.jahr.push([label, p]);
    else if (p.startsWith('RAWG: Plattform') || p.startsWith('RAWG: zusätzlich')) report.plattform.push([label, p]);
    else if (p.startsWith('RAWG: kein Cover')) report.unsicher.push([label, p]);
    else report.manuell.push([label, p]);
  }
}

function renderReport(r, total) {
  const sec = (title, rows) => `\n## ${title} (${rows.length})\n\n` +
    (rows.length ? rows.map(([l, p]) => `- **${l}** – ${p.replace(/^RAWG: /, '')}`).join('\n') : '_keine_') + '\n';
  return `# Prüfliste RAWG-Abgleich\n\nStand: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC · ${total} Titel\n` +
    sec('Nicht gefunden', r.nichtGefunden) +
    sec('Unsichere Zuordnungen', r.unsicher) +
    sec('Abweichung Erscheinungsjahr', r.jahr) +
    sec('Abweichung Plattformen', r.plattform) +
    sec('Manuelle Prüfhinweise', r.manuell);
}

main().catch((e) => { console.error(e); process.exit(1); });
