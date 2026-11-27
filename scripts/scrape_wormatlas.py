"""Scrape per-class neuron summaries (Type, Description, Function) from WormAtlas
individual-neuron pages and save as web/data/neuron_info.json.

WormAtlas serves an incomplete TLS chain (it omits the intermediate certificate),
so we verify against the system trust store PLUS a pinned copy of the missing
chain in wormatlas_chain.pem. Verification stays enabled: if the pin no longer
matches (e.g. WormAtlas rotates its CA), fetching fails safely instead of
trusting an unverified connection. To refresh the pin, follow the CA Issuers
URLs in the leaf certificate's AIA extension and replace wormatlas_chain.pem.

Usage: python scripts/scrape_wormatlas.py
"""

import json
import os
import re
import ssl
import time
import urllib.request

BASE = "https://www.wormatlas.org/neurons/Individual%20Neurons/"
OUT = os.path.join(os.path.dirname(__file__), "..", "web", "data", "neuron_info.json")
CHAIN_PEM = os.path.join(os.path.dirname(__file__), "wormatlas_chain.pem")
CTX = ssl.create_default_context()
CTX.load_verify_locations(cafile=CHAIN_PEM)


def wa_class(cell):
    """Connectome cell name -> WormAtlas individual-neuron class name."""
    c = re.sub(r"(DL|DR|VL|VR|L|R|D|V)$", "", cell)
    return c


def fetch(url):
    try:
        with urllib.request.urlopen(url, timeout=25, context=CTX) as r:
            return r.read().decode("utf-8", "replace")
    except Exception:
        return None


def field(text, label, nxt):
    m = re.search(label + r":\s*(.*?)\s*" + nxt + r":", text, re.S)
    return m.group(1).strip() if m else ""


def scrape_class(cls):
    for variant in (cls, re.sub(r"\d+$", "", cls)):
        fs = fetch(BASE + variant + "frameset.html")
        if fs:
            break
    else:
        return None
    m = re.search(r'src="([^"]*mainframe[^"]*)"', fs)
    if not m:
        return None
    main = fetch(BASE + m.group(1))
    if not main:
        return None
    text = re.sub(r"<script.*?</script>", " ", main, flags=re.S)
    text = re.sub(r"<style.*?</style>", " ", text, flags=re.S)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"&nbsp;?", " ", text)
    text = re.sub(r"\s+", " ", text)
    typ = field(text, "Type", "Connectivity")
    desc = field(text, "Description", "Neurotransmitter/Neuropeptide")
    func = field(text, "Function", "Reporters")
    desc = re.sub(r"\s*\([^)]*\d{4}[^)]*\)", "", desc)  # drop citation parens
    func = re.sub(r"\s*\([^)]*\d{4}[^)]*\)", "", func)
    return {
        "type": typ[:120],
        "desc": desc[:800],
        "func": func[:300],
        "url": BASE + variant + "frameset.html",
    }


def main():
    cells = set()
    for key in ("herm", "male"):
        with open(os.path.join(os.path.dirname(__file__), "..", "web", "data", f"connectome_{key}.json")) as f:
            cells.update(json.load(f)["cells"])
    classes = sorted({wa_class(c) for c in cells})
    print(f"{len(classes)} WormAtlas classes to scrape")

    info, fails = {}, []
    for i, cls in enumerate(classes):
        data = scrape_class(cls)
        if data:
            info[cls] = data
        else:
            fails.append(cls)
        if i % 10 == 9:
            print(f"  {i+1}/{len(classes)} ({len(fails)} failed)")
        time.sleep(0.25)

    with open(OUT, "w") as f:
        json.dump(info, f, separators=(",", ":"))
    print(f"saved {len(info)} classes -> {OUT}")
    print("failed:", fails)


if __name__ == "__main__":
    main()
