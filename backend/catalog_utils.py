"""Catalog (www prices.html) maintenance: parse cards, remove/restore them, delete reviews.

prices.html is rebuilt by the website's tools/build-internal-links.js on every push: it
collects every <div class="price-card"> inside the hub and re-sorts them into the right
tab/category. So a restored card only has to land inside the hub — after the first
prices-grid opener — and the next Action run files it correctly.
"""
import asyncio
import logging
import os
import re
import zlib

import httpx

from sqlalchemy import delete, select

from backend.blog_utils import commit_to_github, delete_github_file, get_github_file

logger = logging.getLogger(__name__)

PRICES_PATH = "prices.html"

# Reviews linked from the "what to buy" guide — never auto-deleted (the guide links would 404).
PROTECTED_SLUG_PREFIXES = (
    "acer-aspire-14-ai-copilot-pc",
    "dji-osmo-action-4-essential-combo",
    "new-balance-990v6",
    "kingrinder-k6",
    "govee-tv-backlight-3-lite",
)

_CARD_RE = re.compile(
    r"\n[ ]{6}<!--[^\n]*-->\n[ ]{6}<div class=\"price-card\">"
    r"(?:(?!<div class=\"price-card\">).)*?"
    r"\n[ ]{6}</div>\n",
    re.DOTALL,
)
_SLUG_RE = re.compile(r'href="blog/([^"]+)\.html"')
_ASIN_RE = re.compile(r'data-asin="([A-Z0-9]{10})"')
_VERDICT_RE = re.compile(r'data-verdict="([a-z]*)"')
_MARKET_RE = re.compile(r'data-market="([a-z]*)"')
_TITLE_RE = re.compile(r'<h3 class="price-card-title">(.*?)</h3>', re.DOTALL)
_GRID_OPEN = '<div class="prices-grid">'


def is_protected(slug: str | None) -> bool:
    return bool(slug) and slug.startswith(PROTECTED_SLUG_PREFIXES)


def parse_catalog(html: str) -> list[dict]:
    """Every card in prices.html → {asin, slug, title, market, verdict, html}."""
    cards = []
    for m in _CARD_RE.finditer(html):
        block = m.group(0)
        asin = _ASIN_RE.search(block)
        slug = _SLUG_RE.search(block)
        if not asin or not slug:
            continue
        verdict = _VERDICT_RE.search(block)
        market = _MARKET_RE.search(block)
        title = _TITLE_RE.search(block)
        v = verdict.group(1) if verdict else ""
        cards.append({
            "asin": asin.group(1),
            "slug": slug.group(1),
            "title": re.sub(r"<[^>]+>", "", title.group(1)).strip() if title else "",
            "verdict": v,
            "market": "none" if v == "none" else (market.group(1) if market else "il"),
            "html": block.strip("\n"),
        })
    return cards


def strip_cards(html: str, slugs: set[str]) -> tuple[str, dict[str, str]]:
    """Remove every card linking to one of `slugs`. Returns (html, {slug: card_html})."""
    removed: dict[str, str] = {}

    def _sub(m):
        block = m.group(0)
        s = _SLUG_RE.search(block)
        if s and s.group(1) in slugs:
            removed.setdefault(s.group(1), block.strip("\n"))
            return "\n"
        return block

    return _CARD_RE.sub(_sub, html), removed


def insert_cards(html: str, cards_html: list[str]) -> str:
    """Insert cards right after the first prices-grid opener (the generator re-sorts them)."""
    if not cards_html:
        return html
    i = html.find(_GRID_OPEN)
    if i < 0:
        raise ValueError("prices-grid not found in prices.html")
    i += len(_GRID_OPEN)
    chunk = "".join(f"\n      {c.strip()}\n" for c in cards_html)
    return html[:i] + chunk + html[i:]


async def remove_cards(slugs: set[str], message: str) -> dict[str, str]:
    """Strip cards from prices.html in one commit. Returns {slug: card_html} actually removed."""
    if not slugs:
        return {}
    current, sha = await get_github_file(PRICES_PATH)
    updated, removed = strip_cards(current, slugs)
    if removed:
        await commit_to_github(PRICES_PATH, updated, message, sha)
    return removed


async def restore_cards(cards_html: list[str], message: str) -> int:
    """Put saved cards back into prices.html in one commit. Skips cards already present."""
    if not cards_html:
        return 0
    current, sha = await get_github_file(PRICES_PATH)
    present = {c["slug"] for c in parse_catalog(current)}
    todo = []
    for c in cards_html:
        s = _SLUG_RE.search(c)
        if s and s.group(1) not in present:
            todo.append(c)
    if todo:
        await commit_to_github(PRICES_PATH, insert_cards(current, todo), message, sha)
    return len(todo)


async def delete_review(asin: str, slug: str | None, db) -> dict:
    """Delete a review entirely: HTML file (→404), its catalog card, the published row,
    dismiss the ASIN, drop unsent social-queue rows. Works without a BlogPublishedAsin row.
    Does not commit the DB session — the caller does."""
    from backend.models import BlogDismissedAsin, BlogPublishedAsin, BlogSocialQueue

    if not slug:
        row = (await db.execute(
            select(BlogPublishedAsin).where(BlogPublishedAsin.asin == asin)
        )).scalar_one_or_none()
        slug = row.slug if row else None

    file_deleted = card_removed = False
    if slug:
        file_deleted = await delete_github_file(f"blog/{slug}.html", f"blog: unpublish {slug}")
        card_removed = bool(await remove_cards({slug}, f"prices: remove card {slug}"))

    await db.execute(delete(BlogPublishedAsin).where(BlogPublishedAsin.asin == asin))
    exists = (await db.execute(
        select(BlogDismissedAsin).where(BlogDismissedAsin.asin == asin)
    )).scalar_one_or_none()
    if not exists:
        db.add(BlogDismissedAsin(asin=asin))
    try:
        await db.execute(delete(BlogSocialQueue).where(
            BlogSocialQueue.asin == asin,
            BlogSocialQueue.telegram_sent.is_(False),
            BlogSocialQueue.facebook_sent.is_(False),
            BlogSocialQueue.instagram_sent.is_(False),
        ))
    except Exception as e:
        logger.warning("delete_review social-queue cleanup error for %s: %s", asin, e)
    return {"slug": slug, "file_deleted": file_deleted, "card_removed": card_removed}


def price_to_float(price: str | None) -> float | None:
    """'ILS 419.81' / '₪1,299.00' → 419.81. Only ILS prices — a USD price is not comparable."""
    if not price:
        return None
    p = price.strip()
    if not (p.upper().startswith("ILS") or p.startswith("₪")):
        return None
    m = re.search(r"\d[\d,]*(?:\.\d+)?", p)
    if not m:
        return None
    try:
        return float(m.group(0).replace(",", ""))
    except ValueError:
        return None


# ── Weekly decision ─────────────────────────────────────────────────────────
UNAVAILABLE = {"not_found", "no_ship"}
AVAILABLE = {"free", "paid"}
DELETE_AT = 5      # first "no ship / out of stock" + 4 more weekly checks -> delete
BRAKE_RATIO = 0.30
PRICE_CHANGE = 0.10
_OOS_PHRASES = ("currently unavailable", "out of stock", "temporarily out of stock")


def is_out_of_stock(raw_text: str | None) -> bool:
    t = (raw_text or "").lower()
    return any(p in t for p in _OOS_PHRASES)


def decide(row: dict, status: str, price: float | None) -> dict:
    """Pure function: given a row's current state and this week's result, return the new
    state plus an action: none / delete / restore / protected_alert.

    Rules (user, 14/12/26):
      ships to Israel (free/paid) -> streak reset, keep checking weekly
      no_ship (incl. out of stock) -> weekly for 4 weeks, then delete if unchanged
      not_found (gone from Amazon) -> delete immediately
    """
    new = dict(row)
    action = "none"
    in_catalog = row.get("removed_from_catalog_at") is None
    if status == "not_found":
        new["unavailable_streak"] = row.get("unavailable_streak", 0) + 1
        action = "protected_alert" if is_protected(row.get("slug")) else "delete"
    elif status in UNAVAILABLE:
        new["unavailable_streak"] = row.get("unavailable_streak", 0) + 1
        if new["unavailable_streak"] >= DELETE_AT:
            action = "protected_alert" if is_protected(row.get("slug")) else "delete"
    elif status in AVAILABLE:
        new["unavailable_streak"] = 0
        if not in_catalog and row.get("removed_reason") == "auto":
            action = "restore"
    # error / unknown: streak untouched

    if status in AVAILABLE or status in UNAVAILABLE:
        flag = "paid" if status == "paid" else None
        if price is not None:
            new["last_price"] = price
            base = row.get("review_price")
            if base is None:
                new["review_price"] = price  # first clean read = baseline
            elif base > 0 and abs(price - base) / base > PRICE_CHANGE:
                flag = "price_changed" if flag is None else flag
        new["flag"] = flag
    return {"row": new, "action": action}


def brake_tripped(statuses: list[str]) -> bool:
    """True if too many results say 'gone' at once — likely a proxy/cookie failure."""
    decided = [s for s in statuses if s in UNAVAILABLE or s in AVAILABLE or s == "in_stock"]
    if len(decided) < 10:
        return False
    return sum(s in UNAVAILABLE for s in decided) / len(decided) > BRAKE_RATIO


# ── Phase 1: free availability check via the Creators API ───────────────────
# Approved 14/12/26 to keep Decodo spend down: every product goes through the API weekly
# (free); only the ones that need an Israel-shipping verdict go to Decodo (see needs_decodo).
_API_IN_STOCK = {"IN_STOCK", "IN_STOCK_SCARCE", "AVAILABLE_DATE", "PREORDER", "LEADTIME"}
_API_OOS = {"OUT_OF_STOCK"}
_ERR_ASIN_RE = re.compile(r"\b([A-Z0-9]{10})\b")
ROTATION = 4  # in-stock products get an Israel-shipping (Decodo) check once every 4 weeks


def _classify_item(item: dict) -> dict:
    listings = ((item.get("offersV2") or {}).get("listings")) or []
    types = {((l.get("availability") or {}).get("type") or "").upper() for l in listings}
    price = None
    for l in listings:
        amt = (((l.get("price") or {}).get("money")) or {}).get("amount")
        if amt is not None:
            price = float(amt)
            break
    msg = ((listings[0].get("availability") or {}).get("message") if listings else "") or ""
    if types & _API_IN_STOCK:
        state = "in_stock"
    elif types and types <= _API_OOS:
        state = "oos"
    else:
        state = "no_offer"  # no listing / unknown type — let Decodo decide, never delete on this
    return {"state": state, "price_usd": price, "message": msg}


async def fetch_availability(asins: list[str]) -> dict[str, dict]:
    """ASIN -> {"state": in_stock|oos|no_offer|missing|inaccessible|error, "price_usd", "message"}.
    Raises if the token can't be obtained (caller aborts the run)."""
    client_id = os.getenv("AMAZON_CLIENT_ID")
    client_secret = os.getenv("AMAZON_CLIENT_SECRET")
    partner_tag = os.getenv("AMAZON_AFFILIATE_TAG") or os.getenv("AMAZON_PARTNER_TAG", "amzfreeil-20")
    marketplace = os.getenv("AMAZON_MARKETPLACE", "www.amazon.com")
    out: dict[str, dict] = {}
    async with httpx.AsyncClient(timeout=30) as client:
        tr = await client.post(
            "https://api.amazon.com/auth/o2/token",
            json={"grant_type": "client_credentials", "client_id": client_id,
                  "client_secret": client_secret, "scope": "creatorsapi::default"},
            headers={"Content-Type": "application/json"},
        )
        tr.raise_for_status()
        token = tr.json()["access_token"]
        for i in range(0, len(asins), 10):
            batch = asins[i:i + 10]
            data = None
            for attempt in range(1, 4):
                try:
                    r = await client.post(
                        "https://creatorsapi.amazon/catalog/v1/getItems",
                        json={"itemIds": batch, "itemIdType": "ASIN", "partnerTag": partner_tag,
                              "partnerType": "Associates", "marketplace": marketplace,
                              "resources": ["offersV2.listings.availability",
                                            "offersV2.listings.price"]},
                        headers={"Authorization": f"Bearer {token}",
                                 "Content-Type": "application/json", "x-marketplace": marketplace},
                    )
                    if r.status_code == 429 and attempt < 3:
                        await asyncio.sleep(2 ** attempt)
                        continue
                    r.raise_for_status()
                    data = r.json()
                except Exception as e:
                    logger.warning(f"[catalog] getItems batch {i // 10} failed: {e}")
                break
            if data is None:
                for a in batch:
                    out[a] = {"state": "error", "price_usd": None, "message": ""}
                continue
            for item in (data.get("itemsResult") or {}).get("items") or []:
                if item.get("asin"):
                    out[item["asin"]] = _classify_item(item)
            for err in data.get("errors") or []:
                code = err.get("code") or ""
                state = ("inaccessible" if code == "ItemNotAccessible"
                         else "missing" if code in ("InvalidParameterValue", "ItemNotFound")
                         else "error")
                for a in _ERR_ASIN_RE.findall(err.get("message") or ""):
                    if a in batch and a not in out:
                        out[a] = {"state": state, "price_usd": None, "message": code}
            for a in batch:
                out.setdefault(a, {"state": "error", "price_usd": None, "message": "no data"})
            await asyncio.sleep(1)
    return out


def in_rotation(asin: str, iso_week: int) -> bool:
    return zlib.crc32(asin.encode()) % ROTATION == iso_week % ROTATION


def needs_decodo(row: dict, api_state: str, iso_week: int) -> bool:
    """Phase 2 targets: anything the API can't settle, anything already being tracked,
    and a rotating quarter of healthy products (Israel shipping can change silently)."""
    if api_state in ("missing", "inaccessible", "no_offer"):
        return True
    if api_state != "in_stock":
        return False  # oos is settled by the API; error = skip this week
    if row.get("unavailable_streak", 0) > 0 or row.get("removed_reason") == "auto":
        return True
    return in_rotation(row["asin"], iso_week)


def final_status(api_state: str, decodo: str | None) -> str | None:
    """Combine both phases into the status decide() sees. None = skip this week."""
    if api_state == "error":
        return None
    if api_state == "oos":
        return "no_ship"  # out of stock -> same 4-week clock as no-ship
    if api_state == "in_stock":
        # Decodo's "gone" contradicts a live API listing -> ignore it (proxy noise).
        return decodo if decodo in ("free", "paid", "no_ship") else "in_stock"
    # missing / inaccessible / no_offer: only Decodo can decide
    if decodo == "not_found" and api_state == "no_offer":
        return None  # API sees the item exists — don't delete on a page fetch alone
    return decodo if decodo in ("free", "paid", "no_ship", "not_found") else None
