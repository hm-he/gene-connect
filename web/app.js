/* Gene Connect — client-side search over C. elegans connectome + CeNGEN expression. */
"use strict";

const ALL_ROLES = ["sensory", "inter", "motor", "other"];  // display order

const state = {
  genes: null,          // sorted gene names (autocomplete + validation)
  geneSet: null,
  meta: null,
  neuronInfo: {},       // WA class -> {type, desc, func, url}
  expr: null,           // {classes, geneToClasses}
  exprDs: null,         // current expression dataset key
  conn: null,           // {cells, classOf, roleOf, edges}
  connKey: null,
  picks: [[], []],      // selected genes per neuron box
  results: [],
  viewResults: [],      // results after the column filters, as shown/exported
  geneFilter: [new Set(), new Set()],    // checked genes per side
  geneMode: ["any", "any"],              // "any" = ≥1 ticked gene, "all" = every ticked gene
  neuronFilter: [new Set(), new Set()],  // checked neuron names per side
  neuronOptions: [[], []],               // distinct neuron names per side, sorted
  roleFilter: [new Set(ALL_ROLES), new Set(ALL_ROLES)],  // checked roles per side
  sortKey: "conn",
  sortDir: -1,
};

const $ = (sel) => document.querySelector(sel);

function escapeHTML(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

async function loadJSON(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`Failed to load ${path}: ${r.status}`);
  return r.json();
}

/* ---------------- data loading ---------------- */

let exprToken = 0, connToken = 0;

async function ensureExpression(dsKey) {
  if (state.exprDs === dsKey && state.expr) return;
  const info = state.meta.expression.datasets[dsKey];
  const token = ++exprToken;
  const data = await loadJSON(`data/${info.file}`);
  if (token === exprToken) {
    state.expr = data;
    state.exprDs = dsKey;
  }
}

async function ensureConnectome(key) {
  if (state.connKey === key && state.conn) return;
  const token = ++connToken;
  const data = await loadJSON(`data/connectome_${key}.json`);
  if (token === connToken) {
    state.conn = data;
    state.connKey = key;
  }
}

async function dataReady() {
  // Wait until loaded data match the current selector values.
  for (let i = 0; i < 20; i++) {
    const ds = $("#threshold").value, key = $("#connectome").value;
    await Promise.all([ensureExpression(ds), ensureConnectome(key)]);
    if (state.exprDs === ds && state.connKey === key) return;
  }
  throw new Error("Data failed to load");
}

function initSelectors() {
  const connSel = $("#connectome");
  for (const [key, info] of Object.entries(state.meta.connectomes)) {
    const o = document.createElement("option");
    o.value = key;
    o.textContent = `${info.label} — ${info.cells} cells`;
    connSel.appendChild(o);
  }
  const thrSel = $("#threshold");
  const groups = {};
  for (const [key, ds] of Object.entries(state.meta.expression.datasets)) {
    groups[ds.group] = groups[ds.group] || document.createElement("optgroup");
    groups[ds.group].label = ds.group;
    const o = document.createElement("option");
    o.value = key;
    o.textContent = ds.label;
    if (key === state.meta.expression.default) o.selected = true;
    groups[ds.group].appendChild(o);
  }
  for (const g of Object.values(groups)) thrSel.appendChild(g);
}

/* ---------------- gene chips + autocomplete ---------------- */

function renderChips(boxIdx) {
  const wrap = $(`.chips[data-box="${boxIdx}"]`);
  wrap.innerHTML = "";
  for (const g of state.picks[boxIdx]) {
    const chip = document.createElement("span");
    chip.className = "chip";
    chip.textContent = g;
    const x = document.createElement("button");
    x.type = "button";
    x.title = "Remove";
    x.textContent = "×";
    x.addEventListener("click", () => {
      state.picks[boxIdx] = state.picks[boxIdx].filter((v) => v !== g);
      renderChips(boxIdx);
      updateSearchButton();
    });
    chip.appendChild(x);
    wrap.appendChild(chip);
  }
}

function addGene(boxIdx, gene) {
  if (!state.geneSet.has(gene)) return false;
  if (!state.picks[boxIdx].includes(gene)) state.picks[boxIdx].push(gene);
  renderChips(boxIdx);
  updateSearchButton();
  return true;
}

function geneMatches(query) {
  if (!query) return [];
  const q = query.toLowerCase();
  const prefix = [];
  const substr = [];
  for (const g of state.genes) {
    const gl = g.toLowerCase();
    if (gl.startsWith(q)) prefix.push(g);
    else if (gl.includes(q)) substr.push(g);
    if (prefix.length >= 24) break;
  }
  return [...prefix, ...substr].slice(0, 12);
}

function classCountFor(gene) {
  const arr = state.expr ? state.expr.geneToClasses[gene] : null;
  return arr ? arr.length : 0;
}

function setupGeneBox(boxIdx) {
  const box = boxIdx === 0 ? $("#box1") : $("#box2");
  const input = box.querySelector("input");
  const sugg = box.querySelector(".suggestions");
  let active = -1;
  let current = [];

  function close() {
    sugg.classList.add("hidden");
    sugg.innerHTML = "";
    active = -1;
    current = [];
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function highlight(name, q) {
    const i = name.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return escapeHTML(name);
    return `${escapeHTML(name.slice(0, i))}<mark>${escapeHTML(name.slice(i, i + q.length))}</mark>${escapeHTML(name.slice(i + q.length))}`;
  }

  function open(q) {
    current = geneMatches(q);
    sugg.innerHTML = "";
    active = -1;
    input.removeAttribute("aria-activedescendant");
    if (!q) { close(); return; }
    if (current.length === 0) {
      const d = document.createElement("div");
      d.className = "no-match";
      d.textContent = `No gene matches “${q}” in this expression dataset`;
      sugg.appendChild(d);
    } else {
      current.forEach((g, i) => {
        const d = document.createElement("div");
        d.className = "suggestion";
        d.id = `sugg-${boxIdx}-opt-${i}`;
        d.setAttribute("role", "option");
        d.setAttribute("aria-selected", "false");
        const n = classCountFor(g);
        d.innerHTML = `<span>${highlight(g, q)}</span><span class="nclass">${n} neuron class${n === 1 ? "" : "es"}</span>`;
        d.addEventListener("mousedown", (e) => {
          e.preventDefault();
          commit(g);
        });
        sugg.appendChild(d);
      });
    }
    sugg.classList.remove("hidden");
    input.setAttribute("aria-expanded", "true");
  }

  function commit(g) {
    addGene(boxIdx, g);
    input.value = "";
    close();
    input.focus();
  }

  input.addEventListener("input", () => open(input.value.trim()));
  input.addEventListener("focus", () => { if (input.value.trim()) open(input.value.trim()); });
  input.addEventListener("blur", () => setTimeout(close, 120));
  input.addEventListener("keydown", (e) => {
    const items = sugg.querySelectorAll(".suggestion");
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      active = e.key === "ArrowDown"
        ? (active + 1) % items.length
        : (active - 1 + items.length) % items.length;
      items.forEach((el, i) => {
        const sel = i === active;
        el.classList.toggle("active", sel);
        el.setAttribute("aria-selected", sel ? "true" : "false");
      });
      input.setAttribute("aria-activedescendant", items[active].id);
      items[active].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (active >= 0 && current[active]) commit(current[active]);
      else {
        const q = input.value.trim();
        const exact = current.find((g) => g.toLowerCase() === q.toLowerCase());
        if (exact) commit(exact);
        else if (current.length === 1) commit(current[0]);
      }
    } else if (e.key === "Escape") {
      close();
    } else if (e.key === "Tab" && active >= 0 && current[active]) {
      e.preventDefault();
      commit(current[active]);
    }
  });
}

function updateSearchButton() {
  $("#search").disabled = !(state.picks[0].length || state.picks[1].length);
}

/* ---------------- status / error feedback ---------------- */

let statusTimer = null;
function setStatus(msg, busy) {
  const el = $("#status");
  el.textContent = msg || "";
  el.classList.toggle("busy", !!busy);
}
function flashStatus(msg) {
  clearTimeout(statusTimer);
  setStatus(msg, false);
  statusTimer = setTimeout(() => setStatus("", false), 2200);
}
function showError(msg) {
  const el = $("#error");
  el.textContent = msg;
  el.classList.remove("hidden");
}
function clearError() {
  $("#error").classList.add("hidden");
  $("#error").textContent = "";
}

/* ---------------- neuron info: roles, tooltip, WormAtlas ---------------- */

function waClass(cell) {
  const info = state.neuronInfo;
  if (info[cell]) return cell;
  // shortest suffix first: SPDL -> SPD (not SP), RMDDL -> RMD
  for (const suf of ["L", "R", "D", "V", "DL", "DR", "VL", "VR"]) {
    if (cell.endsWith(suf) && info[cell.slice(0, -suf.length)]) return cell.slice(0, -suf.length);
  }
  return cell.replace(/(DL|DR|VL|VR|L|R|D|V)$/, "").replace(/\d+$/, "");
}

const ROLE_LABEL = { sensory: "sensory neuron", inter: "interneuron", motor: "motor neuron", other: "other" };

function rolesOf(cell) {
  // A neuron may carry several roles (WormAtlas). Accepts the current list form
  // {r:[...]} and the legacy single-string form {r:"..."}; unclassified -> other.
  const role = (state.conn.roleOf || {})[cell];
  const raw = role ? (Array.isArray(role.r) ? role.r : (role.r ? [role.r] : [])) : [];
  const set = new Set(raw.length ? raw : ["other"]);
  return ALL_ROLES.filter((r) => set.has(r));
}

function roleBadge(cell) {
  const role = (state.conn.roleOf || {})[cell];
  const detail = (role && role.d) || "";
  return rolesOf(cell).map((r) => {
    const label = ROLE_LABEL[r] || r;
    return `<span class="role ${escapeHTML(r)}" title="${escapeHTML(detail || label)}">${escapeHTML(label)}</span>`;
  }).join("");
}

function cellHTML(idx) {
  const name = state.conn.cells[idx];
  const classes = state.conn.classOf[name] || [];
  return `<span class="cell-name cell-link" data-wa="${escapeHTML(waClass(name))}">${escapeHTML(name)}</span>${roleBadge(name)}` +
    `<span class="cell-class">${escapeHTML(classes.join("/"))}</span>`;
}

function setupTooltip() {
  const tip = $("#tooltip");
  let current = null;
  document.addEventListener("mouseover", (e) => {
    const el = e.target.closest(".cell-link");
    if (!el || el === current) return;
    current = el;
    const cls = el.dataset.wa;
    const info = state.neuronInfo[cls];
    if (!info) return;
    tip.innerHTML =
      `<h4>${escapeHTML(cls)}</h4>` +
      (info.type ? `<div><span class="tt-type">${escapeHTML(info.type)}</span></div>` : "") +
      (info.desc ? `<div style="margin-top:0.3rem">${escapeHTML(info.desc)}</div>` : "") +
      (info.func ? `<div style="margin-top:0.3rem"><b>Function:</b> ${escapeHTML(info.func)}</div>` : "") +
      `<span class="tt-src">Source: WormAtlas — click the neuron name to open its page</span>`;
    tip.classList.remove("hidden");
  });
  document.addEventListener("mousemove", (e) => {
    if (!current) return;
    const pad = 14;
    let x = e.clientX + pad, y = e.clientY + pad;
    const r = tip.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  });
  document.addEventListener("mouseout", (e) => {
    if (current && !current.contains(e.relatedTarget)) {
      current = null;
      tip.classList.add("hidden");
    }
  });
  document.addEventListener("click", (e) => {
    const el = e.target.closest(".cell-link");
    if (!el) return;
    const info = state.neuronInfo[el.dataset.wa];
    if (info && info.url && /^https:\/\//i.test(info.url)) window.open(info.url, "_blank", "noopener");
  });
}

/* ---------------- wiring diagram ---------------- */

function wiringSVG(r) {
  const W = 120, H = 52;
  const wChem = (w) => Math.min(6, 1.5 + Math.log2(Math.max(1, w)));
  let inner = "";
  // node circles
  inner += `<circle cx="16" cy="${H / 2}" r="10" fill="#0e7490"></circle>`;
  inner += `<circle cx="${W - 16}" cy="${H / 2}" r="10" fill="#0e7490"></circle>`;
  inner += `<text x="16" y="${H / 2 + 3.5}" text-anchor="middle" font-size="10" fill="#fff" font-weight="bold">1</text>`;
  inner += `<text x="${W - 16}" y="${H / 2 + 3.5}" text-anchor="middle" font-size="10" fill="#fff" font-weight="bold">2</text>`;
  if (r.chemFwd) {
    inner += `<line x1="28" y1="${H / 2 - 8}" x2="${W - 28}" y2="${H / 2 - 8}" stroke="#0e7490" stroke-width="${wChem(r.chemFwd)}" marker-end="url(#arrowF)"></line>`;
  }
  if (r.chemRev) {
    inner += `<line x1="${W - 28}" y1="${H / 2 + 8}" x2="28" y2="${H / 2 + 8}" stroke="#0e7490" stroke-dasharray="4 3" stroke-width="${wChem(r.chemRev)}" marker-end="url(#arrowF)"></line>`;
  }
  if (r.elec) {
    const y = r.chemFwd || r.chemRev ? H / 2 : H / 2;
    const w = Math.min(3, 1 + r.elec / 12);
    inner += `<line x1="28" y1="${y}" x2="${W - 28}" y2="${y}" stroke="#b45309" stroke-width="${w}" marker-end="url(#arrowE)"></line>`;
    inner += `<line x1="${W - 28}" y1="${y}" x2="28" y2="${y}" stroke="#b45309" stroke-width="${w}" marker-end="url(#arrowE)"></line>`;
  }
  const parts = [];
  if (r.chemFwd) parts.push(`chemical 1→2: ${r.chemFwd}`);
  if (r.chemRev) parts.push(`chemical 2→1: ${r.chemRev}`);
  if (r.elec) parts.push(`electrical: ${r.elec}`);
  return `<svg class="wiring" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><title>${parts.join(" · ")}</title>${inner}</svg>`;
}

/* ---------------- search ---------------- */

function classGeneMap(geneList) {
  // classIdx -> [matched genes]
  const m = new Map();
  for (const g of geneList) {
    for (const c of state.expr.geneToClasses[g] || []) {
      if (!m.has(c)) m.set(c, []);
      m.get(c).push(g);
    }
  }
  return m;
}

function cellMatchGenes(clsGene) {
  // per-cell array: genes from the user's set expressed in that cell's class
  const clsIdx = new Map(state.expr.classes.map((c, i) => [c, i]));
  const alias = state.meta.expression.datasets[state.exprDs].alias || {};
  return state.conn.cells.map((name) => {
    const out = new Set();
    for (const cls of state.conn.classOf[name] || []) {
      for (const c2 of alias[cls] || [cls]) {
        const genes = clsGene.get(clsIdx.get(c2));
        if (genes) genes.forEach((g) => out.add(g));
      }
    }
    return [...out];
  });
}

async function runSearch() {
  $("#search").disabled = true;
  clearError();
  setStatus("Loading data…", true);
  $("#results").setAttribute("aria-busy", "true");
  try {
    await dataReady();
    runSearchInner();
    history.replaceState(null, "", stateToHash());
    setStatus("", false);
  } catch (err) {
    showError(err.message);
    setStatus("", false);
  } finally {
    $("#results").removeAttribute("aria-busy");
    updateSearchButton();
  }
}

function runSearchInner() {
  const syntype = $("#syntype").value;
  const minW = parseInt($("#minweight").value, 10);
  const bothDirs = $("#bothdirs").checked;

  const free1 = state.picks[0].length === 0;  // no genes entered -> unconstrained side
  const free2 = state.picks[1].length === 0;
  const cls1 = classGeneMap(state.picks[0]);
  const cls2 = classGeneMap(state.picks[1]);
  const match1 = free1 ? null : cellMatchGenes(cls1);  // cell -> genes of set 1 it expresses
  const match2 = free2 ? null : cellMatchGenes(cls2);
  const genes1 = (i) => (free1 ? [] : match1[i]);
  const genes2 = (i) => (free2 ? [] : match2[i]);
  const ok1 = (i) => free1 || match1[i].length > 0;
  const ok2 = (i) => free2 || match2[i].length > 0;

  const agg = new Map(); // key n1|n2 (n1 always expresses gene set 1) -> row
  function rowFor(a, b) {
    const key = `${a}|${b}`;
    if (!agg.has(key)) {
      agg.set(key, {
        a, b, genesA: new Set(), genesB: new Set(),
        chemFwd: 0, chemRev: 0, elec: 0,
      });
    }
    return agg.get(key);
  }
  for (const [a, b, typ, w] of state.conn.edges) {
    if (w < minW) continue;
    if (syntype !== "both" && typ !== syntype) continue;
    const fwd1 = genes1(a), fwd2 = genes2(b);
    const isFwd = ok1(a) && ok2(b);
    let rev1 = null, rev2 = null, isRev = false;
    if (bothDirs) {
      rev1 = genes1(b);  // set-1 genes expressed in b
      rev2 = genes2(a);  // set-2 genes expressed in a
      isRev = ok1(b) && ok2(a);
    }
    if (typ === "c") {
      if (isFwd) {
        const r = rowFor(a, b);
        fwd1.forEach((g) => r.genesA.add(g));
        fwd2.forEach((g) => r.genesB.add(g));
        r.chemFwd += w;
      }
      if (isRev) {
        const r = rowFor(b, a);
        rev1.forEach((g) => r.genesA.add(g));
        rev2.forEach((g) => r.genesB.add(g));
        r.chemRev += w;
      }
    } else {  // electrical: undirected, count each junction once
      if (isFwd) {
        const r = rowFor(a, b);
        fwd1.forEach((g) => r.genesA.add(g));
        fwd2.forEach((g) => r.genesB.add(g));
        r.elec += w;
      } else if (isRev) {
        const r = rowFor(b, a);
        rev1.forEach((g) => r.genesA.add(g));
        rev2.forEach((g) => r.genesB.add(g));
        r.elec += w;
      }
    }
  }

  state.results = [...agg.values()];
  state.geneFilter = [new Set(state.picks[0]), new Set(state.picks[1])];
  state.geneMode = ["any", "any"];
  // neuron filter options: distinct cell names appearing in each column, with all ticked
  state.neuronOptions = [0, 1].map((side) => {
    const names = new Set();
    for (const r of state.results) names.add(state.conn.cells[side === 0 ? r.a : r.b]);
    return [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  });
  state.neuronFilter = state.neuronOptions.map((names) => new Set(names));
  state.roleFilter = [new Set(ALL_ROLES), new Set(ALL_ROLES)];
  closeColFilter();
  renderResults(cls1, cls2);
}

function updateSortIndicators() {
  document.querySelectorAll("th[data-sort]").forEach((th) => {
    const ind = th.querySelector(".sort-ind");
    if (th.dataset.sort === state.sortKey) {
      th.setAttribute("aria-sort", state.sortDir === 1 ? "ascending" : "descending");
      if (ind) ind.textContent = state.sortDir === 1 ? " ▲" : " ▼";
    } else {
      th.setAttribute("aria-sort", "none");
      if (ind) ind.textContent = "";
    }
  });
}

function renderResults(cls1, cls2, scroll = true) {
  const free1 = state.picks[0].length === 0;
  const free2 = state.picks[1].length === 0;
  const f0 = state.geneFilter[0], f1 = state.geneFilter[1];
  const n0 = state.neuronFilter[0], n1 = state.neuronFilter[1];
  const rf0 = state.roleFilter[0], rf1 = state.roleFilter[1];

  // apply the per-column filters: keep rows whose neurons are ticked, whose
  // roles intersect the side's selected roles, and whose expressed genes
  // satisfy the side's match mode (any ticked / all ticked)
  const genePass = (g, f, mode) => (mode === "all" ? f.size > 0 && g.length === f.size : g.length > 0);
  const rolePass = (cell, rf) => rolesOf(cell).some((r) => rf.has(r));
  const res = [];
  for (const r of state.results) {
    const na = state.conn.cells[r.a], nb = state.conn.cells[r.b];
    if (!n0.has(na) || !n1.has(nb)) continue;
    if (!rolePass(na, rf0) || !rolePass(nb, rf1)) continue;
    const gA = [...r.genesA].filter((g) => f0.has(g));
    const gB = [...r.genesB].filter((g) => f1.has(g));
    if (!free1 && !genePass(gA, f0, state.geneMode[0])) continue;
    if (!free2 && !genePass(gB, f1, state.geneMode[1])) continue;
    res.push({ a: r.a, b: r.b, chemFwd: r.chemFwd, chemRev: r.chemRev, elec: r.elec, gA, gB });
  }
  state.viewResults = res;

  const totalW = (r) => r.chemFwd + r.chemRev + r.elec;
  const key = state.sortKey;
  res.sort((x, y) => {
    let d = 0;
    if (key === "conn") d = totalW(x) - totalW(y);
    else if (key === "n1") d = state.conn.cells[x.a].localeCompare(state.conn.cells[y.a]);
    else if (key === "n2") d = state.conn.cells[x.b].localeCompare(state.conn.cells[y.b]);
    return d * state.sortDir;
  });
  updateSortIndicators();
  updateFilterButtons();

  const filterActive = geneFilterActive(0) || geneFilterActive(1) ||
    n0.size < state.neuronOptions[0].length || n1.size < state.neuronOptions[1].length ||
    roleFilterActive(0) || roleFilterActive(1);
  const summary = $("#summary");
  const n1classes = cls1.size, n2classes = cls2.size;
  const side1 = free1 ? "Neuron 1: any connected neuron"
    : `Neuron 1 genes matched ${n1classes} neuron class${n1classes === 1 ? "" : "es"}`;
  const side2 = free2 ? "Neuron 2: any connected neuron"
    : `Neuron 2 genes matched ${n2classes} class${n2classes === 1 ? "" : "es"}`;
  const dsLabel = escapeHTML(state.meta.expression.datasets[state.exprDs].label);
  const filterNote = filterActive ? ` · filters on (${state.results.length} pairs total)` : "";
  if (res.length) {
    summary.innerHTML = `<b>${res.length}</b> connected neuron pair${res.length === 1 ? "" : "s"} found` +
      `<span class="sub">${side1} · ${side2} · ` +
      `${escapeHTML(state.meta.connectomes[state.connKey].label)} · ${dsLabel}${filterNote}</span>`;
  } else if (filterActive && state.results.length) {
    summary.innerHTML = `<b>No pairs match the selected filters</b>` +
      `<span class="sub">${state.results.length} pair${state.results.length === 1 ? "" : "s"} available — tick more genes, neurons or roles in the column filters (funnel icons).</span>`;
  } else {
    summary.innerHTML = `<b>No connected pairs found</b>` +
      `<span class="sub">${side1} · ${side2} · ` +
      `Try a more permissive expression dataset or a lower minimum weight.</span>`;
  }

  // warnings
  const warns = [];
  const noExpr1 = state.picks[0].filter((g) => !state.expr.geneToClasses[g]?.length);
  const noExpr2 = state.picks[1].filter((g) => !state.expr.geneToClasses[g]?.length);
  if (noExpr1.length) warns.push(`Not expressed in any neuron class in this dataset: ${escapeHTML(noExpr1.join(", "))} (Neuron 1)`);
  if (noExpr2.length) warns.push(`Not expressed in any neuron class in this dataset: ${escapeHTML(noExpr2.join(", "))} (Neuron 2)`);
  if (free1) warns.push("Neuron 1 has no genes entered — every connected partner is shown (no expression constraint on Neuron 1).");
  if (free2) warns.push("Neuron 2 has no genes entered — every connected partner is shown (no expression constraint on Neuron 2).");
  const awcUsed = res.some((r) => {
    const ca = state.conn.classOf[state.conn.cells[r.a]] || [];
    const cb = state.conn.classOf[state.conn.cells[r.b]] || [];
    return [...ca, ...cb].some((c) => c.startsWith("AWC_"));
  });
  if (awcUsed) warns.push("AWC_ON / AWC_OFF expression is assigned to both AWCL and AWCR (left/right AWC asymmetry is not resolved in the connectome).");
  $("#warnings").innerHTML = warns.map((w) => `<div class="warn">${w}</div>`).join("");

  const tbody = $("#resulttable tbody");
  tbody.innerHTML = "";
  const MAXROWS = 1000;
  for (const r of res.slice(0, MAXROWS)) {
    const tr = document.createElement("tr");
    const connBits = [];
    if (r.chemFwd) connBits.push(`<span class="badge chem">chemical → ${r.chemFwd}</span>`);
    if (r.chemRev) connBits.push(`<span class="badge chem">← chemical ${r.chemRev}</span>`);
    if (r.elec) connBits.push(`<span class="badge elec">electrical ⇄ ${r.elec}</span>`);
    tr.innerHTML =
      `<td>${cellHTML(r.a)}</td>` +
      `<td class="genes">${escapeHTML(r.gA.join(", "))}</td>` +
      `<td class="conn"><div class="conn-flex">${wiringSVG(r)}<span>${connBits.join("")}</span></div></td>` +
      `<td>${cellHTML(r.b)}</td>` +
      `<td class="genes">${escapeHTML(r.gB.join(", "))}</td>`;
    tbody.appendChild(tr);
  }
  if (res.length > MAXROWS) {
    const tr = document.createElement("tr");
    tr.innerHTML = `<td colspan="5" class="empty-result">Showing first ${MAXROWS} of ${res.length} pairs — download the CSV for the full list.</td>`;
    tbody.appendChild(tr);
  }
  $("#results").classList.remove("hidden");
  if (scroll) $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------------- column filters (genes + neurons, Excel-style) ---------------- */

let colFilterCtx = null;  // {kind: "gene"|"neuron", side: 0|1} while the popup is open

function geneFilterActive(side) {
  const picks = state.picks[side];
  if (!picks.length) return false;
  // "all" mode restricts to co-expressing cells even when every gene is ticked
  return state.geneFilter[side].size < picks.length || state.geneMode[side] === "all";
}

function roleFilterActive(side) {
  return state.roleFilter[side].size < ALL_ROLES.length;
}

function updateFilterButtons() {
  document.querySelectorAll(".gf-btn").forEach((btn) => {
    const side = +btn.dataset.side;
    if (btn.dataset.kind === "gene") {
      btn.disabled = state.picks[side].length === 0;
      btn.classList.toggle("on", geneFilterActive(side));
    } else {
      const total = state.neuronOptions[side].length;
      btn.disabled = total === 0;
      const narrowed = total > 0 && state.neuronFilter[side].size < total;
      btn.classList.toggle("on", narrowed || roleFilterActive(side));
    }
  });
}

function buildColFilter(kind, side) {
  const pop = $("#colfilter");
  const isGene = kind === "gene";
  const checkedSet = isGene ? state.geneFilter[side] : state.neuronFilter[side];

  // option list: every value appearing in this column of the full result set,
  // with the number of pairs it appears in
  const counts = new Map();
  const roleCounts = new Map();
  if (isGene) {
    state.picks[side].forEach((g) => counts.set(g, 0));
    for (const r of state.results) {
      for (const g of (side === 0 ? r.genesA : r.genesB)) {
        if (counts.has(g)) counts.set(g, counts.get(g) + 1);
      }
    }
  } else {
    for (const r of state.results) {
      const name = state.conn.cells[side === 0 ? r.a : r.b];
      counts.set(name, (counts.get(name) || 0) + 1);
      for (const role of rolesOf(name)) roleCounts.set(role, (roleCounts.get(role) || 0) + 1);
    }
  }
  const options = isGene ? state.picks[side] : state.neuronOptions[side];

  pop.setAttribute("aria-label", `Filter Neuron ${side + 1} ${isGene ? "genes" : "neurons"}`);
  let html = `<div class="gf-head">Show ${isGene ? "genes" : "neurons"} — Neuron ${side + 1}</div>`;
  if (isGene) {
    const mode = state.geneMode[side];
    html += `<div class="gf-mode" role="radiogroup" aria-label="Gene match mode">` +
      `<label title="Show neurons expressing at least one ticked gene (OR)"><input type="radio" name="gf-mode-${side}" value="any"${mode === "any" ? " checked" : ""}> Any ticked gene</label>` +
      `<label title="Show only neurons expressing every ticked gene (AND)"><input type="radio" name="gf-mode-${side}" value="all"${mode === "all" ? " checked" : ""}> All ticked genes</label>` +
      `</div>`;
  }
  if (!isGene) {
    html += `<div class="gf-roles" role="group" aria-label="Filter by neuron role">` +
      `<span class="gf-roles-label">Role</span>`;
    for (const r of ALL_ROLES) {
      const checked = state.roleFilter[side].has(r) ? " checked" : "";
      html += `<label class="gf-role" title="Show neurons with this role">` +
        `<input type="checkbox" data-role="${r}"${checked}>` +
        `<span class="role ${r}">${escapeHTML(ROLE_LABEL[r] || r)}</span>` +
        `<span class="gf-count">${roleCounts.get(r) || 0}</span></label>`;
    }
    html += `</div>`;
    html += `<input type="text" class="gf-search" placeholder="Search neurons…" autocomplete="off" spellcheck="false" aria-label="Search neurons">`;
  }
  html += `<div class="gf-actions"><button type="button" data-act="all">Select all</button>` +
    `<button type="button" data-act="none">Clear</button></div><div class="gf-list">`;
  for (const value of options) {
    const checked = checkedSet.has(value) ? " checked" : "";
    html += `<label class="gf-item${isGene ? "" : " neuron"}"><input type="checkbox" data-value="${escapeHTML(value)}"${checked}>` +
      `<span class="gf-name">${escapeHTML(value)}</span><span class="gf-count">${counts.get(value) || 0}</span></label>`;
  }
  html += "</div>";
  if (!isGene) html += `<div class="gf-empty hidden">No neurons match your search.</div>`;
  pop.innerHTML = html;

  const rerender = () => renderResults(classGeneMap(state.picks[0]), classGeneMap(state.picks[1]), false);
  pop.querySelectorAll(`input[name="gf-mode-${side}"]`).forEach((radio) => {
    radio.addEventListener("change", () => {
      if (radio.checked) { state.geneMode[side] = radio.value; rerender(); }
    });
  });
  const boxes = [...pop.querySelectorAll(".gf-list input[type=checkbox]")];
  boxes.forEach((cb) => {
    cb.addEventListener("change", () => {
      if (cb.checked) checkedSet.add(cb.dataset.value); else checkedSet.delete(cb.dataset.value);
      rerender();
    });
  });
  // role checkboxes (neuron popup only) filter independently of the neuron list
  pop.querySelectorAll("input[data-role]").forEach((cb) => {
    cb.addEventListener("change", () => {
      if (cb.checked) state.roleFilter[side].add(cb.dataset.role);
      else state.roleFilter[side].delete(cb.dataset.role);
      rerender();
    });
  });

  // Select all / Clear act on the currently listed items (search-matched only when searching)
  const allBtn = pop.querySelector("[data-act=all]");
  const noneBtn = pop.querySelector("[data-act=none]");
  const visibleBoxes = () => boxes.filter((cb) => !cb.closest(".gf-item").classList.contains("hidden"));
  allBtn.addEventListener("click", () => {
    visibleBoxes().forEach((cb) => { cb.checked = true; checkedSet.add(cb.dataset.value); });
    rerender();
  });
  noneBtn.addEventListener("click", () => {
    visibleBoxes().forEach((cb) => { cb.checked = false; checkedSet.delete(cb.dataset.value); });
    rerender();
  });

  const search = pop.querySelector(".gf-search");
  if (search) {
    const empty = pop.querySelector(".gf-empty");
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      let shown = 0;
      boxes.forEach((cb) => {
        const hit = !q || cb.dataset.value.toLowerCase().includes(q);
        cb.closest(".gf-item").classList.toggle("hidden", !hit);
        if (hit) shown++;
      });
      empty.classList.toggle("hidden", shown > 0);
      allBtn.textContent = q ? "Select matches" : "Select all";
      noneBtn.textContent = q ? "Clear matches" : "Clear";
    });
  }
}

function openColFilter(kind, side, btn) {
  colFilterCtx = { kind, side };
  buildColFilter(kind, side);
  const pop = $("#colfilter");
  pop.classList.remove("hidden");
  const r = btn.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = Math.max(8, Math.min(r.left, window.innerWidth - pw - 8));
  let top = r.bottom + 4;
  if (top + ph > window.innerHeight - 8) top = Math.max(8, r.top - ph - 4);
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
  btn.setAttribute("aria-expanded", "true");
  const search = pop.querySelector(".gf-search");
  if (search) search.focus();
}

function closeColFilter() {
  $("#colfilter").classList.add("hidden");
  document.querySelectorAll(".gf-btn").forEach((b) => b.setAttribute("aria-expanded", "false"));
  colFilterCtx = null;
}

function csvField(v) {
  let s = String(v);
  // Prefix a quote to neutralize spreadsheet formula injection (leading = + - @).
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

function exportCSV() {
  const role = (idx) => rolesOf(state.conn.cells[idx]).map((r) => ROLE_LABEL[r] || r).join("; ");
  const header = ["Neuron1", "Neuron1_class", "Neuron1_role", "Neuron1_genes", "Neuron2", "Neuron2_class", "Neuron2_role", "Neuron2_genes", "chemical_N1_to_N2", "chemical_N2_to_N1", "electrical"];
  const lines = [header.map(csvField).join(",")];
  for (const r of state.viewResults) {
    const an = state.conn.cells[r.a], bn = state.conn.cells[r.b];
    lines.push([
      an, (state.conn.classOf[an] || []).join("/"), role(r.a), r.gA.join(";"),
      bn, (state.conn.classOf[bn] || []).join("/"), role(r.b), r.gB.join(";"),
      r.chemFwd, r.chemRev, r.elec,
    ].map(csvField).join(","));
  }
  const blob = new Blob([lines.join("\n")], { type: "text/csv" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `gene_connect_${state.connKey}_${state.exprDs}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* ---------------- shareable URL ---------------- */

function stateToHash() {
  const p = new URLSearchParams();
  p.set("c", $("#connectome").value);
  p.set("e", $("#threshold").value);
  p.set("s", $("#syntype").value);
  p.set("w", $("#minweight").value);
  if ($("#bothdirs").checked) p.set("d", "1");
  if (state.picks[0].length) p.set("g1", state.picks[0].join(","));
  if (state.picks[1].length) p.set("g2", state.picks[1].join(","));
  return "#" + p.toString();
}

function applyHash() {
  const h = location.hash.replace(/^#/, "");
  if (!h) return false;
  const p = new URLSearchParams(h);
  const c = p.get("c"), e = p.get("e");
  if (c && state.meta.connectomes[c]) $("#connectome").value = c;
  if (e && state.meta.expression.datasets[e]) $("#threshold").value = e;
  const s = p.get("s"); if (["both", "c", "e"].includes(s)) $("#syntype").value = s;
  const w = p.get("w"); if (["1", "3", "5"].includes(w)) $("#minweight").value = w;
  $("#bothdirs").checked = p.get("d") === "1";
  const g1 = (p.get("g1") || "").split(",").filter(Boolean);
  const g2 = (p.get("g2") || "").split(",").filter(Boolean);
  state.picks[0] = g1.filter((g) => state.geneSet.has(g));
  state.picks[1] = g2.filter((g) => state.geneSet.has(g));
  renderChips(0); renderChips(1); updateSearchButton();
  return state.picks[0].length > 0 || state.picks[1].length > 0;
}

/* ---------------- wiring ---------------- */

async function boot() {
  setStatus("Loading data…", true);
  [state.meta, state.genes, state.neuronInfo] = await Promise.all([
    loadJSON("data/meta.json"),
    loadJSON("data/genes.json"),
    loadJSON("data/neuron_info.json").catch(() => ({})),
  ]);
  state.geneSet = new Set(state.genes);
  initSelectors();
  const hadPicks = applyHash();
  await Promise.all([
    ensureExpression($("#threshold").value),
    ensureConnectome($("#connectome").value),
  ]);
  setStatus("", false);
  setupGeneBox(0);
  setupGeneBox(1);
  setupTooltip();
  updateSortIndicators();
  updateFilterButtons();

  $("#connectome").addEventListener("change", (e) => ensureConnectome(e.target.value).catch((err) => showError(err.message)));
  $("#threshold").addEventListener("change", (e) => ensureExpression(e.target.value).catch((err) => showError(err.message)));
  $("#search").addEventListener("click", runSearch);
  $("#export").addEventListener("click", exportCSV);
  $("#copylink").addEventListener("click", async () => {
    const url = location.href.split("#")[0] + stateToHash();
    try {
      await navigator.clipboard.writeText(url);
      flashStatus("Link copied to clipboard");
    } catch {
      window.prompt("Copy this link:", url);
    }
  });
  $("#clear").addEventListener("click", () => {
    state.picks = [[], []];
    state.geneFilter = [new Set(), new Set()];
    state.geneMode = ["any", "any"];
    state.neuronFilter = [new Set(), new Set()];
    state.neuronOptions = [[], []];
    state.roleFilter = [new Set(ALL_ROLES), new Set(ALL_ROLES)];
    state.results = [];
    state.viewResults = [];
    renderChips(0); renderChips(1);
    updateSearchButton();
    updateFilterButtons();
    closeColFilter();
    clearError();
    $("#results").classList.add("hidden");
    history.replaceState(null, "", location.pathname + location.search);
  });
  document.querySelectorAll(".gf-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();  // don't trigger the column's sort handler
      const side = +btn.dataset.side;
      const kind = btn.dataset.kind;
      if (colFilterCtx && colFilterCtx.kind === kind && colFilterCtx.side === side &&
          !$("#colfilter").classList.contains("hidden")) { closeColFilter(); return; }
      document.querySelectorAll(".gf-btn").forEach((b) => b.setAttribute("aria-expanded", "false"));
      openColFilter(kind, side, btn);
    });
  });
  document.addEventListener("click", (e) => {
    if (!e.target.closest("#colfilter") && !e.target.closest(".gf-btn")) closeColFilter();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeColFilter(); });
  document.querySelectorAll("th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const k = th.dataset.sort;
      if (state.sortKey === k) state.sortDir *= -1;
      else { state.sortKey = k; state.sortDir = k === "conn" ? -1 : 1; }
      if (state.results.length) renderResults(classGeneMap(state.picks[0]), classGeneMap(state.picks[1]));
      updateSortIndicators();
    });
  });

  if (hadPicks) runSearch();
}

boot().catch((err) => {
  document.body.insertAdjacentHTML(
    "afterbegin",
    `<div class="warn" style="margin:1rem">Failed to load data files: ${escapeHTML(err.message)}. ` +
    `If you opened index.html directly from disk, serve the folder over HTTP instead (see README).</div>`
  );
});
