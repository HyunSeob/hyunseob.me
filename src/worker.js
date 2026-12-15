const BOT_RE = /bot|crawl|spider|slurp|mediapartners|facebookexternalhit|kakaotalk-scrap|slackbot|discordbot|telegrambot|whatsapp|curl|wget|python-requests|headless/i;
const GITHUB_USER = "HyunSeob";
const GITHUB_CACHE_KEY = "https://hyunseob.me/__cache/github-stars-v1";
const GITHUB_CACHE_TTL_S = 1800; // 30 minutes

function detectDevice(ua) {
  if (!ua) return "desktop";
  if (/ipad|tablet|playbook|silk/i.test(ua)) return "tablet";
  if (/mobi|iphone|ipod|android/i.test(ua)) return "mobile";
  return "desktop";
}

function normalizeRef(raw) {
  if (!raw || typeof raw !== "string") return "direct";
  try {
    const host = new URL(raw).hostname.toLowerCase().replace(/^www\./, "");
    if (!host || host === "hyunseob.me" || host.endsWith(".hyunseob.me") || host.endsWith(".workers.dev")) {
      return "direct";
    }
    return host.slice(0, 80);
  } catch {
    return "direct";
  }
}

function kstDate(ms = Date.now()) {
  return new Date(ms + 9 * 3600000).toISOString().slice(0, 10);
}

// 쿠키 없이 일별 고유 방문자(UV)를 추정하는 단방향 해시 (원본 IP는 저장하지 않음)
async function hashVisitor(date, ip, ua) {
  const raw = new TextEncoder().encode(`hyunseob.me|${date}|${ip || "0"}|${(ua || "").slice(0, 120)}`);
  const buf = await crypto.subtle.digest("SHA-256", raw);
  return Array.from(new Uint8Array(buf).slice(0, 8), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function queryLatestVideo(db) {
  if (!db) return null;
  try {
    return await db.prepare(
      "SELECT video_id, title, published_at, duration_s, view_count FROM yt_videos WHERE privacy = 'public' AND (duration_s IS NULL OR duration_s > 60) ORDER BY published_at DESC LIMIT 1"
    ).first();
  } catch {
    return null;
  }
}

async function queryYoutubeChannel(db) {
  if (!db) return null;
  try {
    return await db.prepare(
      "SELECT subscriber_count, view_count, video_count FROM channel_snapshots ORDER BY at DESC LIMIT 1"
    ).first();
  } catch {
    return null;
  }
}

async function fetchGithubStats(ctx) {
  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheReq = new Request(GITHUB_CACHE_KEY, { method: "GET" });

  if (cache) {
    try {
      const hit = await cache.match(cacheReq);
      if (hit) return await hit.json();
    } catch {}
  }

  try {
    const res = await fetch(
      `https://api.github.com/users/${GITHUB_USER}/repos?per_page=100&type=owner&sort=updated`,
      {
        headers: {
          "user-agent": "hyunseob.me-worker",
          accept: "application/vnd.github+json",
        },
      }
    );
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list)) return null;

    const repos = {};
    let totalStars = 0;
    for (const r of list) {
      if (!r || r.fork || r.private) continue;
      const stars = typeof r.stargazers_count === "number" ? r.stargazers_count : 0;
      repos[r.full_name] = stars;
      totalStars += stars;
    }

    const payload = {
      total_stars: totalStars,
      repos,
      fetched_at: new Date().toISOString(),
    };

    if (cache) {
      const toStore = new Response(JSON.stringify(payload), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": `public, max-age=${GITHUB_CACHE_TTL_S}`,
        },
      });
      ctx.waitUntil(cache.put(cacheReq, toStore).catch(() => {}));
    }

    return payload;
  } catch {
    return null;
  }
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);

    // 통합 실시간 통계: YouTube 채널/최신 영상 (slate D1) + GitHub 스타 수 (30분 엣지 캐시)
    if (url.pathname === "/api/stats" && req.method === "GET") {
      const [channel, latestVideo, github] = await Promise.all([
        queryYoutubeChannel(env.DB),
        queryLatestVideo(env.DB),
        fetchGithubStats(ctx),
      ]);

      return new Response(
        JSON.stringify({
          youtube: {
            subscriber_count: channel?.subscriber_count ?? null,
            view_count: channel?.view_count ?? null,
            video_count: channel?.video_count ?? null,
            latest_video: latestVideo || null,
          },
          github,
        }),
        {
          headers: {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=300",
          },
        }
      );
    }

    // 최신 공개 유튜브 본편 영상 1건 (하위 호환 유지)
    if (url.pathname === "/api/latest-video" && req.method === "GET") {
      const row = await queryLatestVideo(env.DB);
      return new Response(JSON.stringify({ video: row || null }), {
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": row ? "public, max-age=300" : "no-store",
        },
      });
    }

    if (url.pathname === "/api/event" && req.method === "POST") {
      const ua = req.headers.get("user-agent") || "";
      if (BOT_RE.test(ua)) return new Response(null, { status: 204 });

      let body = null;
      try {
        body = await req.json();
      } catch {
        return new Response(null, { status: 400 });
      }

      const kind = body?.kind === "click" ? "click" : body?.kind === "view" ? "view" : null;
      if (!kind) return new Response(null, { status: 400 });

      const now = Date.now();
      const at = new Date(now).toISOString();
      const date = kstDate(now);
      const rawTarget = typeof body.target === "string" ? body.target.trim().slice(0, 100) : "";
      const target = rawTarget || null;
      const targetUrl = kind === "click" && typeof body.url === "string" ? body.url.trim().slice(0, 300) : null;
      const refHost = normalizeRef(body.ref);
      const country = req.cf && typeof req.cf.country === "string" ? req.cf.country : null;
      const device = detectDevice(ua);
      const ip = req.headers.get("cf-connecting-ip") || "";
      const visitorHash = await hashVisitor(date, ip, ua);

      if (env.DB) {
        ctx.waitUntil(
          env.DB.prepare(
            "INSERT INTO link_events (at, date, kind, target, url, ref_host, country, device, visitor_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
          )
            .bind(at, date, kind, target, targetUrl, refHost, country, device, visitorHash)
            .run()
            .catch(() => {})
        );
      }

      return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
    }

    return env.ASSETS.fetch(req);
  },
};
