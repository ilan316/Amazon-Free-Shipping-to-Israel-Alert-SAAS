import json, subprocess, urllib.request, urllib.error, urllib.parse, smtplib, ssl
from datetime import datetime, timedelta, timezone

SAAS = r"C:\Users\ilan\Downloads\Projects\Amazon Free Shipping to Israel Alert SaaS"
APP = "https://app.amzfreeil.com"
v = json.loads(subprocess.run(["railway", "variables", "--json"], capture_output=True, cwd=SAAS,
                              shell=True).stdout.decode("utf-8-sig"))


def req(url, headers=None, data=None, method=None, proxy=None):
    h = {"User-Agent": "rotation-check"}
    h.update(headers or {})
    body = json.dumps(data).encode() if isinstance(data, (dict, list)) else data
    if isinstance(data, (dict, list)):
        h.setdefault("Content-Type", "application/json")
    r = urllib.request.Request(url, data=body, headers=h, method=method)
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({"http": proxy, "https": proxy})) \
        if proxy else urllib.request.build_opener()
    try:
        with opener.open(r, timeout=25) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception as e:
        return None, str(e).encode()


def report(name, ok, detail=""):
    print(f"{'OK ' if ok else 'BAD'} {name:28} {detail}")


def check(name, fn):
    try:
        fn()
    except Exception as e:
        report(name, False, f"exception {type(e).__name__}: {str(e)[:120]}")


def anthropic():
    s, _ = req("https://api.anthropic.com/v1/models",
               {"x-api-key": v["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01"})
    report("ANTHROPIC_API_KEY", s == 200, s)


def github():
    repo = v.get("GITHUB_REPO", "ilan316/Amazon-Free-Shipping-to-Israel-Alert-website")
    s, b = req(f"https://api.github.com/repos/{repo}",
               {"Authorization": f"Bearer {v['GITHUB_TOKEN']}", "Accept": "application/vnd.github+json"})
    push = s == 200 and json.loads(b).get("permissions", {}).get("push")
    report("GITHUB_TOKEN", bool(push), f"{s} push={push}")


def railway():
    q = ('{ deployments(input: { projectId: "4c3574c6-e57a-48c2-bfe1-c272f0e851de", '
         'serviceId: "6364954c-cf2c-4684-8148-c0849501704d" }, first: 1) { edges { node { status } } } }')
    s, b = req("https://backboard.railway.app/graphql/v2", {"Authorization": f"Bearer {v['RAILWAY_API_TOKEN']}"},
               {"query": q})
    ok = s == 200 and not json.loads(b).get("errors")
    report("RAILWAY_API_TOKEN", ok, s)


def meta(key):
    tok = v[key]
    s, b = req("https://graph.facebook.com/v19.0/debug_token?" +
               urllib.parse.urlencode({"input_token": tok, "access_token": tok}))
    d = json.loads(b).get("data", {}) if s == 200 else {}
    report(key, bool(d.get("is_valid")), f"{s} valid={d.get('is_valid')}")


def telegram(key):
    s, b = req(f"https://api.telegram.org/bot{v[key]}/getMe")
    report(key, s == 200, s)


def resend():
    s, b = req("https://api.resend.com/domains", {"Authorization": f"Bearer {v['RESEND_API_KEY']}"})
    # send-only keys answer 401 restricted_api_key: the key is valid but not full-access
    restricted = b"restricted" in b
    report("RESEND_API_KEY", s == 200 or restricted, f"{s}{' (send-only key)' if restricted else ''}")


def upstash():
    s, b = req(v["UPSTASH_REDIS_REST_URL"].rstrip("/") + "/ping",
               {"Authorization": f"Bearer {v['UPSTASH_REDIS_REST_TOKEN']}"})
    report("UPSTASH_REDIS_REST_TOKEN", s == 200, s)


def decodo():
    now = datetime.now(timezone.utc)
    s, _ = req("https://api.decodo.com/api/v2/statistics/traffic", {"Authorization": v["DECODO_API_KEY"]},
               {"proxyType": "residential_proxies",
                "startDate": (now - timedelta(days=1)).strftime("%Y-%m-%d 00:00:00"),
                "endDate": now.strftime("%Y-%m-%d 23:59:59"), "groupBy": "day"})
    report("DECODO_API_KEY", s == 200, s)


def proxy(key):
    if not v.get(key):
        report(key, True, "not set")
        return
    s, _ = req("https://api.ipify.org", proxy=v[key])
    report(key, s == 200, s)


def amazon():
    s, b = req("https://api.amazon.com/auth/o2/token", data={
        "grant_type": "client_credentials", "client_id": v["AMAZON_CLIENT_ID"],
        "client_secret": v["AMAZON_CLIENT_SECRET"], "scope": "creatorsapi::default"})
    report("AMAZON_CLIENT_SECRET", s == 200, s)


def gmail():
    user = next((v[k] for k in ("GMAIL_USER", "GMAIL_ADDRESS", "GMAIL_SENDER", "SMTP_USER") if v.get(k)), None)
    if not user:
        report("GMAIL_APP_PASSWORD", False, "no gmail user var found")
        return
    with smtplib.SMTP_SSL("smtp.gmail.com", 465, context=ssl.create_default_context(), timeout=20) as smtp:
        smtp.login(user, v["GMAIL_APP_PASSWORD"])
    report("GMAIL_APP_PASSWORD", True, "smtp login")


def admin_token():
    s, _ = req(APP + "/admin/logs?lines=1", {"X-Admin-Token": v["ADMIN_SECRET_TOKEN"]})
    s2, _ = req(APP + "/admin/logs?lines=1", {"X-Admin-Token": "wrong"})
    report("ADMIN_SECRET_TOKEN (live)", s == 200 and s2 in (401, 403), f"new={s} wrong={s2}")


def sync_secret():
    s, _ = req(APP + "/internal/product-stats", {"X-Sync-Secret": v["INTERNAL_SYNC_SECRET"]})
    s2, _ = req(APP + "/internal/product-stats", {"X-Sync-Secret": "wrong"})
    report("INTERNAL_SYNC_SECRET (live)", s == 200 and s2 in (401, 403), f"new={s} wrong={s2}")


for n, f in [("anthropic", anthropic), ("github", github), ("railway", railway),
             ("fb", lambda: meta("FACEBOOK_PAGE_TOKEN")), ("capi", lambda: meta("META_CAPI_TOKEN")),
             ("admin", admin_token), ("sync", sync_secret),
             ("tg1", lambda: telegram("TELEGRAM_BOT_TOKEN")), ("tg2", lambda: telegram("TELEGRAM_PRODUCT_BOT_TOKEN")),
             ("resend", resend), ("upstash", upstash), ("decodo", decodo),
             ("pp", lambda: proxy("PLAYWRIGHT_PROXY")), ("rp", lambda: proxy("RESIDENTIAL_PROXY")),
             ("amazon", amazon), ("gmail", gmail)]:
    check(n, f)
