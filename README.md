# hyunseob.me

Personal builder hub for [hyunseob.me](https://hyunseob.me) — 2-Pane Pop Bento, zero-build static site on Cloudflare Workers.

## Edit links & tiles

Edit [`public/links.json`](public/links.json) to update profile info, socials, channels, or bento tiles:

- Add an item to `tiles[]` with `size` (`wide` | `compact` | `full`), `tone` (`blue` | `emerald` | `amber` | `orange` | `gold` | `rose` | `indigo` | `dark` | `neutral`), and optional `repo` (auto-fetches GitHub stars via `/api/stats`) or `badge`.
- Set `"featured": false` to move older or secondary items into the compact `MORE & ARCHIVE` list below the bento grid.
- Set `channels.x.followers` (e.g. `"3.4K"`) to display a follower count on the X card.

## Local preview

```bash
npx wrangler dev
```

Or static-only preview:

```bash
python3 -m http.server 8787 -d public
```

## Deploy (Cloudflare)

- **Cloudflare Workers Static Assets**: `npx wrangler deploy`
- **DNS note**: Keep existing Zoho Mail `MX` and `TXT` (SPF/DKIM) records intact when connecting `hyunseob.me`.
