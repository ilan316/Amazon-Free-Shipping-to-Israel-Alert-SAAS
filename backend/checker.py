"""
Amazon Free Shipping to Israel Checker — Web SaaS version.
Adapted from the desktop checker.py.

Key changes vs desktop:
  - Removed PyInstaller path block
  - Removed check_all_products() (replaced by scheduler.py)
  - Added BrowserManager singleton (shared context, serialized checks)
  - headless=True always (server has no display)
  - Browser profile stored at BROWSER_PROFILE_DIR env var (Railway volume)
"""

import asyncio
import os
import time
import random
import re
import logging
from dataclasses import dataclass
from enum import Enum

import httpx
from curl_cffi.requests import AsyncSession as CurlSession
from bs4 import BeautifulSoup
from playwright.async_api import (
    async_playwright,
    Page,
    TimeoutError as PWTimeout,
)

_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/120.0.0.0 Safari/537.36"
)

# Resource types to block in Playwright pages (speed + bandwidth optimisation)
_BLOCK_RESOURCE_TYPES = {"image", "media", "font", "stylesheet"}

# Third-party script domains to block — analytics/ads that Amazon loads but we don't need.
# Amazon's own JS (amazon.com, ssl-images-amazon.com, media-amazon.com) is kept.
_BLOCK_SCRIPT_DOMAINS = {
    # Third-party trackers / ads
    "google-analytics.com", "googletagmanager.com", "doubleclick.net",
    "amazon-adsystem.com", "adsystem.com", "advertising.com",
    "scorecardresearch.com", "omtrdc.net", "demdex.net",
    "adobedtm.com", "2mdn.net", "criteo.com", "criteo.net",
    # Amazon-owned tracking/analytics (safe to block — not used for price/delivery rendering)
    "fls-na.amazon.com", "fls-eu.amazon.com", "fls.amazon.com",
    "ir-na.amazon-adsystem.com",
    # Non-essential Amazon CDN JS (video player, enhanced images, recommendations)
    "m.media-amazon.com",
}

logger = logging.getLogger(__name__)

BROWSER_PROFILE_DIR = os.environ.get("BROWSER_PROFILE_DIR", "/app/browser_profile")
# Close Chromium after this many idle seconds (it holds hundreds of MB while open).
# 0 = legacy behaviour: launch at startup and keep it open for the server lifetime.
BROWSER_IDLE_TIMEOUT = int(os.environ.get("BROWSER_IDLE_TIMEOUT", "300"))
# Playwright for the "suspect price" case only (NO_SHIP with an empty/USD price).
# Off by default: 156 such launches on 22-29/12/2026 returned pw_ok=0, and every launch
# leaves hundreds of MB billed on Railway. These products still get the curl_cffi retry.
# ERROR/UNKNOWN always fall back to Playwright. Set to 1 to restore.
PLAYWRIGHT_PRICE_FALLBACK = os.environ.get("PLAYWRIGHT_PRICE_FALLBACK", "0") == "1"

# Residential proxy for Playwright browser (SOCKS5 format with sticky session)
# Format: socks5h://user-SESSION-country-us:pass@gate.decodo.com:7000
_PLAYWRIGHT_PROXY_URL = os.environ.get("PLAYWRIGHT_PROXY", "")

# Same Israeli proxy reused for httpx product checks — gives Israel IP so Amazon shows ILS prices
_HTTPX_PROXY = os.environ.get("PLAYWRIGHT_PROXY", "")


def _parse_playwright_proxy(url: str) -> dict | None:
    """Parse a proxy URL into Playwright's proxy dict format."""
    if not url:
        return None
    try:
        from urllib.parse import urlparse
        p = urlparse(url)
        scheme = "socks5" if p.scheme.startswith("socks5") else p.scheme
        return {
            "server": f"{scheme}://{p.hostname}:{p.port}",
            "username": p.username or "",
            "password": p.password or "",
        }
    except Exception:
        return None

# ── Data types ────────────────────────────────────────────────────────────────

class ShippingStatus(Enum):
    FREE      = "FREE"
    PAID      = "PAID"
    NO_SHIP   = "NO_SHIP"
    NOT_FOUND = "NOT_FOUND"
    UNKNOWN   = "UNKNOWN"
    ERROR     = "ERROR"


@dataclass
class CheckResult:
    asin: str
    status: ShippingStatus
    raw_text: str = ""
    error_message: str = ""
    product_name: str = ""
    found_in_aod: bool = False
    last_price: str = ""
    image_url: str = ""
    amazon_category: str = ""
    israel_extra_cost: str = ""
    israel_cost_kind: str = ""
    raw_html: str | None = None


_DELIVERY_IDS = [
    "mir-layout-DELIVERY_BLOCK", "ddmDeliveryMessage", "deliveryMessageMirId",
    "delivery-message", "price-shipping-message", "exports_feature_div",
    "shippingMessageInsideBuyBox_feature_div", "availability",
    "availabilityInsideBuyBox_feature_div", "buybox", "buyBoxInner",
]


def save_buybox_snapshot(asin: str, html: str, raw_text: str) -> str | None:
    """Extract buybox + delivery block from Amazon HTML and save as annotated .html file."""
    import html as _html_lib
    from datetime import datetime as _dt

    snapshots_dir = os.path.join(BROWSER_PROFILE_DIR, "screenshots")
    os.makedirs(snapshots_dir, exist_ok=True)
    ts = _dt.utcnow().strftime("%Y%m%d_%H%M%S")
    path = os.path.join(snapshots_dir, f"{asin}_{ts}.html")

    soup = BeautifulSoup(html, "html.parser")

    # Find the delivery element that matched
    delivery_el = None
    matched_id = None
    for el_id in _DELIVERY_IDS:
        el = soup.find(id=el_id)
        if el and el.get_text(strip=True):
            delivery_el = el
            matched_id = el_id
            break

    exports_el = soup.find(id="exports_feature_div")
    price_el = (
        soup.find(id="corePriceDisplay_desktop_feature_div")
        or soup.find(id="apex_desktop")
        or soup.find(id="priceblock_ourprice")
    )
    title_el = soup.find(id="productTitle")
    title = _html_lib.escape(title_el.get_text(strip=True)[:120]) if title_el else asin

    def _clean(el):
        if not el:
            return "<em style='color:#aaa'>לא נמצא</em>"
        for tag in el.find_all(["script", "style", "noscript"]):
            tag.decompose()
        return str(el)

    delivery_html = _clean(delivery_el)
    exports_html = _clean(exports_el) if exports_el and exports_el is not delivery_el else ""
    price_html = _clean(price_el)
    raw_text_escaped = _html_lib.escape(raw_text or "—")
    ts_fmt = f"{ts[:4]}-{ts[4:6]}-{ts[6:8]} {ts[9:11]}:{ts[11:13]}:{ts[13:15]} UTC"

    page = f"""<!DOCTYPE html>
<html dir="ltr">
<head><meta charset="utf-8">
<title>Buybox Snapshot — {asin}</title>
<style>
body{{font-family:Arial,sans-serif;max-width:960px;margin:24px auto;padding:0 20px;background:#f5f5f5;}}
.meta{{background:#fff3cd;border:1px solid #ffc107;border-radius:6px;padding:12px 16px;margin-bottom:14px;font-size:.88rem;}}
.extracted{{background:#e8f5e9;border:2px solid #4caf50;border-radius:6px;padding:14px 18px;font-size:1.05rem;font-weight:bold;color:#1b5e20;margin-bottom:14px;word-break:break-word;}}
.section{{background:#fff;border:1px solid #ddd;border-radius:6px;padding:16px;margin-bottom:14px;overflow:auto;}}
.section h3{{margin:0 0 10px;color:#666;font-size:.8rem;text-transform:uppercase;letter-spacing:.5px;}}
</style>
</head>
<body>
<h2 style="margin-bottom:10px;">📦 Buybox Snapshot — {asin}</h2>
<div class="meta"><strong>מוצר:</strong> {title}<br>
<strong>זמן:</strong> {ts_fmt} &nbsp;|&nbsp; <strong>סלקטור שהותאם:</strong> <code>{matched_id or 'none'}</code></div>
<div class="extracted">✅ טקסט שחולץ: {raw_text_escaped}</div>
<div class="section"><h3>Price Block</h3>{price_html}</div>
<div class="section"><h3>Delivery Block — #{matched_id or 'לא נמצא'}</h3>{delivery_html}</div>
{"<div class='section'><h3>Exports Block — #exports_feature_div</h3>" + exports_html + "</div>" if exports_html else ""}
</body></html>"""

    try:
        with open(path, "w", encoding="utf-8") as f:
            f.write(page)
        logger.info(f"[{asin}] Buybox snapshot saved: {path}")
        return path
    except Exception as e:
        logger.warning(f"[{asin}] Buybox snapshot failed: {e}")
        return None


# ── Selectors ─────────────────────────────────────────────────────────────────

DELIVER_TO_SELECTORS = [
    "#nav-global-location-popover-link",
    "#glow-ingress-line2",
    "#glow-ingress-line1",
]

SHIP_OUTSIDE_US_SELECTORS = [
    "#GLUXCountryList",          # already on international tab
    "span#GLUXDeliveryToAddress",
    "a#GLUXChangeAddressLink",
    "span[id*='GLUXChangeAddress']",
    "a[href*='GLUXChangeAddress']",
    "span.a-declarative[data-action*='GLUXChangeAddress']",
    "text=Ship outside the US",
    "text=Deliver outside the US",
    "text=Change",
]

COUNTRY_DROPDOWN_SELECTORS = [
    "#GLUXCountryList",
    "select.a-native-dropdown[name='countryCode']",
    "#GLUXCountryList_0",
    "select[name='countryCode']",
]

APPLY_BTN_SELECTORS = [
    "#GLUXConfirmClose",
    "input[name='glowDoneButton']",
    ".a-popover-footer .a-button-primary input",
    "#GLUXZipUpdate",
    "span#GLUXConfirmClose-announce",
]

DELIVERY_BLOCK_SELECTORS = [
    "#mir-layout-DELIVERY_BLOCK",
    "#ddmDeliveryMessage",
    "#deliveryMessageMirId",
    "#delivery-message",
    "#price-shipping-message",
    "#exports_feature_div",
    "#shippingMessageInsideBuyBox_feature_div",
    "#availability",
    "#availabilityInsideBuyBox_feature_div",
    "#buybox",
    "#buyBoxInner",
]

# Phrases that definitively mean NO_SHIP regardless of where they appear in the HTML
_NO_SHIP_PHRASES = [
    "this item cannot be shipped to your selected delivery location",
    "item can't be shipped to your selected delivery location",
    "cannot be shipped to your selected delivery location",
    "item cannot be shipped to your selected delivery location",
    "this item does not ship to your selected location",
    "doesn't ship to israel",
    "does not ship to israel",
    "cannot be shipped to israel",
    "not available for shipping to israel",
]

CAPTCHA_SELECTORS = [
    "form[action='/errors/validateCaptcha']",
    "input#captchacharacters",
]

REDIRECT_DECLINE_SELECTORS = [
    "#redir-modal .a-popover-closebutton",
    "#redir-modal .a-button-close",
    "#redir-modal [data-action='a-popover-close']",
    "button[data-action='a-popover-close']",
]

SEE_ALL_BUYING_SELECTORS = [
    "#buybox-see-all-buying-choices a",
    "#buybox-see-all-buying-choices",
    "a#aod-ingress-link",
    ".a-button-buybox a",
    "text=See All Buying Options",
]

AOD_OFFER_SELECTORS = [
    "#aod-offer-list",
    "#aod-container",
    "#aod-offer",
]


# ── Price extraction ──────────────────────────────────────────────────────────

def _extract_price(soup) -> str:
    """Extract current product price from parsed Amazon HTML.
    Only looks inside the buybox — avoids picking up prices from recommendations,
    sponsored sections, or other unrelated parts of the page.
    Returns a normalized string like 'ILS 42.81' or '$29.99', or '' if not found.
    Note: price does NOT include shipping, taxes, or customs fees.

    When multiple prices are found (e.g. main seller ILS + secondary seller USD),
    ILS/₪ prices are preferred over USD — because the ILS price is the Israel-facing
    buybox price, while USD belongs to a non-localised seller offer on the same page.
    """
    import re as _re
    # Ordered from most-specific (buybox) to less-specific — all scoped to buybox area
    buybox_selectors = [
        "#corePrice_desktop .a-offscreen",
        "#corePriceDisplay_desktop_feature_div .a-offscreen",
        "#corePrice_feature_div .a-offscreen",
        "#apex_desktop_qualifiedBuyBox .a-price .a-offscreen",
        "#apex_desktop .priceToPay .a-offscreen",
        ".priceToPay .a-offscreen",
        ".apexPriceToPay .a-offscreen",
        "#tp_price_block_total_price_ww .a-offscreen",
        "#buybox .a-price .a-offscreen",
        "#buyBoxInner .a-price .a-offscreen",
        "#priceblock_ourprice",
        "#price_inside_buybox",
        "#kindle-price",
    ]
    first_found = ""
    for sel in buybox_selectors:
        el = soup.select_one(sel)
        if el:
            txt = el.get_text().replace("\xa0", " ").strip()
            if txt and any(c.isdigit() for c in txt):
                # Normalize: ILS42.81 → ILS 42.81 (currency code stuck to digits)
                normalized = _re.sub(r"([A-Z]{2,})(\d)", r"\1 \2", txt)
                # Prefer ILS/₪ over USD — some pages show both (Israel seller + USD seller)
                if normalized.upper().startswith("ILS") or normalized.startswith("₪"):
                    return normalized
                if not first_found:
                    first_found = normalized
    return first_found


def _extract_israel_costs(soup) -> tuple[str, str]:
    """Extract the extra cost Amazon charges on top of the product price for Israel.

    Reads ONLY from #amazonGlobal_feature_div. The scoping is deliberate: the same
    "Shipping & Import Charges to Israel" phrasing also appears inside recommendation
    carousels (p13n-sc-uncoverable-faceout), and a page-wide search returns another
    product's numbers.

    The block carries an itemised "Shipping & Fee Details" table, which is what we read:

        Price | ILS 18.04 | AmazonGlobal Shipping | ILS 46.31 |
        Estimated Import Charges | ILS 0.00 | Total | ILS 64.35

    Read the table, not the one-line summary above it. That summary is phrased
    "No Import Charges & ILS 46.31 Shipping to Israel" — a label-then-amount regex on it
    reads the *shipping* figure as an import charge and inverts the meaning.

    Some listings only expose the older merged wording ("ILS Z Shipping & Import Charges
    to Israel"), where the two components genuinely cannot be split; that is the fallback.

    Returns (amount, kind). amount is everything Amazon adds on top of the product price.
      'shipping_import' — both a shipping fee and import charges
      'shipping_only'   — shipping fee, no import charges
      'import_only'     — free shipping, import charges only
      'free'            — nothing extra (amount '0')
      'combined'        — merged figure, split unavailable
      ''                — nothing usable found (amount '')
    """
    import re as _re

    block = soup.find(id="amazonGlobal_feature_div")
    if not block:
        return "", ""
    text = " ".join(block.get_text(separator=" ", strip=True).split())
    if not text:
        return "", ""

    def _row(label_pattern: str) -> float | None:
        """Amount on the table row with this label. FREE counts as 0.

        The amount must follow the label immediately — only the cell separator may sit
        between them. Anything looser starts matching the summary line above the table.
        """
        m = _re.search(label_pattern + r"[\s:|]*(?:ILS|₪)\s*([\d,]+\.?\d*)", text, _re.I)
        if m:
            try:
                return float(m.group(1).replace(",", ""))
            except ValueError:
                return None
        if _re.search(label_pattern + r"[\s:|]*free\b", text, _re.I):
            return 0.0
        return None

    shipping = _row(r"amazonglobal\s+shipping")
    imports = _row(r"(?:estimated\s+)?import\s+(?:charges|fees\s+deposit)")

    if shipping is not None or imports is not None:
        ship = shipping or 0.0
        imp = imports or 0.0
        total_extra = ship + imp
        if total_extra <= 0:
            return "0", "free"
        if ship > 0 and imp > 0:
            kind = "shipping_import"
        elif ship > 0:
            kind = "shipping_only"
        else:
            kind = "import_only"
        return f"{total_extra:.2f}", kind

    # Older merged wording — shipping and import in one figure, no split available.
    merged = _re.search(
        r"(?:ILS|₪)\s*([\d,]+\.?\d*)\s*(?:total\s+)?shipping\s*&\s*import\s*(?:charges|fees)",
        text, _re.I)
    if not merged:
        merged = _re.search(
            r"shipping\s*&\s*import\s*(?:charges|fees)[^\d₪]{0,40}(?:ILS|₪)\s*([\d,]+\.?\d*)",
            text, _re.I)
    if merged:
        amount = merged.group(1).replace(",", "")
        try:
            if float(amount) == 0:
                return "0", "free"
        except ValueError:
            return "", ""
        return amount, "combined"

    if _re.search(r"free\s+shipping", text, _re.I) and _re.search(r"no\s+import\s+charges", text, _re.I):
        return "0", "free"
    return "", ""


def extract_free_shipping_threshold(raw_text: str) -> str:
    """The order minimum above which Amazon ships free, from the delivery text.

        "FREE delivery Thursday, August 6 to Israel on eligible orders over ILS 148.47"

    Amazon gives free delivery unconditionally above ~$49 and conditionally below it.
    Both phrasings classify as FREE, so without this number a cheap product shows a
    "free shipping" badge and then asks for shipping at checkout.

    Reads the stored delivery text rather than the page, so it also works on rows that
    were checked before the Israel-cost extraction existed. Returns '' when absent.
    """
    import re as _re

    if not raw_text:
        return ""
    m = _re.search(
        r"eligible\s+(?:\w+\s+){0,2}?orders?\s+over\s*(?:ILS|₪|\$)\s*([\d,]+\.?\d*)",
        raw_text, _re.I)
    if not m:
        return ""
    amount = m.group(1).replace(",", "")
    try:
        return amount if float(amount) > 0 else ""
    except ValueError:
        return ""


def _extract_amazon_category(soup) -> str:
    """Extract top-level Amazon category from product page breadcrumb."""
    breadcrumb = soup.find(id="wayfinding-breadcrumbs_feature_div")
    if breadcrumb:
        first_link = breadcrumb.find("a")
        if first_link:
            return first_link.get_text(strip=True)
    return ""


def _extract_image_url(soup) -> str:
    """Extract product image URL from parsed Amazon HTML.
    Tries og:image meta tag first, then #landingImage img src."""
    og = soup.find("meta", property="og:image")
    if og and og.get("content"):
        return og["content"]
    img = soup.find(id="landingImage")
    if img and img.get("src") and img["src"].startswith("http"):
        return img["src"]
    img = soup.find(id="imgBlkFront")
    if img and img.get("src") and img["src"].startswith("http"):
        return img["src"]
    return ""


# ── Helpers ───────────────────────────────────────────────────────────────────

async def _pause(min_s: float, max_s: float):
    await asyncio.sleep(random.uniform(min_s, max_s))


async def _proxy_reachable(host: str, port: int, timeout: float = 5.0) -> bool:
    """Quick TCP connectivity check — returns False if port is blocked/unreachable."""
    try:
        _, writer = await asyncio.wait_for(
            asyncio.open_connection(host, port), timeout=timeout
        )
        writer.close()
        try:
            await writer.wait_closed()
        except Exception:
            pass
        return True
    except Exception:
        return False


# ── httpx location-setting via Amazon address-change API ──────────────────────

def _extract_csrf(html: str) -> str:
    """Extract Amazon anti-CSRF token from HTML via multiple known locations."""
    soup = BeautifulSoup(html, "html.parser")

    # Method 1: hidden input field
    el = soup.find("input", attrs={"name": "anti-csrftoken-a2z"})
    if el and el.get("value"):
        return el["value"]

    # Method 2: span with data attribute (used in some page variants)
    el = soup.find(attrs={"data-anti-csrftoken-a2z": True})
    if el:
        return el["data-anti-csrftoken-a2z"]

    # Method 3: script tag — "csrfToken":"<value>"
    m = re.search(r'"csrfToken"\s*:\s*"([^"]+)"', html)
    if m:
        return m.group(1)

    # Method 4: anti-csrftoken-a2z in any data attribute
    m = re.search(r'anti-csrftoken-a2z["\s:=]+([A-Za-z0-9+/=]{20,})', html)
    if m:
        return m.group(1)

    return ""


async def _try_set_location_httpx(proxy_url: str = "") -> tuple:
    """Set Israel delivery location by calling Amazon's internal address-change API.
    Uses curl_cffi to impersonate Chrome's TLS fingerprint — bypasses Amazon bot detection.
    Returns (success: bool, cookies: list) tuple."""
    base_headers = {
        "User-Agent": _BROWSER_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "Connection": "keep-alive",
        "Upgrade-Insecure-Requests": "1",
    }
    proxies = {"https": proxy_url, "http": proxy_url} if proxy_url else {}
    try:
        async with CurlSession(impersonate="chrome120") as session:
            # Step 1: Fetch a product page for session cookies + CSRF token
            resp = await session.get(
                "https://www.amazon.com/dp/B00EDR1X3O?psc=1&th=1",
                headers=base_headers, proxies=proxies, allow_redirects=True, timeout=30,
            )
            if "validateCaptcha" in str(resp.url) or "captchacharacters" in resp.text:
                logger.warning("curl_cffi location: CAPTCHA on initial page fetch")
                return False, []

            csrf_token = _extract_csrf(resp.text)
            logger.info(f"curl_cffi location: initial fetch status={resp.status_code}, csrf={'found' if csrf_token else 'NOT found'}")

            # Step 2: POST to address-change — try countryCode=IL, then zip
            api_headers = {
                **base_headers,
                "Content-Type": "application/x-www-form-urlencoded",
                "Referer": "https://www.amazon.com/",
                "anti-csrftoken-a2z": csrf_token,
                "X-Requested-With": "XMLHttpRequest",
            }
            payloads = [
                {"locationType": "LOCATION_INPUT", "zipCode": "", "countryCode": "IL",
                 "storeContext": "generic", "deviceType": "web",
                 "pageType": "Detail", "actionSource": "glow"},
                {"locationType": "LOCATION_INPUT", "zipCode": "6100001",
                 "storeContext": "generic", "deviceType": "web",
                 "pageType": "Detail", "actionSource": "glow"},
            ]

            api_resp = None
            for i, payload in enumerate(payloads):
                r = await session.post(
                    "https://www.amazon.com/portal-migration/hz/glow/address-change",
                    data=payload, headers=api_headers,
                    proxies=proxies, allow_redirects=True, timeout=30,
                )
                body_preview = r.text[:200].replace("\n", " ")
                logger.info(f"curl_cffi location: variant {i+1} → {r.status_code} | {body_preview!r}")
                if r.status_code in (200, 302):
                    # Check if Amazon accepted the location change (successful:1 in JSON body)
                    try:
                        import json as _json
                        resp_json = _json.loads(r.text)
                        if resp_json.get("successful") == 1 or resp_json.get("isAddressUpdated") == 1:
                            api_resp = r
                            break
                        else:
                            logger.warning(f"curl_cffi location: variant {i+1} returned HTTP 200 but successful=0 — trying next variant")
                    except Exception:
                        # Non-JSON response — accept it and proceed to verification step
                        api_resp = r
                        break

            if not api_resp:
                return False, []

            # Step 3: Delay then verify location on product page
            await asyncio.sleep(2.0)
            resp3 = await session.get(
                "https://www.amazon.com/dp/B00EDR1X3O?psc=1&th=1",
                headers=base_headers, proxies=proxies, allow_redirects=True, timeout=30,
            )
            if "validateCaptcha" in str(resp3.url) or "captchacharacters" in resp3.text:
                logger.warning("curl_cffi location: CAPTCHA on verification page")
                return False, []

            soup3 = BeautifulSoup(resp3.text, "html.parser")
            nav_text = ""
            for nav_id in ["glow-ingress-line2", "glow-ingress-line1",
                           "nav-global-location-popover-link"]:
                el = soup3.find(id=nav_id)
                if el:
                    nav_text = el.get_text(strip=True).lower()
                    break

            logger.info(f"curl_cffi location: verification nav text = {nav_text!r}")

            if "israel" in nav_text:
                cookie_list = [{"name": k, "value": v} for k, v in session.cookies.items()]
                logger.info(f"curl_cffi location: Israel confirmed ✓ ({len(cookie_list)} cookies)")
                return True, cookie_list

            logger.warning(f"curl_cffi location: Israel NOT confirmed in nav (nav_text={nav_text!r})")
            return False, []
    except Exception as e:
        logger.warning(f"curl_cffi location: error — {e}")
        return False, []


# ── httpx / HTML-based check (fast, parallel) ─────────────────────────────────

def _parse_html_delivery(html: str, asin: str) -> CheckResult:
    """Parse Amazon product HTML (from httpx) into a CheckResult."""
    soup = BeautifulSoup(html, "html.parser")

    # 404 / page-not-found detection
    if "title._TTD_.png" in html or ("sorry" in html.lower() and "couldn't find that page" in html.lower()):
        return CheckResult(asin, ShippingStatus.NOT_FOUND, error_message="Product not found on Amazon (404)")

    # CAPTCHA detection
    if soup.find("form", attrs={"action": "/errors/validateCaptcha"}):
        return CheckResult(asin, ShippingStatus.ERROR, error_message="CAPTCHA detected")
    if soup.find("input", id="captchacharacters"):
        return CheckResult(asin, ShippingStatus.ERROR, error_message="CAPTCHA detected")
    title_text = (soup.title.string or "").lower() if soup.title else ""
    # Title heuristic only when there's no product title — product names like
    # "Robot Vacuum" otherwise trip it on a real 3MB product page (B0DDT77R9K).
    if not soup.find(id="productTitle") and (
        "robot" in title_text or "captcha" in title_text or "validatecaptcha" in title_text
    ):
        return CheckResult(asin, ShippingStatus.ERROR, error_message="CAPTCHA detected")

    # Product name
    product_name = ""
    title_el = soup.find(id="productTitle")
    if title_el:
        product_name = title_el.get_text(strip=True)
    if not product_name:
        logger.warning(f"[{asin}] httpx: productTitle not found (page_title={title_text!r}) — possible CAPTCHA/redirect/wrong page")

    # Safety scan: check the raw HTML for definitive NO_SHIP phrases before any DOM parsing.
    # Covers cases where the message lives in #availability or other elements not in the selector list.
    # Exception: ILS price means the product IS purchasable from Israel — phrase may be in a hidden/JS element.
    html_lower = html.lower()
    for phrase in _NO_SHIP_PHRASES:
        if phrase in html_lower:
            price = _extract_price(soup)
            if price.upper().startswith("ILS"):
                logger.info(f"[{asin}] httpx: phrase scan found NO_SHIP but ILS price={price!r} overrides — continuing")
                break
            image_url = _extract_image_url(soup)
            logger.info(f"[{asin}] httpx: NO_SHIP (phrase scan) | {phrase!r}")
            return CheckResult(asin, ShippingStatus.NO_SHIP, raw_text=phrase,
                               product_name=product_name, last_price=price, image_url=image_url)

    # Delivery text — same selector priority as Playwright path
    delivery_ids = [
        "mir-layout-DELIVERY_BLOCK",
        "ddmDeliveryMessage",
        "deliveryMessageMirId",
        "delivery-message",
        "price-shipping-message",
        "exports_feature_div",
        "shippingMessageInsideBuyBox_feature_div",
        "availability",
        "availabilityInsideBuyBox_feature_div",
        "buybox",
        "buyBoxInner",
    ]
    raw_text = ""
    matched_delivery_id = None
    for el_id in delivery_ids:
        el = soup.find(id=el_id)
        if el:
            text = el.get_text(separator=" ", strip=True)
            if text:
                raw_text = text
                matched_delivery_id = el_id
                break
    logger.debug(f"[{asin}] httpx: delivery selector matched={matched_delivery_id!r} raw_text[:80]={raw_text[:80]!r}")

    # Always also check exports_feature_div — books and some products put
    # "No Import Charges & $X.XX Shipping to Israel" there, not in the main delivery block.
    exports_el = soup.find(id="exports_feature_div")
    if exports_el:
        exports_text = exports_el.get_text(separator=" ", strip=True)
        if exports_text and exports_text != raw_text:
            raw_text = (raw_text + " " + exports_text).strip() if raw_text else exports_text

    price = _extract_price(soup)
    image_url = _extract_image_url(soup)
    amazon_category = _extract_amazon_category(soup)
    extra_cost, cost_kind = _extract_israel_costs(soup)

    # Rule 1: ILS buybox price is the definitive signal — no ILS price = NO_SHIP.
    if not price.upper().startswith("ILS"):
        logger.info(f"[{asin}] httpx: NO_SHIP (no ILS buybox price) | price={price!r} | delivery_el={matched_delivery_id!r} | delivery_text={raw_text[:100]!r}")
        return CheckResult(asin, ShippingStatus.NO_SHIP, raw_text=raw_text or "",
                           product_name=product_name, last_price=price, image_url=image_url,
                           amazon_category=amazon_category)

    # Rule 2: ILS price confirmed → ships to Israel. Check FREE or PAID.
    if not raw_text:
        logger.info(f"[{asin}] httpx: PAID (ILS price, no delivery block) | price={price!r}")
        return CheckResult(asin, ShippingStatus.PAID, error_message="No delivery block found",
                           product_name=product_name, last_price=price, image_url=image_url,
                           amazon_category=amazon_category,
                           israel_extra_cost=extra_cost, israel_cost_kind=cost_kind)

    status = _classify(raw_text)
    if status != ShippingStatus.FREE:
        status = ShippingStatus.PAID
    logger.info(f"[{asin}] httpx: {status.value} | price={price!r} | extra={extra_cost!r}/{cost_kind!r} | {raw_text[:120]!r}")
    return CheckResult(asin, status, raw_text=raw_text, product_name=product_name, last_price=price,
                       image_url=image_url, amazon_category=amazon_category,
                       israel_extra_cost=extra_cost, israel_cost_kind=cost_kind)


async def _check_product_httpx(asin: str, url: str, cookies: list) -> CheckResult:
    """Lightweight product check using curl_cffi with Amazon session cookies and residential proxy."""
    cookie_dict = {c["name"]: c["value"] for c in cookies}
    headers = {
        "User-Agent": _BROWSER_UA,
        "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
        "Accept-Encoding": "gzip, deflate, br",
        "Connection": "keep-alive",
        "Upgrade-Insecure-Requests": "1",
    }
    proxies = {"https": _HTTPX_PROXY, "http": _HTTPX_PROXY} if _HTTPX_PROXY else {}
    try:
        async with CurlSession(impersonate="chrome120") as session:
            resp = await session.get(
                f"{url}?psc=1&th=1",
                headers=headers,
                cookies=cookie_dict,
                proxies=proxies,
                allow_redirects=True,
                timeout=20,
            )
            final_url = str(resp.url)
            resp_size = len(resp.content)
            cookies_sent = len(cookie_dict)
            logger.info(
                f"[{asin}] curl_cffi: status={resp.status_code} size={resp_size}B "
                f"cookies_sent={cookies_sent} final_url={final_url[:120]!r}"
            )
            if "amazon.com" not in final_url:
                return CheckResult(asin, ShippingStatus.ERROR,
                                   error_message=f"Redirected away from amazon.com: {final_url}")
            result = _parse_html_delivery(resp.text, asin)
            result.raw_html = resp.text
            return result
    except Exception as e:
        logger.warning(f"[{asin}] curl_cffi exception: {type(e).__name__}: {e}")
        return CheckResult(asin, ShippingStatus.ERROR, error_message=f"httpx error: {e}")


async def _first(page: Page, selectors: list, timeout: int = 4000):
    for sel in selectors:
        try:
            el = await page.wait_for_selector(sel, timeout=timeout, state="attached")
            if el:
                return el
        except PWTimeout:
            continue
    return None


async def _is_captcha(page: Page) -> bool:
    for sel in CAPTCHA_SELECTORS:
        try:
            if await page.query_selector(sel):
                return True
        except Exception:
            pass
    if "validateCaptcha" in page.url:
        return True
    # Title heuristic only when there's no product title (see _parse_html).
    try:
        if await page.query_selector("#productTitle"):
            return False
    except Exception:
        pass
    title = (await page.title()).lower()
    return "robot" in title or "captcha" in title


# ── Location setup ────────────────────────────────────────────────────────────

async def _set_location_js(page: Page) -> bool:
    """Set delivery location to Israel via in-page JS fetch.
    Faster than UI — no modal interaction, uses real CSRF token from page JS context.
    """
    try:
        result = await page.evaluate("""async () => {
            const csrf =
                (typeof ue !== 'undefined' && ue?.idb?.csrfToken) ||
                document.querySelector('[data-anti-csrftoken-a2z]')?.getAttribute('data-anti-csrftoken-a2z') ||
                document.querySelector('input[name="anti-csrftoken-a2z"]')?.value || '';
            if (!csrf) return {ok: false, reason: 'no_csrf'};
            try {
                const r = await fetch('/portal-migration/hz/glow/address-change', {
                    method: 'POST',
                    credentials: 'include',
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded',
                        'anti-csrftoken-a2z': csrf,
                        'X-Requested-With': 'XMLHttpRequest'
                    },
                    body: new URLSearchParams({
                        locationType: 'LOCATION_INPUT', zipCode: '', countryCode: 'IL',
                        storeContext: 'generic', deviceType: 'web',
                        pageType: 'Detail', actionSource: 'glow'
                    }).toString()
                });
                return {ok: r.ok, status: r.status, csrf_len: csrf.length};
            } catch(e) {
                return {ok: false, reason: 'fetch_failed', error: String(e)};
            }
        }""")
        ok = result.get("ok", False)
        logger.info(f"JS location: status={result.get('status')}, csrf_len={result.get('csrf_len', 0)}, ok={ok}")
        return ok
    except Exception as e:
        logger.warning(f"JS location set failed: {e}")
        return False


async def _dismiss_redirect_modal(page: Page):
    """Dismiss the Amazon geo-redirect modal (e.g. 'Go to Amazon.sg?') if present.
    Always clicks the close/decline button — never the 'accept redirect' button.
    """
    for sel in REDIRECT_DECLINE_SELECTORS:
        try:
            el = await page.query_selector(sel)
            if el:
                await el.click(timeout=3000)
                await _pause(0.5, 1.0)
                logger.debug(f"Redirect modal dismissed via {sel}.")
                return
        except Exception:
            continue
    try:
        await page.keyboard.press("Escape")
        await _pause(0.3, 0.6)
    except Exception:
        pass


async def _set_location_on_page(page: Page, country_code: str = "IL") -> bool:
    await _dismiss_redirect_modal(page)
    deliver_btn = await _first(page, DELIVER_TO_SELECTORS, timeout=8000)
    if not deliver_btn:
        logger.warning("Could not find 'Deliver to' button.")
        return False

    await deliver_btn.click()
    await _pause(1.5, 2.5)

    # Wait for the modal to appear and finish loading
    await _first(page, [
        "#GLUXCountryList",
        "#GLUXZipUpdateInput",
        ".a-popover-content",
        "#nav-flyout-delivery",
    ], timeout=6000)

    # Wait for loading spinner to disappear
    try:
        await page.wait_for_selector(".a-popover-loading", state="detached", timeout=5000)
        await _pause(0.5, 1.0)
    except PWTimeout:
        pass  # Loading may have already finished

    # Log page state for debugging
    try:
        nav_html = await page.inner_html("#nav-global-location-popover-link", timeout=2000)
        logger.warning(f"[DEBUG] Deliver To button HTML: {nav_html[:400]}")
    except Exception:
        pass
    try:
        body_classes = await page.evaluate("() => document.body.className")
        logger.warning(f"[DEBUG] Body classes: {body_classes[:200]}")
    except Exception:
        pass
    try:
        popup_html = await page.evaluate("""() => {
            const sel = ['#GLUXPopoverID', '.a-popover-inner', '#nav-flyout-delivery',
                         '.nav-flyout', '[data-csa-c-type=\"popover\"]', '.glow-toaster-content'];
            for (const s of sel) {
                const el = document.querySelector(s);
                if (el) return s + '::' + el.innerHTML.substring(0, 600);
            }
            return 'none found';
        }""")
        logger.warning(f"[DEBUG] Popup content: {popup_html}")
    except Exception as e:
        logger.warning(f"[DEBUG] Popup eval failed: {e}")

    # Amazon shows ZIP input by default — need to click "Ship outside the US" to get country dropdown
    dropdown = await _first(page, COUNTRY_DROPDOWN_SELECTORS, timeout=2000)
    if not dropdown:
        logger.info("Country dropdown not visible — trying 'Ship outside the US' link...")
        outside_link = await _first(page, SHIP_OUTSIDE_US_SELECTORS, timeout=4000)
        if outside_link:
            try:
                await outside_link.click()
                await _pause(1.0, 1.5)
                logger.info("Clicked 'Ship outside the US' link.")
            except Exception as e:
                logger.debug(f"Could not click outside-US link: {e}")
        else:
            logger.warning("'Ship outside the US' link not found either.")
        dropdown = await _first(page, COUNTRY_DROPDOWN_SELECTORS, timeout=5000)

    if dropdown:
        try:
            await dropdown.select_option(value=country_code)
            await _pause(1.0, 1.5)
            # Click Apply/Done button to confirm the selection
            apply_btn = await _first(page, APPLY_BTN_SELECTORS, timeout=4000)
            if apply_btn:
                await apply_btn.click()
                logger.info(f"Apply button clicked for {country_code}.")
            else:
                logger.debug(f"No Apply button found — assuming auto-applied for {country_code}.")
            await _pause(2.0, 3.0)
            logger.info(f"Location set to {country_code}.")
            return True
        except Exception as e:
            logger.debug(f"Country dropdown failed: {e}")

    logger.warning("Could not set delivery location automatically.")
    return False


async def _verify_location(page: Page) -> bool:
    """Check that Amazon's Deliver To button shows Israel."""
    try:
        for sel in DELIVER_TO_SELECTORS:
            el = await page.query_selector(sel)
            if el:
                text = (await el.inner_text()).lower()
                if "israel" in text:
                    return True
    except Exception:
        pass
    return False


# ── Classification ────────────────────────────────────────────────────────────

def _classify(text: str) -> ShippingStatus:
    # Normalize non-breaking spaces and ILS/₪ stuck to digits (e.g. ILS75.84 → ILS 75.84)
    text = text.replace('\xa0', ' ')
    text = re.sub(r'([A-Z]{2,})(\d)', r'\1 \2', text)
    t = text.lower()

    # "No featured offers available" = no seller listing for this delivery address
    if "no featured offers available" in t:
        return ShippingStatus.NO_SHIP

    if "see all buying options" in t:
        return ShippingStatus.PAID

    # NO_SHIP phrases — must be checked before other signals
    no_ship = [
        "doesn't ship to israel",
        "does not ship to israel",
        "cannot be shipped to israel",
        "not available for shipping to israel",
        "this item does not ship to your selected location",
        "item can't be shipped to your selected delivery location",
        "this item cannot be shipped to your selected delivery location",
        "cannot be shipped to your selected delivery location",
        "item cannot be shipped to your selected delivery location",
    ]
    if any(p in t for p in no_ship):
        return ShippingStatus.NO_SHIP

    # FREE shipping to Israel — two Amazon phrasings, both valid:
    #   ≥$49 products: "FREE delivery [date] to Israel"
    #   <$49 products: "FREE delivery [date] to Israel on eligible orders over ILS 142.48"
    # Direct "free delivery ... to Israel" always wins, even if an upsell banner is also present.
    if re.search(r'free delivery.{0,150}to israel', t):
        return ShippingStatus.FREE
    # "if you spend X more" is a cart-level upsell banner — not product-level free shipping.
    upsell = re.search(r'free delivery.{0,60}if you spend', t)
    if not upsell:
        if "free delivery" in t and any(p in t for p in ("eligible orders", "eligible international", "eligible items")):
            return ShippingStatus.FREE

    # Explicit "Shipping to Israel" (with or without price) — always PAID
    if "shipping to israel" in t or "ships to israel" in t:
        return ShippingStatus.PAID

    # Generic paid delivery/shipping: "$X.XX delivery", "ILS X.XX delivery", "ILS X.XX shipping"
    # Only exclude "free delivery/shipping" — not "Free Returns", "Free trial", etc.
    paid_pat_generic = re.compile(r'(\$|ILS\s+|₪\s*)[\d,]+\.?\d*\s+(delivery|shipping)', re.IGNORECASE)
    if paid_pat_generic.search(text) and not re.search(r'free\s+(delivery|shipping)', t):
        return ShippingStatus.PAID

    # Text has delivery info but no Israel signal — location probably wasn't Israel during check
    us_delivery = re.search(r'\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b', t)
    if us_delivery and "israel" not in t:
        return ShippingStatus.UNKNOWN

    # No recognisable FREE pattern — ILS price confirmed so default to PAID
    return ShippingStatus.PAID


# ── Delivery text reading ─────────────────────────────────────────────────────

async def _read_delivery_text(page: Page) -> str:
    raw_text = ""
    for sel in DELIVERY_BLOCK_SELECTORS:
        try:
            el = await page.wait_for_selector(sel, timeout=3000, state="attached")
            if el:
                text = await el.inner_text()
                if text.strip():
                    raw_text = text.strip()
                    break
        except (PWTimeout, Exception):
            continue

    # Always also check exports_feature_div — books and some products put
    # "No Import Charges & $X.XX Shipping to Israel" there, not in the main delivery block.
    try:
        exports_el = await page.query_selector("#exports_feature_div")
        if exports_el:
            exports_text = (await exports_el.inner_text()).strip()
            if exports_text and exports_text != raw_text:
                raw_text = (raw_text + " " + exports_text).strip() if raw_text else exports_text
    except Exception:
        pass

    return raw_text


async def _check_all_buying_options(page: Page, asin: str) -> str:
    btn = await _first(page, SEE_ALL_BUYING_SELECTORS, timeout=3000)
    if not btn:
        return ""
    try:
        await btn.click()
        await _pause(2.0, 3.0)
        for sel in AOD_OFFER_SELECTORS:
            try:
                el = await page.wait_for_selector(sel, timeout=8000, state="visible")
                if el:
                    await _pause(1.0, 1.5)
                    text = await el.inner_text()
                    if text.strip():
                        return text.strip()
            except PWTimeout:
                continue
    except Exception as exc:
        logger.debug(f"[{asin}] AOD check failed: {exc}")
    return ""


async def check_product(page: Page, asin: str, url: str) -> CheckResult:
    try:
        await page.goto(f"{url}?psc=1&th=1", wait_until="domcontentloaded", timeout=30000)
        await _dismiss_redirect_modal(page)
        # Guard: if Amazon redirected us to a regional domain (e.g. amazon.sg), force back to .com
        if "amazon.com" not in page.url:
            logger.warning(f"[{asin}] Redirected to {page.url} — forcing amazon.com")
            await page.goto(
                f"https://www.amazon.com/dp/{asin}?psc=1&th=1",
                wait_until="domcontentloaded",
                timeout=30000,
            )
            await _dismiss_redirect_modal(page)
        product_name = ""
        try:
            await page.wait_for_selector("#productTitle", timeout=12000)
            el = await page.query_selector("#productTitle")
            if el:
                product_name = (await el.inner_text()).strip()
        except PWTimeout:
            logger.warning(f"[{asin}] productTitle not found.")
            # Check if this is an Amazon 404 page
            page_content = await page.content()
            if "title._TTD_.png" in page_content or ("sorry" in page_content.lower() and "couldn't find that page" in page_content.lower()):
                return CheckResult(asin, ShippingStatus.NOT_FOUND,
                                   error_message="Product not found on Amazon (404)",
                                   product_name=product_name)

        if await _is_captcha(page):
            return CheckResult(asin, ShippingStatus.ERROR, error_message="CAPTCHA detected",
                               product_name=product_name)

        await _pause(0.8, 1.8)

        raw_text = await _read_delivery_text(page)
        status = _classify(raw_text) if raw_text else ShippingStatus.UNKNOWN
        found_in_aod = False

        if status != ShippingStatus.FREE:
            aod_text = await _check_all_buying_options(page, asin)
            if aod_text:
                aod_status = _classify(aod_text)
                if aod_status != ShippingStatus.FREE:
                    t = aod_text.lower()
                    if "free delivery" in t and "eligible orders" in t:
                        aod_status = ShippingStatus.FREE
                if aod_status == ShippingStatus.FREE or not raw_text:
                    raw_text = aod_text
                    status = aod_status
                    found_in_aod = (aod_status == ShippingStatus.FREE)

        # Stop all pending network downloads — delivery text + AOD are already read,
        # no more resources needed. Prevents the browser from completing large Amazon
        # JS bundle downloads (8-10 MB/page) that aren't required for parsing.
        try:
            await page.evaluate("window.stop()")
        except Exception:
            pass

        # Extract price and image from current page HTML (reads DOM — no network needed)
        pw_price = ""
        pw_image = ""
        pw_category = ""
        pw_html = ""
        pw_extra_cost = ""
        pw_cost_kind = ""
        try:
            from bs4 import BeautifulSoup as _BS
            pw_html = await page.content()
            pw_soup = _BS(pw_html, "html.parser")
            pw_price = _extract_price(pw_soup)
            pw_image = _extract_image_url(pw_soup)
            pw_category = _extract_amazon_category(pw_soup)
            pw_extra_cost, pw_cost_kind = _extract_israel_costs(pw_soup)
        except Exception:
            pass

        # Rule 1: ILS buybox price is the definitive signal — no ILS price = NO_SHIP.
        if not pw_price.upper().startswith("ILS"):
            logger.info(f"[{asin}] Playwright: NO_SHIP (no ILS buybox price) | price={pw_price!r}")
            return CheckResult(asin, ShippingStatus.NO_SHIP, raw_text=raw_text or "",
                               product_name=product_name, last_price=pw_price, image_url=pw_image,
                               amazon_category=pw_category)

        # Rule 2: ILS price confirmed → ships to Israel. Check FREE or PAID.
        if not raw_text:
            logger.info(f"[{asin}] Playwright: PAID (ILS price, no delivery block) | price={pw_price!r}")
            return CheckResult(asin, ShippingStatus.PAID, error_message="No delivery block found",
                               product_name=product_name, last_price=pw_price, image_url=pw_image,
                               amazon_category=pw_category,
                               israel_extra_cost=pw_extra_cost, israel_cost_kind=pw_cost_kind)

        if status != ShippingStatus.FREE:
            status = ShippingStatus.PAID
        logger.info(f"[{asin}] Playwright: {status.value} | price={pw_price!r} | extra={pw_extra_cost!r}/{pw_cost_kind!r} | {raw_text[:120]!r}")
        return CheckResult(asin, status, raw_text=raw_text, product_name=product_name,
                           found_in_aod=found_in_aod, last_price=pw_price, image_url=pw_image,
                           amazon_category=pw_category,
                           israel_extra_cost=pw_extra_cost, israel_cost_kind=pw_cost_kind)

    except PWTimeout as e:
        return CheckResult(asin, ShippingStatus.ERROR, error_message=f"Timeout: {e}")
    except Exception as e:
        return CheckResult(asin, ShippingStatus.ERROR, error_message=str(e))


# ── BrowserManager singleton ──────────────────────────────────────────────────

class BrowserManager:
    """Singleton that owns the Playwright browser context.

    The browser is launched lazily on first use and closed after
    BROWSER_IDLE_TIMEOUT seconds without use (it is only needed for the
    httpx->Playwright fallback, mostly during the 04:00 cycle). Every
    launch / close / page operation happens under self._lock, so the idle
    watchdog can never close the browser in the middle of a check.
    """

    def __init__(self):
        self._pw = None
        self._context = None
        self._lock = asyncio.Lock()
        self._session_cookies: list = []  # cached after each successful location refresh
        self._last_used = 0.0
        self._uses_since_launch = 0
        self._launch_count = 0
        self._watchdog_task = None

    # ── browser lifecycle (all callers hold self._lock) ───────────────────────

    def _clear_profile_locks(self):
        """Remove stale Chromium singleton files left by an unclean close —
        they make the next launch_persistent_context fail."""
        for name in ("SingletonLock", "SingletonCookie", "SingletonSocket"):
            path = os.path.join(BROWSER_PROFILE_DIR, name)
            try:
                if os.path.lexists(path):
                    os.remove(path)
            except OSError as e:
                logger.warning(f"Could not remove stale {name}: {e}")

    async def _launch(self):
        t0 = time.monotonic()
        self._clear_profile_locks()
        try:
            self._pw = await async_playwright().start()
            # Playwright runs WITHOUT proxy — httpx handles the proxy for location-setting
            _pw_proxy = _parse_playwright_proxy(_PLAYWRIGHT_PROXY_URL)
            if _pw_proxy:
                logger.info(f"Playwright: using residential proxy {_pw_proxy['server']}")
            self._context = await self._pw.chromium.launch_persistent_context(
                user_data_dir=BROWSER_PROFILE_DIR,
                headless=True,
                slow_mo=80,
                proxy=_pw_proxy,
                args=[
                    "--disable-blink-features=AutomationControlled",
                    "--no-sandbox",
                    "--disable-dev-shm-usage",
                    "--disable-gpu",
                ],
                ignore_default_args=["--enable-automation"],
                locale="en-US",
                timezone_id="America/New_York",
                viewport={"width": 1280, "height": 800},
                user_agent=(
                    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/120.0.0.0 Safari/537.36"
                ),
            )
            await self._context.add_init_script(
                "Object.defineProperty(navigator, 'webdriver', {get: () => undefined});"
            )

            # Block images, media, fonts, stylesheets, and third-party scripts.
            # Amazon's own scripts are kept — they render prices and delivery blocks.
            async def _block_resources(route, request):
                if request.resource_type in _BLOCK_RESOURCE_TYPES:
                    await route.abort()
                elif request.resource_type == "script" and any(
                    d in request.url for d in _BLOCK_SCRIPT_DOMAINS
                ):
                    await route.abort()
                else:
                    await route.continue_()

            await self._context.route("**/*", _block_resources)
        except BaseException:
            # Never leave a half-launched browser behind (includes cancellation)
            await self._close()
            raise
        self._launch_count += 1
        self._uses_since_launch = 0
        logger.info(
            f"Browser launched in {time.monotonic() - t0:.1f}s "
            f"(launch #{self._launch_count} since server start)"
        )

    async def _close(self):
        ctx, pw = self._context, self._pw
        self._context, self._pw = None, None
        try:
            if ctx:
                await asyncio.wait_for(ctx.close(), timeout=30)
        except Exception as e:
            logger.warning(f"Browser context close error (ignored): {e!r}")
        try:
            if pw:
                await asyncio.wait_for(pw.stop(), timeout=30)
        except Exception as e:
            logger.warning(f"Playwright stop error (ignored): {e!r}")

    async def _new_page(self):
        """Open a page, launching the browser if needed. If the existing
        browser has died (Chromium crash), relaunch once and retry."""
        if self._context is None:
            await self._launch()
            return await self._context.new_page()
        try:
            return await self._context.new_page()
        except Exception as e:
            logger.warning(f"Browser unusable ({e!r}) — relaunching")
            await self._close()
            await self._launch()
            return await self._context.new_page()

    def _mark_used(self):
        self._last_used = time.monotonic()
        self._uses_since_launch += 1

    async def _idle_watchdog(self):
        interval = max(1, min(30, BROWSER_IDLE_TIMEOUT // 4))
        while True:
            try:
                await asyncio.sleep(interval)
                if self._context is None or self._lock.locked():
                    continue
                if time.monotonic() - self._last_used < BROWSER_IDLE_TIMEOUT:
                    continue
                async with self._lock:
                    # Re-check under the lock — a check may have run meanwhile
                    if self._context is None:
                        continue
                    idle = time.monotonic() - self._last_used
                    if idle < BROWSER_IDLE_TIMEOUT:
                        continue
                    uses = self._uses_since_launch
                    await self._close()
                    logger.info(f"Browser closed after {idle:.0f}s idle ({uses} uses since launch)")
            except asyncio.CancelledError:
                raise
            except Exception as e:
                logger.warning(f"Browser idle watchdog error (ignored): {e!r}")

    # ── public API ────────────────────────────────────────────────────────────

    async def startup(self):
        # Load persisted cookies from DB (saved by inject-cookies endpoint)
        try:
            import json
            from backend.database import AsyncSessionLocal
            from backend.models import SystemSetting
            from sqlalchemy import select as sa_select
            async with AsyncSessionLocal() as _db:
                row = (await _db.execute(
                    sa_select(SystemSetting).where(SystemSetting.key == "amazon_session_cookies")
                )).scalar_one_or_none()
                if row and row.value:
                    self._session_cookies = json.loads(row.value)
                    logger.info(f"Startup: loaded {len(self._session_cookies)} cookies from DB ✓")
        except Exception as e:
            logger.warning(f"Startup: failed to load cookies from DB: {e}")

        if self._session_cookies:
            logger.info("Startup: using cookies from DB — skipping curl_cffi location setup.")
        else:
            # Set Israel delivery location via httpx only at startup (non-blocking)
            # Playwright is NOT used here — it can hang for minutes through proxies.
            # If httpx fails, the first check cycle will retry via refresh_location().
            logger.info("Setting delivery location to Israel (startup via curl_cffi)...")
            cffi_ok, cookies = await _try_set_location_httpx(proxy_url=_HTTPX_PROXY)
            if cffi_ok and cookies:
                self._session_cookies = cookies
                logger.info("Startup: location set to Israel via curl_cffi ✓")
            else:
                logger.warning("Startup: curl_cffi location failed — will retry on first cycle.")

        if BROWSER_IDLE_TIMEOUT <= 0:
            logger.info("BROWSER_IDLE_TIMEOUT=0 — launching browser now and keeping it open.")
            async with self._lock:
                await self._launch()
        else:
            logger.info(f"Browser: lazy launch, closes after {BROWSER_IDLE_TIMEOUT}s idle.")
            self._watchdog_task = asyncio.create_task(self._idle_watchdog())
        logger.info("Browser manager ready.")

    async def shutdown(self):
        if self._watchdog_task:
            self._watchdog_task.cancel()
            self._watchdog_task = None
        try:
            await asyncio.wait_for(self._lock.acquire(), timeout=10)
        except asyncio.TimeoutError:
            # A check is stuck holding the lock — close anyway, we're exiting
            await self._close()
            return
        try:
            await self._close()
        finally:
            self._lock.release()

    async def refresh_location(self) -> bool:
        """Re-set delivery location to Israel. Called at the start of each check cycle.
        Tries httpx first (less detectable), falls back to Playwright.
        Returns True if location is confirmed as Israel, False otherwise.
        """
        # 1. Try curl_cffi (Chrome TLS fingerprint impersonation)
        cffi_ok, cookies = await _try_set_location_httpx(proxy_url=_HTTPX_PROXY)
        if cffi_ok and cookies:
            self._session_cookies = cookies
            logger.info("Location set to Israel via curl_cffi ✓")
            return True

        logger.warning("curl_cffi location failed — falling back to Playwright...")

        # 2. Playwright fallback — hard timeout to prevent hanging
        try:
            return await asyncio.wait_for(self._refresh_location_playwright(), timeout=90)
        except asyncio.TimeoutError:
            logger.error("Playwright location timed out after 90s.")
            return False

    async def _save_cookies_to_db(self):
        """Persist current session cookies to DB so they survive restarts."""
        if not self._session_cookies:
            return
        try:
            import json
            from backend.database import AsyncSessionLocal
            from backend.models import SystemSetting
            from sqlalchemy import select as sa_select
            async with AsyncSessionLocal() as _db:
                row = (await _db.execute(
                    sa_select(SystemSetting).where(SystemSetting.key == "amazon_session_cookies")
                )).scalar_one_or_none()
                value = json.dumps(self._session_cookies)
                if row:
                    row.value = value
                else:
                    _db.add(SystemSetting(key="amazon_session_cookies", value=value))
                await _db.commit()
            logger.info(f"Cookies saved to DB ({len(self._session_cookies)} cookies)")
        except Exception as e:
            logger.warning(f"Failed to save cookies to DB: {e}")

    async def _refresh_location_playwright(self) -> bool:
        """Playwright-based location setter. Called only as fallback from refresh_location."""
        async with self._lock:
            try:
                page = await self._new_page()
            except Exception as e:
                logger.warning(f"Location refresh: browser launch failed: {e!r}")
                return False
            try:
                return await self._refresh_location_on_page(page)
            finally:
                await self._safe_close_page(page)
                self._mark_used()

    async def _refresh_location_on_page(self, page) -> bool:
        """Location-setting loop. Caller holds self._lock and owns the page."""
        try:
            for attempt in range(3):
                await page.goto("https://www.amazon.com/dp/B00EDR1X3O?psc=1&th=1",
                                wait_until="domcontentloaded", timeout=90000)
                await _pause(2.0, 3.5)
                if await _is_captcha(page):
                    logger.warning("CAPTCHA during location refresh — skipping.")
                    return False
                await _dismiss_redirect_modal(page)
                if await _verify_location(page):
                    self._session_cookies = await self._context.cookies()
                    logger.info("Location already Israel ✓ (Playwright)")
                    await self._save_cookies_to_db()
                    return True
                set_ok = await _set_location_js(page)
                if set_ok:
                    await page.reload(wait_until="domcontentloaded", timeout=15000)
                    await _pause(1.5, 2.0)
                    if await _verify_location(page):
                        self._session_cookies = await self._context.cookies()
                        logger.info("Location set to Israel via Playwright JS ✓")
                        await self._save_cookies_to_db()
                        return True
                set_ok = await _set_location_on_page(page, "IL")
                if set_ok:
                    await page.reload(wait_until="domcontentloaded", timeout=15000)
                    await _pause(1.5, 2.0)
                    if await _verify_location(page):
                        self._session_cookies = await self._context.cookies()
                        logger.info("Location set to Israel via Playwright UI ✓")
                        await self._save_cookies_to_db()
                        return True
                logger.warning(f"Location set failed (attempt {attempt + 1}/3)")
                await _pause(2.0, 3.0)
            logger.error("Failed to set Israel location after all attempts.")
            return False
        except Exception as e:
            logger.warning(f"Location refresh error: {e}")
            return False

    async def _inject_cookies_to_context(self):
        """Inject current session cookies into the Playwright browser context."""
        if not self._session_cookies:
            return
        try:
            pw_cookies = [
                {
                    "name": c["name"],
                    "value": c["value"],
                    "domain": ".amazon.com",
                    "path": "/",
                }
                for c in self._session_cookies
            ]
            await self._context.add_cookies(pw_cookies)
        except Exception as e:
            logger.warning(f"Failed to inject cookies into Playwright context: {e}")

    @staticmethod
    async def _safe_close_page(page):
        try:
            await page.close()
        except Exception:
            pass

    async def _check_once(self, asin: str, url: str) -> CheckResult:
        async with self._lock:
            try:
                page = await self._new_page()
            except Exception as e:
                logger.error(f"[{asin}] Browser launch failed: {e!r}")
                return CheckResult(asin, ShippingStatus.ERROR, error_message=f"Browser launch failed: {e}")
            try:
                await self._inject_cookies_to_context()
                result = await check_product(page, asin, url)
            finally:
                await self._safe_close_page(page)
                self._mark_used()
            # Browser died mid-check -> drop it so the next use relaunches cleanly
            msg = (result.error_message or "").lower()
            if result.status == ShippingStatus.ERROR and (
                "target closed" in msg or "has been closed" in msg or "browser closed" in msg
            ):
                logger.warning(f"[{asin}] Browser died during check — will relaunch on next use")
                await self._close()
            return result

    async def check(self, asin: str, url: str) -> CheckResult:
        """Check a single product via Playwright. Serialized via lock to avoid CAPTCHA triggers."""
        result = await self._check_once(asin, url)

        # CAPTCHA retry: wait outside the lock, then retry once
        if result.status == ShippingStatus.ERROR and "CAPTCHA" in (result.error_message or ""):
            logger.warning(f"[{asin}] Playwright CAPTCHA — waiting 45s before retry...")
            await asyncio.sleep(45)
            result = await self._check_once(asin, url)

        return result


    async def check_many(self, products: list) -> list:
        """Check multiple products in parallel.

        Strategy per product:
          1. Try httpx (fast, lightweight) using cached session cookies.
          2. If httpx returns an error or CAPTCHA → fall back to Playwright check().
        Returns results in the same order as `products`.
        """
        if not products:
            return []

        semaphore = asyncio.Semaphore(2)
        httpx_ok = 0
        pw_fallback = 0
        pw_ok = 0
        lock = asyncio.Lock()

        async def _check_one(idx: int, asin: str, url: str):
            nonlocal httpx_ok, pw_fallback, pw_ok
            async with semaphore:
                # Small random stagger to avoid request bursts
                await asyncio.sleep(random.uniform(0.0, 2.0))

                # Israeli residential proxy handles location — curl_cffi always, cookies optional
                result = await _check_product_httpx(asin, url, self._session_cookies)
                if result.status == ShippingStatus.NOT_FOUND:
                    logger.warning(f"[{asin}] Product not found on Amazon (404)")
                    return idx, result

                # With valid Israel cookies: NO_SHIP + no buybox price = product genuinely
                # doesn't ship to Israel. Trust the result — no Playwright needed.
                # Without cookies: no-price could be a location issue, so still fall back.
                # Exception: NO_SHIP + cookies but a suspect price — either USD (ILS price
                # requires JS) or empty (httpx render came back incomplete, not a genuine
                # NO_SHIP signal) — fall back to Playwright rather than trust it.
                has_cookies = len(self._session_cookies) > 0
                suspect_price_with_cookies = (
                    result.status == ShippingStatus.NO_SHIP
                    and has_cookies
                    and (result.last_price.startswith("$") or not result.last_price)
                )
                if result.status in (ShippingStatus.ERROR, ShippingStatus.UNKNOWN) or (
                    result.status == ShippingStatus.NO_SHIP and not result.last_price and not has_cookies
                ) or suspect_price_with_cookies:
                    fallback_reason = result.error_message or result.raw_text or result.status.value
                    trigger = "suspect_price_needs_js" if suspect_price_with_cookies else fallback_reason[:100]
                    use_browser = PLAYWRIGHT_PRICE_FALLBACK or not suspect_price_with_cookies
                    logger.warning(
                        f"[{asin}] httpx→Playwright fallback{'' if use_browser else ' skipped'} | status={result.status.value} "
                        f"price={result.last_price!r} cookies={has_cookies} reason={trigger!r}"
                    )
                    if use_browser:
                        async with lock:
                            pw_fallback += 1
                        result = await self.check(asin, url)
                        if result.status == ShippingStatus.NOT_FOUND:
                            return idx, result
                    if not use_browser or result.status == ShippingStatus.ERROR:
                        # Final retry: wait and try curl_cffi once more
                        await asyncio.sleep(random.uniform(8, 12))
                        logger.info(f"[{asin}] Final retry via curl_cffi...")
                        result = await _check_product_httpx(asin, url, self._session_cookies)
                    else:
                        async with lock:
                            pw_ok += 1
                else:
                    async with lock:
                        httpx_ok += 1

                return idx, result

        tasks = [_check_one(i, asin, url) for i, (asin, url) in enumerate(products)]
        indexed = await asyncio.gather(*tasks)
        indexed.sort(key=lambda x: x[0])
        results = [r for _, r in indexed]
        logger.info(
            f"check_many complete: {len(products)} total | "
            f"httpx_ok={httpx_ok} | pw_fallback={pw_fallback} | pw_ok={pw_ok} | "
            f"cookies_available={len(self._session_cookies)}"
        )
        return results


browser_manager = BrowserManager()
