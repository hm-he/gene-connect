# Gene Connect

Find connected *C. elegans* neuron pairs by gene expression.

You give it genes for two neurons; it tells you
which connected neuron pairs express them, and how the two neurons are connected
(chemical synapses and/or electrical gap junctions, with weights).

## What it does

- **Two-sided gene query** — enter one or more genes for "Neuron 1" (source) and
  "Neuron 2" (target). The app finds every pair of synaptically connected neurons
  where Neuron 1 expresses any of your source genes and Neuron 2 expresses any of
  your target genes.
- **Dataset choice**
  - Connectome: adult hermaphrodite or adult male (Cook et al. 2019, whole-animal).
  - Expression: CeNGEN L4 hermaphrodite atlas at four stringency thresholds
    (1 = most permissive … 4 = most stringent; 2 is the community standard), or the
    newer CeNGEN **adult** integrated atlases (hermaphrodite or male).
- **Synapse type filter** — chemical only, electrical (gap junction) only, or both.
- **Minimum synapse weight** — ≥1, ≥3 (Cook et al. significance standard), or ≥5.
- **Autocomplete** — gene suggestions (with the number of expressing neuron classes)
  appear as you type; add multiple genes per neuron as chips.
- **Results table** — for each connected pair:
  - neuron names with **role badges** (sensory / interneuron / motor neuron); a
    neuron can carry several badges when WormAtlas lists more than one role,
  - a **mini wiring diagram** (chemical arrows scaled by weight, dashed for the
    reverse direction, amber double-headed line for gap junctions) plus numeric
    badges (`chemical → w`, `← chemical w`, `electrical ⇄ w`),
  - which of your genes each neuron expresses,
  - sortable columns, exportable to CSV (includes role columns).
- **Excel-style column filters** — funnel icons on the Neuron 1 / Neuron 2 and
  "Genes expressed" columns open a checkbox list of that column's values (with pair
  counts); only ticked values are shown. The neuron popups also have a **role filter**
  (sensory / interneuron / motor / other) so you can keep only neurons of the chosen
  roles, independently on each side. Neuron lists have a search box with
  "Select matches / Clear matches". The gene filter matches **any** ticked gene (OR)
  or **all** ticked genes (AND, to find co-expressing cells). Filters apply to the
  table and to the CSV export.
- **Neuron info tooltips** — hover a neuron name to see its description from
  WormAtlas; click the name to open its WormAtlas page in a new tab.
- Optional **search both directions** for when pre/post assignment doesn't matter.

## Run it locally

The app is a fully static website — no backend — but browsers block `fetch()` from
`file://`, so serve the folder over HTTP:

```bash
cd web
python -m http.server 8642
# then open http://localhost:8642/
```

## Deploy it on your website

Copy the **contents of `web/`** (`index.html`, `style.css`, `app.js`, and the
`data/` folder, ~16 MB total) to any static web space:

- a folder on your lab/institute web server (all paths are relative, so it works
  in a subfolder such as `yoursite.org/gene-connect/`),
- GitHub Pages, Netlify, Vercel, etc.

No server-side code, database, or build step is required.

## Data sources

| Data | Source | Files |
|---|---|---|
| Connectome adjacency matrices (hermaphrodite & male, chemical + gap junction, corrected July 2020) + neuron role table | Cook et al., *Nature* 2019 via [WormWiring](https://wormwiring.org/pages/adjacency.html) | `data/raw/si5_github.xlsx` |
| Thresholded L4 single-cell expression matrices (thresholds 1–4) | CeNGEN / Taylor et al., *Cell* 2021 via [cengen.org/downloads](https://www.cengen.org/downloads/) | `data/raw/021821_*.csv` |
| Adult integrated reference expression (hermaphrodite & male) | CeNGEN [cengen-reference-data](https://github.com/cengenproject/cengen-reference-data) | `data/raw/adult_{herm,male}.rds` |
| Neuron descriptions (hover tooltips) and role fallback for male-specific neurons | [WormAtlas](https://www.wormatlas.org/neurons/IndividualNeurons/frameset.html) | `web/data/neuron_info.json` (scraped) |

Processing notes:

- Connectome weights are EM serial-section counts; gap-junction matrices are used
  in their symmetric (undirected) form.
- CeNGEN expression is measured per neuron **class**; every cell of a class shares
  the class profile. Connectome cell names are mapped to CeNGEN classes
  (`ADAL → ADA`, `IL2DL → IL2_DV`, `VD01/DD01 → VD_DD`, `ASEL/ASER` kept separate,
  `AWCL/AWCR → AWC_ON + AWC_OFF`, …).
- The **adult** atlases use a transparent detection rule — a gene counts as
  expressed in a class when detected in ≥1% of its cells — because CeNGEN
  publishes no official threshold calls for them. Classes renamed in the adult
  atlas are bridged by an alias map (`VD_DD → VD + DD`, `IL1 → IL1_DV + IL1_LR`,
  `SDQ → SDQL + SDQR`, `ALN/PLN → ALN_PLN`).
- With the **adult male** atlas, male-specific neurons are searchable:
  `CEMDL → CEM`, `CP01–CP04 → CP1-4`, ray neurons → `R4A`, `R5A`, …; ray subtypes
  CeNGEN could not annotate confidently are pooled and suffixed “?”
  (`R1B_R4B_R7B?`, …). A handful (R1A, R2A, R3A, R6A, PCB, SPC, PVZ, DVE, DVF)
  are absent from the atlas and never match; non-neuronal cells (muscles,
  epithelia) have no expression data.
- Role badges combine the Cook et al. SI5 `neurons` sheet classification with every
  role mentioned in the WormAtlas neuron type, so a neuron WormAtlas describes with
  several roles (e.g. proprioceptive motor neurons, or interneuron + motor) shows all
  of them. The hover tooltip and CSV give the full WormAtlas type text.

## Regenerating the JSON data

```bash
pip install pandas openpyxl rdata
python scripts/scrape_wormatlas.py    # WormAtlas -> web/data/neuron_info.json
python scripts/build_adult_expr.py    # adult RDS -> web/data/expression_adult_*.json
python scripts/build_data.py          # everything -> web/data/*.json
```

On memory-constrained Windows machines, run the Python scripts with single
threads to avoid numpy/pandas allocation failures:

```bash
MKL_NUM_THREADS=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 NUMEXPR_NUM_THREADS=1 \
  python scripts/build_data.py
```

## Project layout

```
Gene Connect/
├── web/                      # the deployable static site
│   ├── index.html
│   ├── style.css
│   ├── app.js
│   └── data/                 # generated JSON (what the browser loads)
├── scripts/
│   ├── build_data.py         # raw data -> web/data JSON (connectome, roles, meta, genes)
│   ├── build_adult_expr.py   # CeNGEN adult RDS -> expression_adult_*.json
│   └── scrape_wormatlas.py   # WormAtlas neuron pages -> neuron_info.json
└── data/raw/                 # downloaded source files
```
