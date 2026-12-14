"""Catalog (www prices.html) maintenance: parse cards, remove/restore them, delete reviews.

prices.html is rebuilt by the website's tools/build-internal-links.js on every push: it
collects every <div class="price-card"> inside the hub and re-sorts them into the right
tab/category. So a restored card only has to land inside the hub — after the first
prices-grid opener — and the next Action run files it correctly.
"""
import logging
import re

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


# ── Decision (results come from the local scanner, home IP) ─────────────────
UNAVAILABLE = {"not_found", "no_ship"}
AVAILABLE = {"free", "paid"}
UNAVAILABLE_DAYS = 28   # no-ship / out of stock this long, confirmed every run -> delete
BRAKE_RATIO = 0.30
PRICE_CHANGE = 0.10
_OOS_PHRASES = ("currently unavailable", "out of stock", "temporarily out of stock")


def is_out_of_stock(raw_text: str | None) -> bool:
    t = (raw_text or "").lower()
    return any(p in t for p in _OOS_PHRASES)


def decide(row: dict, status: str, price: float | None, now) -> dict:
    """Pure function: given a row's current state and this run's result, return the new
    state plus an action: none / delete / restore / protected_alert.

    Rules (user, 14/12/26):
      ships to Israel (free/paid)   -> clock reset, keep checking
      no_ship / out of stock        -> keep checking; delete once 28 days have passed since
                                       the first unavailable result with no available one since
      not_found (gone from Amazon)  -> delete immediately
    """
    new = dict(row)
    action = "none"
    in_catalog = row.get("removed_from_catalog_at") is None
    protected = is_protected(row.get("slug"))
    if status == "not_found":
        new["unavailable_streak"] = row.get("unavailable_streak", 0) + 1
        new["first_unavailable_at"] = row.get("first_unavailable_at") or now
        action = "protected_alert" if protected else "delete"
    elif status == "no_ship":
        new["unavailable_streak"] = row.get("unavailable_streak", 0) + 1
        first = row.get("first_unavailable_at") or now
        new["first_unavailable_at"] = first
        if (now - first).days >= UNAVAILABLE_DAYS:
            action = "protected_alert" if protected else "delete"
    elif status in AVAILABLE:
        new["unavailable_streak"] = 0
        new["first_unavailable_at"] = None
        if not in_catalog and row.get("removed_reason") == "auto":
            action = "restore"
    # error / unknown: untouched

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
    """True if too many results say 'gone' at once — likely a scanner/location failure."""
    decided = [s for s in statuses if s in UNAVAILABLE or s in AVAILABLE]
    if len(decided) < 10:
        return False
    return sum(s in UNAVAILABLE for s in decided) / len(decided) > BRAKE_RATIO
