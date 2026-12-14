import os
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import DeclarativeBase

_url = os.environ.get("DATABASE_URL", "")
if not _url:
    raise RuntimeError("DATABASE_URL environment variable is not set")

# Railway provides postgresql:// — SQLAlchemy async requires postgresql+asyncpg://
if _url.startswith("postgresql://"):
    _url = _url.replace("postgresql://", "postgresql+asyncpg://", 1)

DATABASE_URL = _url

engine = create_async_engine(
    DATABASE_URL,
    echo=False,
    pool_pre_ping=True,
    pool_recycle=1800,
    # The admin panel fires ~18 endpoints in parallel, and some endpoints fan
    # out into several concurrent sessions to hide DB round-trip latency. The
    # default 5+10 pool would queue those; 10+20 (30 total) absorbs the burst.
    pool_size=10,
    max_overflow=20,
)
AsyncSessionLocal = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


async def get_db():
    async with AsyncSessionLocal() as session:
        yield session


async def create_tables():
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        # Migration: add is_admin column if it doesn't exist yet
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN DEFAULT FALSE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE user_products ADD COLUMN IF NOT EXISTS is_paused BOOLEAN DEFAULT FALSE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE user_products ADD COLUMN IF NOT EXISTS paused_until TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "CREATE TABLE IF NOT EXISTS system_settings (key VARCHAR(100) PRIMARY KEY, value TEXT NOT NULL DEFAULT '')"
            )
        )
        # Track when a published blog post was broadcast to each social network (NULL = not sent / not tracked)
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_published_asins ADD COLUMN IF NOT EXISTS telegram_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_published_asins ADD COLUMN IF NOT EXISTS facebook_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_published_asins ADD COLUMN IF NOT EXISTS instagram_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_social_queue ADD COLUMN IF NOT EXISTS instagram_sent BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        # TRUE when an admin set the broadcast time by hand instead of the random scheduler
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_social_queue ADD COLUMN IF NOT EXISTS manual BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        # Editorial guides ride the same queue but have no ASIN behind them
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_social_queue ALTER COLUMN asin DROP NOT NULL"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_social_queue ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'review'"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS vacation_mode BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS vacation_auto BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS max_products INTEGER"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN NOT NULL DEFAULT TRUE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS google_id VARCHAR(100)"
            )
        )
        # users_email_key is case-sensitive, so Foo@x.com and foo@x.com created two
        # accounts for the same person. Existing rows were normalized to lowercase.
        await conn.execute(
            __import__("sqlalchemy").text(
                "CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email))"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS automation_activation_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS automation_reminder_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS automation_expansion_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_email_bounced BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_email_bounced_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS notify_email_bounce_type VARCHAR(20)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS automation_reengagement_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS automation_winback_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_source VARCHAR(20)"
            )
        )
        # Users who existed before the "how did you hear about us" card launched
        # are marked 'legacy' so they never see it. Fixed cutoff → idempotent.
        await conn.execute(
            __import__("sqlalchemy").text(
                "UPDATE users SET signup_source = 'legacy' "
                "WHERE signup_source IS NULL AND created_at < '2026-11-09'"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS last_price VARCHAR(50)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS israel_extra_cost VARCHAR(50)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS israel_cost_kind VARCHAR(20)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS image_url VARCHAR(512)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS name_he VARCHAR(300)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE user_products ADD COLUMN IF NOT EXISTS no_click_reminder_sent_at TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS free_since TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS status_since TIMESTAMP WITH TIME ZONE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "UPDATE products SET status_since = NOW() WHERE status_since IS NULL AND last_status IN ('PAID', 'NO_SHIP')"
            )
        )
        # Open tracking: make template_id nullable, add template_name
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE email_opens ALTER COLUMN template_id DROP NOT NULL"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE email_opens ADD COLUMN IF NOT EXISTS template_name VARCHAR(100)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE email_opens ADD COLUMN IF NOT EXISTS user_agent VARCHAR(300)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE email_opens ADD COLUMN IF NOT EXISTS is_suspicious BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        # Mark users who already received the activation template manually so automation skips them
        await conn.execute(
            __import__("sqlalchemy").text("""
                UPDATE users u
                SET automation_activation_sent_at = esl.sent_at
                FROM email_send_recipients esr
                JOIN email_send_logs esl ON esr.send_log_id = esl.id
                WHERE esl.template_name IN ('לקוח לא הוסיף מוצרים - אפס מוצרים', 'הפעלה_אפס_מוצרים')
                  AND esr.user_id = u.id
                  AND esr.success = true
                  AND u.automation_activation_sent_at IS NULL
            """)
        )
        # Backfill by explicit email list — all 44 users who already received activation email
        await conn.execute(
            __import__("sqlalchemy").text("""
                UPDATE users
                SET automation_activation_sent_at = NOW()
                WHERE (
                    LOWER(email) IN (
                        'bernard.danino@gmail.com','zevi6796@gmail.com','dcohen99@gmail.com',
                        'a0525304001@gmail.com','yafitgrau@gmail.com','arieh.grod@gmail.com',
                        'djyaron.s2@gmail.com','sinnreichalicia@gmail.com','bigman270@gmail.com',
                        'bayder.ilanit@gmail.com','shulman.tal1@gmail.com','zeev.piatkovskiy@gmail.com',
                        'efrat1maymon@gmail.com','gvilighs@gmail.com','djmistere1984@gmail.com',
                        'eyran333@gmail.com','berlinwood638@gmail.com','dudiatar2@gmail.com',
                        'aliexpress3d3d@gmail.com','talfischer7.tf@gmail.com','dorale.kawaz@gmail.com',
                        'meirco199@gmail.com','peledidit@gmail.com','shlomiarbel@gmail.com',
                        'roiattia.1@gmail.com','tupe2009@gmail.com','giladp1@gmail.com',
                        'roy.daklon@gmail.com','markmoore000@gmail.com','nirdahan13@gmail.com',
                        'aviel1cohen@gmail.com','strul86@gmail.com','avidary@gmail.com',
                        'dorx80@gmail.com','adversites@gmail.com','asafmailbox@yahoo.com',
                        'yotamlaredo@gmail.com','weis2323@gmail.com','tamarguy29@gmail.com',
                        'drorz1234@gmail.com','boazroz1@gmail.com','hadad.eyalo@gmail.com',
                        'roniteemo@gmail.com','noy_919@yahoo.com'
                    )
                    OR LOWER(notify_email) IN (
                        'bernard.danino@gmail.com','zevi6796@gmail.com','dcohen99@gmail.com',
                        'a0525304001@gmail.com','yafitgrau@gmail.com','arieh.grod@gmail.com',
                        'djyaron.s2@gmail.com','sinnreichalicia@gmail.com','bigman270@gmail.com',
                        'bayder.ilanit@gmail.com','shulman.tal1@gmail.com','zeev.piatkovskiy@gmail.com',
                        'efrat1maymon@gmail.com','gvilighs@gmail.com','djmistere1984@gmail.com',
                        'eyran333@gmail.com','berlinwood638@gmail.com','dudiatar2@gmail.com',
                        'aliexpress3d3d@gmail.com','talfischer7.tf@gmail.com','dorale.kawaz@gmail.com',
                        'meirco199@gmail.com','peledidit@gmail.com','shlomiarbel@gmail.com',
                        'roiattia.1@gmail.com','tupe2009@gmail.com','giladp1@gmail.com',
                        'roy.daklon@gmail.com','markmoore000@gmail.com','nirdahan13@gmail.com',
                        'aviel1cohen@gmail.com','strul86@gmail.com','avidary@gmail.com',
                        'dorx80@gmail.com','adversites@gmail.com','asafmailbox@yahoo.com',
                        'yotamlaredo@gmail.com','weis2323@gmail.com','tamarguy29@gmail.com',
                        'drorz1234@gmail.com','boazroz1@gmail.com','hadad.eyalo@gmail.com',
                        'roniteemo@gmail.com','noy_919@yahoo.com'
                    )
                )
                AND automation_activation_sent_at IS NULL
            """)
        )
        # Fix Gmail-incompatible flex CSS in activation template
        await conn.execute(
            __import__("sqlalchemy").text(r"""
                UPDATE email_templates
                SET body = REPLACE(REPLACE(REPLACE(body,
                    '.step { display:flex; gap:12px; align-items:flex-start; margin:12px 0; }',
                    '.step { margin:12px 0; overflow:hidden; }'),
                    'display:flex; align-items:center; justify-content:center; flex-shrink:0;',
                    'display:inline-block; vertical-align:top; line-height:26px; text-align:center;'),
                    '<div class="step"><div class="step-num">',
                    '<div class="step"><div class="step-num" style="display:inline-block;vertical-align:top;">')
                WHERE name IN ('לקוח לא הוסיף מוצרים - אפס מוצרים', 'הפעלה_אפס_מוצרים')
                  AND body LIKE '%display:flex%'
            """)
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS source VARCHAR(20) NOT NULL DEFAULT 'user'"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS amazon_category VARCHAR(100)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS description TEXT"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS image_urls TEXT"
            )
        )
        for col in ("videos", "video_review"):
            await conn.execute(
                __import__("sqlalchemy").text(
                    f"ALTER TABLE products ADD COLUMN IF NOT EXISTS {col} TEXT"
                )
            )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_drafts ADD COLUMN IF NOT EXISTS title_short VARCHAR(300) NOT NULL DEFAULT ''"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_drafts ADD COLUMN IF NOT EXISTS israel_price FLOAT"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_drafts ADD COLUMN IF NOT EXISTS amazon_price FLOAT"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_drafts ADD COLUMN IF NOT EXISTS image_url VARCHAR(512)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_drafts ADD COLUMN IF NOT EXISTS min_order_49 BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_drafts ADD COLUMN IF NOT EXISTS voltage_warning BOOLEAN NOT NULL DEFAULT FALSE"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text("""
                CREATE TABLE IF NOT EXISTS category_translations (
                    english_name VARCHAR(200) PRIMARY KEY,
                    hebrew_name  VARCHAR(200) NOT NULL,
                    created_at   TIMESTAMP WITH TIME ZONE DEFAULT NOW()
                )
            """)
        )
        # Seed known translations so existing categories are already covered
        _known_translations = [
            ("Automotive", "רכב"),
            ("Beauty & Personal Care", "יופי וטיפוח"),
            ("Cell Phones & Accessories", "סלולר ואביזרים"),
            ("Clothing, Shoes & Jewelry", "אופנה ותכשיטים"),
            ("Electronics", "אלקטרוניקה"),
            ("Health & Household", "בריאות ומשק בית"),
            ("Home & Kitchen", "בית ומטבח"),
            ("Office Products", "משרד"),
            ("Patio, Lawn & Garden", "גינה וחוץ"),
            ("Sports & Outdoors", "ספורט ופעילויות חוץ"),
            ("Tools & Home Improvement", "כלים ושיפוצים"),
            ("Toys & Games", "צעצועים ומשחקים"),
            ("Mobility & Daily Living Aids", "ניידות וסיוע יומיומי"),
            ("Books", "ספרים"),
            ("Baby Products", "תינוקות"),
            ("Musical Instruments", "כלי נגינה"),
            ("Appliances", "מכשירי חשמל"),
            ("Small Appliance Parts & Accessories", "חלקים ואביזרים למכשירי חשמל"),
            ("Kitchen & Dining", "מטבח ופינת אוכל"),
            ("Industrial & Scientific", "תעשייה ומדע"),
            ("Video Games", "משחקי וידאו"),
            ("Shoe, Jewelry & Watch Accessories", "אביזרי נעליים, תכשיטים ושעונים"),
            ("Pet Supplies", "ציוד לחיות מחמד"),
            ("Arts, Crafts & Sewing", "אמנות, יצירה ותפירה"),
            ("Camera & Photo", "מצלמות ותמונות"),
            ("Computers", "מחשבים"),
            ("Grocery & Gourmet Food", "מכולת ומזון גורמה"),
            ("Movies & TV", "סרטים וטלוויזיה"),
            ("Music", "מוזיקה"),
            ("Garden & Outdoor", "גינה וחוץ"),
        ]
        for _en, _he in _known_translations:
            await conn.execute(__import__("sqlalchemy").text(
                "INSERT INTO category_translations (english_name, hebrew_name, created_at) VALUES (:en, :he, NOW()) ON CONFLICT DO NOTHING"
            ), {"en": _en, "he": _he})
        # Seed telegram_sent with ASINs already sent via local scanner (to avoid duplicates)
        _sent_asins = [
            ('B0GY8HCFHG','2026-05-31 17:38:46+00'),('B0FCG39JQ6','2026-05-31 17:38:51+00'),
            ('B0D9YFKCTN','2026-05-31 17:38:55+00'),('B08D97XBR5','2026-05-31 17:39:00+00'),
            ('B09W92M9S5','2026-05-31 17:39:06+00'),('B0DWRJDDTY','2026-05-31 17:39:11+00'),
            ('B0G257Y9CB','2026-05-31 17:39:15+00'),('B0924H4XB9','2026-05-31 17:39:20+00'),
            ('B0GLNBRJ8S','2026-05-31 17:39:25+00'),('B0G4WQ838X','2026-05-31 17:39:30+00'),
            ('B0G8XRQGW4','2026-05-31 17:39:35+00'),('B0GX5NTZ98','2026-05-31 17:39:40+00'),
            ('B0FT6XVRRC','2026-05-31 17:39:44+00'),('B0G5WN5L7T','2026-05-31 17:39:50+00'),
            ('B0CMW1N2WC','2026-05-31 17:39:56+00'),('B0D5QRWRY2','2026-05-31 17:40:00+00'),
            ('B0GT8ZYZ6H','2026-05-31 17:40:05+00'),('B0CXBZR36N','2026-05-31 17:40:10+00'),
            ('B0FY2Y5W7F','2026-05-31 17:40:14+00'),('B0GVGMDR7T','2026-05-31 17:40:19+00'),
            ('B0DT11GNSB','2026-05-31 17:40:24+00'),('B0FPBLN2TS','2026-05-31 17:40:29+00'),
            ('B0DR7G19TZ','2026-05-31 17:40:34+00'),('B0GVDKZVZF','2026-05-31 17:40:39+00'),
            ('B0BRT1ZN7Q','2026-05-31 17:40:44+00'),('B0GLF5HD6S','2026-06-01 13:55:50+00'),
            ('B0GBXP9DTF','2026-06-01 13:55:54+00'),('B0G34M31LP','2026-06-01 13:55:59+00'),
            ('B07BB3VQ42','2026-06-01 13:56:04+00'),('B07YKW2Z6K','2026-06-01 13:56:09+00'),
            ('B0FY7MYBX7','2026-06-01 13:56:13+00'),('B00HX6MS5O','2026-06-01 13:56:18+00'),
            ('B0FHHKFN3B','2026-06-01 13:56:23+00'),('B0CHS2BGHY','2026-06-01 13:56:27+00'),
            ('B0GCJWWYTF','2026-06-01 13:56:32+00'),('B0GVKDDGR9','2026-06-01 13:56:37+00'),
            ('B01AXUCB8K','2026-06-01 13:56:42+00'),('B0CFY9GXH3','2026-06-01 13:56:50+00'),
            ('B0DRXRH9DQ','2026-06-01 13:56:55+00'),('B09ZKKT15J','2026-06-01 13:57:00+00'),
            ('B0GJLHPZB3','2026-06-01 13:57:05+00'),('B07PGR2Z62','2026-06-01 13:57:09+00'),
            ('B099KDS6RX','2026-06-01 13:57:14+00'),('B0GLYYMYNN','2026-06-01 13:57:19+00'),
            ('B0G9CK5ZX8','2026-06-01 13:57:24+00'),('B0FVBKD8N9','2026-06-01 13:57:29+00'),
            ('B082KZ8ZGM','2026-06-01 13:57:34+00'),('B0DHX8NSZ8','2026-06-01 13:57:39+00'),
            ('B0DHGP8TZ2','2026-06-01 13:57:43+00'),('B0DQ183H9D','2026-06-01 13:57:48+00'),
        ]
        from datetime import datetime, timezone as _tz
        for _asin, _ts in _sent_asins:
            _dt = datetime.fromisoformat(_ts.replace('+00', '+00:00')).replace(tzinfo=_tz.utc)
            await conn.execute(__import__("sqlalchemy").text(
                "INSERT INTO telegram_sent (asin, sent_at) VALUES (:a, :t) ON CONFLICT (asin) DO NOTHING"
            ), {"a": _asin, "t": _dt})

        # Mark admin accounts as having received automation emails so they're never emailed as regular users
        await conn.execute(
            __import__("sqlalchemy").text("""
                UPDATE users
                SET automation_activation_sent_at    = COALESCE(automation_activation_sent_at,    NOW()),
                    automation_expansion_sent_at      = COALESCE(automation_expansion_sent_at,      NOW()),
                    automation_reengagement_sent_at   = COALESCE(automation_reengagement_sent_at,   NOW())
                WHERE is_admin = TRUE
            """)
        )

        # Seed Samsung 990 Pro as already-published blog post
        await conn.execute(
            __import__("sqlalchemy").text(
                "INSERT INTO blog_published_asins (asin, marked_at) VALUES ('B0BHJJ9Y77', NOW()) ON CONFLICT (asin) DO NOTHING"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE products ADD COLUMN IF NOT EXISTS screenshot_path VARCHAR(512)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_published_asins ADD COLUMN IF NOT EXISTS slug VARCHAR(200)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE blog_published_asins ADD COLUMN IF NOT EXISTS title VARCHAR(500)"
            )
        )
        await conn.execute(
            __import__("sqlalchemy").text(
                "ALTER TABLE catalog_checks ADD COLUMN IF NOT EXISTS first_unavailable_at TIMESTAMP WITH TIME ZONE"
            )
        )
        # One-off: wipe catalog state written by the old server-side check (false no_ship,
        # USD prices). Guarded by a system_settings marker so it runs once.
        _done = (await conn.execute(__import__("sqlalchemy").text(
            "SELECT 1 FROM system_settings WHERE key='catalog_reset_v2'"))).first()
        if not _done:
            await conn.execute(__import__("sqlalchemy").text(
                "UPDATE catalog_checks SET unavailable_streak=0, first_unavailable_at=NULL, "
                "last_status=NULL, last_checked_at=NULL, review_price=NULL, last_price=NULL, flag=NULL"))
            await conn.execute(__import__("sqlalchemy").text(
                "INSERT INTO system_settings (key, value) VALUES ('catalog_reset_v2', '1') ON CONFLICT (key) DO NOTHING"))

        # One-time seed for price_history: give every existing product a first
        # reference point, otherwise a product whose price does not move for a month
        # never enters the table at all. The NOT EXISTS guard on the whole table makes
        # this run exactly once — create_tables() runs on every boot.
        await conn.execute(
            __import__("sqlalchemy").text("""
                INSERT INTO price_history (product_id, price, israel_extra_cost, israel_cost_kind, last_status, recorded_at)
                SELECT id, last_price, israel_extra_cost, israel_cost_kind, COALESCE(last_status, 'UNKNOWN'), NOW()
                FROM products
                WHERE NOT EXISTS (SELECT 1 FROM price_history)
            """)
        )

        # Backfill free_since for FREE products that never got one (scanner inserts
        # before the fix). NOW() rather than an old date: the countdown starts fresh,
        # so users get the day 3-4 warning before the day-5 auto-pause instead of an
        # unannounced pause on the next run. Self-limiting — no rows match after once.
        res = await conn.execute(
            __import__("sqlalchemy").text(
                "UPDATE products SET free_since = NOW() "
                "WHERE last_status = 'FREE' AND free_since IS NULL"
            )
        )
        if res.rowcount:
            __import__("logging").getLogger(__name__).info(
                "Backfilled free_since for %d FREE products", res.rowcount)


def _apply_rtl_to_html(body: str) -> str:
    """Add dir=rtl/lang=he to <html>, direction:rtl to <body>, and force RTL on content divs."""
    import re

    # 1. <html> tag — add dir="rtl" lang="he" if missing
    def fix_html_tag(m):
        attrs = m.group(1)
        if 'dir=' not in attrs:
            attrs += ' dir="rtl"'
        if 'lang=' not in attrs:
            attrs += ' lang="he"'
        return f'<html{attrs}>'
    body = re.sub(r'<html([^>]*)>', fix_html_tag, body, count=1)

    # 2. <body> tag — add direction:rtl if missing
    def fix_body_tag(m):
        attrs = m.group(1)
        if 'direction' not in attrs:
            if 'style=' in attrs:
                attrs = re.sub(r'style="', 'style="direction:rtl;text-align:right;', attrs, count=1)
            else:
                attrs += ' style="direction:rtl;text-align:right;"'
        return f'<body{attrs}>'
    body = re.sub(r'<body([^>]*)>', fix_body_tag, body, count=1)

    # 3. .body and .footer divs — ensure direction:rtl inline
    body = re.sub(
        r'<div class="body">',
        '<div class="body" style="direction:rtl;text-align:right;">',
        body,
    )
    body = re.sub(
        r'<div class="footer">',
        '<div class="footer" style="direction:rtl;text-align:center;">',
        body,
    )

    # 4. Inline <p> tags without direction — add it
    body = re.sub(
        r'<p style="([^"]*?)">',
        lambda m: f'<p style="{m.group(1)}">' if 'direction' in m.group(1) else f'<p style="direction:rtl;text-align:right;{m.group(1)}">',
        body,
    )
    # bare <p> tags
    body = re.sub(r'<p>', '<p style="direction:rtl;text-align:right;">', body)

    return body


async def fix_gmail_template():
    """Ensure all automation templates are Gmail-compatible and RTL for Hebrew. Idempotent."""
    import re
    from sqlalchemy import select
    from backend.models import EmailTemplate

    _STEP_TABLE_LTR = '<table width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0;border-collapse:collapse;">'
    _STEP_TABLE_RTL = '<table width="100%" cellpadding="0" cellspacing="0" dir="rtl" style="margin:12px 0;border-collapse:collapse;">'
    _TD_CONTENT_OLD = '<td valign="top">'
    _TD_CONTENT_NEW = '<td valign="top" style="text-align:right;direction:rtl;">'

    async with AsyncSessionLocal() as session:
        for tpl_name in [
            "לקוח לא הוסיף מוצרים - אפס מוצרים",
            "לקוח - הוסף עוד מוצרים למעקב",
            "לקוח לא פעיל - האם אתה עדיין פה?",
            "לקוח בחופשה - החזרה",
        ]:
            tpl = (await session.execute(
                select(EmailTemplate).where(EmailTemplate.name == tpl_name)
            )).scalar_one_or_none()
            if not tpl:
                continue

            body = tpl.body
            original = body

            # Apply global RTL fixes
            body = _apply_rtl_to_html(body)

            # Activation template only: fix flex step layout → Gmail table
            if tpl_name == "לקוח לא הוסיף מוצרים - אפס מוצרים":
                body = re.sub(
                    r'\.step\s*\{[^}]*display\s*:\s*flex[^}]*\}',
                    '.step { margin:12px 0; }',
                    body,
                )
                body = re.sub(
                    r'\.step-num\s*\{[^}]*\}',
                    '.step-num { display:inline-block; vertical-align:top; background:#FF9900; color:#111; font-weight:700; border-radius:50%; width:26px; height:26px; line-height:26px; text-align:center; font-size:13px; }',
                    body,
                )

                def replace_step(m):
                    num = m.group(1)
                    content = m.group(2)
                    return (
                        f'{_STEP_TABLE_RTL}'
                        f'<tr>'
                        f'<td width="34" valign="top" style="padding-left:8px;">'
                        f'<div style="background:#FF9900;color:#111;font-weight:700;border-radius:50%;width:26px;height:26px;line-height:26px;text-align:center;font-size:13px;">{num}</div>'
                        f'</td>'
                        f'<td valign="top" style="text-align:right;direction:rtl;">{content}</td>'
                        f'</tr></table>'
                    )

                body = re.sub(
                    r'<div class="step"><div[^>]*>(\d)</div><div>(.*?)</div></div>',
                    replace_step,
                    body,
                    flags=re.DOTALL,
                )
                body = body.replace(_STEP_TABLE_LTR, _STEP_TABLE_RTL)
                body = body.replace(_TD_CONTENT_OLD, _TD_CONTENT_NEW)

            if body != original:
                tpl.body = body

        await session.commit()


async def migrate_garmin_draft_from_dismissed():
    """One-time: move B09PSKG7C3 from blog_dismissed_asins to blog_drafts."""
    from sqlalchemy import select, delete
    from backend.models import BlogDismissedAsin, BlogDraft
    async with AsyncSessionLocal() as session:
        dismissed = await session.execute(
            select(BlogDismissedAsin).where(BlogDismissedAsin.asin == "B09PSKG7C3")
        )
        if not dismissed.scalar_one_or_none():
            return
        existing_draft = await session.execute(
            select(BlogDraft).where(BlogDraft.asin == "B09PSKG7C3")
        )
        if not existing_draft.scalar_one_or_none():
            session.add(BlogDraft(
                asin="B09PSKG7C3",
                slug="garmin-inreach-mini-2-amazon-israel",
                title="גרמין inReach Mini 2",
            ))
        await session.execute(delete(BlogDismissedAsin).where(BlogDismissedAsin.asin == "B09PSKG7C3"))
        await session.commit()


async def seed_default_templates():
    import os
    from sqlalchemy import select, text
    from backend.models import EmailTemplate

    base_url = os.environ.get("APP_BASE_URL", "https://app.amzfreeil.com").rstrip("/")
    dashboard_url = f"{base_url}/dashboard"

    _BRAND = "#FF9900"
    _BRAND_DARK = "#c97800"
    _BG = "#fffaf1"
    _TEXT = "#222222"

    def _wrap(content: str) -> str:
        return f"""<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>
    body {{ margin:0; padding:0; background:#f5f5f5; font-family: 'Segoe UI', Arial, sans-serif; }}
    .container {{ max-width:520px; margin:32px auto; background:#ffffff; border-radius:14px; overflow:hidden; box-shadow:0 2px 12px rgba(0,0,0,0.08); }}
    .header {{ background:#fef5e4; padding:28px 32px 20px; text-align:center; }}
    .header img {{ height:80px; }}
    .body {{ padding:32px; color:{_TEXT}; line-height:1.7; font-size:15px; }}
    .body h2 {{ margin:0 0 16px; font-size:20px; color:{_TEXT}; }}
    .cta {{ display:block; width:fit-content; margin:24px auto; background:{_BRAND}; color:#111 !important;
            text-decoration:none; padding:14px 36px; border-radius:10px;
            font-weight:700; font-size:16px; text-align:center; }}
    .cta:hover {{ background:{_BRAND_DARK}; }}
    .footer {{ padding:16px 32px 24px; text-align:center; font-size:12px; color:#999; border-top:1px solid #f0f0f0; }}
    .step {{ display:flex; gap:12px; align-items:flex-start; margin:12px 0; }}
    .step-num {{ background:{_BRAND}; color:#111; font-weight:700; border-radius:50%;
                 width:26px; height:26px; display:flex; align-items:center; justify-content:center;
                 flex-shrink:0; font-size:13px; }}
    @media (max-width:560px) {{ .body {{ padding:20px; }} }}
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <img src="https://app.amzfreeil.com/static/logo-new.png" alt="AMZFREEIL">
    </div>
    {content}
    <div class="footer">
      Amazon Free Shipping to Israel Alert<br>
      <a href="{{{{pause_url}}}}" style="color:#aaa;">הפסק לקבל עדכונים</a>
    </div>
  </div>
</body>
</html>"""

    template3_body = _wrap(f"""
    <div class="body">
      <h2>עדיין מחפש משלוח חינם? 👀</h2>
      <p>שמנו לב שלא ביקרת אצלנו זמן מה.</p>
      <p>אנחנו כאן בשבילך — בדיקות יומיות, התראה מיידית ברגע שמוצר מציע <strong>משלוח חינם לישראל</strong>.</p>
      <p style="background:{_BG};border-radius:10px;padding:14px 18px;font-size:14px;border-right:4px solid {_BRAND};">
        רוצה להתחיל לעקוב אחרי מוצרים? זה לוקח פחות מ-30 שניות.
      </p>
      <a href="{dashboard_url}" class="cta">← בוא נתחיל</a>
      <p style="font-size:13px;color:#888;text-align:center;margin-top:8px;">אם לא תלחץ, נעביר את החשבון שלך למצב חופשה בעוד 15 יום.</p>
    </div>""")

    # Win-back: the only message an auto-vacation user can still receive. It states
    # plainly that we stopped — a cheerful "we miss you" to someone who heard nothing
    # for two months reads as a lie and earns a spam complaint. The closing line says
    # the account is kept rather than promising we will never write again, because the
    # job does write again after WINBACK_REPEAT_DAYS.
    template4_body = _wrap(f"""
    <div class="body">
      <h2>החשבון שלך עדיין בחופשה ⏸</h2>
      <p>לא הייתה פעילות בחשבון זמן רב, ולכן העברנו אותו למצב חופשה והפסקנו את הסיכום היומי.</p>
      <p>הכול עדיין שמור בדיוק כפי שהשארת — כולל המוצרים שעקבת אחריהם.</p>
      <p>רוצה לחזור? בלחיצה אחת אפשר להפעיל מחדש את החשבון ולהמשיך מאיפה שעצרת.</p>
      <a href="{dashboard_url}" class="cta">← להחזיר את החשבון לפעילות</a>
      <p style="background:{_BG};border-radius:10px;padding:14px 18px;font-size:14px;border-right:4px solid {_BRAND};">
        אם כרגע זה פחות רלוונטי, אין צורך לעשות דבר. החשבון יישאר שמור עד שתרצה לחזור.
      </p>
    </div>""")

    async with AsyncSessionLocal() as session:
        defaults = [
            EmailTemplate(
                name="לקוח לא פעיל - האם אתה עדיין פה?",
                subject="עדיין רוצה לקבל התראות על משלוח חינם? 👀",
                body=template3_body,
            ),
        ]
        for t in defaults:
            existing = (await session.execute(
                select(EmailTemplate).where(EmailTemplate.name == t.name)
            )).scalar_one_or_none()
            if existing:
                existing.subject = t.subject
                existing.body = t.body
            else:
                session.add(t)

        # Insert-only: once it exists, whatever the admin panel says wins.
        winback_name = "לקוח בחופשה - החזרה"
        existing_wb = (await session.execute(
            select(EmailTemplate).where(EmailTemplate.name == winback_name)
        )).scalar_one_or_none()
        if not existing_wb:
            session.add(EmailTemplate(
                name=winback_name,
                subject="החשבון שלך מחכה לך",
                body=template4_body,
            ))

        await session.commit()
