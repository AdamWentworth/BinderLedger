"""Seed and serve BinderLedger's loopback development environment."""

import argparse
import csv
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from functools import lru_cache
from hashlib import sha256
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import re
import subprocess
from threading import Lock
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener


IMAGE_PATH = re.compile(r"/api/catalog/images/[a-z0-9][a-z0-9.-]{0,254}\.(?:jpe?g|png|webp)")
HISTORY_PATH = re.compile(r"/api/market/variants/[^/]+/history")
PRINTING_FIELDS = ("cardId", "edition", "finish", "language")
CONDITIONS = ("Near Mint", "Lightly Played", "Moderately Played", "Heavily Played", "Damaged")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


http = build_opener(ProxyHandler({}), NoRedirect())


def catalog_origin(value):
    origin = urlsplit(value.strip())
    if (origin.scheme not in ("http", "https") or not origin.hostname or origin.username is not None
            or origin.path not in ("", "/") or origin.query or origin.fragment):
        raise ValueError("use an HTTP or HTTPS BinderLedger origin without credentials or an API path")
    return f"{origin.scheme}://{origin.netloc}"


def catalog_get(origin, endpoint, **params):
    time.sleep(0.12)
    url = origin + "/api/catalog/" + endpoint
    if params:
        url += "?" + urlencode(params)
    with http.open(url, timeout=25) as response:
        body = response.read(8_388_609)
    if len(body) > 8_388_608:
        raise ValueError(f"catalog {endpoint} page exceeds 8 MiB")
    return json.loads(body)


def catalog_pages(origin, endpoint, set_id):
    offset = 0
    total = None
    while True:
        payload = catalog_get(origin, endpoint, set_id=set_id, limit=60, offset=offset)
        if total is None:
            total = payload["total"]
        if total != payload["total"]:
            raise ValueError(f"catalog {endpoint} changed during refresh for {set_id}")
        rows = payload[endpoint]
        offset += len(rows)
        if offset > total or (not rows and offset != total):
            raise ValueError(f"incomplete catalog {endpoint} page for {set_id}")
        yield from rows
        if offset == total:
            return


def printing_key(row):
    return json.dumps([row[field] for field in PRINTING_FIELDS], separators=(",", ":"))


def local_psql(state, postgres_bin, sql):
    password = (state / "postgres-password").read_text(encoding="ascii").strip()
    subprocess.run(
        [str(postgres_bin / "psql.exe"), "-Xq", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1",
         "-p", "55433", "-U", "binderledger_preview", "-d", "binderledger_preview"],
        input=sql, encoding="utf-8", check=True,
        env={**os.environ, "PGPASSWORD": password, "PGCLIENTENCODING": "UTF8"},
    )


def upsert(sql, table, columns, keys, rows, empty_strings=()):
    staging = f"dev_{table}"
    fields = ", ".join(columns)
    sql.write(f"CREATE TEMP TABLE {staging} AS TABLE {table} WITH NO DATA;\n")
    copy_options = ", FORCE_NOT_NULL (" + ", ".join(empty_strings) + ")" if empty_strings else ""
    sql.write(f"COPY {staging} ({fields}) FROM STDIN WITH (FORMAT csv{copy_options});\n")
    csv.writer(sql, lineterminator="\n").writerows(rows)
    assignments = ", ".join(f"{col} = excluded.{col}" for col in columns if col not in keys)
    on_conflict = f"DO UPDATE SET {assignments}" if assignments else "DO NOTHING"
    sql.write(f"\\.\nINSERT INTO {table} ({fields}) SELECT {fields} FROM {staging} "
              f"ON CONFLICT ({', '.join(keys)}) {on_conflict};\n")


def refresh(args):
    state = args.state
    index_file = state / "catalog-media.json"
    if args.origin:
        origin = catalog_origin(args.origin)
    elif index_file.exists():
        origin = catalog_origin(json.loads(index_file.read_text(encoding="utf-8"))["origin"])
    else:
        raise ValueError("provide -CatalogApiUrl on the first catalog refresh")

    sets = catalog_get(origin, "sets")["sets"]
    if not sets:
        raise ValueError("the catalog API returned no sets")
    cards = {}
    variants = {}
    listings = {}
    memberships = set()
    images = {}
    for item in sets:
        set_id = item["id"]
        for card in catalog_pages(origin, "cards", set_id):
            card_id = card["id"]
            cards[card_id] = card
            for variant in card["variants"]:
                variants[variant["id"]] = (card_id, variant)
        for listing in catalog_pages(origin, "listings", set_id):
            key = tuple(listing[field] for field in PRINTING_FIELDS)
            listings[key] = listing
            if listing["setId"] != set_id:
                editions = item["editions"]
                if len(editions) != 1:
                    raise ValueError(f"cannot resolve a shared printing's edition for {set_id}")
                memberships.add((set_id, listing["cardId"], editions[0], listing["edition"]))
            path = listing["imageUrl"] or ""
            if IMAGE_PATH.fullmatch(path):
                images[printing_key(listing)] = path

    if len(cards) != sum(item["cardCount"] for item in sets) or not listings:
        raise ValueError("the catalog changed while fetching cards and printings; retry the refresh")

    with io.StringIO() as sql:
        sql.write("BEGIN;\n")
        upsert(sql, "catalog_sets",
               ("id", "game", "name", "release_date", "declared_card_count", "provider",
                "source_file", "display_order", "logo_url", "symbol_url"),
               ("id",), (
                   (item["id"], "pokemon", item["name"], item["releaseDate"], item["declaredCardCount"],
                    "JustTCG", "dev-catalog-api", order, item["logoUrl"], item["symbolUrl"])
                   for order, item in enumerate(sets)
               ))
        upsert(sql, "catalog_cards",
               ("id", "set_id", "name", "number", "number_sort", "rarity", "tcgplayer_product_id", "image_url"),
               ("id",), (
                   (card["id"], card["setId"], card["name"], card["number"],
                    int(digits.group()) if (digits := re.match(r"\d+", card["number"] or "")) else None,
                    card["rarity"], card["tcgplayerProductId"], card["imageUrl"])
                   for card in cards.values()
               ))
        upsert(sql, "catalog_card_variants",
               ("id", "card_id", "printing", "edition", "finish", "condition", "language",
                "source_provider", "current_price"),
               ("id",), (
                   (variant["id"], card_id, variant["printing"], variant["edition"],
                    variant["finish"], variant["condition"], variant["language"],
                    variant["sourceProvider"] or "JustTCG", variant["currentPrice"])
                   for card_id, variant in variants.values()
               ))
        membership_columns = ("set_id", "card_id", "catalog_edition", "printing_edition")
        upsert(sql, "catalog_set_printing_memberships", membership_columns, membership_columns, memberships)
        quality_rows = []
        for key, listing in listings.items():
            quality = listing["priceQuality"]
            by_condition = {variant["condition"]: variant["currentPrice"] for variant in listing["variants"]}
            quality_rows.append((*key, quality["status"], quality["asOf"], quality["reason"],
                                 *(by_condition.get(condition) for condition in CONDITIONS)))
        upsert(sql, "catalog_price_quality",
               ("card_id", "edition", "finish", "language", "status", "as_of", "reason",
                "near_mint_price", "lightly_played_price", "moderately_played_price",
                "heavily_played_price", "damaged_price"),
               ("card_id", "edition", "finish", "language"), quality_rows)
        references = {}
        for listing in listings.values():
            product_id = listing["tcgplayerProductId"]
            if product_id is None:
                continue
            for order, reference in enumerate(listing.get("valuationReferences", [])):
                references[reference["id"]] = (
                    reference["id"], product_id, listing["edition"], listing["finish"], listing["language"],
                    reference["kind"], reference["label"], reference["grader"], reference["grade"],
                    reference["amount"], reference["currency"], reference["sourceName"], reference["sourceUrl"],
                    reference["checkedOn"], reference["note"], order, reference["isPrimary"],
                    reference["printingVariant"] or "",
                )
        upsert(sql, "catalog_valuation_references",
               ("id", "tcgplayer_product_id", "edition", "finish", "language", "kind", "label", "grader", "grade",
                "amount", "currency", "source_name", "source_url", "checked_on", "note", "sort_order", "is_primary",
                "printing_variant"), ("id",), references.values(), empty_strings=("printing_variant",))
        sql.write("COMMIT;\n")
        local_psql(state, args.postgres_bin, sql.getvalue())

    index = {"origin": origin, "refreshedAt": datetime.now(timezone.utc).isoformat(), "images": images}
    staged = index_file.with_suffix(f".{os.getpid()}.tmp")
    staged.write_text(json.dumps(index), encoding="utf-8")
    staged.replace(index_file)
    print(f"Refreshed {len(sets)} sets, {len(cards)} cards, {len(listings)} priced-printing records, "
          f"and {len(set(images.values()))} image links.")


@lru_cache(maxsize=1)
def load_media(path, modified):
    index = json.loads(path.read_text(encoding="utf-8"))
    return catalog_origin(index["origin"]), index["images"], set(index["images"].values())


def read_market_history(origin, variant_id):
    url = origin + "/api/market/variants/" + quote(variant_id, safe="") + "/history?period=all"
    with http.open(url, timeout=8) as response:
        body = response.read(2_097_153)
    if len(body) > 2_097_152:
        raise ValueError("market history response exceeds 2 MiB")
    history = json.loads(body, parse_float=Decimal)
    if history["variantId"] != variant_id or not isinstance(history["points"], list):
        raise ValueError("unexpected market history response")
    rows = {}
    for point in history["points"]:
        day = date.fromisoformat(point["date"])
        price = Decimal(point["price"])
        if not price.is_finite() or not 0 <= price < 10_000_000_000 or day in rows:
            raise ValueError("invalid market price observation")
        rows[day] = price
    return rows


def hydrate_market_history(state, postgres_bin, origin, revision, history, lock):
    variant_id = history["variantId"]
    cache_dir = state / "market-history"
    marker = cache_dir / (sha256(variant_id.encode("utf-8")).hexdigest() + ".json")
    version = [origin, revision]

    def cached_result(queued=False):
        try:
            saved = json.loads(marker.read_text(encoding="utf-8"))
        except FileNotFoundError:
            # Local fixtures may already have seeded this variant.
            return False if history["points"] else None
        if saved["version"] == version:
            return saved["hasPoints"] and (queued or not history["points"])
        return None

    result = cached_result()
    if result is not None:
        return result
    with lock:
        # Another request may have filled the local database while this one held an empty response.
        result = cached_result(queued=True)
        if result is not None:
            return result
        rows = read_market_history(origin, variant_id)
        if rows:
            with io.StringIO() as sql:
                upsert(sql, "price_observations", ("variant_id", "observed_on", "price"),
                       ("variant_id", "observed_on"), ((variant_id, day, price) for day, price in rows.items()))
                local_psql(state, postgres_bin, sql.getvalue())
        cache_dir.mkdir(exist_ok=True)
        staged = marker.with_suffix(".tmp")
        staged.write_text(json.dumps({"version": version, "hasPoints": bool(rows)}), encoding="utf-8")
        staged.replace(marker)
        return bool(rows)


def serve(args):
    index_file = args.state / "catalog-media.json"
    history_lock = Lock()

    class Preview(SimpleHTTPRequestHandler):
        def __init__(self, *handler_args, **kwargs):
            super().__init__(*handler_args, directory=str(args.dist), **kwargs)

        def handle_request(self):
            path = urlsplit(self.path).path
            if path.startswith("/api/"):
                self.proxy_api(path)
            elif self.command in ("GET", "HEAD"):
                if path != "/" and not Path(path).suffix and not path.endswith("/"):
                    self.path = path + ".html"
                if self.command == "HEAD":
                    super().do_HEAD()
                else:
                    super().do_GET()
            else:
                self.send_error(404)

        do_GET = do_HEAD = do_POST = do_PUT = do_PATCH = do_DELETE = do_OPTIONS = handle_request

        def proxy_api(self, path):
            try:
                revision = index_file.stat().st_mtime_ns
                origin, images, paths = load_media(index_file, revision)
            except FileNotFoundError:
                origin, images, paths = "", {}, set()

            local = "http://127.0.0.1:4003"
            remote_media = self.command in ("GET", "HEAD") and path in paths and IMAGE_PATH.fullmatch(path)
            url = origin + path if remote_media else local + self.path
            if path.startswith("/api/catalog/images/") and self.command not in ("GET", "HEAD"):
                self.send_error(405)
                return

            try:
                length = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                self.send_error(400)
                return
            if length < 0 or length > 25 * 1024 * 1024 or self.headers.get("Transfer-Encoding"):
                self.send_error(413)
                return
            if remote_media and length:
                self.send_error(400)
                return
            body = self.rfile.read(length) if length else None
            headers = {header: self.headers[header] for header in ("Content-Type", "Origin")
                       if header in self.headers and not remote_media}
            request = Request(url, data=body, headers=headers, method=self.command)
            try:
                upstream = http.open(request, timeout=30)
            except HTTPError as error:
                upstream = error
            except (URLError, TimeoutError):
                self.send_error(502, "BinderLedger preview data is unavailable")
                return

            with upstream:
                payload = None
                is_history_source = origin and origin not in (local, "http://127.0.0.1:8087", "http://localhost:8087")
                if self.command == "GET" and upstream.code == 200 and is_history_source and HISTORY_PATH.fullmatch(path):
                    payload = upstream.read()
                    try:
                        history = json.loads(payload)
                        if hydrate_market_history(args.state, args.postgres_bin, origin, revision, history, history_lock):
                            with http.open(request, timeout=8) as refreshed:
                                payload = refreshed.read()
                    except (OSError, ValueError, KeyError, TypeError, InvalidOperation, subprocess.CalledProcessError) as error:
                        self.log_error("Could not refresh local market history: %s", error)
                entries_key = {"collection": "entries", "listings": "listings"}.get(path.rsplit("/", 1)[-1])
                if path.startswith("/api/watchlists/") and path.count("/") == 3:
                    entries_key = "cards"
                if self.command == "GET" and upstream.code == 200 and entries_key and images:
                    response = json.load(upstream)
                    for row in response.get(entries_key, []):
                        if all(field in row for field in PRINTING_FIELDS) and not row.get("imageUrl"):
                            row["imageUrl"] = images.get(printing_key(row))
                    payload = json.dumps(response, ensure_ascii=False).encode("utf-8")

                self.send_response(upstream.code)
                for header in ("Content-Type", "Cache-Control", "Vary", "Access-Control-Allow-Origin",
                               "Access-Control-Allow-Headers", "Access-Control-Allow-Methods"):
                    if header in upstream.headers:
                        self.send_header(header, upstream.headers[header])
                if payload is not None:
                    self.send_header("Content-Length", str(len(payload)))
                elif upstream.headers.get("Content-Length"):
                    self.send_header("Content-Length", upstream.headers["Content-Length"])
                self.end_headers()
                if self.command != "HEAD":
                    if payload is None:
                        self.copyfile(upstream, self.wfile)
                    else:
                        self.wfile.write(payload)

    with ThreadingHTTPServer(("127.0.0.1", 8087), Preview) as server:
        server.serve_forever()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)
    snapshot = commands.add_parser("refresh")
    snapshot.add_argument("--state", type=Path, required=True)
    snapshot.add_argument("--postgres-bin", type=Path, required=True)
    snapshot.add_argument("--origin")
    snapshot.set_defaults(run=refresh)
    gateway = commands.add_parser("serve")
    gateway.add_argument("--state", type=Path, required=True)
    gateway.add_argument("--dist", type=Path, required=True)
    gateway.add_argument("--postgres-bin", type=Path, required=True)
    gateway.set_defaults(run=serve)
    args = parser.parse_args()
    try:
        args.run(args)
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"BinderLedger development setup: {error}\n")


if __name__ == "__main__":
    main()
