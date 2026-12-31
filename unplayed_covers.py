#!/usr/bin/env python3
"""Shelf of Shame: cover gallery of the games you own on BoardGameGeek with no logged plays.

Usage:
    python unplayed_covers.py                      (asks for username)
    python unplayed_covers.py USERNAME
    python unplayed_covers.py USERNAME --save      (also download the image files)
    python unplayed_covers.py USERNAME --expansions
    python unplayed_covers.py --csv collection.csv  (no token needed, no covers)

The gallery page includes code to paste into GeekLists, forums or elsewhere.

Live lookups need a BGG application token (https://boardgamegeek.com/applications).
Put it in bgg_token.txt next to this script, or set BGG_TOKEN.
Standard library only.
"""
import argparse
import csv
import getpass
import html
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
import xml.etree.ElementTree as ET
from pathlib import Path

API = "https://boardgamegeek.com/xmlapi2/collection"
AGENT = "unplayed-covers/1.0"
HERE = Path(__file__).resolve().parent


def get_token():
    token = os.environ.get("BGG_TOKEN", "").strip()
    path = HERE / "bgg_token.txt"
    if not token and path.exists():
        token = path.read_text(encoding="utf-8-sig").strip()
    if not token:
        token = getpass.getpass("BGG token (input is hidden): ").strip()
    if not token:
        sys.exit("A BGG token is required.")
    return token


def fetch_collection(username, token, expansions=False):
    params = {"username": username, "own": 1, "played": 0}
    if not expansions:
        params["excludesubtype"] = "boardgameexpansion"
    request = urllib.request.Request(
        API + "?" + urllib.parse.urlencode(params),
        headers={"Authorization": "Bearer " + token, "User-Agent": AGENT},
    )
    for attempt in range(10):
        try:
            with urllib.request.urlopen(request, timeout=60) as response:
                if response.status == 200:
                    return response.read()
                # 202 means BGG has queued the request
                print("BGG is preparing the collection, waiting...")
        except urllib.error.HTTPError as err:
            if err.code in (401, 403):
                sys.exit("BGG refused the token. Check that it is correct and your application is approved.")
            if err.code not in (429, 500, 502, 503):
                sys.exit(f"BGG returned an error: {err.code} {err.reason}")
            print(f"BGG is busy ({err.code}), waiting...")
        except urllib.error.URLError as err:
            sys.exit(f"Could not reach BGG: {err.reason}")
        time.sleep(5 + attempt * 2)
    sys.exit("BGG did not return the collection in time. Try again in a few minutes.")


def parse_games(data):
    root = ET.fromstring(data)
    if root.tag == "errors":
        sys.exit("BGG says: " + "; ".join(m.text or "" for m in root.iter("message")))
    if root.tag != "items":
        sys.exit("BGG sent an unexpected response.")
    games = {}
    for item in root.findall("item"):
        game_id = item.get("objectid", "")
        if not game_id.isdigit():
            continue
        image = (item.findtext("image") or item.findtext("thumbnail") or "").strip()
        if image.startswith("//"):
            image = "https:" + image
        games[game_id] = {  # keyed by id, so duplicate copies show once
            "id": game_id,
            "name": (item.findtext("name") or "Unknown").strip(),
            "image": image if image.startswith("https://") else "",
        }
    return sorted(games.values(), key=lambda g: g["name"].casefold())


def read_csv(path, expansions=False):
    """Read the collection CSV downloaded from BGG while logged in."""
    try:
        with open(path, newline="", encoding="utf-8-sig") as handle:
            reader = csv.DictReader(handle)
            missing = {"objectid", "objectname", "own", "numplays"} - set(reader.fieldnames or [])
            if missing:
                sys.exit("This does not look like a BGG collection export. Missing: " + ", ".join(sorted(missing)))
            rows = list(reader)
    except (OSError, UnicodeDecodeError) as err:
        sys.exit(f"Could not read the CSV: {err}")
    games, played = {}, set()
    for row in rows:
        game_id = (row.get("objectid") or "").strip()
        if not game_id.isdigit():
            continue
        if (row.get("numplays") or "0").strip() not in ("", "0"):
            played.add(game_id)
        if (row.get("own") or "").strip() != "1":
            continue
        if not expansions and row.get("itemtype") == "expansion":
            continue
        games[game_id] = {"id": game_id, "name": (row.get("objectname") or "Unknown").strip(), "image": ""}
    return sorted((g for i, g in games.items() if i not in played), key=lambda g: g["name"].casefold())


def geek_code(games):
    """BGG markup for GeekLists and forum posts."""
    blocks = []
    for g in games:
        lines = []
        match = re.search(r"/pic(\d+)\.", g["image"])
        if match:
            lines.append(f"[imageid={match.group(1)} square]")
        lines.append(f"[thing={g['id']}][/thing]")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks)


def plain_code(games):
    """Names and links for anywhere else."""
    return "\n".join(f"{g['name']}: https://boardgamegeek.com/boardgame/{g['id']}" for g in games)


def build_page(username, games):
    cards = []
    for g in games:
        name = html.escape(g["name"])
        art = (f'<img src="{html.escape(g["image"])}" alt="{name}" loading="lazy">'
               if g["image"] else '<div class="none">No cover</div>')
        cards.append(
            f'<a href="https://boardgamegeek.com/boardgame/{g["id"]}" target="_blank" '
            f'rel="noopener">{art}<span>{name}</span></a>'
        )
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Unplayed games: {html.escape(username)}</title>
<style>
  body {{ font-family: system-ui, sans-serif; background: #1d1b19; color: #eee; margin: 24px; }}
  main {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 20px; }}
  main a {{ color: inherit; text-decoration: none; text-align: center; }}
  img, .none {{ width: 100%; aspect-ratio: 1; object-fit: contain; }}
  .none {{ display: grid; place-items: center; background: #333; }}
  span {{ display: block; margin-top: 6px; }}
  footer {{ margin-top: 32px; }}
  footer a {{ color: #ff8a50; }}
  textarea {{ width: 100%; height: 180px; box-sizing: border-box; }}
</style>
</head>
<body>
<h1>{len(games)} unplayed games for {html.escape(username)}</h1>
<main>
{chr(10).join(cards)}
</main>
<h2>Code for GeekLists and forum posts</h2>
<textarea readonly onclick="this.select()">{html.escape(geek_code(games))}</textarea>
<h2>Plain list for elsewhere</h2>
<textarea readonly onclick="this.select()">{html.escape(plain_code(games))}</textarea>
<footer><a href="https://boardgamegeek.com">Powered by BGG</a></footer>
</body>
</html>
"""


def save_images(games, folder):
    folder.mkdir(exist_ok=True)
    for g in games:
        if not g["image"]:
            continue
        ext = Path(urllib.parse.urlparse(g["image"]).path).suffix.lower()
        if ext not in (".jpg", ".jpeg", ".png", ".gif", ".webp"):
            ext = ".jpg"
        safe = "".join(c for c in g["name"] if c.isalnum() or c in " -_").strip()[:80]
        target = folder / f"{safe} {g['id']}{ext}"
        if target.exists():
            continue
        try:
            req = urllib.request.Request(g["image"], headers={"User-Agent": AGENT})
            with urllib.request.urlopen(req, timeout=60) as response:
                target.write_bytes(response.read())
        except (urllib.error.URLError, OSError) as err:
            print(f"Skipped {g['name']}: {err}")
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description="Cover gallery of unplayed BGG games.")
    parser.add_argument("username", nargs="?")
    parser.add_argument("--save", action="store_true", help="download the cover files")
    parser.add_argument("--expansions", action="store_true", help="include expansions")
    parser.add_argument("--csv", help="use a downloaded collection CSV instead of the API")
    args = parser.parse_args()

    if args.csv:
        username = (args.username or "my collection").strip()
        games = read_csv(args.csv, args.expansions)
    else:
        username = (args.username or input("BGG username: ")).strip()
        if not username:
            sys.exit("A username is required.")
        games = parse_games(fetch_collection(username, get_token(), args.expansions))
    if not games:
        print("No unplayed owned games found.")
        return

    safe_user = "".join(c for c in username if c.isalnum() or c in "-_") or "user"
    page = HERE / f"unplayed_{safe_user}.html"
    page.write_text(build_page(username, games), encoding="utf-8")
    print(f"{len(games)} games. Gallery saved to {page}")
    if args.save:
        save_images(games, HERE / f"covers_{safe_user}")
    webbrowser.open(page.as_uri())


if __name__ == "__main__":
    main()
