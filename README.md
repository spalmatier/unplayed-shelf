# Unplayed Shelf

See the games you own on BoardGameGeek (BGG) that you haven't played yet.

**Use it here:** https://unplayed-shelf.spalmatier.workers.dev

## Features

- Cover gallery of your unplayed games
- Include expansions, or hide expansions (including standalone ones)
  for games you've already played
- Code to paste into GeekLists or forum posts, with a choice of image size
- Covers with names, or a cover grid with your choice of covers per row
- Plain list of names and links

"Unplayed" means no play is logged on BGG.

## Files

- `worker.js`: the web version (Cloudflare Workers)
- `unplayed_covers.py`: a local Python version, which needs your own
  BGG token for covers

Powered by [BGG](https://boardgamegeek.com).
