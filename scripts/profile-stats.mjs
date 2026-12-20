#!/usr/bin/env node
// Builds dist/profile-stats-{dark,light}.svg from the GitHub GraphQL API.
// Runs in a GitHub Action with the built-in GITHUB_TOKEN; no third-party service.
// Local preview without network: node scripts/profile-stats.mjs --mock
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";

const OUT = process.env.OUT_DIR || "dist";
const LOGIN = process.env.GH_USER || "cosmic-realm";
const TOKEN = process.env.GITHUB_TOKEN;
const MOCK = process.argv.includes("--mock");

const QUERY = `query($login:String!){
  user(login:$login){
    followers{totalCount}
    repositories(first:100, ownerAffiliations:OWNER, isFork:false, privacy:PUBLIC){
      totalCount
      nodes{ stargazerCount forkCount languages(first:10, orderBy:{field:SIZE,direction:DESC}){ edges{ size node{ name color } } } }
    }
    contributionsCollection{
      totalCommitContributions totalPullRequestContributions totalIssueContributions
      contributionCalendar{ totalContributions weeks{ contributionDays{ date contributionCount } } }
    }
  }
}`;

async function load() {
  if (MOCK) return mockData();
  if (!TOKEN) throw new Error("GITHUB_TOKEN is not set");
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${TOKEN}`, "Content-Type": "application/json", "User-Agent": "profile-stats" },
    body: JSON.stringify({ query: QUERY, variables: { login: LOGIN } }),
  });
  const json = await res.json();
  if (!res.ok || json.errors) throw new Error(JSON.stringify(json.errors || json));
  return json.data.user;
}

function summarise(u) {
  const repos = u.repositories.nodes;
  const langs = new Map();
  for (const r of repos)
    for (const e of r.languages.edges) {
      const cur = langs.get(e.node.name) || { size: 0, color: e.node.color || "#94A3B8" };
      cur.size += e.size;
      langs.set(e.node.name, cur);
    }
  const total = [...langs.values()].reduce((a, b) => a + b.size, 0) || 1;
  const top = [...langs.entries()].sort((a, b) => b[1].size - a[1].size).slice(0, 6)
    .map(([name, v]) => ({ name, color: v.color, pct: (v.size / total) * 100 }));

  const days = u.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  let longest = 0, run = 0;
  for (const d of days) { run = d.contributionCount > 0 ? run + 1 : 0; longest = Math.max(longest, run); }
  // Current streak: today may have no contributions yet, so start from yesterday in that case.
  let i = days.length - 1, current = 0;
  if (i >= 0 && days[i].contributionCount === 0) i--;
  while (i >= 0 && days[i].contributionCount > 0) { current++; i--; }

  const c = u.contributionsCollection;
  return {
    repos: u.repositories.totalCount,
    stars: repos.reduce((a, r) => a + r.stargazerCount, 0),
    followers: u.followers.totalCount,
    commits: c.totalCommitContributions,
    prs: c.totalPullRequestContributions,
    issues: c.totalIssueContributions,
    contributions: c.contributionCalendar.totalContributions,
    current, longest, top,
    updated: new Date().toISOString().slice(0, 10),
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
const fmt = (n) => (n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n));

const THEMES = {
  dark: { bg1: "#070B1A", bg2: "#121A3A", text: "#F8FAFC", sub: "#A5B4FC", muted: "#94A3B8", stroke: "#1E293B", track: "#1E293B" },
  light: { bg1: "#F8FAFF", bg2: "#EEF0FF", text: "#0F172A", sub: "#4F46E5", muted: "#64748B", stroke: "#E2E8F0", track: "#E2E8F0" },
};
const FONT = "Nunito,'Segoe UI',Ubuntu,Arial,sans-serif";
const HAND = "Caveat,'Segoe Print','Comic Neue',cursive";
const MONO = FONT; // numbers read best in the rounded sans
const font64 = (f) => readFileSync(new URL(`../assets/fonts/${f}`, import.meta.url)).toString("base64");
const FACES = `@font-face{font-family:Nunito;src:url(data:font/woff2;base64,${font64("nunito.woff2")}) format('woff2');font-weight:200 1000}` +
  `@font-face{font-family:Caveat;src:url(data:font/woff2;base64,${font64("caveat.woff2")}) format('woff2');font-weight:700}`;

// Language colours too dark to see on the dark card are mixed toward white.
function visible(hex, t) {
  const h = /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#94A3B8";
  if (t !== "dark") return h;
  const rgb = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  if (lum >= 0.3) return h;
  const mix = rgb.map((v) => Math.round(v + (255 - v) * 0.45).toString(16).padStart(2, "0"));
  return "#" + mix.join("");
}

function card(s, t) {
  const c = THEMES[t];
  const W = 1200, H = 300;
  const tiles = [
    ["Contributions", s.contributions, "last 12 months"],
    ["Commits", s.commits, "last 12 months"],
    ["Current streak", s.current, s.current === 1 ? "day" : "days"],
    ["Longest streak", s.longest, "days, last 12 months"],
    ["Pull requests", s.prs, "last 12 months"],
    ["Public repos", s.repos, `${fmt(s.stars)} stars · ${fmt(s.followers)} followers`],
  ];
  const tileSvg = tiles.map(([label, val, note], k) => {
    const x = 48 + (k % 3) * 205, y = 92 + Math.floor(k / 3) * 98;
    return `<g class="in" style="animation-delay:${(0.1 + k * 0.08).toFixed(2)}s"><text x="${x}" y="${y}" font-family="${HAND}" font-size="19" font-weight="700" fill="${c.muted}">${esc(label.toLowerCase())}</text>
<text x="${x}" y="${y + 40}" font-family="${FONT}" font-size="34" font-weight="800" fill="${k === 2 ? "url(#g)" : c.text}">${esc(fmt(val))}</text>
<text x="${x}" y="${y + 62}" font-family="${FONT}" font-size="13" fill="${c.muted}">${esc(note)}</text></g>`;
  }).join("\n");

  // Languages: stacked bar + legend
  const LX = 720, LW = 432;
  let off = 0;
  const bar = s.top.map((l) => {
    const w = (l.pct / 100) * LW;
    const seg = `<rect x="${(LX + off).toFixed(1)}" y="104" width="${Math.max(w, 0).toFixed(1)}" height="12" fill="${esc(visible(l.color, t))}"/>`;
    off += w;
    return seg;
  }).join("");
  const legend = s.top.map((l, k) => {
    const x = LX + (k % 2) * 220, y = 156 + Math.floor(k / 2) * 34;
    return `<g class="in" style="animation-delay:${(0.55 + k * 0.07).toFixed(2)}s"><circle cx="${x + 6}" cy="${y - 5}" r="6" fill="${esc(visible(l.color, t))}"/>
<text x="${x + 20}" y="${y}" font-family="${FONT}" font-size="15" fill="${c.text}">${esc(l.name)}</text>
<text x="${x + 200}" y="${y}" text-anchor="end" font-family="${MONO}" font-size="13" fill="${c.muted}">${l.pct.toFixed(1)}%</text></g>`;
  }).join("\n");
  const empty = s.top.length ? "" : `<text x="${LX}" y="160" font-family="${FONT}" font-size="15" fill="${c.muted}">No public code yet</text>`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="GitHub stats for ${esc(LOGIN)}: ${s.contributions} contributions, ${s.commits} commits, ${s.current}-day streak">
<style>${FACES}
@keyframes up{from{opacity:0;transform:translateY(10px)}}@keyframes growx{from{transform:scaleX(0)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.bg1}"/><stop offset="1" stop-color="${c.bg2}"/></linearGradient>
<linearGradient id="g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7C3AED"/><stop offset=".5" stop-color="#4F46E5"/><stop offset="1" stop-color="#0EA5E9"/></linearGradient>
<clipPath id="bar"><rect x="${LX}" y="104" width="${LW}" height="12" rx="6"/></clipPath>
</defs>
<rect x=".75" y=".75" width="${W - 1.5}" height="${H - 1.5}" rx="20" fill="url(#bg)" stroke="${c.stroke}" stroke-width="1.5"/>
<text x="48" y="52" font-family="${HAND}" font-size="24" font-weight="700" fill="${c.sub}">activity</text>
<text x="${LX}" y="52" font-family="${HAND}" font-size="24" font-weight="700" fill="${c.sub}">top languages</text>
<line x1="672" y1="40" x2="672" y2="260" stroke="${c.stroke}" stroke-width="1.5"/>
${tileSvg}
<rect x="${LX}" y="104" width="${LW}" height="12" rx="6" fill="${c.track}"/>
<g clip-path="url(#bar)"><g class="gx">${bar}</g></g>
${legend}${empty}
<text x="${W - 48}" y="${H - 20}" text-anchor="end" font-family="${HAND}" font-size="17" font-weight="700" fill="${c.muted}">updated ${s.updated}</text>
</svg>`;
}

function mockData() {
  const weeks = [];
  const start = Date.UTC(2025, 11, 21);
  for (let w = 0; w < 53; w++) {
    const contributionDays = [];
    for (let d = 0; d < 7; d++) {
      const i = w * 7 + d;
      contributionDays.push({ date: new Date(start + i * 864e5).toISOString().slice(0, 10), contributionCount: (i * 7) % 5 === 0 ? 0 : (i % 6) + 1 });
    }
    weeks.push({ contributionDays });
  }
  const L = (name, color, size) => ({ size, node: { name, color } });
  return {
    followers: { totalCount: 12 },
    repositories: { totalCount: 9, nodes: [
      { stargazerCount: 14, forkCount: 2, languages: { edges: [L("JavaScript", "#f1e05a", 52000), L("Shell", "#89e051", 4000)] } },
      { stargazerCount: 3, forkCount: 0, languages: { edges: [L("Java", "#b07219", 90000), L("TypeScript", "#3178c6", 40000), L("CSS", "#663399", 9000), L("HTML", "#e34c26", 6000)] } },
    ] },
    contributionsCollection: { totalCommitContributions: 742, totalPullRequestContributions: 38, totalIssueContributions: 11,
      contributionCalendar: { totalContributions: 1186, weeks } },
  };
}

const stats = summarise(await load());
mkdirSync(OUT, { recursive: true });
for (const t of Object.keys(THEMES)) writeFileSync(`${OUT}/profile-stats-${t}.svg`, card(stats, t));
console.log(`profile stats written to ${OUT}:`, JSON.stringify({ ...stats, top: stats.top.map((l) => l.name) }));
