#!/usr/bin/env python3
"""Download the EasyList filters and turn them into small static files for Scudo.

    python3 build_filters.py OUTPUT_FOLDER

Serve OUTPUT_FOLDER with any web server (for example your Pi-hole) and set its
address in the Scudo menu. If a list cannot be downloaded, nothing is changed.
"""
import argparse
import base64
import hashlib
import json
import math
import os
import re
import shutil
import sys
import urllib.request

LISTS = [
    "https://easylist.to/easylist/easylist.txt",
    "https://easylist.to/easylist/easyprivacy.txt",
    "https://easylist-downloads.adblockplus.org/easylistitaly.txt",
    "https://secure.fanboy.co.nz/fanboy-annoyance.txt",
]
BUCKETS = 512  # site rules are split, so Scudo downloads only the part it needs

UNSUPPORTED = re.compile(r":-abp-|:has-text|:xpath|:style\(|:remove\(|:matches-|:upward|:min-text|:watch-attr|:others|\{")
SIMPLE = re.compile(r"^[.#][A-Za-z_][\w-]*$")
NETWORK = re.compile(r"^(@@)?\|\|([a-z0-9][a-z0-9.-]*\.[a-z]{2,})\^(\$third-party)?$")


def download(url):
    request = urllib.request.Request(url, headers={"User-Agent": "scudo-filters/1.0"})
    with urllib.request.urlopen(request, timeout=60) as reply:
        return reply.read().decode("utf-8", "replace")


def fnv(text):
    """Same hash as in scudo.user.js."""
    h = 0x811C9DC5
    for byte in text.encode("utf-8"):
        h = ((h ^ byte) * 0x01000193) & 0xFFFFFFFF
    return h


def bloom(items, error_rate):
    m = int(-len(items) * math.log(error_rate) / (math.log(2) ** 2)) | 7
    k = max(1, round(m / max(1, len(items)) * math.log(2)))
    bits = bytearray((m + 7) // 8)
    for item in items:
        h1, h2 = fnv(item), fnv(item + "#") | 1
        for i in range(k):
            j = (h1 + i * h2) % m
            bits[j >> 3] |= 1 << (j & 7)
    return {"m": m, "k": k, "bits": base64.b64encode(bytes(bits)).decode()}


def parse(texts):
    generic, allowed, blocked_domains, allowed_domains = set(), set(), set(), set()
    per_site, allowed_per_site = {}, {}
    for line in (raw.strip() for text in texts for raw in text.splitlines()):
        if not line or line[0] in "![":
            continue
        network = NETWORK.match(line)
        if network:
            (allowed_domains if network.group(1) else blocked_domains).add(network.group(2))
        elif "#@#" in line:
            domains, selector = line.split("#@#", 1)
            if not domains:
                allowed.add(selector)
            for d in domains.split(","):
                if d and not d.startswith("~") and "*" not in d:
                    allowed_per_site.setdefault(d.lower(), set()).add(selector)
        elif "##" in line and not any(x in line for x in ("#?#", "#$#", "##+js", "##^")):
            domains, selector = line.split("##", 1)
            if not selector or len(selector) > 300 or UNSUPPORTED.search(selector):
                continue
            if not domains:
                generic.add(selector)
            for d in domains.split(","):
                if d and not d.startswith("~") and "*" not in d and "/" not in d:
                    per_site.setdefault(d.lower(), set()).add(selector)
    return generic - allowed, blocked_domains - allowed_domains, per_site, allowed_per_site


def compact(data):
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False)


def write(path, text):
    with open(path + ".tmp", "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(path + ".tmp", path)


def main():
    parser = argparse.ArgumentParser(description="Build the filter files for Scudo.")
    parser.add_argument("output", help="folder to write to, for example /var/www/html/scudo")
    parser.add_argument("--list", action="append", metavar="URL", help="use this list instead of the default ones (repeatable)")
    args = parser.parse_args()

    try:
        texts = [download(url) for url in args.list or LISTS]
    except OSError as error:
        sys.exit(f"Download failed, nothing changed: {error}")
    generic, domains, per_site, allowed_per_site = parse(texts)
    if not generic or not domains:
        sys.exit("The lists contain no usable rules, nothing changed.")

    simple = sorted(s for s in generic if SIMPLE.match(s))
    base = {
        "bloom": bloom(simple, 1e-6),
        "complessi": sorted(s for s in generic if not SIMPLE.match(s)),
        "domini": bloom(sorted(domains), 1e-5),
    }
    buckets = [{} for _ in range(BUCKETS)]
    for d in sorted(per_site):
        buckets[fnv(d) % BUCKETS][d] = sorted(per_site[d])
    for d in sorted(allowed_per_site):
        buckets[fnv(d) % BUCKETS]["!" + d] = sorted(allowed_per_site[d])
    version = hashlib.sha256(compact([base, buckets]).encode()).hexdigest()[:12]

    # versione.txt goes last: Scudo downloads the rest only when it changes
    sites = os.path.join(args.output, "siti")
    shutil.rmtree(sites + ".tmp", ignore_errors=True)
    os.makedirs(sites + ".tmp")
    for i, bucket in enumerate(buckets):
        write(os.path.join(sites + ".tmp", f"{i}.json"), compact(bucket))
    shutil.rmtree(sites, ignore_errors=True)
    os.replace(sites + ".tmp", sites)
    write(os.path.join(args.output, "base.json"), compact(base))
    write(os.path.join(args.output, "versione.txt"), version + "\n")
    print(f"ok {version}: {len(domains)} domains, {len(generic)} generic rules, {len(per_site)} sites")


if __name__ == "__main__":
    main()
