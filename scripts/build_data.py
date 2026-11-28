"""Build web-ready JSON data for Gene Connect.

Inputs (data/raw/):
  - si5_github.xlsx          Cook et al. 2019 SI5 connectome adjacency matrices
                             (corrected July 2020; whole-animal, hermaphrodite & male;
                             the "neurons" sheet supplies neuron role labels)
  - 021821_*_thresholdN.csv  CeNGEN thresholded expression matrices (Taylor et al. 2021)
  - web/data/expression_adult_{herm,male}.json
                             pre-built by build_adult_expr.py from the CeNGEN adult
                             integrated reference atlas (>=1% of cells rule)
  - web/data/neuron_info.json  WormAtlas neuron descriptions (scrape_wormatlas.py)

Outputs (web/data/):
  - meta.json                dataset descriptions and stats
  - genes.json               sorted gene list for autocomplete (union of all datasets)
  - expression_t{1..4}.json  gene -> [class indices] at each CeNGEN threshold
  - connectome_herm.json     adult hermaphrodite edges + cell->class map + roles
  - connectome_male.json     adult male edges + cell->class map + roles
"""

import json
import os
import re

import pandas as pd

RAW = os.path.join(os.path.dirname(__file__), "..", "data", "raw")
OUT = os.path.join(os.path.dirname(__file__), "..", "web", "data")
XLSX = os.path.join(RAW, "si5_github.xlsx")
NEURON_INFO = os.path.join(OUT, "neuron_info.json")

EXPR_FILES = {
    1: "021821_liberal_threshold1.csv",
    2: "021821_medium_threshold2.csv",
    3: "021821_conservative_threshold3.csv",
    4: "021821_stringent_threshold4.csv",
}

# Cook SI5 "neurons" sheet Function values -> (coarse role, detail label)
ROLE_MAP = {
    "sensory": ("sensory", "sensory neuron"),
    "interneurons": ("inter", "interneuron"),
    "head motor neurons": ("motor", "head motor neuron"),
    "sublateral motor neurons": ("motor", "sublateral motor neuron"),
    "body motor neurons": ("motor", "body motor neuron"),
    "sex specific motor neurons": ("motor", "sex-specific motor neuron"),
}

# Coarse role keys, in display order. A neuron may carry several roles at once
# (WormAtlas lists e.g. "Interneuron, motor neuron" or proprioceptive motor neurons).
ROLE_ORDER = ["sensory", "inter", "motor", "other"]


def parse_wa_roles(type_text):
    """Extract the set of coarse roles mentioned in a WormAtlas 'Type' string.
    Proprioceptive neurons are sensory; 'inter' matches interneuron."""
    tl = type_text.lower()
    found = set()
    if "sensory" in tl or "propriocept" in tl:
        found.add("sensory")
    if "motor" in tl:
        found.add("motor")
    if "inter" in tl:
        found.add("inter")
    return found

# classOf (L4 naming) -> adult-atlas class names, for renamed/merged classes
ADULT_ALIAS = {
    "VD_DD": ["VD", "DD"],
    "IL1": ["IL1_DV", "IL1_LR"],
    "SDQ": ["SDQL", "SDQR"],
    "ALN": ["ALN_PLN"],
    "PLN": ["ALN_PLN"],
}


def load_matrix(sheet, name_row, name_col):
    """Return (rownames, colnames, numeric matrix). Sheets may be rectangular
    (e.g. muscle columns have no rows) and contain blank banner rows."""
    d = pd.read_excel(XLSX, sheet_name=sheet, header=None)
    colnames = [str(c).strip() for c in d.iloc[name_row, name_col:] if pd.notna(c)]
    data = d.iloc[name_row + 1:, :].reset_index(drop=True)
    keep = [i for i, v in enumerate(data.iloc[:, name_col]) if pd.notna(v)]
    data = data.iloc[keep, :].reset_index(drop=True)
    rownames = [str(v).strip() for v in data.iloc[:, name_col]]
    mat = data.iloc[:, name_col:name_col + len(colnames)].apply(
        pd.to_numeric, errors="coerce"
    )
    return rownames, colnames, mat.fillna(0).values


def edges_from_matrix(rownames, colnames, m, symmetric):
    """Extract (pre, post, weight) edge list; upper triangle if symmetric."""
    if symmetric and rownames != colnames:
        raise ValueError("symmetric sheet is not square")
    edges = []
    for i, a in enumerate(rownames):
        for j, b in enumerate(colnames):
            if symmetric and j < i:
                continue
            w = m[i][j]
            if w > 0:
                edges.append((a, b, int(w)))
    return edges


# ---------------------------------------------------------------- cell -> class
def cell_to_classes(cell, cengen_classes):
    """Map a connectome cell name to CeNGEN expression class name(s)."""
    if cell in cengen_classes:  # exact (ASEL, ASER, DA9, VA12, DB01, VB01, VB02, I1..)
        return [cell]
    if cell in ("AWCL", "AWCR"):
        return ["AWC_ON", "AWC_OFF"]
    special = {
        "IL2DL": "IL2_DV", "IL2DR": "IL2_DV", "IL2VL": "IL2_DV", "IL2VR": "IL2_DV",
        "IL2L": "IL2_LR", "IL2R": "IL2_LR",
        "RMDDL": "RMD_DV", "RMDDR": "RMD_DV", "RMDVL": "RMD_DV", "RMDVR": "RMD_DV",
        "RMDL": "RMD_LR", "RMDR": "RMD_LR",
        "RMEDL": "RME_DV", "RMEDR": "RME_DV", "RMEVL": "RME_DV", "RMEVR": "RME_DV",
        "RMEL": "RME_LR", "RMER": "RME_LR",
        "VC04": "VC_4_5", "VC05": "VC_4_5",
    }
    if cell in special:
        return [special[cell]]
    if re.fullmatch(r"(VD|DD)\d\d", cell):
        return ["VD_DD"]
    if re.fullmatch(r"DA\d\d", cell):
        return ["DA"] if cell != "DA09" else ["DA9"]
    if re.fullmatch(r"VA\d\d", cell):
        return ["VA"] if cell != "VA12" else ["VA12"]
    if re.fullmatch(r"DB\d\d", cell):
        return ["DB"] if cell != "DB01" else ["DB01"]
    if re.fullmatch(r"VB\d\d", cell):
        return ["VB"] if cell not in ("VB01", "VB02") else [cell]
    base = re.sub(r"\d+$", "", cell)       # AS01 -> AS, VC01 -> VC
    if base in cengen_classes:
        return [base]
    # dorsal/ventral/left/right variants: CEPDL -> CEP, RMED -> RME_DV
    dv = {"RMED": "RME_DV", "RMEV": "RME_DV", "RMDD": "RMD_DV", "RMDV": "RMD_DV"}
    if cell in dv:
        return [dv[cell]]
    base_lr = re.sub(r"(DL|DR|VL|VR|D|V|L|R)$", "", cell)
    if base_lr in cengen_classes:
        return [base_lr]
    for suf in ("L", "R", "DL", "DR", "VL", "VR", "D", "V"):
        if cell.endswith(suf) and cell[:-len(suf)] in cengen_classes:
            return [cell[:-len(suf)]]
    return []


# ---------------------------------------------------------------- neuron roles
def wa_class(cell, info):
    """Map a connectome cell name to its WormAtlas class key. Mirrors waClass()
    in web/app.js — keep the two in sync."""
    if cell in info:
        return cell
    # shortest suffix first: SPDL -> SPD (not SP), RMDDL -> RMD
    for suf in ("L", "R", "D", "V", "DL", "DR", "VL", "VR"):
        if cell.endswith(suf) and cell[:-len(suf)] in info:
            return cell[:-len(suf)]
    base = re.sub(r"(DL|DR|VL|VR|L|R|D|V)$", "", cell)
    return re.sub(r"\d+$", "", base)


def build_roles(cells, info):
    """cell -> {r: [roles in ROLE_ORDER], d: detail} for each connectome cell.

    Roles are the union of the curated Cook SI5 'neurons' sheet classification
    and every role mentioned in the WormAtlas 'Type' text, so neurons that
    WormAtlas describes with more than one role (e.g. proprioceptive motor
    neurons, interneuron + motor) carry all of them. The detail string prefers
    the richer WormAtlas text and falls back to the Cook label."""
    sheet = pd.read_excel(XLSX, sheet_name="neurons")
    by_cell = {}
    for _, row in sheet.iterrows():
        by_cell[str(row["Name"]).strip()] = str(row["Function"]).strip().lower()
    roles = {}
    for cell in cells:
        func = by_cell.get(cell)
        cook_r, cook_d = ROLE_MAP.get(func, (None, None))
        t = (info.get(wa_class(cell, info)) or {}).get("type", "")
        rset = parse_wa_roles(t)
        if cook_r:
            rset.add(cook_r)
        if not rset:
            if not t:
                continue  # no classification at all; the app treats this as "other"
            rset.add("other")
        ordered = [r for r in ROLE_ORDER if r in rset]
        roles[cell] = {"r": ordered, "d": t or cook_d or ""}
    return roles


# ----------------------- male-only cells -> adult male CeNGEN atlas classes ----
# Ray neurons the atlas could not annotate confidently are pooled with "?"
MALE_RAY_MAP = {
    "R1B": "R1B_R4B_R7B?", "R4B": "R1B_R4B_R7B?", "R7B": "R1B_R4B_R7B?",
    "R2B": "R2B?", "R3B": "R3B_R9B?", "R9B": "R3B_R9B?",
    "R5B": "R5B?", "R8A": "R8A?", "R8B": "R8B?",
}


def male_adult_classes(cell, adult_classes):
    """Adult-male CeNGEN atlas classes for male-specific cells that have no
    counterpart in the L4 hermaphrodite atlas (ray, copulatory, etc.)."""
    if cell in adult_classes:
        return [cell]
    m = re.fullmatch(r"CA0(\d)", cell)
    if m:
        n = int(m.group(1))
        grp = "CA1-4" if n <= 4 else "CA5-6" if n <= 6 else "CA7" if n == 7 else "CA8-9"
        return [grp] if grp in adult_classes else []
    m = re.fullmatch(r"CP0(\d)", cell)
    if m:
        n = int(m.group(1))
        grp = {9: "CP9"}.get(n) or ("CP1-4" if n <= 4 else "CP5-6" if n <= 6 else "CP7-8")
        return [grp] if grp in adult_classes else []
    m = re.fullmatch(r"(R\d[AB])[LR]", cell)
    if m and m.group(1) in MALE_RAY_MAP and MALE_RAY_MAP[m.group(1)] in adult_classes:
        return [MALE_RAY_MAP[m.group(1)]]
    # shortest suffix first: SPDL -> SPD, CEMDL -> CEM, GLRVL -> GLR
    for suf in ("L", "R", "D", "V", "DL", "DR", "VL", "VR"):
        if cell.endswith(suf):
            base = cell[:-len(suf)]
            if base in adult_classes:
                return [base]
            if base + "?" in adult_classes:  # tentative annotation, e.g. HOB?
                return [base + "?"]
    base = re.sub(r"(DL|DR|VL|VR|L|R|D|V)$", "", cell)
    base = re.sub(r"\d+$", "", base)
    if base in adult_classes:
        return [base]
    if base + "?" in adult_classes:
        return [base + "?"]
    return []


def main():
    os.makedirs(OUT, exist_ok=True)

    # ---- expression data ------------------------------------------------
    expr = pd.read_csv(os.path.join(RAW, EXPR_FILES[2]))
    classes = [c for c in expr.columns if c not in ("Unnamed: 0", "gene_name", "Wormbase_ID")]
    genes = expr["gene_name"].tolist()
    print(f"{len(classes)} CeNGEN classes, {len(genes)} genes")

    with open(NEURON_INFO) as f:
        neuron_info = json.load(f)

    adult_classes = {}
    all_genes = set(genes)
    for tag in ("herm", "male"):
        with open(os.path.join(OUT, f"expression_adult_{tag}.json")) as f:
            payload = json.load(f)
        adult_classes[tag] = set(payload["classes"])
        all_genes.update(payload["geneToClasses"].keys())
    with open(os.path.join(OUT, "genes.json"), "w") as f:
        json.dump(sorted(all_genes), f, separators=(",", ":"))
    print(f"{len(all_genes)} genes in autocomplete list (union of all datasets)")

    for thr, fname in EXPR_FILES.items():
        df = pd.read_csv(os.path.join(RAW, fname))
        index = {}
        for cls_i, cls in enumerate(classes):
            mask = df[cls].fillna(0) > 0
            for g in df.loc[mask, "gene_name"]:
                index.setdefault(g, []).append(cls_i)
        payload = {"classes": classes, "geneToClasses": index}
        with open(os.path.join(OUT, f"expression_t{thr}.json"), "w") as f:
            json.dump(payload, f, separators=(",", ":"))
        n_pairs = sum(len(v) for v in index.values())
        print(f"threshold {thr}: {len(index)} expressed genes, {n_pairs} gene-class pairs")

    # ---- connectome data -------------------------------------------------
    datasets = {
        "herm": [
            ("hermaphrodite chemical", 0, 0, "c", False),
            ("hermaphrodite gap jn symmetric", 0, 0, "e", True),
        ],
        "male": [
            ("male chemical", 2, 2, "c", False),
            ("male gap jn symmetric", 2, 2, "e", True),
        ],
    }
    stats = {}
    for key, sheets in datasets.items():
        all_edges = []
        cells = []
        for sheet, nr, nc, typ, sym in sheets:
            rn, cn, m = load_matrix(sheet, nr, nc)
            for c in rn + cn:
                if c not in cells:
                    cells.append(c)
            all_edges += [(a, b, typ, w) for a, b, w in edges_from_matrix(rn, cn, m, sym)]
        cell_idx = {c: i for i, c in enumerate(cells)}
        class_of = {c: cell_to_classes(c, classes) for c in cells}
        if key == "male":
            # male-specific cells absent from the L4 atlas get adult-atlas classes
            for c in cells:
                if not class_of[c]:
                    class_of[c] = male_adult_classes(c, adult_classes["male"])
        unmapped = [c for c, v in class_of.items() if not v]
        role_of = build_roles(cells, neuron_info)
        edges = [[cell_idx[a], cell_idx[b], t, w] for a, b, t, w in all_edges]
        payload = {
            "cells": cells,
            "classOf": class_of,
            "roleOf": role_of,
            "edges": edges,
        }
        with open(os.path.join(OUT, f"connectome_{key}.json"), "w") as f:
            json.dump(payload, f, separators=(",", ":"))
        n_chem = sum(1 for e in all_edges if e[2] == "c")
        n_elec = len(all_edges) - n_chem
        stats[key] = {"cells": len(cells), "chemical": n_chem, "electrical": n_elec}
        print(f"{key}: {len(cells)} cells, {n_chem} chem + {n_elec} elec edges")
        print(f"  unmapped cells ({len(unmapped)}): {unmapped[:40]}")

    l4_group = "CeNGEN L4 hermaphrodite (Taylor et al. 2021)"
    adult_group = "CeNGEN adult integrated atlas (2025)"
    meta = {
        "connectomes": {
            "herm": {"label": "Adult hermaphrodite (Cook et al. 2019)", **stats["herm"]},
            "male": {"label": "Adult male (Cook et al. 2019)", **stats["male"]},
        },
        "expression": {
            "default": "l4_t2",
            "datasets": {
                "l4_t1": {"label": "Threshold 1 (most permissive)",
                          "file": "expression_t1.json", "group": l4_group},
                "l4_t2": {"label": "Threshold 2 (medium, recommended)",
                          "file": "expression_t2.json", "group": l4_group},
                "l4_t3": {"label": "Threshold 3 (more conservative)",
                          "file": "expression_t3.json", "group": l4_group},
                "l4_t4": {"label": "Threshold 4 (most stringent)",
                          "file": "expression_t4.json", "group": l4_group},
                "adult_herm": {"label": "Adult hermaphrodite (expressed in ≥1% of cells)",
                               "file": "expression_adult_herm.json", "group": adult_group,
                               "alias": ADULT_ALIAS},
                "adult_male": {"label": "Adult male (expressed in ≥1% of cells)",
                               "file": "expression_adult_male.json", "group": adult_group,
                               "alias": ADULT_ALIAS},
            },
        },
    }
    with open(os.path.join(OUT, "meta.json"), "w") as f:
        json.dump(meta, f, indent=2)
    print("done")


if __name__ == "__main__":
    main()
