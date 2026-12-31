// Unplayed Shelf: a Cloudflare Worker that serves the page and relays BGG requests.
// Add your BGG token as a secret named BGG_TOKEN. Never paste it into this file.

const PAGE = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Unplayed Shelf</title>
<style>
  body { font-family: system-ui, sans-serif; background: #1d1b19; color: #eee; margin: 24px; }
  form { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
  input[type=text], input[type=number], button, select { font: inherit; padding: 8px 12px; }
  #grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: 20px; margin-top: 20px; }
  #grid a { color: inherit; text-decoration: none; text-align: center; }
  #grid img { width: 100%; aspect-ratio: 1; object-fit: contain; }
  #grid span { display: block; margin-top: 6px; }
  textarea { width: 100%; height: 180px; box-sizing: border-box; }
  a { color: #ff8a50; }
</style>
</head>
<body>
<h1>Unplayed Shelf</h1>
<form id="form">
  <label>BGG username <input type="text" id="user" required></label>
  <label><input type="checkbox" id="exp"> Include expansions</label>
  <label><input type="checkbox" id="skip"> Hide expansions, including standalone ones, for games I've played</label>
  <button id="go">Show my games</button>
</form>
<p id="status" role="status"></p>
<div id="grid"></div>
<div id="out" hidden>
  <h2>Code for GeekLists and forum posts</h2>
  <p>
    <label>Image size <select id="size">
      <option>micro</option><option selected>square</option><option>small</option>
      <option>medium</option><option>large</option><option>original</option>
    </select></label>
    <label>Layout <select id="layout">
      <option value="names">Covers with names</option>
      <option value="grid">Cover grid, no names</option>
    </select></label>
    <label id="perRowLabel" hidden>Covers per row <input type="number" id="perRow" min="1" max="20" step="1" value="5"></label>
  </p>
  <textarea id="geek" readonly onclick="this.select()"></textarea>
  <h2>Plain list for elsewhere</h2>
  <textarea id="plain" readonly onclick="this.select()"></textarea>
  <details><summary id="hiddenCount"></summary><ul id="hiddenList"></ul></details>
</div>
<footer><p><a href="https://boardgamegeek.com" target="_blank" rel="noopener">Powered by BGG</a></p></footer>
<script>
const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let lastCall = 0;
let shown = [];
const PLACEHOLDER_ID = '1657689'; // BGG image used when a game has no cover
const PLACEHOLDER_URL = 'https://cf.geekdo-images.com/zxVVmggfpHJpmnJY9j-k1w__imagepage/img/6AJ0hDAeJlICZkzaeIhZA_fSiAI=/fit-in/900x600/filters:no_upscale():strip_icc()/pic1657689.jpg';

async function api(endpoint, params) {
  for (let attempt = 0; attempt < 10; attempt++) {
    await sleep(Math.max(0, lastCall + 2000 - Date.now()));
    const res = await fetch('/api/' + endpoint + '?' + new URLSearchParams(params));
    if (res.headers.get('X-Cache') !== 'HIT') lastCall = Date.now();
    if (res.status === 200) {
      const doc = new DOMParser().parseFromString(await res.text(), 'text/xml');
      const root = doc.documentElement;
      if (root.tagName === 'errors') throw new Error([...doc.querySelectorAll('message')].map(m => m.textContent).join('; '));
      if (!['items', 'plays'].includes(root.tagName)) throw new Error('BGG sent an unexpected response.');
      return root;
    }
    if (![202, 429, 500, 502, 503].includes(res.status)) {
      throw new Error(res.status === 401 || res.status === 403 ? 'BGG refused the token.' : 'Request failed (' + res.status + ').');
    }
    $('status').textContent = 'Waiting for BGG...';
    await sleep(5000 + attempt * 2000);
  }
  throw new Error('BGG did not respond in time. Try again in a few minutes.');
}

const kids = (el, tag) => [...el.children].filter(c => c.tagName === tag);
const text = (el, tag) => (kids(el, tag)[0]?.textContent || '').trim();

function games(root) {
  const map = new Map();
  for (const item of kids(root, 'item')) {
    const id = item.getAttribute('objectid');
    if (!/^\d+$/.test(id)) continue;
    let image = text(item, 'image') || text(item, 'thumbnail');
    if (image.startsWith('//')) image = 'https:' + image;
    map.set(id, { id, name: text(item, 'name') || 'Unknown', image: image.startsWith('https://') ? image : '' });
  }
  return map;
}

async function playedGames(username) {
  const played = new Map();
  for (const g of games(await api('collection', { username, played: 1 })).values()) played.set(g.id, g.name);
  for (let page = 1, seen = 0; ; page++) {
    $('status').textContent = 'Reading play log, page ' + page + '...';
    const root = await api('plays', { username, page });
    const plays = kids(root, 'play');
    for (const play of plays) {
      for (const item of kids(play, 'item')) played.set(item.getAttribute('objectid'), item.getAttribute('name'));
    }
    seen += plays.length;
    if (!plays.length || seen >= Number(root.getAttribute('total'))) return played;
  }
}

function titleMatch(name, playedNames) {
  const n = name.toLowerCase();
  return playedNames.some(raw => {
    const base = raw.toLowerCase();
    return [':', ' - ', ' \u2013 '].some(sep => n.startsWith(base + sep)) ||
      (base.includes(' ') && n.endsWith(' ' + base));
  });
}

async function filterPlayed(list, username) {
  const played = await playedGames(username);
  const links = new Map();
  for (let i = 0; i < list.length; i += 20) {
    $('status').textContent = 'Checking games ' + (i + 1) + ' of ' + list.length + '...';
    const root = await api('thing', { id: list.slice(i, i + 20).map(g => g.id).join(',') });
    for (const item of kids(root, 'item')) links.set(item.getAttribute('id'), kids(item, 'link'));
  }
  const names = [...played.values()].filter(Boolean);
  const kept = [], removed = [];
  for (const g of list) {
    const hit = (links.get(g.id) || []).find(l => played.has(l.getAttribute('id')) && (
      l.getAttribute('type') === 'boardgameintegration' ||
      (l.getAttribute('type') === 'boardgameexpansion' && l.getAttribute('inbound') === 'true')));
    if (hit) removed.push(g.name + ' (linked to ' + played.get(hit.getAttribute('id')) + ')');
    else if (titleMatch(g.name, names)) removed.push(g.name + ' (title matches a game you played)');
    else kept.push(g);
  }
  return { kept, removed };
}

function render(list, removed) {
  for (const g of list) {
    const a = document.createElement('a');
    a.href = 'https://boardgamegeek.com/boardgame/' + g.id;
    a.target = '_blank';
    a.rel = 'noopener';
    const art = document.createElement('img');
    art.src = g.image || PLACEHOLDER_URL;
    art.alt = g.image ? g.name : 'No cover for ' + g.name;
    art.loading = 'lazy';
    const label = document.createElement('span');
    label.textContent = g.name;
    a.append(art, label);
    $('grid').append(a);
  }
  shown = list;
  geekCode();
  $('plain').value = list.map(g => g.name + ': https://boardgamegeek.com/boardgame/' + g.id).join('\n');
  $('hiddenCount').textContent = removed.length + ' games hidden';
  $('hiddenList').replaceChildren(...removed.map(t => Object.assign(document.createElement('li'), { textContent: t })));
  $('out').hidden = false;
}

function geekCode() {
  const size = $('size').value;
  const grid = $('layout').value === 'grid';
  $('perRowLabel').hidden = !grid;
  const code = shown.map(g => {
    const pic = g.image.match(/\/pic(\d+)\./);
    const image = '[imageid=' + (pic ? pic[1] : PLACEHOLDER_ID) + ' ' + size + (grid ? ' inline]' : ']');
    const link = '[thing=' + g.id + '][/thing]';
    if (grid) return pic ? image : image + link; // name the placeholder so it can be told apart
    return image + '\n' + link;
  });
  if (!grid) {
    $('geek').value = code.join('\n\n');
    return;
  }
  const per = Math.min(20, Math.max(1, Math.floor(Number($('perRow').value)) || 5)); // blank means 5
  const rows = [];
  for (let i = 0; i < code.length; i += per) rows.push(code.slice(i, i + per).join(' '));
  $('geek').value = rows.join('\n');
}

$('size').addEventListener('change', geekCode);
$('layout').addEventListener('change', geekCode);
$('perRow').addEventListener('input', geekCode);

$('form').addEventListener('submit', async event => {
  event.preventDefault();
  const username = $('user').value.trim();
  if (!username) return;
  $('go').disabled = true;
  $('grid').replaceChildren();
  $('out').hidden = true;
  $('status').textContent = 'Getting your collection...';
  try {
    const params = { username, own: 1, played: 0 };
    if (!$('exp').checked) params.excludesubtype = 'boardgameexpansion';
    let list = [...games(await api('collection', params)).values()].sort((a, b) => a.name.localeCompare(b.name));
    let removed = [];
    if ($('skip').checked && list.length) ({ kept: list, removed } = await filterPlayed(list, username));
    render(list, removed);
    $('status').textContent = list.length + ' unplayed games';
  } catch (err) {
    $('status').textContent = err.message;
  }
  $('go').disabled = false;
});
</script>
</body>
</html>`;

// Only these BGG endpoints and parameters can be requested through the Worker.
const ALLOWED = {
  collection: ['username', 'own', 'played', 'excludesubtype'],
  plays: ['username', 'page'],
  thing: ['id'],
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return new Response('Method not allowed', { status: 405 });
    if (url.pathname === '/') {
      return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
    const endpoint = url.pathname.replace('/api/', '');
    if (!url.pathname.startsWith('/api/') || !Object.hasOwn(ALLOWED, endpoint)) {
      return new Response('Not found', { status: 404 });
    }
    if (!env.BGG_TOKEN) return new Response('BGG_TOKEN is not set', { status: 401 });

    const params = new URLSearchParams();
    for (const key of ALLOWED[endpoint]) {
      const value = url.searchParams.get(key);
      if (value !== null) params.set(key, value.slice(0, 300));
    }
    const target = 'https://boardgamegeek.com/xmlapi2/' + endpoint + '?' + params;

    const cache = caches.default;
    const cacheKey = new Request(url.origin + '/api/' + endpoint + '?' + params);
    const saved = await cache.match(cacheKey);
    if (saved) {
      const hit = new Response(saved.body, saved);
      hit.headers.set('X-Cache', 'HIT');
      return hit;
    }

    const upstream = await fetch(target, {
      headers: { Authorization: 'Bearer ' + env.BGG_TOKEN.trim(), 'User-Agent': 'unplayed-shelf/1.0' },
    });
    const response = new Response(upstream.body, {
      status: upstream.status,
      headers: {
        'Content-Type': 'text/xml; charset=utf-8',
        'Cache-Control': upstream.status === 200 ? 'public, max-age=900' : 'no-store',
      },
    });
    if (upstream.status === 200) ctx.waitUntil(cache.put(cacheKey, response.clone()));
    return response;
  },
};
