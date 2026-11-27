"""Convert CeNGEN adult reference RDS pins (long-format data.table:
gene, gene_id, cell_type, avg_expr, pct_expr) into web/data/expression_adult_*.json.

Memory-constrained environment: imports only rdata's parser (numpy) via a stub
package, avoiding the pandas/xarray conversion layer entirely.

Run with: MKL_NUM_THREADS=1 OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 python scripts/build_adult_expr.py
"""

import gzip
import importlib.util
import json
import os
import sys
import types

RDATA_DIR = r"C:\anaconda3\Lib\site-packages\rdata"
MIN_PCT = 1.0   # gene counts as expressed in a cell type if detected in >=1% of its cells


def load_stub(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


pkg = types.ModuleType("rdata")
pkg.__path__ = [RDATA_DIR]
sys.modules["rdata"] = pkg
load_stub("rdata.missing", os.path.join(RDATA_DIR, "missing.py"))
_parser = load_stub("rdata.parser._parser", os.path.join(RDATA_DIR, "parser", "_parser.py"))
LIST = _parser.RObjectType.LIST
STR = _parser.RObjectType.STR


def resolve(obj):
    seen = 0
    while obj is not None and obj.info.type == _parser.RObjectType.REF and seen < 20:
        obj = obj.referenced_object
        seen += 1
    return obj


def tag_name(tag):
    v = resolve(tag).value
    return v.value.decode() if hasattr(v, "value") else str(v)


def attrs_dict(node):
    out = {}
    pl = node.attributes
    while pl is not None and pl.info.type == LIST:
        name = tag_name(pl.tag)
        car, cdr = pl.value
        out[name] = car
        pl = cdr if (cdr is not None and cdr.info.type == LIST) else None
    return out


def str_vec(node):
    return [resolve(v).value.decode() for v in node.value]


def build(rds_path, out_path):
    print(f"--- {os.path.basename(rds_path)}")
    with gzip.open(rds_path, "rb") as f:
        parsed = _parser.parse_data(f.read())
    root = parsed.object
    names = str_vec(attrs_dict(root)["names"])
    cols = {n: root.value[i] for i, n in enumerate(names)}
    print("columns:", names)

    gene_levels = str_vec(attrs_dict(cols["gene"])["levels"])
    ct_levels = str_vec(attrs_dict(cols["cell_type"])["levels"])
    gene_codes = cols["gene"].value      # int32, 1-based
    ct_codes = cols["cell_type"].value   # int32, 1-based
    avg = cols["avg_expr"].value
    pct = cols["pct_expr"].value
    print(f"{len(avg)} rows, {len(gene_levels)} genes, {len(ct_levels)} cell types")

    index = {}
    for i in range(len(avg)):
        if pct[i] >= MIN_PCT and avg[i] > 0:
            g = gene_levels[gene_codes[i] - 1]
            ct = ct_codes[i] - 1
            s = index.get(g)
            if s is None:
                index[g] = s = set()
            s.add(int(ct))
    payload = {
        "classes": ct_levels,
        "geneToClasses": {g: sorted(s) for g, s in index.items()},
        "rule": f"expressed if >= {MIN_PCT:.0f}% of cells of the type express the gene",
    }
    with open(out_path, "w") as f:
        json.dump(payload, f, separators=(",", ":"))
    n_pairs = sum(len(v) for v in payload["geneToClasses"].values())
    print(f"wrote {out_path}: {len(index)} genes, {len(ct_levels)} classes, {n_pairs} pairs")


if __name__ == "__main__":
    base = os.path.join(os.path.dirname(__file__), "..")
    build(os.path.join(base, "data/raw/adult_herm.rds"),
          os.path.join(base, "web/data/expression_adult_herm.json"))
    build(os.path.join(base, "data/raw/adult_male.rds"),
          os.path.join(base, "web/data/expression_adult_male.json"))
