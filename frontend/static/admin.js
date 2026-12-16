let _analyticsLoaded = false;

const STATUS_TOOLTIP = {
  FREE:      "אמזון שולח מוצר זה לישראל ללא עלות משלוח — ניתן להזמין ישירות",
  PAID:      "אמזון שולח לישראל, אך המשלוח כרוך בתשלום נוסף. כדאי לבדוק את עלות המשלוח לפני הרכישה",
  NO_SHIP:   "אמזון לא שולח מוצר זה ישירות לישראל. ניתן להיעזר בחברת שליחויות אשר מספקת כתובת אמריקאית",
  NOT_FOUND: "המוצר לא נמצא באמזון — ייתכן שהוסר, הועתק ל-ASIN אחר, או ה-ASIN שגוי",
  UNKNOWN:   "לא ניתן לקבוע סטטוס — הבדיקה הסתיימה ללא תוצאה ברורה",
  ERROR:     "שגיאה בבדיקה האחרונה (קפצ'ה או תקלה זמנית) — תנסה שוב בקרוב",
};

function nextCheckLabel(p) {
  if (!p.status_since || !['PAID', 'NO_SHIP'].includes(p.last_status)) return null;
  const cycle = p.last_status === 'PAID' ? 14 : 21;
  const daysSince = Math.floor((Date.now() - new Date(p.status_since)) / 86400000);
  const dayInCycle = daysSince % cycle;
  const fmt = d => `${String(d.getDate()).padStart(2,'0')}/${String(d.getMonth()+1).padStart(2,'0')}`;
  if (dayInCycle < 7) {
    const until = new Date();
    until.setDate(until.getDate() + (6 - dayInCycle));
    const dateStr = fmt(until);
    return { text: `בדיקה פעילה עד ${dateStr}`, tooltip: `מוצר במשלוח בתשלום — בשלב בדיקה פעילה עד ${dateStr}, לאחר מכן יושהה ${cycle - 7} ימים` };
  }
  const daysUntil = cycle - dayInCycle;
  const next = new Date();
  next.setDate(next.getDate() + daysUntil);
  const dateStr = fmt(next);
  return { text: `בדיקה הבאה ${dateStr}`, tooltip: `מוצר במשלוח בתשלום — נבדק 7 ימים מתוך כל ${cycle}. הבדיקה הבאה ב-${dateStr}` };
}

function switchTab(name, btn) {
  document.querySelectorAll(".admin-tab").forEach(t => t.classList.remove("active"));
  document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
  document.getElementById("tab-" + name).classList.add("active");
  btn.classList.add("active");
  if (name === "videos") loadVideosTab(_videoStatus);
  if (name === "analytics" && !_analyticsLoaded) {
    _analyticsLoaded = true;
    loadAnalyticsTab();
  }
}

let _allUsers = [];
let _allAdminProducts = [];
let _adminFilter = 'ALL';
let _userFilter = 'ALL';

async function loadAdminData() {
  const meRes = await apiFetch("/me");
  if (!meRes || !meRes.ok) return;
  const me = await meRes.json();
  if (!me.is_admin) {
    document.querySelector(".admin-page").innerHTML =
      '<div style="text-align:center;padding:80px;color:var(--error);font-size:1.2rem;">⛔ גישה אסורה — אין הרשאת מנהל</div>';
    return;
  }
  await Promise.all([
    loadStats(),
    loadSchedulerStatus(),
    loadUsers(),
    loadProducts(),
    loadNotificationsLog(),
    loadSystemMessageAdmin(),
    loadCheckTime(),
    loadGlobalProductLimit(),
    loadCookieStatus(),
    loadInactivityDays(),
    loadChecksStatus(),
    loadClickStats(),
    loadTemplates(),
    loadSendLogs(),
    loadBlogCandidates(),
    loadBlogSocialQueue(),
    loadBlogPublished(),
  ]);
}

async function loadClickStats() {
  const days = document.getElementById("clicks-days")?.value || 7;
  const res = await apiFetch(`/admin/clicks?days=${days}`);
  const summary = document.getElementById("clicks-summary");
  const byAsin = document.getElementById("clicks-by-asin");
  if (!res || !res.ok) { if (summary) summary.textContent = "שגיאה בטעינה"; return; }
  const data = await res.json();
  if (summary) summary.innerHTML = `סה"כ <strong>${data.total}</strong> לחיצות ב-${data.days} הימים האחרונים`;
  if (byAsin) {
    if (!data.recent || !data.recent.length) {
      byAsin.innerHTML = '<span style="color:var(--text-muted)">אין לחיצות עדיין</span>';
    } else {
      const fmtClick = s => {
        // "HH:MM DD/MM/YYYY" → "DD/MM HH:MM"
        const m = s && s.match(/(\d{2}:\d{2})\s+(\d{2})\/(\d{2})\/(\d{4})/);
        return m ? `${m[2]}/${m[3]} ${m[1]}` : s;
      };
      const isRealAsin = asin => /^[A-Z0-9]{10}$/.test(asin);
      const productClicks = data.recent.filter(r => isRealAsin(r.asin));
      if (!productClicks.length) {
        byAsin.innerHTML = '<span style="color:var(--text-muted)">אין לחיצות על מוצרים עדיין</span>';
        return;
      }
      byAsin.innerHTML = `
        <table style="width:100%;min-width:360px;border-collapse:collapse;font-size:0.82rem;margin-top:8px;">
          <thead>
            <tr style="border-bottom:2px solid var(--border);color:var(--text-muted);">
              <th style="text-align:right;padding:6px 8px;">משתמש</th>
              <th style="text-align:right;padding:6px 8px;">מקור</th>
              <th style="text-align:right;padding:6px 8px;">מתי</th>
              <th style="text-align:right;padding:6px 8px;">IP</th>
            </tr>
          </thead>
          <tbody>
            ${productClicks.map(r => `
              <tr style="border-bottom:1px solid var(--border);" id="click-row-${r.id}">
                <td dir="ltr" style="padding:6px 8px;">${r.user_email}</td>
                <td style="padding:6px 8px;"><a href="https://www.amazon.com/dp/${r.asin}" target="_blank" style="color:var(--brand-dark);font-family:monospace;">${r.asin}</a></td>
                <td dir="ltr" style="padding:6px 8px;white-space:nowrap;">${fmtClick(r.clicked_at)}</td>
                <td style="padding:6px 8px;font-family:monospace;color:var(--text-muted);">${r.ip}</td>
                <td style="padding:6px 8px;"><button onclick="deleteClick(${r.id})" style="background:none;border:none;cursor:pointer;color:var(--error);font-size:1rem;" title="מחק">🗑</button></td>
              </tr>`).join("")}
          </tbody>
        </table>`;
    }
  }
}

async function loadCookieStatus() {
  const badge = document.getElementById("cookie-status-badge");
  if (!badge) return;
  const res = await apiFetch("/admin/cookie-status");
  if (!res || !res.ok) { badge.textContent = "לא ידוע"; return; }
  const d = await res.json();
  let dateStr = "";
  if (d.updated_at) {
    const dt = new Date(d.updated_at);
    const day   = String(dt.getDate()).padStart(2, "0");
    const month = String(dt.getMonth() + 1).padStart(2, "0");
    const year  = dt.getFullYear();
    const time  = dt.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
    dateStr = `${day}.${month}.${year} · ${time}`;
  }
  badge.style.direction = "rtl";
  badge.style.display = "inline-block";
  if (d.loaded) {
    badge.textContent = `✅ פעיל · ${d.count} קוקיז` + (dateStr ? ` · ${dateStr}` : "");
    badge.style.background = "#e8f5e9"; badge.style.color = "#2e7d32";
  } else {
    badge.textContent = "❌ אין קוקיז — הזרק כדי להפעיל בדיקות";
    badge.style.background = "#fdecea"; badge.style.color = "var(--error)";
  }
}

async function loadGlobalProductLimit() {
  const res = await apiFetch("/admin/global-product-limit");
  if (!res || !res.ok) return;
  const d = await res.json();
  const inp = document.getElementById("product-limit-input");
  if (inp) inp.value = d.limit;
}

async function setGlobalProductLimit() {
  const inp = document.getElementById("product-limit-input");
  const msgEl = document.getElementById("product-limit-msg");
  const limit = parseInt(inp.value);
  if (!limit || limit < 1) return;
  const res = await apiFetch("/admin/global-product-limit", {
    method: "POST",
    body: JSON.stringify({ limit }),
  });
  if (res && res.ok) {
    const data = await res.json();
    msgEl.textContent = "✅ " + data.message;
    msgEl.style.color = "var(--success)";
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    msgEl.textContent = "❌ " + (err.detail || "שגיאה");
    msgEl.style.color = "var(--error)";
  }
  setTimeout(() => { msgEl.textContent = ""; }, 3000);
}

let inactivityDaysValue = null;

async function loadInactivityDays() {
  const res = await apiFetch("/admin/inactivity-days");
  if (!res || !res.ok) return;
  const d = await res.json();
  inactivityDaysValue = d.days;
  const inp = document.getElementById("inactivity-days-input");
  if (inp) inp.value = d.days;
  renderEngagementLegend();
}

async function setInactivityDays() {
  const inp = document.getElementById("inactivity-days-input");
  const msgEl = document.getElementById("inactivity-days-msg");
  const days = parseInt(inp.value);
  if (isNaN(days) || days < 0) return;
  const res = await apiFetch("/admin/inactivity-days", {
    method: "POST",
    body: JSON.stringify({ days }),
  });
  if (res && res.ok) {
    const data = await res.json();
    msgEl.textContent = "✅ " + data.message;
    msgEl.style.color = "var(--success)";
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    msgEl.textContent = "❌ " + (err.detail || "שגיאה");
    msgEl.style.color = "var(--error)";
  }
  setTimeout(() => { msgEl.textContent = ""; }, 3000);
}

async function setUserProductLimit(userId, currentLimit, globalLimit) {
  const val = prompt(
    `מגבלת מוצרים למשתמש ${userId}\nגלובלית: ${globalLimit}\nהשאר ריק לאיפוס לגלובלית:`,
    currentLimit !== null ? currentLimit : ""
  );
  if (val === null) return; // cancelled
  const res = await apiFetch(`/admin/users/${userId}/product-limit`, {
    method: "PATCH",
    body: JSON.stringify({ limit: val.trim() === "" ? null : parseInt(val) }),
  });
  if (res && res.ok) {
    await loadUsers();
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    alert(err.detail || "שגיאה");
  }
}

async function loadCheckTime() {
  const res = await apiFetch("/admin/get-check-time");
  if (!res || !res.ok) return;
  const d = await res.json();
  const input = document.getElementById("check-time-input");
  if (input && d.time) input.value = d.time;
}

async function setCheckTime() {
  const input = document.getElementById("check-time-input");
  const statusEl = document.getElementById("check-time-msg");
  const time = input.value;
  const res = await apiFetch("/admin/set-check-time", {
    method: "POST",
    body: JSON.stringify({ time }),
  });
  if (res && res.ok) {
    const data = await res.json();
    statusEl.textContent = "✅ " + data.message;
    statusEl.style.color = "var(--success)";
    await loadSchedulerStatus();
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    statusEl.textContent = "❌ " + (err.detail || "שגיאה");
    statusEl.style.color = "var(--error)";
  }
  setTimeout(() => { statusEl.textContent = ""; }, 4000);
}

async function loadStats() {
  const res = await apiFetch("/admin/stats");
  if (!res || !res.ok) return;
  const data = await res.json();
  document.getElementById("stat-users").textContent = data.total_users;
  document.getElementById("stat-admins").textContent = data.total_admins;
  document.getElementById("stat-products").textContent = data.total_products;
  document.getElementById("stat-notifs").textContent = data.notifications_24h;
}

async function loadSchedulerStatus() {
  const res = await fetch("/health");
  if (!res.ok) return;
  const data = await res.json();
  const fmt = iso => iso ? new Date(iso).toLocaleString("he-IL", { hour:"2-digit", minute:"2-digit", day:"2-digit", month:"2-digit" }) : "—";
  const el1 = document.getElementById("sched-next-check");
  const el2 = document.getElementById("sched-next-summary");
  if (el1) el1.textContent = fmt(data.next_check_at);
  if (el2) el2.textContent = fmt(data.next_summary_at);
}

let _checksPaused = false;

async function loadChecksStatus() {
  const res = await apiFetch("/admin/checks-status");
  if (!res || !res.ok) return;
  const data = await res.json();
  _checksPaused = data.paused;
  const btn = document.getElementById("btn-pause-checks");
  if (!btn) return;
  if (_checksPaused) {
    btn.textContent = "▶ הפעל בדיקות";
    btn.style.background = "var(--error, #c0392b)";
  } else {
    btn.textContent = "⏸ השהה בדיקות";
    btn.style.background = "";
  }
}

async function toggleChecks() {
  const btn = document.getElementById("btn-pause-checks");
  const msg = document.getElementById("pause-checks-msg");
  btn.disabled = true;
  const endpoint = _checksPaused ? "/admin/resume-checks" : "/admin/pause-checks";
  const res = await apiFetch(endpoint, { method: "POST" });
  btn.disabled = false;
  if (res && res.ok) {
    const data = await res.json();
    msg.textContent = "✅ " + data.message;
    msg.style.color = "var(--success)";
    await loadChecksStatus();
    await loadSchedulerStatus();
  } else {
    msg.textContent = "❌ שגיאה";
    msg.style.color = "var(--error)";
  }
  setTimeout(() => { msg.textContent = ""; }, 3000);
}

async function loadRegistrationsChart() {
  const res = await apiFetch("/admin/registrations-chart");
  if (!res || !res.ok) return;
  const data = await res.json();
  const canvas = document.getElementById("registrations-chart");
  if (!canvas) return;
  if (!data.length) {
    canvas.style.display = "none";
    const msg = document.createElement("p");
    msg.textContent = "אין נתונים עדיין";
    msg.style.cssText = "text-align:center;color:var(--text-muted);padding:24px 0;margin:0;";
    canvas.parentNode.appendChild(msg);
    return;
  }
  // Destroy existing chart instance if present (prevents "canvas already in use" error)
  Chart.getChart(canvas)?.destroy();
  new Chart(canvas, {
    type: "line",
    data: {
      labels: data.map(d => d.date),
      datasets: [{
        label: "משתמשים חדשים",
        data: data.map(d => d.count),
        borderColor: "#e47911",
        backgroundColor: "rgba(228,121,17,0.1)",
        tension: 0.3,
        fill: true,
        pointRadius: 4,
        pointBackgroundColor: "#e47911",
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: true, ticks: { stepSize: 1 } },
        x: { ticks: { maxTicksLimit: 10 } }
      }
    }
  });
}

let _notifFilter = "ALL";

function setNotifFilter(val, btn) {
  _notifFilter = val;
  document.querySelectorAll("[data-notif-filter]").forEach(b => b.classList.remove("active"));
  btn.classList.add("active");
  _applyNotifFilter();
}

function _applyNotifFilter() {
  const rows = document.querySelectorAll("#notifications-body tr[data-ok]");
  let count = 0;
  rows.forEach(r => {
    const ok = r.dataset.ok;
    const show = _notifFilter === "ALL" || (_notifFilter === "OK" && ok === "1") || (_notifFilter === "FAIL" && ok === "0");
    r.style.display = show ? "" : "none";
    if (show) count++;
  });
  const countEl = document.getElementById("notif-count");
  if (countEl) countEl.textContent = count + " רשומות";
}

async function loadNotificationsLog() {
  const limitEl = document.getElementById("notif-limit");
  const limit = limitEl ? limitEl.value : 100;
  const res = await apiFetch(`/admin/notifications-log?limit=${limit}`);
  if (!res || !res.ok) return;
  const logs = await res.json();
  const tbody = document.getElementById("notifications-body");
  if (!logs.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:24px;">אין התראות עדיין</td></tr>';
    const countEl = document.getElementById("notif-count");
    if (countEl) countEl.textContent = "0 רשומות";
    return;
  }
  tbody.innerHTML = logs.map(l => {
    const emailTo = l.email_to || l.user_email;
    const sameEmail = emailTo === l.user_email;
    const emailToHtml = `<span style="display:inline-block;background:#f0f4ff;border:1px solid #c5cfe8;border-radius:12px;padding:2px 8px;font-size:0.75rem;color:#2c3e7a;direction:ltr;">${emailTo}</span>`;
    const errorHtml = (!l.success && l.error_msg)
      ? `<span style="display:block;font-size:0.72rem;color:var(--error);margin-top:3px;opacity:0.85;">${l.error_msg}</span>`
      : "";
    const asinUrl = `https://www.amazon.com/dp/${l.asin}?tag=amzfreeil-20`;
    return `
    <tr data-ok="${l.success ? '1' : '0'}">
      <td class="ltr" style="white-space:nowrap;">${new Date(l.sent_at).toLocaleString("he-IL")}</td>
      <td class="ltr truncate" style="max-width:160px;">${l.user_email}</td>
      <td>${sameEmail ? '<span style="color:var(--text-muted);font-size:0.8rem;">זהה</span>' : emailToHtml}</td>
      <td class="truncate" style="max-width:200px;">${l.product_name}</td>
      <td class="ltr"><a href="${asinUrl}" target="_blank" style="color:var(--brand-dark);font-family:monospace;font-size:0.82rem;">${l.asin}</a></td>
      <td><span class="status-badge badge-${l.status}" title="${STATUS_TOOLTIP[l.status] || ''}">${statusLabel(l.status)}</span></td>
      <td style="color:${l.success ? 'var(--success)' : 'var(--error)'};font-weight:600;">
        ${l.success ? '✅ נשלח' : '❌ נכשל'}${errorHtml}
      </td>
    </tr>`;
  }).join("");
  _applyNotifFilter();
}

async function loadSystemMessageAdmin() {
  const res = await fetch("/system-message");
  if (!res.ok) return;
  const data = await res.json();
  const el = document.getElementById("system-msg-input");
  if (el) el.value = data.message || "";
}

async function saveSystemMessage() {
  const msg = document.getElementById("system-msg-input").value;
  const statusEl = document.getElementById("system-msg-status");
  const res = await apiFetch("/admin/system-message", {
    method: "POST",
    body: JSON.stringify({ message: msg }),
  });
  if (res && res.ok) {
    statusEl.textContent = "✅ נשמר בהצלחה";
    statusEl.style.color = "var(--success)";
  } else {
    statusEl.textContent = "❌ שגיאה בשמירה";
    statusEl.style.color = "var(--error)";
  }
  setTimeout(() => { statusEl.textContent = ""; }, 3000);
}

// Engagement is computed server-side with the same thresholds the inactivity
// scheduler uses, so the panel shows what the system will actually do.
const ENGAGEMENT_LABELS = {
  active:           { text: '✅ פעיל',        bg: '#e8f5e9', fg: '#2e7d32', title: 'פעילות בחלון הפעיל' },
  warning:          { text: '⚠️ אזהרה',       bg: '#fff8e1', fg: '#b45309', title: 'בחלון האזהרה — מייל re-engagement בדרך' },
  dormant:          { text: '😴 רדום',        bg: '#fdecea', fg: '#c0392b', title: 'עבר את סף חוסר הפעילות — ייכנס לחופשה בריצה הלילית' },
  ghost:            { text: '👻 רוח רפאים',   bg: '#eceff1', fg: '#607d8b', title: 'נרשם ומעולם לא הוסיף מוצר ולא לחץ' },
  no_products:      { text: '📭 ללא מוצרים',  bg: '#eceff1', fg: '#607d8b', title: 'לחץ בעבר אך אין לו מוצרים כרגע' },
  unknown:          { text: '❔ אין נתונים',  bg: '#eceff1', fg: '#607d8b', title: 'אין כניסה ואין קליק — בדיקת חוסר הפעילות מדלגת עליו' },
  vacation_auto:    { text: '🏖 חופשה (אוטו)', bg: '#e3f2fd', fg: '#1565c0', title: 'הוכנס לחופשה ע"י המערכת — יחזור אוטומטית בכניסה או בקליק' },
  vacation_manual:  { text: '🏖 חופשה (יזום)', bg: '#fff8e1', fg: '#b45309', title: 'המשתמש ביקש חופשה — לא נחזיר אותו אוטומטית' },
};

function engagementBadge(u) {
  const e = ENGAGEMENT_LABELS[u.engagement] || ENGAGEMENT_LABELS.unknown;
  return `<span title="${e.title}" style="background:${e.bg};color:${e.fg};padding:2px 9px;border-radius:12px;font-size:0.72rem;font-weight:700;white-space:nowrap;">${e.text}</span>`;
}

// The legend spells out the actual day thresholds instead of "recently" / "a while
// ago" — the numbers come from the same setting the nightly job reads, so what the
// column says and what the system does can never drift apart.
function renderEngagementLegend() {
  const box = document.getElementById("engagement-legend");
  if (!box) return;
  const days = inactivityDaysValue;
  const warnAt = days ? days - 15 : null;
  const span = (k) => {
    const e = ENGAGEMENT_LABELS[k];
    return `<span style="background:${e.bg};color:${e.fg};padding:1px 8px;border-radius:12px;font-size:0.7rem;font-weight:700;white-space:nowrap;">${e.text}</span>`;
  };
  const row = (k, txt) => `<div class="eng-tip-row">${span(k)}<span>${txt}</span></div>`;
  box.innerHTML =
    `<div style="font-weight:700;margin-bottom:8px;">איך נקבעת המעורבות</div>` +
    row('active', `נכנס או לחץ במייל ב-${warnAt ?? '—'} הימים האחרונים.`) +
    row('warning', `${warnAt ?? '—'}–${days ?? '—'} ימים בלי כניסה ובלי קליק. מקבל מייל החזרה.`) +
    row('dormant', `מעל ${days ?? '—'} ימים בלי אות חיים — הריצה הלילית תכניס אותו לחופשה.`) +
    row('ghost', `נרשם, מעולם לא הוסיף מוצר ומעולם לא לחץ.`) +
    row('no_products', `היה פעיל בעבר אבל אין לו מוצרים במעקב כרגע.`) +
    row('vacation_auto', `המערכת השהתה אותו. כניסה או קליק יחזירו אותו מעצמם.`) +
    row('vacation_manual', `הוא ביקש להפסיק. לא נחזיר אותו אוטומטית.`) +
    row('unknown', `אין כניסה ואין קליק — בדיקת חוסר הפעילות מדלגת עליו.`) +
    `<div class="eng-tip-note">התאריך הקובע הוא המאוחר מבין הכניסה האחרונה לקליק האחרון במייל. הסף (${days ?? '—'} ימים) נקבע בלשונית ההגדרות.</div>`;
}

// האם אימייל ההתראות שונה מאימייל ההרשמה (השוואה ללא רגישות לרישיות/רווחים)
function notifyDiffers(u) {
  const norm = s => (s || '').trim().toLowerCase();
  const n = norm(u.notify_email);
  return !!n && n !== norm(u.email);
}

function setUserFilter(filter, btn) {
  _userFilter = filter;
  document.querySelectorAll('.user-filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  filterUsers();
}

function filterUsers() {
  const q = (document.getElementById('users-search')?.value || '').trim().toLowerCase();
  _allUsers.forEach(u => {
    const row = document.getElementById(`user-row-${u.id}`);
    const expandRow = document.getElementById(`user-expand-${u.id}`);
    if (!row) return;
    const matchText = !q || u.email.toLowerCase().includes(q) || (u.notify_email || '').toLowerCase().includes(q);
    const matchFilter =
      _userFilter === 'ALL' ||
      (_userFilter === 'ACTIVE'   &&  u.is_active && !u.vacation_mode) ||
      (_userFilter === 'VACATION' &&  u.is_active &&  u.vacation_mode) ||
      (_userFilter === 'INACTIVE' && !u.is_active) ||
      (_userFilter === 'ENGAGED'  &&  u.is_active && u.engagement === 'active') ||
      (_userFilter === 'WARNING'  &&  u.is_active && u.engagement === 'warning') ||
      (_userFilter === 'DORMANT'  &&  u.is_active && u.engagement === 'dormant') ||
      (_userFilter === 'GHOST'    &&  u.is_active && (u.engagement === 'ghost' || u.engagement === 'no_products'));
    const show = matchText && matchFilter;
    row.style.display = show ? '' : 'none';
    if (expandRow && !show) expandRow.style.display = 'none';
  });
}

function updateUsersSummary(users) {
  let active = 0, vacation = 0, inactive = 0, notifyDiff = 0;
  const eng = { active: 0, warning: 0, dormant: 0, ghostish: 0 };
  users.forEach(u => {
    if (notifyDiffers(u)) notifyDiff++;
    if (!u.is_active) inactive++;
    else if (u.vacation_mode) vacation++;
    else active++;
    if (!u.is_active) return;
    if (u.engagement === 'active') eng.active++;
    else if (u.engagement === 'warning') eng.warning++;
    else if (u.engagement === 'dormant') eng.dormant++;
    else if (u.engagement === 'ghost' || u.engagement === 'no_products') eng.ghostish++;
  });
  const elA = document.getElementById('summary-active');
  const elV = document.getElementById('summary-vacation');
  const elI = document.getElementById('summary-inactive');
  if (elA) elA.textContent = `✅ פעיל: ${active}`;
  if (elV) elV.textContent = `🏖 חופשה: ${vacation}`;
  if (elI) elI.textContent = `⏸ מושהה: ${inactive}`;
  const elN = document.getElementById('summary-notifydiff');
  if (elN) {
    elN.textContent = `📨 אימייל שונה: ${notifyDiff}`;
    elN.style.display = notifyDiff ? '' : 'none';
  }
  const elE = document.getElementById('summary-engagement');
  if (elE) elE.textContent = `🔥 מעורב: ${eng.active} · ⚠️ ${eng.warning} · 😴 ${eng.dormant} · 👻 ${eng.ghostish}`;
}

async function toggleUserProducts(userId, email) {
  const expandRow = document.getElementById(`user-expand-${userId}`);
  if (!expandRow) return;

  // If already loaded, just toggle
  if (expandRow.dataset.loaded === '1') {
    expandRow.style.display = expandRow.style.display === 'none' ? '' : 'none';
    return;
  }

  expandRow.style.display = '';
  const cell = expandRow.querySelector('td');
  cell.innerHTML = '<span style="color:var(--text-muted);font-size:0.85rem;">טוען...</span>';

  const [res, mailRes] = await Promise.all([
    apiFetch(`/admin/users/${userId}/products`),
    apiFetch(`/admin/users/${userId}/email-history`),
  ]);
  if (!res || !res.ok) {
    cell.innerHTML = '<span style="color:var(--error);font-size:0.85rem;">שגיאה בטעינת מוצרים</span>';
    return;
  }
  const products = await res.json();
  const emails = (mailRes && mailRes.ok) ? await mailRes.json() : [];
  expandRow.dataset.loaded = '1';

  const u = _allUsers.find(x => x.id === userId);
  const lastLogin = u?.last_login_at ? new Date(u.last_login_at).toLocaleString('he-IL', {day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '<span style="color:var(--text-muted);font-size:0.78rem;">לא נרשם (לפני המעקב)</span>';
  const lastAdded = u?.last_product_added_at ? new Date(u.last_product_added_at).toLocaleDateString('he-IL') : '—';
  const lastClick = u?.last_click_at ? new Date(u.last_click_at).toLocaleString('he-IL', {day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '<span style="color:var(--text-muted);font-size:0.78rem;">אף פעם</span>';

  const metaBar = `
    <div style="display:flex;gap:20px;flex-wrap:wrap;margin-bottom:10px;font-size:0.82rem;">
      <span>📣 <strong>מקור:</strong> ${signupSourceLabel(u?.signup_source)}</span>
      <span>🔑 <strong>כניסה אחרונה:</strong> <span dir="ltr">${lastLogin}</span></span>
      <span>📦 <strong>מוצר אחרון נוסף:</strong> <span dir="ltr">${lastAdded}</span></span>
      <span>🖱 <strong>קליק אחרון במייל:</strong> <span dir="ltr">${lastClick}</span></span>
      <span>📊 <strong>מעורבות:</strong> ${u ? engagementBadge(u) : '—'}</span>
    </div>`;

  const emailSection = `
    <div style="font-size:0.82rem;font-weight:600;color:var(--text-muted);margin:14px 0 8px;background:var(--bg);padding:6px 10px;border-radius:6px;border-right:3px solid var(--brand);">
      📨 מיילים שנשלחו (${emails.length})
    </div>
    ${emails.length ? `
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:0.82rem;min-width:360px;">
        <thead>
          <tr style="border-bottom:2px solid var(--border);color:var(--text-muted);">
            <th style="text-align:right;padding:5px 8px;">תבנית</th>
            <th style="text-align:right;padding:5px 8px;">תאריך</th>
            <th style="text-align:center;padding:5px 8px;">נשלח</th>
            <th style="text-align:center;padding:5px 8px;">הקליק</th>
          </tr>
        </thead>
        <tbody>
          ${emails.map(m => `
            <tr style="border-bottom:1px solid var(--border);">
              <td style="padding:5px 8px;">${m.template_name}</td>
              <td dir="ltr" style="padding:5px 8px;white-space:nowrap;">${m.sent_at}</td>
              <td style="text-align:center;padding:5px 8px;">${m.success ? '✅' : '❌'}</td>
              <td style="text-align:center;padding:5px 8px;">${m.clicked ? '🖱️' : '—'}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` : `<div style="font-size:0.82rem;color:var(--text-muted);">לא נשלחו מיילי תבנית</div>`}`;

  if (!products.length) {
    cell.innerHTML = metaBar + `<div style="font-size:0.82rem;color:var(--text-muted);">אין מוצרים עדיין</div>` + emailSection;
    return;
  }

  cell.innerHTML = metaBar + `
    <div style="font-size:0.82rem;font-weight:600;color:var(--text-muted);margin-bottom:8px;background:var(--bg);padding:6px 10px;border-radius:6px;border-right:3px solid var(--brand);">
      📦 מוצרים (${products.length})
    </div>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:0.82rem;min-width:420px;">
        <thead>
          <tr style="border-bottom:2px solid var(--border);color:var(--text-muted);">
            <th style="text-align:right;padding:5px 8px;">ASIN</th>
            <th style="text-align:right;padding:5px 8px;">שם</th>
            <th style="text-align:center;padding:5px 8px;">סטטוס</th>
            <th style="text-align:center;padding:5px 8px;">מחיר</th>
            <th style="text-align:center;padding:5px 8px;">הושהה</th>
            <th style="text-align:right;padding:5px 8px;">נוסף</th>
          </tr>
        </thead>
        <tbody>
          ${products.map(p => `
            <tr style="border-bottom:1px solid var(--border);">
              <td dir="ltr" style="padding:5px 8px;"><a href="${p.url}" target="_blank" style="color:var(--brand-dark);font-family:monospace;">${p.asin}</a></td>
              <td class="truncate" style="padding:5px 8px;max-width:220px;">${p.custom_name || p.name || '—'}</td>
              <td style="text-align:center;padding:5px 8px;"><span class="status-badge badge-${p.last_status}" title="${STATUS_TOOLTIP[p.last_status] || ''}">${statusLabel(p.last_status)}</span>${p.screenshot_path ? ` <a href="/admin/screenshot/${p.screenshot_path}" target="_blank" title="צפה בצילום מסך מהבדיקה האחרונה" style="text-decoration:none;">📷</a>` : ''}</td>
              <td dir="ltr" style="text-align:center;padding:5px 8px;font-size:0.82rem;color:#B12704;font-weight:bold;">${formatPrice(p.last_price) || '—'}</td>
              <td style="text-align:center;padding:5px 8px;">${p.is_paused ? (p.paused_reason === 'auto' ? '<span title="הושהה אוטומטית — 5 ימים חינם ללא קליק" style="cursor:default;">⏸🤖</span>' : '<span title="הושהה ידנית" style="cursor:default;">⏸</span>') : ''}</td>
              <td dir="ltr" style="padding:5px 8px;white-space:nowrap;">${p.added_at ? new Date(p.added_at).toLocaleDateString('he-IL') : '—'}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>` + emailSection;
}

async function loadUsers() {
  const [usersRes, limitRes] = await Promise.all([
    apiFetch("/admin/users"),
    apiFetch("/admin/global-product-limit"),
  ]);
  if (!usersRes || !usersRes.ok) return;
  const users = await usersRes.json();
  _allUsers = users;
  const globalLimit = (limitRes && limitRes.ok) ? (await limitRes.json()).limit : 10;
  // Keep input in sync
  const globalLimitEl = document.getElementById("product-limit-input");
  if (globalLimitEl) globalLimitEl.value = globalLimit;
  const tbody = document.getElementById("users-body");
  if (!users.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:24px;">אין משתמשים</td></tr>';
    return;
  }

  tbody.innerHTML = users.map(u => {
    const isCustom = u.max_products !== null && u.max_products !== undefined;
    const limitDisplay = isCustom
      ? `<span style="font-weight:600;color:var(--brand-dark);">${u.max_products}</span>`
      : `<span style="color:var(--text-muted);">${globalLimit}</span>`;
    const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('he-IL') : '—';
    const emailEsc = u.email.replace(/'/g, "\\'");
    return `
    <tr id="user-row-${u.id}" style="cursor:pointer;" onclick="toggleUserProducts(${u.id}, '${emailEsc}')">
      <td>${u.id}</td>
      <td class="ltr">
        <div class="truncate">${u.email}</div>
        ${notifyDiffers(u)
          ? `<div class="truncate" style="color:#b45309;font-size:0.75rem;margin-top:2px;" title="אימייל ההתראות שונה מאימייל ההרשמה">📨 ${u.notify_email}</div>`
          : ''}
      </td>
      <td style="text-align:center;">${u.product_count}</td>
      <td style="text-align:center;" onclick="event.stopPropagation()">
        ${limitDisplay}
        <button class="btn-sm" onclick="setUserProductLimit(${u.id}, ${isCustom ? u.max_products : 'null'}, ${globalLimit})"
          style="margin-right:4px;padding:2px 6px;font-size:0.72rem;">✏️</button>
      </td>
      <td class="ltr">${fmtDate(u.created_at)}</td>
      <td>
        ${u.notify_email_bounced
          ? `<span style="background:#fce8e8;color:var(--error);padding:2px 7px;border-radius:12px;font-size:0.72rem;font-weight:700;" title="${u.notify_email_bounce_type === 'complaint' ? 'ספאם complaint' : 'Bounce'} · ${u.notify_email_bounced_at ? new Date(u.notify_email_bounced_at).toLocaleDateString('he-IL') : ''}">⛔ ${u.notify_email_bounce_type === 'complaint' ? 'ספאם' : 'Bounce'}</span>`
          : !u.is_active
            ? '<span class="tag-inactive">מושהה</span>'
            : u.vacation_mode
              ? '<span style="color:var(--warning,#f59e0b);font-weight:600;">🏖 חופשה</span>'
              : '<span style="color:var(--success);font-weight:600;">פעיל</span>'}
      </td>
      <td>${engagementBadge(u)}</td>
      <td onclick="event.stopPropagation()">
        <div class="action-btns">
          <button class="btn-sm ${u.is_active ? 'active-toggle' : 'inactive-toggle'}"
            onclick="toggleActive(${u.id})">
            ${u.is_active ? 'השהה' : 'הפעל'}
          </button>
          ${u.notify_email_bounced ? `<button class="btn-sm" onclick="clearBounce(${u.id})" style="color:var(--success);border-color:var(--success);">נקה Bounce</button>` : ''}
          <button class="btn-sm danger" onclick="deleteUser(${u.id})">מחק</button>
        </div>
      </td>
    </tr>
    <tr id="user-expand-${u.id}" style="display:none;">
      <td colspan="8" style="background:var(--surface);padding:12px 20px;border-bottom:2px solid var(--border);"></td>
    </tr>`;
  }).join("");
  updateUsersSummary(users);
  renderEngagementLegend();
  filterUsers();
}

async function loadProducts() {
  const res = await apiFetch("/admin/products");
  if (!res || !res.ok) return;
  _allAdminProducts = await res.json();
  renderAdminProducts();
}

function setAdminFilter(filter, btn) {
  _adminFilter = filter;
  document.querySelectorAll('.admin-filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  renderAdminProducts();
}

// The Israel extra-cost cell for the admin products table.
// Deliberately shows the raw extraction, unlike israelCostLine() in dashboard.js: there the
// shipping fee is hidden on FREE products (their free delivery is conditional on an order
// minimum, so showing both reads as a contradiction). Hiding it here would hide exactly the
// rows worth inspecting. No percentage either — that's a persuasion device for the user,
// noise for monitoring.
function adminIsraelCost(p) {
  const kind = p.israel_cost_kind;
  if (!kind) {
    return '<span style="color:var(--text-muted);" title="לא חולץ מדף המוצר">—</span>';
  }
  if (kind === 'free') {
    return '<span dir="ltr" style="color:#007600;white-space:nowrap;" title="ללא עלות נוספת מעבר למחיר המוצר">₪0.00</span>';
  }

  const extra = parseFloat(String(p.israel_extra_cost || '').replace(/[^\d.]/g, ''));
  if (!isFinite(extra)) {
    return `<span style="color:#e67e00;" title="kind=${kind} אבל הסכום לא מספרי: ${p.israel_extra_cost}">⚠️</span>`;
  }

  const price = parseFloat(String(p.last_price || '').replace(/[^\d.]/g, ''));
  const totalTip = isFinite(price) && price > 0 ? ` · סה"כ ₪${(price + extra).toFixed(2)}` : '';
  // הסכום עצמו אחיד בכל השורות — הפירוט (משלוח / מכס / שניהם) עובר ל-tooltip בלבד.
  const tip = {
    shipping_only:   `משלוח בלבד ₪${extra.toFixed(2)}`,
    shipping_import: `משלוח ומכס ₪${extra.toFixed(2)}`,
    import_only:     `מכס בלבד ₪${extra.toFixed(2)} · משלוח חינם`,
    combined:        `₪${extra.toFixed(2)} — סכום ממוזג, אמזון לא מפצלת משלוח ממכס`,
  }[kind] || `kind לא מוכר: ${kind}`;

  return `<span dir="ltr" title="${tip}${totalTip}" style="cursor:help;white-space:nowrap;">₪${extra.toFixed(2)}</span>`;
}

function renderAdminProducts() {
  const tbody = document.getElementById("products-body");
  const selectAll = document.getElementById("select-all-products");
  if (selectAll) selectAll.checked = false;
  updateBulkDeleteBtn();

  // Update filter button labels with counts
  const counts = { FREE: 0, PAID: 0, NO_SHIP: 0, NOT_FOUND: 0, UNKNOWN: 0 };
  let pausedCount = 0;
  _allAdminProducts.forEach(p => {
    const fp = p.paused_watchers > 0 && p.paused_watchers === p.watchers;
    if (!fp && counts[p.last_status] !== undefined) counts[p.last_status]++;
    if (fp) pausedCount++;
  });
  const lblMap = {
    ALL:       `הכל (${_allAdminProducts.length})`,
    FREE:      `✅ משלוח חינם${counts.FREE > 0 ? ` (${counts.FREE})` : ''}`,
    PAID:      `💳 משלוח בתשלום${counts.PAID > 0 ? ` (${counts.PAID})` : ''}`,
    NO_SHIP:   `🚫 לא נשלח לארץ${counts.NO_SHIP > 0 ? ` (${counts.NO_SHIP})` : ''}`,
    NOT_FOUND: `❌ מוצר לא קיים${counts.NOT_FOUND > 0 ? ` (${counts.NOT_FOUND})` : ''}`,
    UNKNOWN:   `⚠️ שגיאה${counts.UNKNOWN > 0 ? ` (${counts.UNKNOWN})` : ''}`,
    PAUSED:    `⏸ בהשהייה${pausedCount > 0 ? ` (${pausedCount})` : ''}`,
  };
  document.querySelectorAll('.admin-filter-btn[data-filter]').forEach(btn => {
    const f = btn.getAttribute('data-filter');
    if (lblMap[f]) btn.textContent = lblMap[f];
  });

  // Extraction coverage: how many products we managed to read a figure for. This is the
  // number that says whether the feature is worth anything — check it after the 06:00 run.
  const coverageEl = document.getElementById('israel-cost-coverage');
  if (coverageEl) {
    const withCost = _allAdminProducts.filter(p => p.israel_cost_kind).length;
    const total = _allAdminProducts.length;
    const pct = total ? Math.round(withCost / total * 100) : 0;
    coverageEl.textContent = `עלות משלוח ומכס: ${withCost}/${total} (${pct}%)`;
    coverageEl.title = 'על כמה מוצרים הצליח החילוץ מ-amazonGlobal_feature_div בבדיקה האחרונה';
  }

  const fullyPaused = p => p.watchers === 0 || (p.paused_watchers > 0 && p.paused_watchers === p.watchers);
  const filtered = _adminFilter === 'ALL'
    ? _allAdminProducts
    : _adminFilter === 'PAUSED'
      ? _allAdminProducts.filter(fullyPaused)
      : _allAdminProducts.filter(p => p.last_status === _adminFilter && !fullyPaused(p));

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="12" style="text-align:center;color:var(--text-muted);padding:24px;">אין מוצרים</td></tr>';
    return;
  }
  tbody.innerHTML = filtered.map(p => `
    <tr>
      <td style="text-align:center;"><input type="checkbox" class="product-checkbox" value="${p.id}" onchange="updateBulkDeleteBtn()"></td>
      <td class="ltr"><a href="${p.url}" target="_blank">${p.asin}</a></td>
      <td style="text-align:center;padding:3px 6px;">${p.image_url
        ? `<img src="${p.image_url}" alt="" width="60" height="60" style="object-fit:contain;border-radius:6px;border:1px solid #eee;display:block;" onerror="this.style.display='none'">`
        : `<span title="אין תמונה ב-DB" style="display:block;width:60px;height:60px;line-height:60px;border-radius:6px;border:1px dashed #ddd;color:#bbb;font-size:11px;">—</span>`}</td>
      <td class="truncate">${p.name || "—"}</td>
      <td style="padding:10px 6px;">${p.paused_watchers > 0 && p.paused_watchers === p.watchers
        ? '<span class="status-badge" style="background:#f0f0f0;color:#888;border:1px solid #ccc;" title="כל העוקבים של מוצר זה בהשהייה — לא נעשית בדיקה">⏸ בהשהייה</span>'
        : `<span class="status-badge badge-${p.last_status}" title="${STATUS_TOOLTIP[p.last_status] || ''}">${statusLabel(p.last_status)}</span>`
      }${(() => { const t = freeThreshold(p); return t ? `<br><span style="font-size:0.75rem;color:var(--text-muted);" title="משלוח חינם רק בהזמנה מעל הסף">מעל ₪${t.toFixed(2)}</span>` : ''; })()}${p.screenshot_path ? ` <a href="/admin/screenshot/${p.screenshot_path}" target="_blank" title="צפה בצילום מסך מהבדיקה האחרונה" style="text-decoration:none;">📷</a>` : ''}</td>
      <td style="text-align:center;font-size:0.82rem;color:#B12704;font-weight:bold;" dir="ltr">${formatPrice(p.last_price) || '—'}</td>
      <td style="text-align:center;font-size:0.8rem;">${adminIsraelCost(p)}</td>
      <td style="text-align:center;">${p.watchers}${p.paused_watchers > 0 ? ` <span title="${p.paused_watchers} עוקבים בהשהייה" style="font-size:0.78rem;color:#888;cursor:help;">⏸${p.paused_watchers}</span>` : ''}</td>
      <td class="ltr">
        ${p.last_checked ? formatDate(p.last_checked) : "—"}
        ${p.consecutive_errors >= 5 ? `<span title="${p.consecutive_errors} שגיאות ברצף — המוצר חסום" style="margin-right:4px;cursor:help;">🚫</span>` : ''}
        ${(() => { const nc = nextCheckLabel(p); return nc ? `<br><span style="font-size:0.75rem;color:#e67e00;cursor:help;" title="${nc.tooltip}">${nc.text}</span>` : ''; })()}
      </td>
      <td style="text-align:center;font-size:0.85rem;white-space:nowrap;" title="מיילים מאז קליק אחרון / סה״כ">
        ${p.notification_count_total > 0
          ? `<span style="font-weight:bold;color:${p.notification_count >= 5 ? '#e67e00' : 'var(--text)'};">${p.notification_count}</span><span style="color:var(--text-muted);font-size:0.78rem;"> / ${p.notification_count_total}</span>`
          : '<span style="color:var(--text-muted);">—</span>'}
      </td>
      <td class="truncate ltr" style="font-size:0.78rem;color:var(--text-muted);"
          title="${p.raw_text ? p.raw_text.replace(/"/g,'&quot;') : ''}">
        ${p.raw_text ? p.raw_text.substring(0, 40) + (p.raw_text.length > 40 ? '…' : '') : '—'}
      </td>
      <td style="text-align:center;">
        <span style="display:inline-flex;gap:4px;">
          <button id="chk-${p.id}" class="btn-outline" style="padding:3px 8px;font-size:0.78rem;" title="הרץ בדיקה" onclick="checkSingleProduct(${p.id})">▶</button>
          <button class="btn-outline" style="padding:3px 8px;font-size:0.78rem;" title="היסטוריית סטטוס" onclick="toggleProductHistory(${p.id})">📊</button>
        </span>
      </td>
    </tr>
    <tr id="prod-hist-${p.id}" style="display:none;"><td colspan="12" style="background:var(--bg);padding:10px 14px;"></td></tr>
  `).join("");
}

// Order minimum for conditional free shipping, or 0 when FREE is unconditional.
function freeThreshold(p) {
  const t = parseFloat(String(p.israel_free_threshold || '').replace(/[^\d.]/g, ''));
  const price = parseFloat(String(p.last_price || '').replace(/[^\d.]/g, ''));
  return p.last_status === 'FREE' && isFinite(t) && (!isFinite(price) || t > price) ? t : 0;
}

async function toggleProductHistory(productId) {
  const expandRow = document.getElementById(`prod-hist-${productId}`);
  if (!expandRow) return;
  if (expandRow.dataset.loaded === '1') {
    expandRow.style.display = expandRow.style.display === 'none' ? '' : 'none';
    return;
  }
  expandRow.style.display = '';
  const cell = expandRow.querySelector('td');
  cell.innerHTML = '<span style="color:var(--text-muted);font-size:0.85rem;">טוען...</span>';

  const res = await apiFetch(`/admin/products/${productId}/history`);
  if (!res || !res.ok) {
    cell.innerHTML = '<span style="color:var(--error);font-size:0.85rem;">שגיאה בטעינת היסטוריה</span>';
    return;
  }
  const data = await res.json();
  expandRow.dataset.loaded = '1';
  const s = data.summary;
  if (!s) {
    cell.innerHTML = '<span style="color:var(--text-muted);font-size:0.85rem;">אין היסטוריה (המוצר טרם נבדק בהצלחה)</span>';
    return;
  }

  const fmtDur = ms => { const d = Math.floor(ms / 86400000); return d >= 1 ? (d === 1 ? 'יום אחד' : `${d} ימים`) : `${Math.max(1, Math.round(ms / 3600000))} שעות`; };
  // Conditional FREE reads as "free" with no minimum — name the minimum next to the share.
  const thr = freeThreshold(_allAdminProducts.find(p => p.id === productId) || {});
  const pct = Object.entries(s.pct).map(([st, v]) => st === 'FREE' && thr
    ? `חינם בהזמנה מעל ₪${thr.toFixed(2)} — ${v}% מהזמן`
    : `${statusLabel(st)} ${v}%`).join(' · ');
  const periods = [...s.periods].reverse().map(per => `
    <tr style="border-bottom:1px solid var(--border);">
      <td style="padding:4px 8px;"><span class="status-badge badge-${per.status}">${statusLabel(per.status)}</span></td>
      <td class="ltr" style="padding:4px 8px;">${formatDate(per.start)}</td>
      <td class="ltr" style="padding:4px 8px;">${per.end ? formatDate(per.end) : 'עד עכשיו'}</td>
      <td style="padding:4px 8px;">${fmtDur(new Date(per.end || Date.now()) - new Date(per.start))}</td>
      <td class="ltr" style="padding:4px 8px;">${formatPrice(per.price) || '—'}</td>
    </tr>`).join('');
  const raw = data.rows.map(r => `
    <tr style="border-bottom:1px solid var(--border);">
      <td class="ltr" style="padding:3px 8px;">${formatDate(r.recorded_at)}</td>
      <td style="padding:3px 8px;">${statusLabel(r.status)}</td>
      <td class="ltr" style="padding:3px 8px;">${formatPrice(r.price) || '—'}</td>
      <td class="ltr" style="padding:3px 8px;">${r.israel_extra_cost ? `${r.israel_extra_cost} (${r.israel_cost_kind || '?'})` : '—'}</td>
    </tr>`).join('');

  cell.innerHTML = `
    <div style="font-size:0.82rem;margin-bottom:8px;">
      📊 <strong>מאז ${formatDate(s.since)}:</strong> ${pct}${s.free_entries > 0 ? ` · עבר לחינם ${s.free_entries} פעמים` : ''}
    </div>
    <div style="overflow-x:auto;">
      <table style="width:100%;border-collapse:collapse;font-size:0.82rem;min-width:420px;">
        <thead><tr style="color:var(--text-muted);border-bottom:2px solid var(--border);">
          <th style="text-align:right;padding:4px 8px;">סטטוס</th><th style="text-align:right;padding:4px 8px;">מ-</th>
          <th style="text-align:right;padding:4px 8px;">עד</th><th style="text-align:right;padding:4px 8px;">משך</th>
          <th style="text-align:right;padding:4px 8px;">מחיר בתחילה</th>
        </tr></thead>
        <tbody>${periods}</tbody>
      </table>
    </div>
    <details style="margin-top:8px;font-size:0.8rem;">
      <summary style="cursor:pointer;color:var(--text-muted);">שורות גולמיות (${data.rows.length})</summary>
      <div style="overflow-x:auto;">
        <table style="width:100%;border-collapse:collapse;min-width:420px;">
          <thead><tr style="color:var(--text-muted);">
            <th style="text-align:right;padding:3px 8px;">נרשם</th><th style="text-align:right;padding:3px 8px;">סטטוס</th>
            <th style="text-align:right;padding:3px 8px;">מחיר</th><th style="text-align:right;padding:3px 8px;">משלוח לישראל</th>
          </tr></thead>
          <tbody>${raw}</tbody>
        </table>
      </div>
    </details>`;
}

const SIGNUP_SOURCE_LABELS = {
  tiktok: 'טיקטוק', facebook: 'פייסבוק', instagram: 'אינסטגרם', telegram: 'טלגרם',
  google: 'חיפוש בגוגל', friend: 'חבר/ה', other: 'אחר', skipped: 'דילג',
};
// null = new user who hasn't answered yet; 'legacy' = signed up before the question existed.
function signupSourceLabel(src, legacyText = '—') {
  if (src === 'legacy') return legacyText;
  if (!src) return 'טרם ענה';
  return SIGNUP_SOURCE_LABELS[src] || src;
}

async function exportUsersCSV() {
  if (!_allUsers.length) return;

  const btn = document.querySelector('[onclick="exportUsersCSV()"]');
  const origText = btn ? btn.textContent : '';
  if (btn) { btn.textContent = '⏳ טוען...'; btn.disabled = true; }

  // Fetch products for all users in parallel
  const productResults = await Promise.all(
    _allUsers.map(u =>
      apiFetch(`/admin/users/${u.id}/products`)
        .then(r => r && r.ok ? r.json() : [])
        .catch(() => [])
    )
  );
  const asinMap = {};
  _allUsers.forEach((u, i) => {
    asinMap[u.id] = productResults[i].map(p => p.asin).join(', ');
  });

  if (btn) { btn.textContent = origText; btn.disabled = false; }

  const fmtDate = iso => iso ? new Date(iso).toLocaleDateString('he-IL') : '';
  const headers = ['#', 'אימייל', 'אימייל התראה', 'אימייל התראה שונה', 'מוצרים', 'ASINs', 'סטטוס', 'מעורבות', 'נרשם', 'מקור', 'כניסה אחרונה', 'קליק אחרון', 'מוצר אחרון נוסף', 'מגבלת מוצרים', 'Bounce'];
  const rows = _allUsers.map(u => [
    u.id,
    u.email,
    u.notify_email || '',
    notifyDiffers(u) ? 'כן' : 'לא',
    u.product_count,
    asinMap[u.id] || '',
    !u.is_active ? 'מושהה' : u.vacation_mode ? 'חופשה' : 'פעיל',
    (ENGAGEMENT_LABELS[u.engagement] || ENGAGEMENT_LABELS.unknown).text,
    fmtDate(u.created_at),
    signupSourceLabel(u.signup_source, ''),
    fmtDate(u.last_login_at),
    fmtDate(u.last_click_at),
    fmtDate(u.last_product_added_at),
    u.max_products !== null && u.max_products !== undefined ? u.max_products : 'גלובלית',
    u.notify_email_bounced ? (u.notify_email_bounce_type === 'complaint' ? 'ספאם' : 'Bounce') : '',
  ]);
  _downloadCSV('users.csv', headers, rows);
}

function exportAdminCSV() {
  if (!_allAdminProducts.length) return;
  const headers = ['ASIN', 'שם', 'מחיר', 'סטטוס', 'עוקבים', 'בדיקה אחרונה', 'שגיאות רצופות', 'קישור'];
  const rows = _allAdminProducts.map(p => [
    p.asin,
    p.name || '',
    formatPrice(p.last_price),
    p.last_status || '',
    p.watchers,
    p.last_checked ? new Date(p.last_checked).toLocaleString('he-IL') : '',
    p.consecutive_errors,
    p.url,
  ]);
  _downloadCSV('products_admin.csv', headers, rows);
}

function toggleSelectAllProducts(cb) {
  document.querySelectorAll(".product-checkbox").forEach(c => c.checked = cb.checked);
  updateBulkDeleteBtn();
}

function updateBulkDeleteBtn() {
  const checked = document.querySelectorAll(".product-checkbox:checked");
  const btn = document.getElementById("bulk-delete-btn");
  const countEl = document.getElementById("bulk-count");
  if (!btn) return;
  if (checked.length > 0) {
    btn.style.display = "";
    countEl.textContent = checked.length;
  } else {
    btn.style.display = "none";
  }
}

async function bulkDeleteProducts() {
  const checked = document.querySelectorAll(".product-checkbox:checked");
  if (!checked.length) return;
  if (!confirm(`למחוק ${checked.length} מוצרים לצמיתות?\nהם לא יחזרו גם מסריקות הסקאנר.`)) return;
  const ids = Array.from(checked).map(c => parseInt(c.value));
  const res = await apiFetch("/admin/products/bulk", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ product_ids: ids }),
  });
  if (res && res.ok) {
    const data = await res.json();
    await loadProducts(); await loadStats();
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    alert(err.detail || "שגיאה במחיקה");
  }
}

async function toggleActive(userId) {
  await apiFetch(`/admin/users/${userId}/toggle-active`, { method: "PATCH" });
  await loadUsers(); await loadStats();
}

async function toggleAdmin(userId) {
  await apiFetch(`/admin/users/${userId}/toggle-admin`, { method: "PATCH" });
  await loadUsers(); await loadStats();
}

async function clearBounce(userId) {
  const res = await apiFetch(`/admin/users/${userId}/clear-bounce`, { method: "POST" });
  if (res && res.ok) { showToast("Bounce נוקה — המשתמש יקבל מיילים שוב", "success"); await loadUsers(); }
  else showToast("שגיאה בניקוי bounce", "error");
}

async function deleteUser(userId) {
  if (!confirm("למחוק משתמש זה לצמיתות?")) return;
  const res = await apiFetch(`/admin/users/${userId}`, { method: "DELETE" });
  if (!res || !res.ok) {
    const err = res ? await res.json().catch(() => ({})) : {};
    alert(err.detail || "שגיאה במחיקה");
    return;
  }
  await loadUsers(); await loadStats();
}

async function cleanOrphans() {
  if (!confirm("למחוק את כל המוצרים ללא עוקבים?")) return;
  const res = await apiFetch("/admin/products-orphans", { method: "DELETE" });
  if (!res || !res.ok) {
    const err = res ? await res.text() : "שגיאת רשת";
    alert(`שגיאה בניקוי מוצרים: ${err}`);
    return;
  }
  const data = await res.json();
  alert(`נמחקו ${data.count} מוצרים`);
  await loadProducts(); await loadStats();
}

async function checkSingleProduct(productId) {
  const btn = document.getElementById(`chk-${productId}`);
  if (btn) { btn.textContent = "⏳"; btn.disabled = true; }

  // Record current last_checked before triggering
  const currentProduct = (_allAdminProducts || []).find(p => p.id === productId);
  const prevChecked = currentProduct?.last_checked || null;

  const res = await apiFetch(`/admin/products/${productId}/check`, { method: "POST" });
  if (!res || !res.ok) {
    if (btn) { btn.textContent = "▶"; btn.disabled = false; }
    alert("שגיאה בהרצת הבדיקה");
    return;
  }

  // Poll until last_checked changes (max 90s)
  const deadline = Date.now() + 90000;
  const poll = async () => {
    await loadProducts();
    const updated = (_allAdminProducts || []).find(p => p.id === productId);
    if (updated && updated.last_checked !== prevChecked) {
      if (btn) { btn.textContent = "▶"; btn.disabled = false; }
      // Screenshot saves async after check — refresh again after 15s to pick it up
      setTimeout(loadProducts, 15000);
      return;
    }
    if (Date.now() < deadline) {
      setTimeout(poll, 3000);
    } else {
      if (btn) { btn.textContent = "▶"; btn.disabled = false; }
    }
  };
  setTimeout(poll, 4000);
}

async function clearCookies() {
  const msgEl = document.getElementById("inject-msg");
  const res = await apiFetch("/admin/clear-cookies", { method: "POST" });
  if (res && res.ok) {
    msgEl.textContent = "✅ Cookies נוקו";
    msgEl.style.color = "var(--success)";
    await loadCookieStatus();
  } else {
    msgEl.textContent = "❌ שגיאה בניקוי";
    msgEl.style.color = "var(--error)";
  }
  setTimeout(() => { msgEl.textContent = ""; }, 3000);
}

async function injectCookiesAndRun() {
  const raw = document.getElementById("cookies-input").value.trim();
  const msgEl = document.getElementById("inject-msg");
  if (!raw) { msgEl.textContent = "❌ הדבק cookies תחילה"; msgEl.style.color = "var(--error)"; return; }
  let cookies;
  try { cookies = JSON.parse(raw); } catch(e) { msgEl.textContent = "❌ JSON לא תקין"; msgEl.style.color = "var(--error)"; return; }
  msgEl.textContent = "שולח..."; msgEl.style.color = "var(--text-muted)";
  const res = await apiFetch("/admin/inject-cookies", {
    method: "POST",
    body: JSON.stringify({ cookies }),
  });
  if (res && res.ok) {
    const data = await res.json();
    msgEl.textContent = "✅ " + data.message;
    msgEl.style.color = "var(--success)";
    await loadCookieStatus();
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    msgEl.textContent = "❌ " + (err.detail || "שגיאה");
    msgEl.style.color = "var(--error)";
  }
}

async function triggerCheck() {
  const btn = document.getElementById("run-check-btn");
  const msg = document.getElementById("check-msg");
  btn.disabled = true; btn.textContent = "מריץ...";
  const res = await apiFetch("/admin/trigger-check", { method: "POST" });
  btn.disabled = false; btn.textContent = "▶ הרץ בדיקה עכשיו";
  if (res && res.ok) {
    msg.textContent = "✅ בדיקה הופעלה!";
    setTimeout(() => { msg.textContent = ""; }, 4000);
  }
}

async function triggerSummary() {
  const btn = document.getElementById("run-summary-btn");
  const msg = document.getElementById("test-msg");
  const to = document.getElementById("test-target-email")?.value.trim();
  const asins = document.getElementById("test-summary-asins")?.value.trim();
  btn.disabled = true; btn.textContent = "שולח...";
  const params = new URLSearchParams();
  if (to) params.set("to", to);
  if (asins) params.set("asins", asins);
  const qs = params.toString();
  const url = `/admin/trigger-summary${qs ? "?" + qs : ""}`;
  const res = await apiFetch(url, { method: "POST" });
  btn.disabled = false; btn.textContent = "📧 שלח סיכום יומי";
  if (res) {
    const data = await res.json().catch(() => ({}));
    msg.textContent = data.message || (res.ok ? "✅ נשלח!" : "❌ שגיאה");
    setTimeout(() => { msg.textContent = ""; }, 5000);
  }
}

async function triggerAutomation() {
  const btn = document.getElementById("run-automation-btn");
  const msg = document.getElementById("test-msg");
  btn.disabled = true; btn.textContent = "מריץ...";
  const res = await apiFetch("/admin/trigger-automation", { method: "POST" });
  btn.disabled = false; btn.textContent = "⚡ הרץ אוטומציה עכשיו";
  if (res && res.ok) {
    msg.textContent = "✅ אוטומציה הופעלה!";
    setTimeout(() => { msg.textContent = ""; }, 4000);
  }
}

async function deleteClick(id) {
  const res = await apiFetch(`/admin/clicks/${id}`, { method: "DELETE" });
  if (res && res.ok) {
    document.getElementById(`click-row-${id}`)?.remove();
  }
}

async function sendTestClickEmail() {
  const btn = document.getElementById("run-test-click-btn");
  const msg = document.getElementById("test-msg");
  const to = document.getElementById("test-target-email")?.value.trim();
  btn.disabled = true; btn.textContent = "שולח...";
  const url = to ? `/admin/send-test-click-email?to=${encodeURIComponent(to)}` : "/admin/send-test-click-email";
  const res = await apiFetch(url, { method: "POST" });
  btn.disabled = false; btn.textContent = "🧪 שלח מייל בדיקת לחיצה";
  if (res && res.ok) {
    const data = await res.json().catch(() => ({}));
    msg.textContent = `✅ מייל בדיקה נשלח ל-${data.to || ""}!`;
    setTimeout(() => { msg.textContent = ""; }, 6000);
  } else {
    msg.textContent = "❌ שגיאה בשליחה";
    setTimeout(() => { msg.textContent = ""; }, 4000);
  }
}

async function sendTestNewsletter() {
  const btn = document.getElementById("run-newsletter-btn");
  const msg = document.getElementById("test-msg");
  const to = document.getElementById("test-target-email")?.value.trim();
  btn.disabled = true; btn.textContent = "שולח...";
  const url = to ? `/admin/send-test-newsletter?to=${encodeURIComponent(to)}` : "/admin/send-test-newsletter";
  const res = await apiFetch(url, { method: "POST" });
  btn.disabled = false; btn.textContent = "📰 שלח עדכון מוצר (בדיקה)";
  if (res && res.ok) {
    const data = await res.json().catch(() => ({}));
    msg.textContent = `✅ ניוזלטר נשלח ל-${data.to || ""}`;
    setTimeout(() => { msg.textContent = ""; }, 6000);
  } else {
    msg.textContent = "❌ שגיאה בשליחה";
    setTimeout(() => { msg.textContent = ""; }, 4000);
  }
}

async function sendTestWeeklyPaid() {
  const btn = document.getElementById("run-weekly-paid-btn");
  const msg = document.getElementById("test-msg");
  const to = document.getElementById("test-target-email")?.value.trim();
  const asins = document.getElementById("test-summary-asins")?.value.trim();
  btn.disabled = true; btn.textContent = "שולח...";
  const qs = new URLSearchParams();
  if (to) qs.set("to", to);
  if (asins) qs.set("asins", asins);
  const url = "/admin/send-test-weekly-paid" + (qs.toString() ? `?${qs}` : "");
  const res = await apiFetch(url, { method: "POST" });
  btn.disabled = false; btn.textContent = "📦 שלח סיכום שבועי (PAID)";
  if (res && res.ok) {
    const data = await res.json().catch(() => ({}));
    // The endpoint answers 200 with ok:false when the user has no PAID products.
    msg.textContent = data.message || "✅ נשלח";
    setTimeout(() => { msg.textContent = ""; }, 8000);
  } else {
    msg.textContent = "❌ שגיאה בשליחה";
    setTimeout(() => { msg.textContent = ""; }, 4000);
  }
}

async function seedNewsletterTemplate() {
  const res = await apiFetch("/admin/seed-newsletter-template", { method: "POST" });
  if (!res || !res.ok) { alert("שגיאה ביצירת התבנית"); return; }
  const data = await res.json().catch(() => ({}));
  await loadTemplates();
  if (data.id) editTemplate(data.id);
}

// ── Email Templates ──────────────────────────────────────────────────────────

let _editingTemplateId = null;

async function loadTemplates() {
  const res = await apiFetch("/admin/email-templates");
  const tbody = document.getElementById("tpl-list-body");
  if (!res || !res.ok) { tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--error);padding:20px;">שגיאה בטעינה</td></tr>'; return; }
  const templates = await res.json();
  if (!templates.length) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:24px;">אין תבניות עדיין — לחץ "+ תבנית חדשה"</td></tr>';
    return;
  }
  tbody.innerHTML = templates.map(t => `
    <tr id="tpl-row-${t.id}" class="${_editingTemplateId === t.id ? 'selected' : ''}">
      <td style="font-weight:600;">${t.name}</td>
      <td style="color:var(--text-muted);font-size:0.85rem;">${t.subject}</td>
      <td class="ltr" style="font-size:0.82rem;color:var(--text-muted);white-space:nowrap;">${t.created_at ? new Date(t.created_at).toLocaleDateString("he-IL") : "—"}</td>
      <td>
        <div class="action-btns">
          <button class="btn-sm" onclick="editTemplate(${t.id})">✏️ ערוך</button>
          <button class="btn-sm active-toggle" onclick="editTemplate(${t.id}, true)">📤 שלח</button>
          <button class="btn-sm danger" onclick="deleteTemplate(${t.id})">מחק</button>
        </div>
      </td>
    </tr>`).join("");
}

function newTemplate() {
  _editingTemplateId = null;
  document.getElementById("tpl-editing-id").value = "";
  document.getElementById("tpl-editor-title").textContent = "✏️ תבנית חדשה";
  document.getElementById("tpl-name").value = "";
  document.getElementById("tpl-subject").value = "";
  document.getElementById("tpl-body").value = "";
  document.getElementById("tpl-save-msg").textContent = "";
  document.getElementById("tpl-send-panel").style.display = "none";
  document.getElementById("tpl-open-send-btn").style.display = "none";
  document.getElementById("tpl-editor-wrap").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function editTemplate(id, openSend = false) {
  const res = await apiFetch("/admin/email-templates");
  if (!res || !res.ok) return;
  const templates = await res.json();
  const t = templates.find(x => x.id === id);
  if (!t) return;
  _editingTemplateId = id;
  document.getElementById("tpl-editing-id").value = id;
  document.getElementById("tpl-editor-title").textContent = `✏️ עריכה: ${t.name}`;
  document.getElementById("tpl-name").value = t.name;
  document.getElementById("tpl-subject").value = t.subject;
  document.getElementById("tpl-body").value = t.body;
  document.getElementById("tpl-save-msg").textContent = "";
  document.getElementById("tpl-open-send-btn").style.display = "";
  document.querySelectorAll("#tpl-list-body tr").forEach(el => el.classList.remove("selected"));
  document.getElementById(`tpl-row-${id}`)?.classList.add("selected");
  if (openSend) {
    document.getElementById("tpl-send-panel").style.display = "";
    document.getElementById("tpl-audience").value = "all";
    document.getElementById("tpl-single-user-id").style.display = "none";
    document.getElementById("tpl-send-msg").textContent = "";
  } else {
    document.getElementById("tpl-send-panel").style.display = "none";
  }
  document.getElementById("tpl-editor-wrap").scrollIntoView({ behavior: "smooth", block: "start" });
}

async function saveTemplate() {
  const id = document.getElementById("tpl-editing-id").value;
  const name = document.getElementById("tpl-name").value.trim();
  const subject = document.getElementById("tpl-subject").value.trim();
  const body = document.getElementById("tpl-body").value;
  const msgEl = document.getElementById("tpl-save-msg");
  if (!name || !subject || !body) { msgEl.textContent = "❌ יש למלא שם, נושא ותוכן"; msgEl.style.color = "var(--error)"; return; }

  const method = id ? "PUT" : "POST";
  const url = id ? `/admin/email-templates/${id}` : "/admin/email-templates";
  const res = await apiFetch(url, { method, body: JSON.stringify({ name, subject, body }) });
  if (res && res.ok) {
    const data = await res.json();
    if (!id) {
      _editingTemplateId = data.id;
      document.getElementById("tpl-editing-id").value = data.id;
      document.getElementById("tpl-editor-title").textContent = `✏️ עריכה: ${name}`;
    }
    document.getElementById("tpl-open-send-btn").style.display = "";
    msgEl.textContent = "✅ נשמר בהצלחה";
    msgEl.style.color = "var(--success)";
    await loadTemplates();
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    msgEl.textContent = "❌ " + (err.detail || "שגיאה");
    msgEl.style.color = "var(--error)";
  }
  setTimeout(() => { msgEl.textContent = ""; }, 3000);
}

async function deleteTemplate(id) {
  if (!confirm("למחוק תבנית זו לצמיתות?")) return;
  const res = await apiFetch(`/admin/email-templates/${id}`, { method: "DELETE" });
  if (res && res.ok) {
    if (_editingTemplateId === id) newTemplate();
    await loadTemplates();
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    alert(err.detail || "שגיאה במחיקה");
  }
}

function previewTemplate() {
  const html = document.getElementById("tpl-body").value;
  const frame = document.getElementById("tpl-preview-frame");
  if (!html || !frame) return;
  const doc = frame.contentDocument || frame.contentWindow.document;
  doc.open(); doc.write(html); doc.close();
}

function openSendPanel(id) {
  if (id) {
    editTemplate(id, true);
  } else {
    document.getElementById("tpl-send-panel").style.display = "";
    document.getElementById("tpl-audience").value = "all";
    document.getElementById("tpl-single-user-id").style.display = "none";
    document.getElementById("tpl-send-msg").textContent = "";
  }
}

function toggleSingleUser() {
  const v = document.getElementById("tpl-audience").value;
  document.getElementById("tpl-single-user-id").style.display = v === "single" ? "" : "none";
  document.getElementById("tpl-custom-emails-wrap").style.display = v === "custom" ? "" : "none";
  document.getElementById("tpl-self-email-wrap").style.display = v === "self" ? "" : "none";
}

function _parseCustomEmails() {
  const raw = document.getElementById("tpl-custom-emails").value;
  const emails = raw.split(/[\n,]+/).map(e => e.trim().toLowerCase()).filter(e => e.includes("@"));
  const countEl = document.getElementById("tpl-custom-count");
  if (countEl) countEl.textContent = emails.length ? `${emails.length} כתובות` : "";
  return emails;
}

async function sendTemplate() {
  const id = document.getElementById("tpl-editing-id").value;
  if (!id) { alert("יש לשמור את התבנית תחילה"); return; }
  const audience = document.getElementById("tpl-audience").value;
  const user_id = audience === "single" ? parseInt(document.getElementById("tpl-single-user-id").value) : null;
  if (audience === "single" && !user_id) { alert("יש להזין User ID"); return; }

  let custom_emails = null;
  if (audience === "custom") {
    custom_emails = _parseCustomEmails();
    if (!custom_emails.length) { alert("יש להזין לפחות כתובת מייל אחת"); return; }
  }

  const minVal = document.getElementById("tpl-products-min").value;
  const maxVal = document.getElementById("tpl-products-max").value;
  const products_min = minVal !== "" ? parseInt(minVal) : null;
  const products_max = maxVal !== "" ? parseInt(maxVal) : null;

  const filterDesc = [];
  if (products_min !== null) filterDesc.push(`מינ' ${products_min} מוצרים`);
  if (products_max !== null) filterDesc.push(`מקס' ${products_max} מוצרים`);
  const label = { all: "כל המשתמשים", active: "הפעילים", vacation: "במצב חופשה", inactive: "המושהים", single: `משתמש #${user_id}`, custom: `${custom_emails?.length} כתובות מותאמות` }[audience] || audience;
  const filterStr = filterDesc.length ? ` (${filterDesc.join(", ")})` : "";
  if (!confirm(`לשלוח מייל זה ל${label}${filterStr}?`)) return;

  const btn = document.getElementById("tpl-send-btn");
  const msgEl = document.getElementById("tpl-send-msg");
  const progressEl = document.getElementById("tpl-send-progress");
  btn.disabled = true; btn.textContent = "מתחיל...";
  msgEl.textContent = "";

  const to_email = audience === "self" ? (document.getElementById("tpl-self-email")?.value.trim() || null) : null;
  const res = await apiFetch(`/admin/email-templates/${id}/send`, {
    method: "POST",
    body: JSON.stringify({ audience, user_id, products_min, products_max, custom_emails, to_email }),
  });

  if (!res || !res.ok) {
    btn.disabled = false; btn.textContent = "📤 שלח עכשיו";
    const err = res ? await res.json().catch(() => ({})) : {};
    msgEl.textContent = "❌ " + (err.detail || "שגיאה בשליחה");
    msgEl.style.color = "var(--error)";
    return;
  }

  const data = await res.json();
  if (!data.job_id) {
    btn.disabled = false; btn.textContent = "📤 שלח עכשיו";
    msgEl.textContent = "ℹ️ " + (data.message || "אין משתמשים");
    msgEl.style.color = "var(--text-muted)";
    return;
  }

  // Show progress panel
  progressEl.style.display = "";
  document.getElementById("prog-total").textContent = data.total;
  document.getElementById("prog-sent").textContent = "0";
  document.getElementById("prog-failed").textContent = "0";
  document.getElementById("prog-remaining").textContent = data.total;
  document.getElementById("prog-bar").style.width = "0%";
  document.getElementById("prog-eta").textContent = `~${Math.round(data.total * 0.55)} שניות`;

  // Poll progress
  const pollInterval = setInterval(async () => {
    const pRes = await apiFetch(`/admin/send-progress/${data.job_id}`);
    if (!pRes || !pRes.ok) return;
    const p = await pRes.json();

    const done = p.sent + p.failed;
    const pct = data.total > 0 ? Math.round((done / data.total) * 100) : 0;
    const etaSec = Math.round(p.remaining * 0.55);

    document.getElementById("prog-bar").style.width = pct + "%";
    document.getElementById("prog-sent").textContent = p.sent;
    document.getElementById("prog-failed").textContent = p.failed;
    document.getElementById("prog-remaining").textContent = p.remaining;
    document.getElementById("prog-eta").textContent = p.done ? "✅ הושלם" : `~${etaSec} שניות`;

    if (p.done) {
      clearInterval(pollInterval);
      btn.disabled = false; btn.textContent = "📤 שלח עכשיו";
      msgEl.textContent = "✅ " + p.message;
      msgEl.style.color = "var(--success)";
      document.getElementById("prog-bar").style.background = p.failed > 0 ? "var(--warning,#f59e0b)" : "var(--success)";
      await Promise.all([loadTemplates(), loadSendLogs()]);
      setTimeout(() => { progressEl.style.display = "none"; msgEl.textContent = ""; }, 6000);
    }
  }, 500);
}

async function loadSendLogs() {
  const tbody = document.getElementById("send-log-body");
  if (!tbody) return;
  const days = document.getElementById("send-log-days")?.value || 30;
  const email = (document.getElementById("send-log-email")?.value || "").trim();
  const emailParam = email ? `&email=${encodeURIComponent(email)}` : "";
  const res = await apiFetch(`/admin/email-send-logs?days=${days}${emailParam}`);
  if (!res || !res.ok) { tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--error);padding:16px;">שגיאה בטעינה</td></tr>'; return; }
  const logs = await res.json();
  if (!logs.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:20px;">לא נשלחו מיילים עדיין</td></tr>';
    return;
  }
  const audienceLabel = { all: "כל המשתמשים", active: "פעילים", vacation: "חופשה", inactive: "מושהים", single: "בודד", self: "בדיקה" };
  tbody.innerHTML = logs.map(l => {
    return `
    <tr style="cursor:pointer;" onclick="toggleSendLogDetail(${l.id}, ${l.template_id}, '${new Date(l.sent_at).toISOString()}', this)">
      <td class="ltr" style="white-space:nowrap;font-size:0.82rem;">
        <span style="font-size:0.75rem;color:var(--text-muted);margin-left:4px;">▶</span>
        ${new Date(l.sent_at).toLocaleString("he-IL", { day:"2-digit", month:"2-digit", year:"2-digit", hour:"2-digit", minute:"2-digit" })}
      </td>
      <td style="font-weight:600;">${l.template_name}</td>
      <td style="font-size:0.82rem;color:var(--text-muted);">${audienceLabel[l.audience] || l.audience}</td>
      <td style="text-align:center;">
        <span style="font-weight:600;">${l.sent_count + l.failed_count}</span>
        <span style="font-size:0.78rem;color:var(--text-muted);"> ניסיונות</span><br>
        <span style="font-size:0.78rem;color:var(--success);">✅ ${l.sent_count}</span>
        ${l.failed_count > 0 ? `<span style="font-size:0.78rem;color:var(--error);margin-right:6px;">❌ ${l.failed_count}</span>` : ""}
      </td>
      <td style="text-align:center;font-weight:600;">${l.opens > 0 ? `👁 ${l.opens}` : "—"}</td>
      <td style="text-align:center;font-weight:600;">${l.clicks > 0 ? `🖱 ${l.clicks}` : "—"}</td>
      <td style="text-align:center;" onclick="event.stopPropagation()">
        <button onclick="deleteSendLog(${l.id})" style="background:none;border:none;cursor:pointer;color:var(--error);font-size:1rem;padding:2px 6px;" title="מחק">🗑</button>
      </td>
    </tr>
    <tr id="send-log-detail-${l.id}" style="display:none;">
      <td colspan="7" style="padding:0;background:var(--bg);">
        <div id="send-log-detail-inner-${l.id}" style="padding:12px 20px;font-size:0.82rem;"></div>
      </td>
    </tr>`;
  }).join("");
}

async function deleteSendLog(logId) {
  if (!confirm("למחוק רשומה זו?")) return;
  const res = await apiFetch(`/admin/email-send-logs/${logId}`, { method: "DELETE" });
  if (res && res.ok) {
    document.getElementById(`send-log-detail-${logId}`)?.remove();
    document.querySelector(`tr[onclick*="toggleSendLogDetail(${logId},"]`)?.remove();
  }
}

async function toggleSendLogDetail(logId, templateId, sentAt, clickedRow) {
  const detailRow = document.getElementById(`send-log-detail-${logId}`);
  const inner = document.getElementById(`send-log-detail-inner-${logId}`);
  const arrow = clickedRow.querySelector("span");

  if (detailRow.style.display !== "none") {
    detailRow.style.display = "none";
    if (arrow) arrow.textContent = "▶";
    return;
  }
  detailRow.style.display = "";
  if (arrow) arrow.textContent = "▼";
  inner.textContent = "טוען...";

  const res = await apiFetch(`/admin/email-send-logs/${logId}/recipients`);
  if (!res || !res.ok) { inner.textContent = "שגיאה בטעינה"; return; }
  const recipients = await res.json();

  if (!recipients.length) {
    inner.innerHTML = '<span style="color:var(--text-muted);">אין נתוני נמענים לשליחה זו (נשלחה לפני שמירת נמענים)</span>';
    return;
  }

  const failed = recipients.filter(r => !r.success);

  const rowBg = r => {
    if (!r.success) return "#fef2f2";
    if (r.clicked) return "#f0fdf4";
    if (r.opened && !r.opened_suspicious) return "#eff6ff";
    if (r.opened && r.opened_suspicious) return "#fefce8";
    return "";
  };

  const openedCell = r => {
    if (!r.opened) return "—";
    if (r.opened_suspicious) return `<span title="חשוד — Apple Mail Privacy Protection או סריקה אוטומטית" style="cursor:help;color:#b45309;">👁?</span>`;
    return `<span style="color:#1d4ed8;">👁</span>`;
  };

  inner.innerHTML = `
    <div style="display:flex;justify-content:center;">
    <table style="border-collapse:collapse;font-size:0.82rem;margin-bottom:8px;min-width:360px;max-width:560px;width:auto;">
      <thead>
        <tr style="border-bottom:2px solid var(--border);color:var(--text-muted);font-size:0.75rem;">
          <th style="text-align:right;padding:4px 10px;font-weight:600;">מייל</th>
          <th style="text-align:center;padding:4px 10px;font-weight:600;width:56px;">נשלח</th>
          <th style="text-align:center;padding:4px 10px;font-weight:600;width:56px;" title="👁 = פתח בוודאות | 👁? = Apple MPP / חשוד">פתח</th>
          <th style="text-align:center;padding:4px 10px;font-weight:600;width:56px;">לחץ</th>
        </tr>
      </thead>
      <tbody>
        ${recipients.map(r => `
          <tr style="border-bottom:1px solid var(--border);background:${rowBg(r)};">
            <td style="padding:4px 10px;direction:ltr;text-align:left;">${r.email}</td>
            <td style="text-align:center;padding:4px 10px;">${r.success ? "✅" : "❌"}</td>
            <td style="text-align:center;padding:4px 10px;">${openedCell(r)}</td>
            <td style="text-align:center;padding:4px 10px;">${r.clicked ? "✅" : "—"}</td>
          </tr>`).join("")}
      </tbody>
    </table>
    </div>
    ${failed.length ? `
      <button class="btn-run-check" id="resend-btn-${logId}" onclick="resendFailed(${logId})"
        style="font-size:0.82rem;padding:7px 16px;">
        🔄 שלח מחדש לנכשלים (${failed.length})
      </button>
      <span id="resend-msg-${logId}" style="font-size:0.82rem;display:block;margin-top:6px;"></span>
    ` : ""}`;
}

async function resendFailed(logId) {
  const btn = document.getElementById(`resend-btn-${logId}`);
  const msg = document.getElementById(`resend-msg-${logId}`);
  btn.disabled = true; btn.textContent = "שולח...";
  const res = await apiFetch(`/admin/email-send-logs/${logId}/resend-failed`, { method: "POST" });
  btn.disabled = false; btn.textContent = `🔄 שלח מחדש`;
  if (res && res.ok) {
    const data = await res.json();
    msg.textContent = "✅ " + data.message;
    msg.style.color = "var(--success)";
    await loadSendLogs();
  } else {
    const err = res ? await res.json().catch(() => ({})) : {};
    msg.textContent = "❌ " + (err.detail || "שגיאה");
    msg.style.color = "var(--error)";
  }
}

async function loadTemplateOpens(templateId) {
  const cell = document.getElementById(`tpl-opens-cell-${templateId}`);
  if (!cell) return;
  cell.textContent = "טוען...";
  const res = await apiFetch(`/admin/email-templates/${templateId}/opens`);
  if (!res || !res.ok) { cell.textContent = "שגיאה"; return; }
  const data = await res.json();
  if (!data.total_opens) {
    cell.innerHTML = '<span style="color:var(--text-muted);">0 פתיחות</span>';
    return;
  }
  const list = data.opens.slice(0, 5).map(o =>
    `<div style="font-size:0.75rem;color:var(--text-muted);">${o.email} · ${new Date(o.opened_at).toLocaleString("he-IL")}</div>`
  ).join("");
  const more = data.total_opens > 5 ? `<div style="font-size:0.72rem;color:var(--text-muted);">+${data.total_opens - 5} נוספים</div>` : "";
  cell.innerHTML = `
    <div style="font-weight:600;font-size:0.85rem;">👁 ${data.total_opens} פתיחות · ${data.unique_openers} ייחודיות</div>
    ${list}${more}`;
}

async function changePassword() {
  const current = document.getElementById("pw-current").value;
  const newPw = document.getElementById("pw-new").value;
  const msgEl = document.getElementById("pw-msg");
  msgEl.textContent = ""; msgEl.className = "profile-msg";

  if (!current || !newPw) { msgEl.textContent = "יש למלא את כל השדות"; msgEl.className = "profile-msg err"; return; }

  const res = await apiFetch("/admin/profile/password", {
    method: "PATCH",
    body: JSON.stringify({ current_password: current, new_password: newPw }),
  });
  if (!res) return;
  const data = await res.json();
  if (res.ok) {
    msgEl.textContent = "✅ " + data.message;
    msgEl.className = "profile-msg ok";
    document.getElementById("pw-current").value = "";
    document.getElementById("pw-new").value = "";
  } else {
    msgEl.textContent = "❌ " + (data.detail || "שגיאה");
    msgEl.className = "profile-msg err";
  }
}

async function requestEmailChange() {
  const newEmail = document.getElementById("email-new").value.trim();
  const pw = document.getElementById("email-pw").value;
  const msgEl = document.getElementById("email-msg");
  msgEl.textContent = ""; msgEl.className = "profile-msg";

  if (!newEmail || !pw) { msgEl.textContent = "יש למלא את כל השדות"; msgEl.className = "profile-msg err"; return; }

  const res = await apiFetch("/admin/profile/request-email-change", {
    method: "POST",
    body: JSON.stringify({ new_email: newEmail, current_password: pw }),
  });
  if (!res) return;
  const data = await res.json();
  if (res.ok) {
    msgEl.textContent = "✅ " + data.message;
    msgEl.className = "profile-msg ok";
  } else {
    msgEl.textContent = "❌ " + (data.detail || "שגיאה");
    msgEl.className = "profile-msg err";
  }
}

// ─── Export ───────────────────────────────────────────────────────────────────

async function exportExcel() {
  const token = getToken();
  if (!token) return;
  const btn = document.getElementById("btn-export-excel");
  const msg = document.getElementById("export-msg");
  btn.disabled = true;
  btn.textContent = "מכין דוח...";
  msg.textContent = "";
  try {
    const res = await apiFetch(`/admin/export/excel?token=${encodeURIComponent(token)}`);
    if (!res || !res.ok) {
      msg.textContent = "שגיאה בייצוא הדוח";
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const today = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `amzfree-report-${today}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    msg.textContent = "✅ הדוח הורד בהצלחה";
    setTimeout(() => { msg.textContent = ""; }, 4000);
  } finally {
    btn.disabled = false;
    btn.textContent = "⬇ ייצא Excel";
  }
}

function triggerPrint() {
  if (!_analyticsLoaded) {
    const msg = document.getElementById("export-msg");
    if (msg) { msg.textContent = "⚠ יש לטעון את הלשונית לפני ייצוא PDF"; }
    return;
  }
  window.print();
}

// ─── Analytics Tab ────────────────────────────────────────────────────────────

function _statCard(value, label, color) {
  return `<div class="stat-card"><div class="stat-value" style="color:${color || "var(--brand-dark)"};">${value}</div><div class="stat-label">${label}</div></div>`;
}

async function loadAnalyticsTab() {
  const [analyticsRes, regRes] = await Promise.all([
    apiFetch("/admin/analytics"),
    apiFetch("/admin/registrations-chart"),
  ]);

  if (analyticsRes && analyticsRes.ok) {
    const d = await analyticsRes.json();
    _renderEngagement(d.engagement);
    _renderEmailStats(d.email);
    _renderFunnel(d.funnel);
  }

  if (regRes && regRes.ok) {
    const regData = await regRes.json();
    _renderRegistrationsChartAnalytics(regData);
  }
}

function _renderRegistrationsChartAnalytics(data) {
  const canvas = document.getElementById("registrations-chart-analytics");
  if (!canvas) return;
  Chart.getChart(canvas)?.destroy();
  if (!data.length) {
    canvas.style.display = "none";
    const msg = document.createElement("p");
    msg.textContent = "אין נתונים עדיין";
    msg.style.cssText = "text-align:center;color:var(--text-muted);padding:24px 0;margin:0;";
    canvas.parentNode.appendChild(msg);
    return;
  }
  new Chart(canvas, {
    type: "line",
    data: {
      labels: data.map(d => d.date),
      datasets: [{
        label: "משתמשים חדשים",
        data: data.map(d => d.count),
        borderColor: "#e47911",
        backgroundColor: "rgba(228,121,17,0.1)",
        tension: 0.3, fill: true, pointRadius: 4, pointBackgroundColor: "#e47911",
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } }, x: { ticks: { maxTicksLimit: 10 } } }
    }
  });
}

function _renderEngagement(e) {
  const container = document.getElementById("analytics-engagement-cards");
  if (!container) return;
  const activeColor = e.active_7d > 0 ? "var(--success, #27ae60)" : "var(--text-muted)";
  const churnColor = e.churn_risk_14d > 0 ? "var(--error, #e74c3c)" : "var(--text-muted)";
  const vacColor = e.vacation_count > 0 ? "#f39c12" : "var(--text-muted)";
  container.innerHTML = [
    _statCard(e.active_7d, "פעילים (7 ימים)", activeColor),
    _statCard(e.active_30d, "פעילים (30 ימים)", activeColor),
    _statCard(e.vacation_count + (e.vacation_pct ? ` (${e.vacation_pct}%)` : ""), "מצב חופשה", vacColor),
    _statCard(e.churn_risk_14d, "בסכנת נטישה (14 יום)", churnColor),
    _statCard(e.churn_risk_30d, "בסכנת נטישה (30 יום)", churnColor),
  ].join("");

  const canvas = document.getElementById("analytics-product-dist-chart");
  if (!canvas) return;
  Chart.getChart(canvas)?.destroy();
  const { one, two_to_five, six_plus } = e.product_dist;
  new Chart(canvas, {
    type: "doughnut",
    data: {
      labels: ["מוצר 1", "2–5 מוצרים", "6+ מוצרים"],
      datasets: [{
        data: [one, two_to_five, six_plus],
        backgroundColor: ["#e47911", "#3498db", "#27ae60"],
        borderWidth: 0,
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { position: "bottom", labels: { font: { size: 12 }, padding: 14 } } }
    }
  });
}

function _renderEmailStats(e) {
  const container = document.getElementById("analytics-email-cards");
  if (!container) return;
  const openColor = e.open_rate >= 30 ? "var(--success, #27ae60)" : e.open_rate >= 15 ? "#f39c12" : "var(--error, #e74c3c)";
  const bounceColor = e.bounce_rate > 2 ? "var(--error, #e74c3c)" : "var(--text-muted)";
  container.innerHTML = [
    _statCard(e.open_rate + "%", "Open Rate", openColor),
    _statCard(e.ctr + "%", "CTR (לחיצה/פתיחה)", "var(--brand-dark)"),
    _statCard(e.bounce_count + (e.bounce_rate ? ` (${e.bounce_rate}%)` : ""), "Bounces", bounceColor),
    _statCard(e.total_sent, "סה\"כ נשלח", "var(--text-muted)"),
  ].join("");

  const tbody = document.getElementById("analytics-email-tbody");
  if (!tbody) return;
  if (!e.by_template.length) {
    tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--text-muted);padding:20px;">אין נתוני תבניות</td></tr>`;
    return;
  }
  tbody.innerHTML = e.by_template.map(t => {
    const color = t.open_rate >= 30 ? "#27ae60" : t.open_rate >= 15 ? "#f39c12" : "#e74c3c";
    const bar = `<div style="background:#eee;border-radius:4px;height:6px;margin-top:4px;"><div style="background:${color};width:${Math.min(t.open_rate,100)}%;height:6px;border-radius:4px;"></div></div>`;
    return `<tr>
      <td style="font-weight:600;">${t.name}</td>
      <td>${t.sent.toLocaleString()}</td>
      <td>${t.opens.toLocaleString()}</td>
      <td><span style="color:${color};font-weight:700;">${t.open_rate}%</span>${bar}</td>
    </tr>`;
  }).join("");
}

function _renderFunnel(f) {
  const container = document.getElementById("analytics-funnel-cards");
  if (!container) return;
  const verifyColor = f.verify_rate >= 70 ? "var(--success, #27ae60)" : f.verify_rate >= 40 ? "#f39c12" : "var(--error, #e74c3c)";
  const googlePct = f.verified > 0 ? Math.round(f.google_users / f.verified * 100) : 0;
  container.innerHTML = [
    _statCard(f.total_registered, "סה\"כ נרשמו", "var(--text-muted)"),
    _statCard(f.verify_rate + "%", "אחוז אימות", verifyColor),
    _statCard(f.google_users + ` (${googlePct}%)`, "הרשמה דרך Google", "#4285F4"),
    _statCard(f.email_users, "הרשמה דרך אימייל", "var(--brand-dark)"),
  ].join("");

  const verifyCanvas = document.getElementById("analytics-funnel-verify-chart");
  if (verifyCanvas) {
    Chart.getChart(verifyCanvas)?.destroy();
    new Chart(verifyCanvas, {
      type: "bar",
      data: {
        labels: ["נרשמו", "אימתו"],
        datasets: [{
          data: [f.total_registered, f.verified],
          backgroundColor: ["#3498db", "#27ae60"],
          borderRadius: 6, borderSkipped: false,
        }]
      },
      options: {
        responsive: true,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, ticks: { stepSize: 1 } } }
      }
    });
  }

  const methodCanvas = document.getElementById("analytics-funnel-method-chart");
  if (methodCanvas) {
    Chart.getChart(methodCanvas)?.destroy();
    new Chart(methodCanvas, {
      type: "doughnut",
      data: {
        labels: ["Google OAuth", "אימייל + סיסמה"],
        datasets: [{
          data: [f.google_users, f.email_users],
          backgroundColor: ["#4285F4", "#e47911"],
          borderWidth: 0,
        }]
      },
      options: {
        responsive: true,
        plugins: { legend: { position: "bottom", labels: { font: { size: 12 }, padding: 14 } } }
      }
    });
  }
}

const BLOG_CATEGORY_MAP = {
  'Kitchen & Dining': 'Home & Kitchen',
  'Shoe, Jewelry & Watch Accessories': 'Clothing, Shoes & Jewelry',
  'Video Games': 'Electronics',
  'Industrial & Scientific': 'Tools & Home Improvement'
};

const BLOG_CATEGORY_LABELS = {
  'Automotive': 'רכב',
  'Beauty & Personal Care': 'יופי וטיפוח',
  'Cell Phones & Accessories': 'סלולר ואביזרים',
  'Clothing, Shoes & Jewelry': 'אופנה ותכשיטים',
  'Electronics': 'אלקטרוניקה',
  'Health & Household': 'בריאות ומשק בית',
  'Home & Kitchen': 'בית ומטבח',
  'Office Products': 'משרד',
  'Patio, Lawn & Garden': 'גינה וחוץ',
  'Sports & Outdoors': 'ספורט ופעילויות חוץ',
  'Tools & Home Improvement': 'כלים ושיפוצים',
  'Toys & Games': 'צעצועים ומשחקים',
  'Mobility & Daily Living Aids': 'ניידות וסיוע יומיומי',
  'Books': 'ספרים',
  'Baby Products': 'תינוקות',
  'Musical Instruments': 'כלי נגינה',
  'Appliances': 'מכשירי חשמל',
  'Small Appliance Parts & Accessories': 'חלקים ואביזרים למכשירי חשמל'
};

let blogAllCandidates = [];
let blogActiveCategory = null;
let blogActiveOrigin = "categories";   // categories | models | user — run kinds stay separate
const BLOG_ORIGIN_LABELS = { categories: "🗂️ סריקת קטגוריות", models: "🔎 בדיקת דגמים", manual: "📂 ידני", user: "👤 מעקב משתמשים" };

function blogOriginFiltered() {
  return blogAllCandidates.filter(c => (c.origin || "user") === blogActiveOrigin);
}

function buildBlogOriginTabs() {
  const wrap = document.getElementById("blog-origin-tabs");
  if (!wrap) return;
  const counts = {};
  blogAllCandidates.forEach(c => { const o = c.origin || "user"; counts[o] = (counts[o] || 0) + 1; });
  wrap.innerHTML = Object.keys(BLOG_ORIGIN_LABELS)
    .filter(o => o !== "user" || counts.user)
    .map(o => {
      const active = o === blogActiveOrigin;
      return `<button onclick="applyBlogOrigin('${o}')" style="background:${active ? "var(--brand)" : "var(--surface)"};color:${active ? "#111" : "inherit"};border:1px solid ${active ? "var(--brand)" : "var(--border)"};padding:8px 16px;border-radius:8px;cursor:pointer;font-size:0.88rem;font-weight:${active ? 700 : 500};">${BLOG_ORIGIN_LABELS[o]} (${counts[o] || 0})</button>`;
    }).join("");
}

function applyBlogOrigin(origin) {
  blogActiveOrigin = origin;
  blogActiveCategory = null;
  buildBlogOriginTabs();
  applyBlogFilters();
}
let blogMinPrice = 0;
let blogMaxPrice = null;

function blogCategoryFor(c) {
  const raw = c.amazon_category || '';
  return raw ? (BLOG_CATEGORY_MAP[raw] || raw) : '';
}

function blogPriceFiltered(candidates) {
  return candidates.filter(c =>
    c.price_ils >= blogMinPrice && (blogMaxPrice == null || c.price_ils <= blogMaxPrice)
  );
}

// Candidates matching the currently active filters (price range + category).
function blogCurrentFiltered() {
  const priceFiltered = blogPriceFiltered(blogOriginFiltered());
  return blogActiveCategory
    ? priceFiltered.filter(c => blogCategoryFor(c) === blogActiveCategory)
    : priceFiltered;
}

function applyBlogFilters() {
  const priceFiltered = blogPriceFiltered(blogOriginFiltered());
  buildBlogCategoryFilters(priceFiltered);
  renderBlogCandidatesList(
    blogActiveCategory ? priceFiltered.filter(c => blogCategoryFor(c) === blogActiveCategory) : priceFiltered
  );
}

function applyBlogPriceFilter() {
  const minEl = document.getElementById("blog-price-min");
  const maxEl = document.getElementById("blog-price-max");
  const minVal = parseFloat(minEl && minEl.value);
  const maxVal = parseFloat(maxEl && maxEl.value);
  blogMinPrice = Number.isFinite(minVal) && minVal >= 0 ? minVal : 0;
  blogMaxPrice = Number.isFinite(maxVal) && maxVal >= 0 ? maxVal : null;
  blogActiveCategory = null;
  applyBlogFilters();
}

function buildBlogCategoryFilters(candidates) {
  const wrap = document.getElementById("blog-category-filters");
  if (!wrap) return;

  const counts = {};
  candidates.forEach(c => {
    const cat = blogCategoryFor(c);
    if (cat) counts[cat] = (counts[cat] || 0) + 1;
  });

  // Hebrew labels from the DB translation table (via the API), keyed by the grouped
  // category. Used as a fallback for any category missing from BLOG_CATEGORY_LABELS,
  // so the long tail of categories doesn't leak English (e.g. "Arts, Crafts & Sewing").
  const catHe = {};
  candidates.forEach(c => {
    const cat = blogCategoryFor(c);
    if (cat && c.category_he && !catHe[cat]) catHe[cat] = c.category_he;
  });

  const cats = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  if (!cats.length) { wrap.innerHTML = ""; return; }

  const btnStyle = (active) => `background:${active ? "var(--brand)" : "var(--surface)"};color:${active ? "#111" : "inherit"};border:1px solid var(--border);padding:6px 12px;border-radius:16px;cursor:pointer;font-size:0.8rem;font-weight:${active ? 700 : 500};white-space:nowrap;`;

  const allBtn = `<button onclick="applyBlogCategoryFilter(null)" style="${btnStyle(blogActiveCategory === null)}">הכל (${candidates.length})</button>`;
  const catBtns = cats.map(cat => {
    const label = BLOG_CATEGORY_LABELS[cat] || catHe[cat] || cat;
    return `<button onclick="applyBlogCategoryFilter('${cat.replace(/'/g, "\\'")}')" style="${btnStyle(blogActiveCategory === cat)}">${label} (${counts[cat]})</button>`;
  }).join("");

  wrap.innerHTML = allBtn + catBtns;
}

function applyBlogCategoryFilter(cat) {
  blogActiveCategory = cat;
  applyBlogFilters();
}

async function loadBlogCandidates() {
  const statusEl = document.getElementById("blog-candidates-status");
  const listEl = document.getElementById("blog-candidates-list");
  if (!statusEl || !listEl) return;

  statusEl.textContent = "טוען...";
  listEl.innerHTML = "";

  const res = await apiFetch("/admin/blog-candidates");
  if (!res || !res.ok) { statusEl.textContent = "שגיאה בטעינה"; return; }
  const data = await res.json();
  blogAllCandidates = data.candidates || [];
  blogActiveCategory = null;
  buildBlogOriginTabs();

  statusEl.textContent = `${blogAllCandidates.length} מועמדים נמצאו (${data.published_count} פורסמו כבר)`;
  applyBlogFilters();
}

function renderBlogCandidatesList(candidates) {
  const listEl = document.getElementById("blog-candidates-list");
  if (!listEl) return;

  if (!candidates.length) {
    listEl.innerHTML = '<div style="color:var(--text-muted); padding:20px 0;">אין מועמדים בקטגוריה זו כרגע.</div>';
    return;
  }

  // Master toggle — dismisses exactly what is on screen (the active price/category
  // filter), so narrowing the filter first is the way to dismiss a subset.
  const dismissAllRow = `
    <div style="display:flex;justify-content:flex-end;padding:0 14px 8px;">
      <label style="display:flex;align-items:center;gap:6px;font-size:0.8rem;color:var(--text-muted);cursor:pointer;white-space:nowrap;">
        <input type="checkbox" id="blog-dismiss-all" onchange="setAllBlogDismissed(this)" style="cursor:pointer;width:15px;height:15px;" />
        בטל מועמדות לכל ${candidates.length} המוצגים
      </label>
    </div>`;

  listEl.innerHTML = dismissAllRow + candidates.map(c => {
    const name = c.name_he || c.name || c.asin;
    const nameEsc = name.replace(/'/g, "\\'").replace(/"/g, "&quot;");
    const rawImg = c.image_url || "";
    const largeImg = rawImg.replace(/\._S[XL]\d+_\./g, "._SL400_.");
    const img = rawImg
      ? `<img src="${largeImg}" alt="" style="width:52px;height:52px;object-fit:contain;border-radius:6px;border:1px solid var(--border);background:#fff;flex-shrink:0;">`
      : `<div style="width:52px;height:52px;border-radius:6px;border:1px solid var(--border);background:var(--surface);flex-shrink:0;"></div>`;
    // Selection is offered only for candidates without a draft — the batch flow
    // creates new drafts; regenerating an existing one stays a deliberate click.
    const selectBox = c.has_draft ? "" : `
        <input type="checkbox" class="blog-batch-select" data-asin="${c.asin}" data-name="${nameEsc}"
          data-img="${c.image_url || ''}" onchange="updateBatchBar()" title="בחר לאצווה"
          style="cursor:pointer;flex-shrink:0;width:16px;height:16px;">`;
    return `
      <div data-asin="${c.asin}" style="display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--surface);transition:opacity .2s;">
        ${selectBox}
        ${img}
        <div style="flex:1;min-width:0;">
          <div style="font-weight:600;font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${nameEsc}">
            <a href="${c.url}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none;" onmouseover="this.style.textDecoration='underline'" onmouseout="this.style.textDecoration='none'">${name}</a>
          </div>
          <div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">
            <span dir="ltr">${c.asin}</span> &nbsp;·&nbsp; ₪${Math.round(c.price_ils).toLocaleString()} &nbsp;·&nbsp; ${c.amazon_category}
            <span style="color:var(--success);font-weight:600;">&nbsp;·&nbsp;FREE ✓</span>
          </div>
          ${similarWarning(c.similar_to)}
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:8px;flex-shrink:0;" class="blog-card-actions">
          ${c.has_draft
            ? `<button onclick="publishBlogDraft('${c.asin}','${c.slug}',this)"
                style="background:#167d46;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-weight:600;font-size:0.82rem;white-space:nowrap;">
                🚀 פרסם
              </button>
              <div style="display:flex;gap:8px;align-items:center;">
                <label style="display:flex;align-items:center;gap:4px;font-size:0.76rem;color:var(--text-muted);cursor:pointer;white-space:nowrap;">
                  <input type="checkbox" class="blog-publish-select" data-asin="${c.asin}" data-slug="${c.slug}" ${blogPublishSel.has(c.asin) ? "checked" : ""} onchange="togglePublishSelect(this)" style="cursor:pointer;" />
                  לפרסום מרוכז
                </label>
                <span style="color:var(--border);font-size:0.76rem;">|</span>
                <button onclick="openDraftModal('${c.asin}','${nameEsc}','${c.image_url || ''}')"
                  style="background:none;border:none;padding:0;font-size:0.76rem;color:var(--brand-deep,#ff6a00);cursor:pointer;text-decoration:underline;">
                  ✍️ צור מחדש
                </button>
              </div>`
            : `<button onclick="openDraftModal('${c.asin}','${nameEsc}','${c.image_url || ''}')"
                style="background:var(--brand);color:#111;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-weight:600;font-size:0.82rem;white-space:nowrap;">
                ✍️ צור דראפט
              </button>`
          }
          <label style="display:flex;align-items:center;gap:5px;font-size:0.78rem;color:var(--text-muted);cursor:pointer;white-space:nowrap;">
            <input type="checkbox" class="blog-dismiss-cb" onchange="setBlogDismissed('${c.asin}', this.checked, this.closest('[data-asin]'))" style="cursor:pointer;" />
            בטל מועמדות
          </label>
        </div>
      </div>`;
  }).join("");

  updateBatchBar();
  updatePublishBar();
}

// Warning that this candidate looks like a variant of a product line that
// already has a post — near-duplicate template posts don't get indexed.
function similarWarning(s) {
  if (!s) return "";
  const esc = t => String(t || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const style = "font-size:0.78rem;color:#b45309;margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
  if (s.kind === "candidate") {
    return `<div style="${style}" title="${esc(s.title)}">⚠️ דומה למועמד אחר: <span dir="ltr">${esc(s.asin)}</span></div>`;
  }
  const label = s.kind === "draft" ? "לדראפט קיים" : "לפוסט קיים";
  if (!s.slug) return `<div style="${style}">⚠️ דומה ${label}: ${esc(s.title || s.asin)}</div>`;
  return `<div style="${style}" title="${esc(s.title)}">⚠️ דומה ${label}:
    <a href="https://www.amzfreeil.com/blog/${encodeURIComponent(s.slug)}.html" target="_blank" rel="noopener" style="color:inherit;">${esc(s.title || s.slug)}</a></div>`;
}

/* ---------- Batch draft generation ---------- */

// Selection lives in the DOM (the checkboxes), so re-rendering the list on a
// filter change naturally resets it — same as every other card control here.
function selectedBatchCards() {
  return Array.from(document.querySelectorAll(".blog-batch-select:checked")).map(cb => ({
    asin: cb.dataset.asin,
    name: cb.dataset.name || cb.dataset.asin,
    img: cb.dataset.img || "",
  }));
}

function updateBatchBar() {
  const listEl = document.getElementById("blog-candidates-list");
  if (!listEl) return;
  let bar = document.getElementById("blog-batch-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "blog-batch-bar";
    bar.style.cssText = "display:none;align-items:center;gap:12px;padding:10px 14px;margin-bottom:10px;border-radius:8px;background:rgba(255,153,0,.1);border:1px solid rgba(255,153,0,.4);";
    listEl.parentNode.insertBefore(bar, listEl);
  }
  const selected = selectedBatchCards();
  if (!selected.length) { bar.style.display = "none"; bar.innerHTML = ""; return; }
  bar.style.display = "flex";
  bar.innerHTML = `
    <span style="font-weight:700;font-size:0.88rem;">נבחרו ${selected.length} מוצרים</span>
    <button onclick="openBatchDraftModal()"
      style="background:var(--brand);color:#111;border:none;padding:7px 16px;border-radius:7px;cursor:pointer;font-weight:700;font-size:0.85rem;">
      ✍️ צור דראפטים
    </button>
    <button onclick="clearBatchSelection()"
      style="background:none;border:none;color:var(--text-muted);font-size:0.8rem;cursor:pointer;text-decoration:underline;">
      נקה בחירה
    </button>`;
}

function clearBatchSelection() {
  document.querySelectorAll(".blog-batch-select:checked").forEach(cb => { cb.checked = false; });
  updateBatchBar();
}

function openBatchDraftModal() {
  if (document.getElementById("blog-batch-modal")) return;
  const items = selectedBatchCards();
  if (!items.length) return;

  const rows = items.map(it => `
    <div data-batch-row="${it.asin}" style="border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:10px;background:var(--surface);">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px;">
        ${it.img ? `<img src="${it.img}" alt="" style="width:40px;height:40px;object-fit:contain;border-radius:6px;border:1px solid var(--border);background:#fff;flex-shrink:0;">` : ""}
        <div style="flex:1;min-width:0;">
          <div style="font-weight:600;font-size:0.86rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${it.name}">${it.name}</div>
          <div style="font-size:0.75rem;color:var(--text-muted);" dir="ltr">${it.asin}</div>
        </div>
        <div id="bd-status-${it.asin}" style="font-size:0.8rem;white-space:nowrap;"></div>
      </div>
      <div style="display:flex;gap:10px;margin-bottom:8px;">
        <div style="flex:1;">
          <label style="font-size:0.78rem;font-weight:600;display:block;margin-bottom:3px;">מחיר בישראל (₪)</label>
          <input id="bd-israel-${it.asin}" type="number" min="0" step="1" placeholder="ריק = לא נמכר בישראל"
            style="width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:7px;font-size:0.85rem;box-sizing:border-box;">
        </div>
        <div style="flex:1;">
          <label style="font-size:0.78rem;font-weight:600;display:block;margin-bottom:3px;">מחיר באמזון (₪) <span style="color:var(--error,#c00);">*</span></label>
          <input id="bd-amazon-${it.asin}" type="number" min="0" step="0.01" placeholder="כולל מיסים ומשלוח"
            style="width:100%;padding:7px 10px;border:1px solid var(--border);border-radius:7px;font-size:0.85rem;box-sizing:border-box;">
        </div>
      </div>
      <div style="display:flex;gap:16px;flex-wrap:wrap;">
        <label style="font-size:0.78rem;display:flex;align-items:center;gap:6px;cursor:pointer;">
          <input id="bd-min49-${it.asin}" type="checkbox"> מתחת לסף $49
        </label>
        <label style="font-size:0.78rem;display:flex;align-items:center;gap:6px;cursor:pointer;">
          <input id="bd-volt-${it.asin}" type="checkbox"> אזהרת חשמל / תקע 110V
        </label>
      </div>
    </div>`).join("");

  const modal = document.createElement("div");
  modal.id = "blog-batch-modal";
  modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;";
  modal.innerHTML = `
    <div style="background:var(--bg,#fff);border-radius:14px;padding:24px 22px;max-width:620px;width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.3);position:relative;" dir="rtl">
      <button onclick="closeBatchModal()" style="position:absolute;top:12px;left:16px;background:none;border:none;font-size:1.3rem;cursor:pointer;color:var(--text-muted);">✕</button>
      <p style="font-weight:700;font-size:1rem;margin:0 0 4px;">✍️ יצירת דראפטים באצווה</p>
      <p style="font-size:0.78rem;color:var(--text-muted);margin:0 0 16px;">
        מלא מחירים לכל מוצר. הדראפטים ייווצרו ברקע — אפשר לסגור את החלון, העבודה ממשיכה בשרת.
      </p>
      ${rows}
      <button id="batch-submit-btn" onclick="submitBatchDrafts()"
        style="width:100%;background:var(--brand,#ff9900);color:#111;border:none;padding:12px;border-radius:10px;font-weight:700;font-size:0.95rem;cursor:pointer;">
        ✍️ צור ${items.length} דראפטים
      </button>
      <div id="batch-status" style="margin-top:12px;font-size:0.85rem;min-height:18px;"></div>
    </div>`;
  modal.addEventListener("click", e => { if (e.target === modal) closeBatchModal(); });
  document.body.appendChild(modal);
}

function closeBatchModal() {
  const m = document.getElementById("blog-batch-modal");
  if (m) m.remove();
}

async function submitBatchDrafts() {
  const items = selectedBatchCards();
  const payload = [];
  let firstError = null;

  // Same validation as the single-draft form: Amazon price required, and an
  // Israel price only makes sense when it is higher than the Amazon one.
  for (const it of items) {
    const statusEl = document.getElementById(`bd-status-${it.asin}`);
    const israelRaw = document.getElementById(`bd-israel-${it.asin}`).value.trim();
    const israelPrice = israelRaw !== "" ? parseFloat(israelRaw) : null;
    const amazonPrice = parseFloat(document.getElementById(`bd-amazon-${it.asin}`).value);

    if (!amazonPrice) {
      if (statusEl) statusEl.innerHTML = '<span style="color:var(--error,#c00);">חסר מחיר אמזון</span>';
      firstError = firstError || "יש למלא מחיר אמזון לכל המוצרים.";
      continue;
    }
    if (israelPrice !== null && amazonPrice >= israelPrice) {
      if (statusEl) statusEl.innerHTML = '<span style="color:var(--error,#c00);">מחיר ישראל חייב להיות גבוה</span>';
      firstError = firstError || "מחיר ישראל חייב להיות גבוה ממחיר אמזון.";
      continue;
    }
    if (statusEl) statusEl.innerHTML = "";
    payload.push({
      asin: it.asin,
      israel_price: israelPrice,
      amazon_price: amazonPrice,
      min_order_49: !!document.getElementById(`bd-min49-${it.asin}`).checked,
      voltage_warning: !!document.getElementById(`bd-volt-${it.asin}`).checked,
    });
  }

  const statusBox = document.getElementById("batch-status");
  if (firstError) {
    statusBox.innerHTML = `<span style="color:var(--error,#c00);">${firstError}</span>`;
    return;
  }

  const btn = document.getElementById("batch-submit-btn");
  btn.disabled = true;
  btn.textContent = "⏳ נשלח...";

  const res = await apiFetch("/admin/blog-draft/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: payload }),
  });
  if (!res || !res.ok) {
    statusBox.innerHTML = '<span style="color:var(--error,#c00);">❌ שגיאה בשליחת האצווה</span>';
    btn.disabled = false;
    btn.textContent = "✍️ נסה שוב";
    return;
  }

  const { batch_id } = await res.json();
  btn.style.display = "none";
  statusBox.innerHTML = `<span style="color:var(--text-muted);">האצווה רצה ברקע (${payload.length} מוצרים)...</span>`;
  payload.forEach(p => {
    const el = document.getElementById(`bd-status-${p.asin}`);
    if (el) el.innerHTML = '<span style="color:var(--text-muted);">⏳ בתור</span>';
  });
  pollBatch(batch_id);
}

const BATCH_STATUS_LABEL = {
  pending: '<span style="color:var(--text-muted);">⏳ בתור</span>',
  running: '<span style="color:var(--brand-deep,#ff6a00);">✍️ נכתב...</span>',
  done: '<span style="color:var(--success,#167d46);font-weight:600;">✅ מוכן</span>',
};

function pollBatch(batchId) {
  // A batch runs for minutes, so a single blip must not kill the poll — the
  // work keeps going server-side either way. Give up only after several in a row.
  let consecutiveErrors = 0;

  const tick = async () => {
    const res = await apiFetch(`/admin/blog-draft/batch/${batchId}`, { rawServerErrors: true });
    if (!res || !res.ok) {
      if (++consecutiveErrors < 5) return false;
      const box = document.getElementById("batch-status");
      if (box) box.innerHTML = '<span style="color:#a86400;">איבדנו קשר עם השרת — האצווה כנראה ממשיכה. רענן את הדף כדי לראות את התוצאה.</span>';
      return true;
    }
    consecutiveErrors = 0;
    const data = await res.json();

    for (const item of data.items) {
      const el = document.getElementById(`bd-status-${item.asin}`);
      if (el) {
        if (item.status === "failed") {
          el.innerHTML = `<span style="color:var(--error,#c00);" title="${(item.error || "").replace(/"/g, "&quot;")}">❌ נכשל</span>`;
        } else if (item.status === "done") {
          el.innerHTML = BATCH_STATUS_LABEL.done;
        } else {
          el.innerHTML = BATCH_STATUS_LABEL[item.status] || "";
        }
      }
      // Flip the candidate card to "ready to publish" (markCardAsDrafted also
      // drops its selection checkbox, so the batch bar stays accurate).
      if (item.status === "done" && item.slug) {
        const card = document.querySelector(`[data-asin="${item.asin}"]`);
        if (card && !card.dataset.batchApplied) {
          card.dataset.batchApplied = "1";
          markCardAsDrafted(item.asin, item);
        }
      }
    }

    if (data.done) {
      const failed = data.items.filter(i => i.status === "failed").length;
      const ok = data.items.length - failed;
      const box = document.getElementById("batch-status");
      if (box) {
        box.innerHTML = failed
          ? `<span style="color:#a86400;">הסתיים: ${ok} הצליחו, ${failed} נכשלו. את הכושלים אפשר לנסות שוב בטופס הבודד.</span>`
          : `<span style="color:var(--success,#167d46);font-weight:600;">✅ כל ${ok} הדראפטים מוכנים.</span>`;
      }
      return true;
    }
    return false;
  };

  const interval = setInterval(async () => {
    let stop = false;
    try { stop = await tick(); } catch (_) {}
    if (stop) clearInterval(interval);
  }, 3000);
  tick();
}

function switchBlogSubTab(name) {
  document.querySelectorAll(".blog-subtab-panel").forEach(el => {
    el.style.display = el.id === `blog-subtab-${name}` ? "" : "none";
  });
  document.querySelectorAll(".blog-subtab-btn").forEach(btn => {
    const active = btn.dataset.subtab === name;
    btn.style.borderBottomColor = active ? "var(--brand)" : "transparent";
    btn.style.color = active ? "var(--text)" : "var(--text-muted)";
  });
  if (name === "catalog" && !catalogItems) loadCatalog();
}

// ── Reviews (prices.html) — FREE / not-FREE from the local scanner check; deletion is manual only ──
let catalogItems = null;
const CATALOG_STATUS_LABEL = { free: "משלוח חינם", paid: "משלוח בתשלום", no_ship: "לא נשלח לישראל", not_found: "לא קיים", in_stock: "במלאי (משלוח לא נבדק)", unknown: "לא ידוע", error: "שגיאה" };

function _catEsc(v) {
  return String(v == null ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function loadCatalog() {
  const listEl = document.getElementById("catalog-list");
  if (!listEl) return;
  listEl.innerHTML = '<div style="color:var(--text-muted);">טוען…</div>';
  const res = await apiFetch("/admin/catalog");
  if (!res || !res.ok) { listEl.innerHTML = '<div style="color:var(--text-muted);">שגיאה בטעינה</div>'; return; }
  const data = await res.json();
  catalogItems = data.items || [];
  renderCatalog();
}

function _catFree(it) {
  if (!it.last_status) return null;  // never checked
  return it.last_status === "free";
}

function renderCatalog() {
  const listEl = document.getElementById("catalog-list");
  if (!listEl || !catalogItems) return;
  const q = (document.getElementById("catalog-search").value || "").trim().toLowerCase();
  const f = document.getElementById("catalog-filter").value;
  const rows = catalogItems.filter(it => {
    if (q && !(String(it.title || "").toLowerCase().includes(q) || String(it.asin).toLowerCase().includes(q))) return false;
    const fr = _catFree(it);
    if (f === "free") return fr === true;
    if (f === "not_free") return fr === false;
    if (f === "price_changed") return it.flag === "price_changed";
    if (f === "unchecked") return fr === null;
    return true;
  });
  const nFree = catalogItems.filter(i => _catFree(i) === true).length;
  const nNot = catalogItems.filter(i => _catFree(i) === false).length;
  const lastTs = catalogItems.map(i => i.last_checked_at).filter(Boolean).sort().pop();
  const last = lastTs ? new Date(lastTs).toLocaleDateString("he-IL", { day: "2-digit", month: "2-digit" }) : "—";
  document.getElementById("catalog-summary").textContent =
    `${catalogItems.length} סקירות · ${nFree} FREE · ${nNot} לא FREE · בדיקה אחרונה ${last} · מוצגים ${rows.length}`;
  if (!rows.length) { listEl.innerHTML = '<div style="color:var(--text-muted); padding:10px 0;">אין תוצאות.</div>'; return; }
  listEl.innerHTML = rows.map(it => {
    const link = `https://www.amzfreeil.com/blog/${encodeURIComponent(it.slug)}.html`;
    const checked = it.last_checked_at ? new Date(it.last_checked_at).toLocaleDateString("he-IL") : "טרם נבדק";
    const fr = _catFree(it);
    const badge = fr === true
      ? '<span style="background:#e6f4ea;color:#1e7e34;padding:1px 8px;border-radius:10px;font-weight:700;">FREE</span>'
      : fr === false
        ? '<span style="background:#fdecea;color:#c0392b;padding:1px 8px;border-radius:10px;font-weight:700;">לא FREE</span>'
        : '<span style="background:#f1f1f1;color:#666;padding:1px 8px;border-radius:10px;font-weight:700;">לא נבדק</span>';
    const why = fr === false ? `<span style="color:#c0392b;">${CATALOG_STATUS_LABEL[it.last_status] || it.last_status}</span>` : "";
    const tab = it.market === "il" ? "מול ישראל" : "לא בארץ";
    let flag = "";
    if (it.flag === "price_changed") flag = `<span style="color:#b26a00;">📈 מחיר: ₪${_catEsc(it.review_price)} → ₪${_catEsc(it.last_price)}</span>`;
    const del = `<button onclick="catalogAction('${it.asin}','delete')" style="background:#fff;color:#c0392b;border:1px solid #c0392b;padding:4px 10px;border-radius:6px;cursor:pointer;font-size:0.75rem;font-weight:600;white-space:nowrap;">מחק סקירה</button>`;
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border:1px solid ${fr === false ? "#e6a5a0" : "var(--border)"};border-radius:8px;margin-bottom:6px;background:var(--surface);">
        <div style="min-width:0;flex:1;">
          <a href="${link}" target="_blank" rel="noopener" style="font-weight:600;color:inherit;text-decoration:none;">${_catEsc(it.title || it.slug)}</a>
          <div style="font-size:0.76rem;color:var(--text-muted);display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
            ${badge}${why}
            <a href="https://www.amazon.com/dp/${encodeURIComponent(it.asin)}" target="_blank" rel="noopener" dir="ltr" style="color:var(--brand-dark);">${_catEsc(it.asin)} ↗ אמזון</a><span>${tab}</span>
            <span>נבדק: ${checked}</span><span>👁 ${it.views || 0}</span>${flag}
          </div>
        </div>
        <div style="display:flex;gap:6px;">${del}</div>
      </div>`;
  }).join("");
}

async function catalogAction(asin, action) {
  const it = (catalogItems || []).find(i => i.asin === asin);
  const name = it ? (it.title || it.slug) : asin;
  if (action === "delete" && !confirm(`למחוק לצמיתות את "${name}"?\nהסקירה והמוצר יימחקו מהאתר ומכל מקום (גם ממעקב משתמשים), והסקאנר לא יעלה אותו שוב.`)) return;
  if (action === "remove" && !confirm(`להסיר את "${name}" מעמוד הסקירות? הסקירה עצמה נשארת.`)) return;
  const res = await apiFetch(`/admin/catalog/${encodeURIComponent(asin)}/${action}`, { method: "POST" });
  if (!res || !res.ok) {
    let msg = "הפעולה נכשלה";
    try { const d = await res.json(); if (d.detail) msg += ": " + d.detail; } catch (e) {}
    alert(msg);
    return;
  }
  await loadCatalog();
}

function exportBlogCandidatesCsv() {
  const candidates = blogCurrentFiltered();
  if (!candidates.length) { alert("אין מועמדים לייצוא בסינון הנוכחי"); return; }
  const headers = ['שם המוצר', 'קישור למוצר', 'קטגוריה', 'מחיר', 'ASIN', 'קישור לתמונה'];
  const rows = candidates.map(c => [
    c.name_he || c.name || '',
    c.url || '',
    c.amazon_category || '',
    c.price_ils || '',
    c.asin || '',
    c.image_url || '',
  ]);
  _downloadCSV('blog_candidates.csv', headers, rows);
}

async function loadBlogSocialQueue() {
  const listEl = document.getElementById("blog-social-queue-list");
  if (!listEl) return;
  const res = await apiFetch("/admin/blog-social-queue");
  if (!res || !res.ok) { listEl.innerHTML = '<div style="color:var(--text-muted);">שגיאה בטעינה</div>'; return; }
  const data = await res.json();
  const queue = data.queue || [];
  if (!queue.length) {
    listEl.innerHTML = '<div style="color:var(--text-muted); padding:10px 0;">אין פוסטים ממתינים לשידור.</div>';
    return;
  }
  listEl.innerHTML = queue.map(q => {
    const dt = q.scheduled_at ? new Date(q.scheduled_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '';
    const status = (q.telegram_sent && q.facebook_sent && q.instagram_sent)
      ? '<span style="color:var(--success);font-weight:600;">✅ שודר</span>'
      : `<span style="color:var(--text-muted);">${q.telegram_sent ? '📨 טלגרם ✓' : ''} ${q.facebook_sent ? '📘 פייסבוק ✓' : ''} ${q.instagram_sent ? '📷 אינסטגרם ✓' : ''}</span>`;
    const manualMark = q.manual ? '<span title="תוזמן ידנית">✋</span> ' : '';
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--surface);">
        <div style="min-width:0;flex:1;">
          <a href="https://www.amzfreeil.com/blog/${q.slug}.html" target="_blank" rel="noopener" style="font-weight:600;color:inherit;text-decoration:none;">${q.title || q.slug}</a>
          <div style="font-size:0.76rem;color:var(--text-muted);">${q.asin ? `<span dir="ltr">${q.asin}</span>` : (q.kind === 'guide' ? '📚 מדריך' : '')}</div>
        </div>
        <div style="font-size:0.82rem;white-space:nowrap;">${manualMark}🕒 ${dt}</div>
        <button onclick="showSocialScheduleDialog(${q.id},'${q.scheduled_at || ''}')" title="שנה זמן שידור"
          style="background:none;border:none;cursor:pointer;font-size:0.95rem;padding:2px 4px;">✏️</button>
        <div style="font-size:0.8rem;white-space:nowrap;">${status}</div>
      </div>`;
  }).join("");
}

// Format a Date for a <input type="datetime-local"> value (local time, no seconds)
function toDatetimeLocalValue(d) {
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Shared datetime picker for blog broadcast times, modelled on showPauseDialog()
 * in dashboard.js. Used both to reschedule a queued post and to pick a time when
 * publish it. onConfirm receives the raw datetime-local string ("" when left empty).
 */
function showScheduleDialog({ title, hint, label, value, optional, confirmText, onConfirm }) {
  document.getElementById('social-schedule-dialog')?.remove();

  const dialog = document.createElement('div');
  dialog.id = 'social-schedule-dialog';
  dialog.style.cssText = `
    position:fixed;inset:0;background:rgba(0,0,0,0.45);z-index:9999;
    display:flex;align-items:center;justify-content:center;`;
  dialog.innerHTML = `
    <div style="background:#fff;border-radius:12px;padding:28px 24px;max-width:360px;width:90%;
                box-shadow:0 8px 32px rgba(0,0,0,0.18);text-align:right;direction:rtl;">
      <h3 style="margin:0 0 6px;font-size:16px;">${title}</h3>
      <p style="margin:0 0 18px;font-size:13px;color:#555;">${hint}</p>
      <label style="font-size:13px;font-weight:600;display:block;margin-bottom:6px;">${label}</label>
      <input type="datetime-local" id="social-schedule-input" min="${toDatetimeLocalValue(new Date())}"
        value="${value || ''}"
        style="width:100%;padding:8px;border:1px solid #ccc;border-radius:6px;
               font-size:14px;box-sizing:border-box;margin-bottom:18px;direction:ltr;text-align:right;">
      <div style="display:flex;gap:10px;justify-content:flex-start;">
        <button id="social-schedule-confirm"
          style="background:#FF9900;color:#111;border:none;border-radius:7px;
                 padding:9px 20px;font-size:14px;font-weight:bold;cursor:pointer;">${confirmText}</button>
        <button onclick="document.getElementById('social-schedule-dialog').remove()"
          style="background:#f0f0f0;color:#333;border:none;border-radius:7px;
                 padding:9px 16px;font-size:14px;cursor:pointer;">ביטול</button>
      </div>
    </div>`;

  document.body.appendChild(dialog);
  dialog.addEventListener('click', e => { if (e.target === dialog) dialog.remove(); });

  document.getElementById('social-schedule-confirm').addEventListener('click', () => {
    const val = document.getElementById('social-schedule-input').value;
    if (!val && !optional) { alert('יש לבחור תאריך ושעה.'); return; }
    dialog.remove();
    onConfirm(val);
  });
}

async function showSocialScheduleDialog(rowId, currentIso) {
  showScheduleDialog({
    title: '🕒 שינוי זמן שידור',
    hint: 'הזמן נשמר לפי שעון ישראל. מחוץ ל-06:00-22:00 אפשרי, אך תוצג אזהרה.',
    label: 'תאריך ושעה',
    value: currentIso ? toDatetimeLocalValue(new Date(currentIso)) : '',
    optional: false,
    confirmText: 'שמור',
    onConfirm: async (val) => {
      const res = await apiFetch(`/admin/blog-social-queue/${rowId}/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduled_at: val }),
      });
      if (res && res.ok) {
        const data = await res.json();
        if (data.warnings && data.warnings.length) alert(`⚠️ ${data.warnings.join("\n⚠️ ")}`);
        loadBlogSocialQueue();
      } else {
        let errMsg = "שגיאה בעדכון הזמן.";
        try { const d = await res.json(); errMsg = d.detail || errMsg; } catch (_) {}
        alert(`❌ ${errMsg}`);
      }
    },
  });
}

async function loadBlogPublished() {
  const listEl = document.getElementById("blog-published-list");
  if (!listEl) return;
  const res = await apiFetch("/admin/blog-published");
  if (!res || !res.ok) { listEl.innerHTML = '<div style="color:var(--text-muted);">שגיאה בטעינה</div>'; return; }
  const data = await res.json();
  const published = data.published || [];
  if (!published.length) {
    listEl.innerHTML = '<div style="color:var(--text-muted); padding:10px 0;">עדיין לא פורסמו פוסטים.</div>';
    return;
  }
  listEl.innerHTML = published.map(p => {
    const dt = p.marked_at ? new Date(p.marked_at).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' }) : '';
    const link = p.slug ? `https://www.amzfreeil.com/blog/${p.slug}.html` : null;
    const socialBadge = (label, iso) => {
      if (iso) {
        const when = new Date(iso).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' });
        return `<span title="נשלח ב-${when}" style="font-size:0.72rem;padding:2px 7px;border-radius:999px;background:rgba(40,167,69,0.14);color:#28a745;border:1px solid rgba(40,167,69,0.35);white-space:nowrap;">${label} ✓</span>`;
      }
      return `<span title="לא נרשם שידור" style="font-size:0.72rem;padding:2px 7px;border-radius:999px;background:var(--surface);color:var(--text-muted);border:1px solid var(--border);white-space:nowrap;">${label} –</span>`;
    };
    const social = `<span style="display:inline-flex;gap:5px;">${socialBadge('טלגרם', p.telegram_sent_at)}${socialBadge('פייסבוק', p.facebook_sent_at)}${socialBadge('אינסטגרם', p.instagram_sent_at)}</span>`;
    const titleEsc = String(p.title || p.asin).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, "&quot;");
    return `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 12px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--surface);">
        <div style="min-width:0;flex:1;">
          ${link
            ? `<a href="${link}" target="_blank" rel="noopener" style="font-weight:600;color:inherit;text-decoration:none;">${p.title || p.slug}</a>`
            : `<span style="font-weight:600;">${p.title || p.asin}</span>`}
          <div style="font-size:0.76rem;color:var(--text-muted);"><span dir="ltr">${p.asin}</span></div>
        </div>
        <div style="display:flex;align-items:center;gap:10px;white-space:nowrap;">
          ${social}
          <span style="font-size:0.82rem;" title="צפיות בעמוד ההשוואת מחירים">👁️ ${(p.views ?? 0).toLocaleString('he-IL')}</span>
          <button onclick="openEditModal('${p.asin}','${p.slug || ''}')"
            title="תיקון ידני קל של טקסט/תרגום — מצא והחלף, בלי לייצר מחדש"
            style="background:none;border:1px solid var(--border);border-radius:7px;padding:5px 10px;cursor:pointer;font-size:0.8rem;color:var(--text-muted);">
            ✏️ ערוך טקסט
          </button>
          <button onclick="openDraftModal('${p.asin}','${titleEsc}','')"
            title="ייצר מחדש את התוכן ועדכן את הפוסט החי"
            style="background:none;border:1px solid var(--border);border-radius:7px;padding:5px 10px;cursor:pointer;font-size:0.8rem;color:var(--text-muted);">
            🔄 עדכן
          </button>
          <button onclick="unpublishBlogPost('${p.asin}','${titleEsc}')"
            title="מחיקה מלאה: הפוסט יורד מהאתר (404) ומעמוד המחירים, וה-ASIN לא יחזור כמועמד"
            style="background:none;border:1px solid #d9534f;border-radius:7px;padding:5px 10px;cursor:pointer;font-size:0.8rem;color:#d9534f;">
            🗑️ הסר מהבלוג
          </button>
          <span style="font-size:0.82rem;">📅 ${dt}</span>
        </div>
      </div>`;
  }).join("");
}

async function unpublishBlogPost(asin, title) {
  const name = String(title || asin).replace(/&quot;/g, '"');
  if (!confirm(`להסיר את "${name}" מהבלוג?\n\nהפעולה תמחק את הפוסט לצמיתות (העמוד יחזיר 404), תסיר אותו מעמוד המחירים, וה-ASIN לא יחזור כמועמד. אין ביטול.`)) return;
  const res = await apiFetch(`/admin/blog-published/${asin}/unpublish`, { method: "POST" });
  if (res && res.ok) {
    await res.json().catch(() => ({}));
    loadBlogPublished();
    if (typeof loadBlogCandidates === "function") loadBlogCandidates();
  } else {
    let msg = "שגיאה בהסרה";
    try { const d = await res.json(); if (d && d.detail) msg = d.detail; } catch (e) {}
    alert(msg);
  }
}

// Grey out (or restore) a candidate card once its dismissal is saved.
function paintBlogDismissed(row, dismissed) {
  row.style.opacity = dismissed ? "0.35" : "1";
  const btn = row.querySelector("button");
  if (btn) btn.disabled = dismissed;
}

async function setBlogDismissed(asin, dismissed, row) {
  const method = dismissed ? "POST" : "DELETE";
  const res = await apiFetch(`/admin/blog-candidates/${asin}/dismiss`, { method });
  if (res && res.ok) {
    paintBlogDismissed(row, dismissed);
  } else {
    const cb = row.querySelector(".blog-dismiss-cb");
    if (cb) cb.checked = !dismissed;
    alert("שגיאה בשמירה");
  }
}

// Dismiss/restore every card currently rendered, in a single request.
async function setAllBlogDismissed(masterCb) {
  const listEl = document.getElementById("blog-candidates-list");
  if (!listEl) return;
  const dismissed = masterCb.checked;
  // Cards only — the batch-select checkbox inside each card also carries data-asin.
  const rows = Array.from(listEl.querySelectorAll(":scope > [data-asin]"));
  const asins = rows.map(r => r.dataset.asin);
  if (!asins.length) return;

  if (dismissed && !confirm(`לבטל מועמדות ל-${asins.length} המוצרים המוצגים?`)) {
    masterCb.checked = false;
    return;
  }

  masterCb.disabled = true;
  const res = await apiFetch("/admin/blog-candidates/dismiss-bulk", {
    method: "POST",
    body: JSON.stringify({ asins, dismissed }),
  });
  masterCb.disabled = false;

  if (!res || !res.ok) {
    masterCb.checked = !dismissed;
    alert("שגיאה בשמירה");
    return;
  }

  rows.forEach(row => {
    const cb = row.querySelector(".blog-dismiss-cb");
    if (cb) cb.checked = dismissed;
    paintBlogDismissed(row, dismissed);
  });
}

function openDraftModal(asin, name, imageUrl) {
  if (document.getElementById("blog-draft-modal")) return;

  const modal = document.createElement("div");
  modal.id = "blog-draft-modal";
  modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;";
  modal.innerHTML = `
    <div style="background:var(--bg,#fff);border-radius:14px;padding:28px 26px;max-width:420px;width:100%;max-height:90vh;overflow-y:auto;box-shadow:0 20px 60px rgba(0,0,0,.3);position:relative;" dir="rtl">
      <button onclick="closeDraftModal()" style="position:absolute;top:12px;left:16px;background:none;border:none;font-size:1.3rem;cursor:pointer;color:var(--text-muted);">✕</button>
      ${imageUrl ? `<img src="${imageUrl}" alt="" style="width:56px;height:56px;object-fit:contain;border-radius:8px;border:1px solid var(--border);background:#fff;float:right;margin-left:12px;margin-bottom:6px;">` : ""}
      <p style="font-size:0.8rem;color:var(--text-muted);margin:0 0 2px;">צור דראפט עבור</p>
      <p style="font-weight:700;font-size:0.95rem;margin:0 0 20px;clear:right;">${name}</p>
      <div style="margin-bottom:14px;">
        <label style="font-size:0.85rem;font-weight:600;display:block;margin-bottom:4px;">מחיר בישראל (₪) <span style="font-weight:400;color:var(--text-muted);">— אופציונלי</span></label>
        <input id="draft-israel-price" type="number" min="0" step="1" placeholder="ריק = לא נמכר בישראל"
          style="width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:0.95rem;box-sizing:border-box;">
        <p style="font-size:0.75rem;color:var(--text-muted);margin:4px 0 0;">השאר ריק אם המוצר לא נמכר בישראל</p>
      </div>
      <div style="margin-bottom:20px;">
        <label style="font-size:0.85rem;font-weight:600;display:block;margin-bottom:4px;">מחיר באמזון (₪) <span style="color:var(--error,#c00);font-size:0.8rem;">*חובה</span></label>
        <input id="draft-amazon-price" type="number" min="0" step="0.01" placeholder="למשל: 1234.50"
          style="width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:0.95rem;box-sizing:border-box;">
        <p id="draft-amazon-price-hint" style="font-size:0.75rem;color:var(--text-muted);margin:4px 0 0;">כולל Import Fees Deposit + משלוח</p>
      </div>
      <div style="margin-bottom:20px;">
        <label style="font-size:0.85rem;font-weight:600;display:flex;align-items:flex-start;gap:8px;cursor:pointer;">
          <input id="draft-min-order-49" type="checkbox" style="margin-top:3px;flex-shrink:0;">
          <span>האם המשלוח מתחת לסף ה־$49<br>
            <span style="font-weight:400;color:var(--text-muted);font-size:0.75rem;">סמן אם המוצר מתחת לסף $49</span>
          </span>
        </label>
      </div>
      <div style="margin-bottom:20px;">
        <label style="font-size:0.85rem;font-weight:600;display:flex;align-items:flex-start;gap:8px;cursor:pointer;">
          <input id="draft-voltage-warning" type="checkbox" style="margin-top:3px;flex-shrink:0;">
          <span>אזהרת חשמל / תקע 110V<br>
            <span style="font-weight:400;color:var(--text-muted);font-size:0.75rem;">סמן אם המוצר מתחבר לחשמל או מגיע עם מטען אמריקאי</span>
          </span>
        </label>
      </div>
      <button id="draft-submit-btn" onclick="generateBlogDraft('${asin}')"
        style="width:100%;background:var(--brand,#ff9900);color:#111;border:none;padding:12px;border-radius:10px;font-weight:700;font-size:1rem;cursor:pointer;">
        ✍️ צור דראפט
      </button>
      <div id="draft-status" style="margin-top:14px;font-size:0.85rem;min-height:20px;"></div>
    </div>`;

  modal.addEventListener("click", e => { if (e.target === modal) closeDraftModal(); });
  document.body.appendChild(modal);
  const minOrderCb = document.getElementById("draft-min-order-49");
  const priceHint = document.getElementById("draft-amazon-price-hint");
  minOrderCb.addEventListener("change", () => {
    priceHint.style.display = minOrderCb.checked ? "none" : "";
  });
  document.getElementById("draft-israel-price").focus();
  // focus moves to amazon-price after israel-price if left empty
}

function closeDraftModal() {
  const m = document.getElementById("blog-draft-modal");
  if (m) m.remove();
}

function openEditModal(asin, slug) {
  if (document.getElementById("blog-edit-modal")) return;
  const previewUrl = slug ? `https://www.amzfreeil.com/blog/${slug}.html` : null;

  const modal = document.createElement("div");
  modal.id = "blog-edit-modal";
  modal.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;";
  modal.innerHTML = `
    <div style="background:var(--bg,#fff);border-radius:14px;padding:28px 26px;max-width:480px;width:100%;box-shadow:0 20px 60px rgba(0,0,0,.3);position:relative;" dir="rtl">
      <button onclick="closeEditModal()" style="position:absolute;top:12px;left:16px;background:none;border:none;font-size:1.3rem;cursor:pointer;color:var(--text-muted);">✕</button>
      <p style="font-weight:700;font-size:0.95rem;margin:0 0 4px;">✏️ תיקון טקסט ידני</p>
      <p style="font-size:0.78rem;color:var(--text-muted);margin:0 0 16px;">
        מצא והחלף — לתיקוני כתיב/תרגום קלים, בלי לייצר את הפוסט מחדש.
        ${previewUrl ? `<a href="${previewUrl}" target="_blank" rel="noopener" style="color:var(--brand-deep,#ff6a00);">פתח את הפוסט להעתקת טקסט ←</a>` : ""}
      </p>
      <div style="margin-bottom:14px;">
        <label style="font-size:0.85rem;font-weight:600;display:block;margin-bottom:4px;">הטקסט הקיים (מצא)</label>
        <textarea id="edit-find" rows="3" placeholder="הדבק כאן את הטקסט המדויק לתיקון"
          style="width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:0.9rem;box-sizing:border-box;resize:vertical;font-family:inherit;"></textarea>
      </div>
      <div style="margin-bottom:18px;">
        <label style="font-size:0.85rem;font-weight:600;display:block;margin-bottom:4px;">הטקסט החדש (החלף ב)</label>
        <textarea id="edit-replace" rows="3" placeholder="הטקסט המתוקן"
          style="width:100%;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:0.9rem;box-sizing:border-box;resize:vertical;font-family:inherit;"></textarea>
      </div>
      <button id="edit-submit-btn" onclick="submitBlogEdit('${asin}')"
        style="width:100%;background:var(--brand,#ff9900);color:#111;border:none;padding:12px;border-radius:10px;font-weight:700;font-size:1rem;cursor:pointer;">
        💾 שמור ופרסם
      </button>
      <div id="edit-status" style="margin-top:14px;font-size:0.85rem;min-height:20px;"></div>
      <p style="margin:10px 0 0;font-size:0.72rem;color:var(--text-muted);">⚠️ תיקון זה יידרס אם תלחץ "🔄 עדכן" (יצירה מחדש) על מוצר זה בעתיד.</p>
    </div>`;

  modal.addEventListener("click", e => { if (e.target === modal) closeEditModal(); });
  document.body.appendChild(modal);
  document.getElementById("edit-find").focus();
}

function closeEditModal() {
  const m = document.getElementById("blog-edit-modal");
  if (m) m.remove();
}

async function submitBlogEdit(asin, replaceAll) {
  const find = document.getElementById("edit-find").value;
  const replace = document.getElementById("edit-replace").value;
  const statusEl = document.getElementById("edit-status");
  const btn = document.getElementById("edit-submit-btn");

  if (!find.trim()) {
    statusEl.innerHTML = '<span style="color:var(--error,#c00);">נא להזין את הטקסט הקיים לחיפוש.</span>';
    return;
  }
  if (find === replace) {
    statusEl.innerHTML = '<span style="color:var(--error,#c00);">הטקסט החדש זהה לקיים.</span>';
    return;
  }

  btn.disabled = true;
  btn.textContent = "⏳ שומר...";
  statusEl.innerHTML = '<span style="color:var(--text-muted);">מעדכן את הקובץ בגיטהאב...</span>';

  const res = await apiFetch("/admin/blog-edit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ asin, find, replace, replace_all: !!replaceAll }),
  });

  if (res && res.ok) {
    const data = await res.json();
    const many = data.replacements > 1 ? ` (${data.replacements} מופעים)` : "";
    statusEl.innerHTML = `
      <div style="background:rgba(22,125,70,.08);border:1px solid rgba(22,125,70,.25);border-radius:8px;padding:12px 14px;">
        <p style="margin:0 0 6px;font-weight:700;color:#167d46;">✅ עודכן!${many} (ייתכן שדקה עד שהאתר יתעדכן)</p>
        <a href="${data.preview_url}" target="_blank" rel="noopener" style="font-size:0.82rem;color:var(--brand-deep,#ff6a00);">צפה בפוסט ←</a>
      </div>`;
    btn.textContent = "💾 תיקון נוסף";
    btn.disabled = false;
    document.getElementById("edit-find").value = "";
    document.getElementById("edit-replace").value = "";
    return;
  }

  let msg = "שגיאה בשמירה.";
  let detail = null;
  try {
    const err = await res.json();
    detail = err && err.detail;
    if (typeof detail === "string") msg = detail;
    else if (detail && detail.message) msg = detail.message;
  } catch (e) {}

  // Multiple occurrences: offer a "replace all" button instead of a dead end
  if (detail && detail.multiple) {
    const escFind = String(find).replace(/'/g, "\\'").replace(/"/g, "&quot;");
    statusEl.innerHTML = `
      <div style="background:rgba(200,120,0,.08);border:1px solid rgba(200,120,0,.3);border-radius:8px;padding:12px 14px;">
        <p style="margin:0 0 8px;font-size:0.85rem;">${msg}</p>
        <button onclick="submitBlogEdit('${asin}', true)"
          style="background:#c87800;color:#fff;border:none;padding:7px 16px;border-radius:7px;cursor:pointer;font-weight:700;font-size:0.83rem;">
          🔁 החלף את כל ה-${detail.count} המופעים
        </button>
      </div>`;
    btn.textContent = "💾 שמור ופרסם";
    btn.disabled = false;
    return;
  }

  statusEl.innerHTML = `<span style="color:var(--error,#c00);">${msg}</span>`;
  btn.textContent = "💾 שמור ופרסם";
  btn.disabled = false;
}

function draftProgressHTML() {
  return `<div id="draft-progress-box" style="background:rgba(255,153,0,.12);border:1px solid rgba(255,153,0,.4);border-radius:10px;padding:16px;display:flex;align-items:center;gap:12px;margin-top:4px;">
    <span style="width:24px;height:24px;border:3px solid rgba(255,153,0,.3);border-top-color:#ff9900;border-radius:50%;display:inline-block;animation:draftspin .8s linear infinite;flex-shrink:0;"></span>
    <div>
      <p style="margin:0 0 3px;font-weight:800;font-size:0.95rem;color:#b36b00;">⏳ מכין את הדראפט...</p>
      <p style="margin:0;font-size:0.8rem;color:var(--text-muted);">מייצר תוכן עם Claude ומקמיט לגיטהאב — 30–60 שניות. אל תסגור את החלון.</p>
    </div>
    <style>@keyframes draftspin{to{transform:rotate(360deg)}}</style>
  </div>`;
}

function showDraftProgress(statusEl) {
  statusEl.innerHTML = draftProgressHTML();
  document.getElementById("draft-progress-box")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

// ── Shared draft result rendering ────────────────────────────────────────────
// The three draft entry points (auto / manual / missing-fields) render the same
// outcomes, so the markup and the failure handling live here once.

function draftRepublishedHTML(data) {
  return `
    <div style="background:rgba(22,125,70,.08);border:1px solid rgba(22,125,70,.25);border-radius:8px;padding:12px 14px;">
      <p style="margin:0 0 6px;font-weight:700;color:#167d46;">✅ הפוסט המפורסם עודכן ופורסם מחדש!</p>
      <p style="margin:0 0 8px;font-size:0.82rem;">${data.title || ""}</p>
      <a href="${data.preview_url}" target="_blank" rel="noopener" style="font-size:0.82rem;color:var(--brand-deep,#ff6a00);">צפה בפוסט ←</a>
    </div>`;
}

function draftSuccessHTML(asin, data, note = "") {
  return `
    <div style="background:rgba(22,125,70,.08);border:1px solid rgba(22,125,70,.25);border-radius:8px;padding:12px 14px;">
      <p style="margin:0 0 6px;font-weight:700;color:#167d46;">✅ דראפט נוצר בהצלחה!</p>
      ${note ? `<p style="margin:0 0 8px;font-size:0.78rem;color:var(--text-muted);">${note}</p>` : ""}
      <p style="margin:0 0 8px;font-size:0.82rem;">${data.title || ""}</p>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-bottom:8px;">
        <button id="modal-publish-btn" onclick="publishBlogDraft('${asin}','${data.slug}',this)"
          style="background:#167d46;color:#fff;border:none;padding:7px 18px;border-radius:7px;cursor:pointer;font-weight:700;font-size:0.85rem;">
          🚀 פרסם עכשיו
        </button>
      </div>
    </div>`;
}

// Swap a candidate card's actions to the "draft ready" state.
function markCardAsDrafted(asin, data) {
  const row = document.querySelector(`[data-asin="${asin}"]`);
  const actionsEl = row?.querySelector(".blog-card-actions");
  if (!actionsEl) return;
  // The card now has a draft, so it is no longer a batch candidate.
  const selectBox = row.querySelector(".blog-batch-select");
  if (selectBox) { selectBox.remove(); updateBatchBar(); }
  actionsEl.innerHTML = `
    <button onclick="publishBlogDraft('${asin}','${data.slug}',this)"
      style="background:#167d46;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-weight:600;font-size:0.82rem;white-space:nowrap;">
      🚀 פרסם
    </button>
    <label style="display:flex;align-items:center;gap:4px;font-size:0.76rem;color:var(--text-muted);cursor:pointer;white-space:nowrap;">
      <input type="checkbox" class="blog-publish-select" data-asin="${asin}" data-slug="${data.slug}" onchange="togglePublishSelect(this)" style="cursor:pointer;" />
      לפרסום מרוכז
    </label>
    <label style="display:flex;align-items:center;gap:5px;font-size:0.78rem;color:var(--text-muted);cursor:pointer;white-space:nowrap;">
      <input type="checkbox" class="blog-dismiss-cb" onchange="setBlogDismissed('${asin}', this.checked, this.closest('[data-asin]'))" style="cursor:pointer;" />
      בטל מועמדות
    </label>`;
}

function renderMissingFieldsForm(asin, statusEl, detail) {
  statusEl.innerHTML = `
    <div style="background:rgba(200,0,0,.06);border:1px solid rgba(200,0,0,.2);border-radius:8px;padding:14px 16px;">
      <p style="margin:0 0 10px;font-weight:700;color:#c00;">⚠️ חסרים מותג/קטגוריה ב-Amazon API</p>
      <p style="margin:0 0 12px;font-size:0.83rem;color:var(--text-muted);">כותרת ומפרט נשלפו בהצלחה — נא להשלים ידנית רק את השדות החסרים:</p>
      ${detail.missing_brand ? `
      <label style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:4px;">מותג (brand)</label>
      <input id="manual-brand" type="text" placeholder="למשל: Samsung"
        style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:0.83rem;margin-bottom:10px;" />` : ""}
      ${detail.missing_category ? `
      <label style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:4px;">קטגוריה (category)</label>
      <input id="manual-category" type="text" placeholder="למשל: Electronics"
        style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:0.83rem;margin-bottom:10px;" />` : ""}
      <button onclick="generateBlogDraftMissingFields('${asin}')"
        style="background:var(--brand);color:#111;border:none;padding:8px 18px;border-radius:7px;cursor:pointer;font-weight:700;font-size:0.85rem;">
        ✍️ צור דראפט עם נתונים ידניים
      </button>
    </div>`;
}

function renderBlockedForm(asin, statusEl) {
  statusEl.innerHTML = `
    <div style="background:rgba(200,0,0,.06);border:1px solid rgba(200,0,0,.2);border-radius:8px;padding:14px 16px;">
      <p style="margin:0 0 10px;font-weight:700;color:#c00;">⚠️ ASIN חסום ב-Amazon API</p>
      <p style="margin:0 0 12px;font-size:0.83rem;color:var(--text-muted);">העתק את הכותרת ונקודות המפרט מדף המוצר באמזון והדבק כאן:</p>
      <label style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:4px;">כותרת המוצר (title)</label>
      <input id="manual-title" type="text" placeholder="Sony MDR-MV1 Open Back Reference Monitor Headphones"
        style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:0.83rem;margin-bottom:10px;" />
      <label style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:4px;">נקודות מפרט (כל נקודה בשורה נפרדת)</label>
      <textarea id="manual-features" rows="6" placeholder="Studio Monitor Sound for Mixing &amp; Mastering&#10;Wide frequency response 5Hz–80 kHz&#10;Open Back Design with HD driver units&#10;..."
        style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:0.83rem;resize:vertical;margin-bottom:10px;"></textarea>
      <label style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:4px;">קישור תמונה (image URL) <span style="font-weight:400;color:#c00;">— חשוב! בלי זה המוצר יעלה בלי תמונה</span></label>
      <input id="manual-image" type="url" placeholder="https://m.media-amazon.com/images/I/....jpg"
        style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:0.83rem;margin-bottom:4px;" />
      <p style="margin:0 0 10px;font-size:0.76rem;color:var(--text-muted);">בדף המוצר באמזון — קליק ימני על התמונה הראשית → "העתק כתובת תמונה" (Copy image address).</p>
      <label style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:4px;">מותג (brand) <span style="font-weight:400;color:var(--text-muted);">— אופציונלי</span></label>
      <input id="manual-brand" type="text" placeholder="למשל: Samsung"
        style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:0.83rem;margin-bottom:10px;" />
      <label style="display:block;font-size:0.82rem;font-weight:600;margin-bottom:4px;">קטגוריה (category) <span style="font-weight:400;color:var(--text-muted);">— אופציונלי</span></label>
      <input id="manual-category" type="text" placeholder="למשל: Electronics"
        style="width:100%;box-sizing:border-box;padding:7px 10px;border:1px solid var(--border);border-radius:6px;font-size:0.83rem;margin-bottom:10px;" />
      <button onclick="generateBlogDraftManual('${asin}')"
        style="background:var(--brand);color:#111;border:none;padding:8px 18px;border-radius:7px;cursor:pointer;font-weight:700;font-size:0.85rem;">
        ✍️ צור דראפט עם נתונים ידניים
      </button>
    </div>`;
}

function resetDraftBtn(btn, label) {
  if (btn) { btn.disabled = false; btn.textContent = label; }
}

/**
 * Render a failed draft attempt.
 *
 * `res` is null when the response never arrived (connection dropped, edge
 * timeout). The work often finished server-side anyway, so before crying wolf we
 * ask the backend whether a draft row appeared after `startedAt`.
 *
 * `showManualForm` lets the primary entry point offer its blocked/missing-fields
 * recovery forms; the manual entry points pass false and just show the message.
 */
async function handleDraftFailure(asin, statusEl, btn, res, startedAt, showManualForm = false) {
  let errMsg = "שגיאה בייצור הדראפט.";
  let detail = null;
  if (res) {
    try { detail = (await res.json()).detail; } catch (_) {}
    if (typeof detail === "string") errMsg = detail;
  }

  if (showManualForm && detail && typeof detail === "object") {
    if (detail.missing_fields) { renderMissingFieldsForm(asin, statusEl, detail); resetDraftBtn(btn, "✍️ נסה שוב"); return; }
    if (detail.blocked) { renderBlockedForm(asin, statusEl); resetDraftBtn(btn, "✍️ נסה שוב"); return; }
  }

  // Recover when the response carries no usable error: either it never arrived
  // (connection dropped) or it is an edge-generated 5xx page (Railway returns an
  // HTML "Application failed to respond" while our worker keeps going). In both
  // cases the draft may well have been created.
  if (!res || (res.status >= 500 && !detail)) {
    errMsg = "לא התקבלה תגובה מהשרת (ייתכן timeout).";
    // The blip that ate the POST response usually eats this lookup too, so retry
    // a few times before concluding the draft was never created.
    let found = null;
    for (let attempt = 0; attempt < 3 && !found; attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, 2500));
      try {
        const check = await apiFetch(`/admin/blog-draft/${asin}`, { rawServerErrors: true });
        if (check && check.ok) {
          const d = await check.json();
          if (d.exists) found = d;
          else break;  // server answered clearly: no draft, no point retrying
        }
      } catch (_) {}
    }

    if (found && found.created_at && new Date(found.created_at) >= new Date(startedAt)) {
      statusEl.innerHTML = draftSuccessHTML(asin, found, "התגובה מהשרת לא הגיעה, אבל הדראפט אכן נוצר — אין צורך לנסות שוב.");
      markCardAsDrafted(asin, found);
      resetDraftBtn(btn, "✍️ צור דראפט נוסף");
      return;
    }
    if (found) {
      statusEl.innerHTML = `
        <div style="background:rgba(255,153,0,.08);border:1px solid rgba(255,153,0,.35);border-radius:8px;padding:12px 14px;">
          <p style="margin:0 0 6px;font-weight:700;color:#a86400;">⚠️ ${errMsg}</p>
          <p style="margin:0;font-size:0.82rem;">קיים דראפט קודם למוצר הזה (${found.title || found.slug}) — אפשר לפרסם אותו או לייצר מחדש.</p>
        </div>`;
      resetDraftBtn(btn, "✍️ צור מחדש");
      return;
    }
  }

  statusEl.innerHTML = `<span style="color:var(--error,#c00);">❌ ${errMsg}</span>`;
  resetDraftBtn(btn, "✍️ נסה שוב");
}

async function generateBlogDraft(asin) {
  const israelPriceRaw = document.getElementById("draft-israel-price").value.trim();
  const israelPrice = israelPriceRaw !== "" ? parseFloat(israelPriceRaw) : null;
  const amazonPrice = parseFloat(document.getElementById("draft-amazon-price").value);

  if (!amazonPrice) {
    document.getElementById("draft-status").innerHTML = '<span style="color:var(--error,#c00);">נא למלא את מחיר האמזון.</span>';
    return;
  }
  if (israelPrice !== null && amazonPrice >= israelPrice) {
    document.getElementById("draft-status").innerHTML = '<span style="color:var(--error,#c00);">מחיר ישראל חייב להיות גבוה ממחיר אמזון.</span>';
    return;
  }

  const btn = document.getElementById("draft-submit-btn");
  const statusEl = document.getElementById("draft-status");
  btn.disabled = true;
  btn.textContent = "⏳ מייצר... (30-60 שניות)";
  showDraftProgress(statusEl);

  const startedAt = new Date().toISOString();
  let res = null;
  try {
    res = await apiFetch("/admin/blog-draft", {
      method: "POST",
      rawServerErrors: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asin, israel_price: israelPrice, amazon_price: amazonPrice, min_order_49: !!document.getElementById("draft-min-order-49")?.checked, voltage_warning: !!document.getElementById("draft-voltage-warning")?.checked }),
    });
  } catch (_) {}

  if (res && res.ok) {
    const data = await res.json();
    if (data.republished) {
      statusEl.innerHTML = draftRepublishedHTML(data);
      resetDraftBtn(btn, "✍️ עדכן שוב");
      loadBlogPublished();
      return;
    }
    statusEl.innerHTML = draftSuccessHTML(asin, data);
    resetDraftBtn(btn, "✍️ צור דראפט נוסף");
    markCardAsDrafted(asin, data);
  } else {
    await handleDraftFailure(asin, statusEl, btn, res, startedAt, true);
  }
}

async function generateBlogDraftManual(asin) {
  const title = document.getElementById("manual-title")?.value.trim();
  const featuresRaw = document.getElementById("manual-features")?.value.trim();
  if (!title || !featuresRaw) { alert("נא למלא כותרת ונקודות מפרט"); return; }
  const features = featuresRaw.split("\n").map(l => l.trim()).filter(Boolean);
  const brand = document.getElementById("manual-brand")?.value.trim() || "";
  const category = document.getElementById("manual-category")?.value.trim() || "";
  const image = document.getElementById("manual-image")?.value.trim() || "";
  if (!image && !confirm("לא הוזן קישור תמונה — המוצר יעלה בלי תמונה. להמשיך בכל זאת?")) return;

  const israelPriceRaw = document.getElementById("draft-israel-price")?.value.trim();
  const israelPrice = israelPriceRaw !== "" ? parseFloat(israelPriceRaw) : null;
  const amazonPrice = parseFloat(document.getElementById("draft-amazon-price")?.value);

  const statusEl = document.getElementById("draft-status");
  showDraftProgress(statusEl);

  const startedAt = new Date().toISOString();
  let res = null;
  try {
    res = await apiFetch("/admin/blog-draft", {
      method: "POST",
      rawServerErrors: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asin, israel_price: israelPrice, amazon_price: amazonPrice, manual_title: title, manual_features: features, manual_brand: brand, manual_category: category, manual_image: image, min_order_49: !!document.getElementById("draft-min-order-49")?.checked, voltage_warning: !!document.getElementById("draft-voltage-warning")?.checked }),
    });
  } catch (_) {}

  if (res && res.ok) {
    const data = await res.json();
    if (data.republished) {
      statusEl.innerHTML = draftRepublishedHTML(data);
      loadBlogPublished();
      return;
    }
    statusEl.innerHTML = draftSuccessHTML(asin, data);
    markCardAsDrafted(asin, data);
  } else {
    await handleDraftFailure(asin, statusEl, null, res, startedAt);
  }
}

async function generateBlogDraftMissingFields(asin) {
  const brand = document.getElementById("manual-brand")?.value.trim() || "";
  const category = document.getElementById("manual-category")?.value.trim() || "";

  const israelPriceRaw = document.getElementById("draft-israel-price")?.value.trim();
  const israelPrice = israelPriceRaw !== "" ? parseFloat(israelPriceRaw) : null;
  const amazonPrice = parseFloat(document.getElementById("draft-amazon-price")?.value);

  const statusEl = document.getElementById("draft-status");
  showDraftProgress(statusEl);

  const startedAt = new Date().toISOString();
  let res = null;
  try {
    res = await apiFetch("/admin/blog-draft", {
      method: "POST",
      rawServerErrors: true,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ asin, israel_price: israelPrice, amazon_price: amazonPrice, manual_brand: brand, manual_category: category, min_order_49: !!document.getElementById("draft-min-order-49")?.checked, voltage_warning: !!document.getElementById("draft-voltage-warning")?.checked }),
    });
  } catch (_) {}

  if (res && res.ok) {
    const data = await res.json();
    if (data.republished) {
      statusEl.innerHTML = draftRepublishedHTML(data);
      loadBlogPublished();
      return;
    }
    statusEl.innerHTML = draftSuccessHTML(asin, data);
    markCardAsDrafted(asin, data);
  } else {
    await handleDraftFailure(asin, statusEl, null, res, startedAt);
  }
}

function publishBlogDraft(asin, slug, btn) {
  showScheduleDialog({
    title: '🚀 פרסום פוסט',
    hint: 'noindex יוסר והפוסט יהיה גלוי לגוגל. אפשר לקבוע זמן שידור לטלגרם/פייסבוק/אינסטגרם — השאר ריק לתזמון אוטומטי.',
    label: 'זמן שידור (אופציונלי)',
    value: '',
    optional: true,
    confirmText: 'פרסם',
    onConfirm: (val) => doPublishBlogDraft(asin, slug, btn, val),
  });
}

async function doPublishBlogDraft(asin, slug, btn, scheduledAt) {
  const origText = btn.textContent;
  btn.disabled = true;
  btn.textContent = "⏳ מפרסם...";

  const res = await apiFetch("/admin/blog-publish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ asin, slug, scheduled_at: scheduledAt || null }),
  });

  if (res && res.ok) {
    const data = await res.json();
    if (data.social_warnings && data.social_warnings.length) {
      alert(`⚠️ ${data.social_warnings.join("\n⚠️ ")}`);
    }
    closeDraftModal();
    markCardAsPublished(asin, data.url);
  } else {
    let errMsg = "שגיאה בפרסום.";
    try { const d = await res.json(); errMsg = d.detail || errMsg; } catch (_) {}
    alert(`❌ ${errMsg}`);
    btn.disabled = false;
    btn.textContent = origText;
  }
}

function markCardAsPublished(asin, url) {
  blogPublishSel.delete(asin);
  const row = document.querySelector(`[data-asin="${asin}"]`);
  if (!row) return;
  const actionsEl = row.querySelector(".blog-card-actions");
  if (actionsEl) {
    actionsEl.innerHTML = `
      <span style="color:#167d46;font-weight:700;font-size:0.82rem;">✅ פורסם</span>
      <a href="${url}" target="_blank" rel="noopener"
        style="font-size:0.76rem;color:var(--text-muted);">פתח פוסט ←</a>`;
  }
  row.style.opacity = "0.45";
  updatePublishBar();
}

// ── Batch publish: all selected drafts go out in ONE www commit ───────────────
// One commit = one Vercel deploy (Hobby plan: 100/day), however many posts.
// Selection lives in memory (asin -> slug), not in the DOM, so it survives
// switching origin tabs / categories / filters and one commit can carry drafts
// picked from all of them.
const blogPublishSel = new Map();

function togglePublishSelect(cb) {
  if (cb.checked) blogPublishSel.set(cb.dataset.asin, cb.dataset.slug);
  else blogPublishSel.delete(cb.dataset.asin);
  updatePublishBar();
}

function selectedPublishDrafts() {
  // Drop picks whose draft is gone (published elsewhere / list reloaded without it).
  if (blogAllCandidates.length) {
    const drafts = new Set(blogAllCandidates.filter(c => c.has_draft).map(c => c.asin));
    for (const asin of blogPublishSel.keys()) {
      if (!drafts.has(asin) && !document.querySelector(`.blog-publish-select[data-asin="${asin}"]`)) blogPublishSel.delete(asin);
    }
  }
  return Array.from(blogPublishSel, ([asin, slug]) => ({ asin, slug }));
}

function updatePublishBar() {
  const listEl = document.getElementById("blog-candidates-list");
  if (!listEl) return;
  let bar = document.getElementById("blog-publish-bar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "blog-publish-bar";
    bar.style.cssText = "display:none;align-items:center;gap:12px;padding:10px 14px;margin-bottom:10px;border-radius:8px;background:rgba(22,125,70,.08);border:1px solid rgba(22,125,70,.35);position:sticky;top:0;z-index:5;";
    listEl.parentNode.insertBefore(bar, listEl);
  }
  const selected = selectedPublishDrafts();
  if (!selected.length) { bar.style.display = "none"; bar.innerHTML = ""; return; }
  bar.style.display = "flex";
  bar.innerHTML = `
    <span style="font-weight:700;font-size:0.88rem;">${selected.length} דראפטים לפרסום${hiddenNote(selected)}</span>
    <button id="blog-publish-batch-btn" onclick="publishSelectedDrafts(this)"
      style="background:#167d46;color:#fff;border:none;padding:7px 16px;border-radius:7px;cursor:pointer;font-weight:700;font-size:0.85rem;">
      🚀 פרסם נבחרים (${selected.length})
    </button>
    <span style="font-size:0.76rem;color:var(--text-muted);">קומיט אחד · שידור לרשתות בתזמון אוטומטי</span>
    <button onclick="clearPublishSelection()"
      style="background:none;border:none;color:var(--text-muted);font-size:0.8rem;cursor:pointer;text-decoration:underline;">
      נקה בחירה
    </button>`;
}

// "(2 בלשוניות אחרות)" — picks not on screen still go out with the batch.
function hiddenNote(selected) {
  const hidden = selected.filter(i => !document.querySelector(`.blog-publish-select[data-asin="${i.asin}"]`)).length;
  return hidden ? ` <span style="font-weight:500;color:var(--text-muted);">(${hidden} בלשוניות אחרות)</span>` : "";
}

function clearPublishSelection() {
  blogPublishSel.clear();
  document.querySelectorAll(".blog-publish-select:checked").forEach(cb => { cb.checked = false; });
  updatePublishBar();
}

async function publishSelectedDrafts(btn) {
  const items = selectedPublishDrafts();
  if (!items.length || btn.disabled) return;
  if (!confirm(`לפרסם ${items.length} פוסטים בקומיט אחד?`)) return;
  btn.disabled = true;
  btn.textContent = `⏳ מפרסם ${items.length}...`;

  const res = await apiFetch("/admin/blog-publish/batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items }),
  });

  if (res && res.ok) {
    const data = await res.json();
    const warnings = [];
    for (const r of data.results) {
      markCardAsPublished(r.asin, r.url);
      (r.social_warnings || []).forEach(w => warnings.push(`${r.asin}: ${w}`));
    }
    alert(`✅ פורסמו ${data.published} פוסטים בקומיט אחד.` + (warnings.length ? `\n\n⚠️ ${warnings.join("\n⚠️ ")}` : ""));
    updatePublishBar();
  } else {
    let errMsg = "שגיאה בפרסום — שום פוסט לא פורסם.";
    try { const d = await res.json(); errMsg = d.detail || errMsg; } catch (_) {}
    alert(`❌ ${errMsg}`);
    btn.disabled = false;
    btn.textContent = `🚀 פרסם נבחרים (${items.length})`;
  }
}


// ── Product videos review ─────────────────────────────────────────────────────
// Scanner-collected product videos; admin marks each one ok/bad. Amazon's CDN
// sends Access-Control-Allow-Origin: *, so HLS plays via hls.js (Chrome has no
// native HLS) and mp4 plays directly.
let _videoStatus = "pending";
let _videoProducts = [];
let _videoCategory = null;
let _videoMinPrice = 0;
let _videoMaxPrice = null;
let _hlsLoading = null;
const _hlsPlayers = [];

function _vEsc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[c]));
}

function _loadHls() {
  if (window.Hls) return Promise.resolve();
  if (_hlsLoading) return _hlsLoading;
  _hlsLoading = new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js";
    s.onload = resolve;
    s.onerror = () => { _hlsLoading = null; reject(new Error("hls.js failed to load")); };
    document.head.appendChild(s);
  });
  return _hlsLoading;
}

function _attachPlayer(video) {
  const url = video.dataset.src;
  if (/\.m3u8(\?|$)/.test(url) && !video.canPlayType("application/vnd.apple.mpegurl")) {
    _loadHls().then(() => {
      if (!window.Hls || !Hls.isSupported()) return;
      // Player is built only on "▶ צפה", so load right away and start playing once the manifest is in.
      const hls = new Hls({ enableWorker: false });
      hls.on(Hls.Events.MANIFEST_PARSED, () => { video.play().catch(() => {}); });
      hls.on(Hls.Events.ERROR, (_e, d) => {
        if (!d.fatal) return;
        try { hls.destroy(); } catch (e) {}
        if (!video.nextElementSibling) video.insertAdjacentHTML("afterend",
          `<div style="color:#b91c1c;font-size:.8rem;margin-top:4px">הסרטון לא נטען (${_vEsc(d.details || d.type)}) — פתח בכרטיסייה</div>`);
      });
      hls.loadSource(url);
      hls.attachMedia(video);
      _hlsPlayers.push(hls);
    }).catch(() => {
      video.insertAdjacentHTML("afterend", '<div style="color:#b91c1c;font-size:.8rem">הנגן לא נטען — פתח בכרטיסייה</div>');
    });
  } else {
    video.src = url;
    video.play().catch(() => {});
  }
}

function _videoCounts(c) {
  return `${c.pending} ממתינים · ${c.ok} מתאימים · ${c.bad} נפסלו`;
}

async function loadVideosTab(status) {
  _videoStatus = status || "pending";
  // Same underline sub-tab look as the blog tab's sub-tabs.
  document.querySelectorAll("#videos-filter [data-vstatus]").forEach(b => {
    const on = b.dataset.vstatus === _videoStatus;
    Object.assign(b.style, {
      background: "none", border: "none", borderBottom: `2px solid ${on ? "var(--brand)" : "transparent"}`,
      padding: "9px 4px", marginLeft: "18px", cursor: "pointer", fontWeight: "700", fontSize: "0.9rem",
      color: on ? "var(--text)" : "var(--text-muted)", borderRadius: "0",
    });
  });
  const statusEl = document.getElementById("videos-status");
  const list = document.getElementById("videos-list");
  if (statusEl) statusEl.textContent = "טוען...";
  list.innerHTML = "";
  const res = await apiFetch(`/admin/videos?status=${_videoStatus}`);
  if (!res) return;
  if (!res.ok) { if (statusEl) statusEl.textContent = "שגיאה בטעינה"; return; }
  const data = await res.json();
  const badge = document.getElementById("videos-pending-badge");
  if (badge) badge.textContent = data.counts.pending ? `(${data.counts.pending})` : "";
  if (statusEl) statusEl.textContent = _videoCounts(data.counts);
  _videoProducts = data.products;
  _videoCategory = null;
  applyVideoFilters();
}

// Price range + category chips — same logic and look as the blog candidates filters.
function _videoPriceFiltered() {
  return _videoProducts.filter(p => (p.price_ils || 0) >= _videoMinPrice && (_videoMaxPrice == null || (p.price_ils || 0) <= _videoMaxPrice));
}

function applyVideoFilters() {
  const priced = _videoPriceFiltered();
  buildVideoCategoryFilters(priced);
  renderVideoList(_videoCategory ? priced.filter(p => blogCategoryFor(p) === _videoCategory) : priced);
}

function applyVideoPriceFilter() {
  const minVal = parseFloat(document.getElementById("videos-price-min")?.value);
  const maxVal = parseFloat(document.getElementById("videos-price-max")?.value);
  _videoMinPrice = Number.isFinite(minVal) && minVal >= 0 ? minVal : 0;
  _videoMaxPrice = Number.isFinite(maxVal) && maxVal >= 0 ? maxVal : null;
  _videoCategory = null;
  applyVideoFilters();
}

function applyVideoCategoryFilter(cat) {
  _videoCategory = cat;
  applyVideoFilters();
}

function buildVideoCategoryFilters(products) {
  const wrap = document.getElementById("videos-category-filters");
  if (!wrap) return;
  const counts = {}, catHe = {};
  products.forEach(p => {
    const cat = blogCategoryFor(p);
    if (!cat) return;
    counts[cat] = (counts[cat] || 0) + 1;
    if (p.category_he && !catHe[cat]) catHe[cat] = p.category_he;
  });
  const cats = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  if (!cats.length) { wrap.innerHTML = ""; return; }
  const btnStyle = (active) => `background:${active ? "var(--brand)" : "var(--surface)"};color:${active ? "#111" : "inherit"};border:1px solid var(--border);padding:6px 12px;border-radius:16px;cursor:pointer;font-size:0.8rem;font-weight:${active ? 700 : 500};white-space:nowrap;`;
  wrap.innerHTML = `<button onclick="applyVideoCategoryFilter(null)" style="${btnStyle(_videoCategory === null)}">הכל (${products.length})</button>`
    + cats.map(cat => `<button onclick="applyVideoCategoryFilter('${cat.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}')" style="${btnStyle(_videoCategory === cat)}">${_vEsc(BLOG_CATEGORY_LABELS[cat] || catHe[cat] || cat)} (${counts[cat]})</button>`).join("");
}

// Drops a product from the in-memory list after its last shown video was decided, so the chip counts stay right.
function _dropVideoProduct(productId) {
  _videoProducts = _videoProducts.filter(p => p.id !== productId);
  buildVideoCategoryFilters(_videoPriceFiltered());
}

function renderVideoList(products) {
  while (_hlsPlayers.length) { try { _hlsPlayers.pop().destroy(); } catch (e) {} }
  const list = document.getElementById("videos-list");
  if (!products.length) {
    list.innerHTML = `<div style="color:var(--text-muted); padding:20px 0;">${_videoProducts.length ? "אין מוצרים בסינון הזה." : "אין סרטונים בסטטוס הזה כרגע."}</div>`;
    return;
  }
  // One blog-style row per product (product image), its videos as compact lines inside the card.
  const link = "background:none;border:none;padding:0;font-size:0.76rem;color:var(--text-muted);cursor:pointer;text-decoration:underline;";
  const sep = `<span style="color:var(--border);font-size:0.76rem;">|</span>`;
  list.innerHTML = products.map(p => {
    const img = p.image_url
      ? `<img src="${_vEsc(p.image_url.replace(/\._S[XL]\d+_\./g, "._SL400_."))}" alt="" style="width:52px;height:52px;object-fit:contain;border-radius:6px;border:1px solid var(--border);background:#fff;flex-shrink:0;">`
      : `<div style="width:52px;height:52px;border-radius:6px;border:1px solid var(--border);background:var(--surface);flex-shrink:0;"></div>`;
    const meta = [
      `<span dir="ltr">${_vEsc(p.asin)}</span>`,
      p.price_ils ? `₪${Math.round(p.price_ils).toLocaleString()}` : "",
      _vEsc(p.amazon_category || ""),
    ].filter(Boolean).join(" &nbsp;·&nbsp; ");
    const free = p.last_status === "FREE" ? `<span style="color:var(--success);font-weight:600;">&nbsp;·&nbsp;FREE ✓</span>` : "";
    const lines = p.videos.map(v => {
      const verdictTag = v.status === "ok" ? ` &nbsp;·&nbsp; <span style="color:var(--success);font-weight:600;">✓ מתאים</span>`
        : v.status === "bad" ? ` &nbsp;·&nbsp; <span style="color:var(--error,#c00);font-weight:600;">✗ נפסל</span>` : "";
      return `
        <div data-vcard data-src="${_vEsc(v.url)}" style="border-top:1px solid var(--border);padding-top:8px;margin-top:8px;transition:opacity .2s;">
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <div style="flex:1;min-width:180px;font-size:0.82rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" dir="auto" title="${_vEsc(v.title || "")}">
              🎥 ${_vEsc(v.title || "(ללא כותרת)")}${v.duration ? ` <span style="color:var(--text-muted);">· ${_vEsc(v.duration)}</span>` : ""}${verdictTag}
            </div>
            <div style="display:flex;gap:8px;align-items:center;flex-shrink:0;">
              <button onclick="toggleVideoPlayer(this)" style="${link}">▶ צפה</button>${sep}
              <button onclick="navigator.clipboard.writeText(this.closest('[data-vcard]').dataset.src)" style="${link}">העתק קישור</button>${sep}
              <a href="${_vEsc(v.url)}" target="_blank" rel="noopener" style="font-size:0.76rem;color:var(--text-muted);">פתח ←</a>
              ${v.status !== "pending" ? `${sep}<button onclick="reviewVideo(this, ${p.id}, 'pending')" style="${link}">↺ בטל החלטה</button>` : ""}
              ${v.status !== "ok" ? `<button onclick="reviewVideo(this, ${p.id}, 'ok')"
                style="background:#167d46;color:#fff;border:none;padding:4px 12px;border-radius:6px;cursor:pointer;font-weight:600;font-size:0.78rem;white-space:nowrap;">✓ מתאים</button>` : ""}
              ${v.status !== "bad" ? `<button onclick="reviewVideo(this, ${p.id}, 'bad')"
                style="background:#fff;color:var(--error,#c00);border:1px solid var(--error,#c00);padding:4px 12px;border-radius:6px;cursor:pointer;font-weight:600;font-size:0.78rem;white-space:nowrap;">✗ לא מתאים</button>` : ""}
            </div>
          </div>
          <div data-vplayer style="display:none;margin-top:8px;"></div>
        </div>`;
    }).join("");
    return `
      <div data-vproduct style="padding:12px 14px;border:1px solid var(--border);border-radius:8px;margin-bottom:8px;background:var(--surface);transition:opacity .2s;">
        <div style="display:flex;align-items:center;gap:12px;">
          ${img}
          <div style="flex:1;min-width:0;">
            <div style="font-weight:600;font-size:0.9rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${_vEsc(p.name)}">
              <a href="${_vEsc(p.url)}" target="_blank" rel="noopener" style="color:inherit;text-decoration:none;" onmouseover="this.style.textDecoration='underline'" onmouseout="this.style.textDecoration='none'">${_vEsc(p.name)}</a>
            </div>
            <div style="font-size:0.8rem;color:var(--text-muted);margin-top:2px;">${meta}${free}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex-shrink:0;">
            ${p.videos.some(v => v.status !== "bad") ? `<button onclick="rejectVideoProduct(this, ${p.id})"
              style="background:#dc2626;color:#fff;border:none;padding:6px 14px;border-radius:6px;cursor:pointer;font-weight:600;font-size:0.82rem;white-space:nowrap;">✗ מוצר לא מתאים</button>` : ""}
            <div data-vcount style="font-size:0.8rem;color:var(--text-muted);white-space:nowrap;">🎥 ${p.videos.length} סרטונים</div>
          </div>
        </div>
        ${lines}
      </div>`;
  }).join("");
}

// The player is built only when the admin opens it — keeps the list as light as the blog list.
function toggleVideoPlayer(btn) {
  const card = btn.closest("[data-vcard]");
  const box = card.querySelector("[data-vplayer]");
  if (box.style.display !== "none") {
    const vid = box.querySelector("video");
    if (vid) vid.pause();
    box.style.display = "none";
    btn.textContent = "▶ צפה";
    return;
  }
  if (!box.firstChild) {
    box.innerHTML = `<video controls playsinline data-src="${_vEsc(card.dataset.src)}"
      style="width:100%;max-width:480px;max-height:300px;background:#000;border-radius:6px;display:block;"></video>`;
    _attachPlayer(box.querySelector("video"));
  }
  box.style.display = "block";
  btn.textContent = "■ סגור";
}

// Rejects every video shown for this product in one go (same per-video verdict as "✗ לא מתאים").
async function rejectVideoProduct(btn, productId) {
  const product = btn.closest("[data-vproduct]");
  const cards = Array.from(product.querySelectorAll("[data-vcard]"));
  if (!confirm(`לסמן את כל ${cards.length} הסרטונים של המוצר כלא מתאימים?`)) return;
  btn.disabled = true;
  const results = await Promise.all(cards.map(c => apiFetch(`/admin/products/${productId}/video-review`, {
    method: "POST", body: JSON.stringify({ url: c.dataset.src, verdict: "bad" }),
  })));
  if (results.some(r => !r || !r.ok)) { alert("חלק מהסרטונים לא נשמרו"); loadVideosTab(_videoStatus); return; }
  if (_videoStatus !== "pending") { loadVideosTab(_videoStatus); return; }
  product.style.opacity = "0";
  setTimeout(() => {
    product.remove();
    _dropVideoProduct(productId);
    const badge = document.getElementById("videos-pending-badge");
    if (badge) {
      const n = Math.max(0, (parseInt((badge.textContent || "").replace(/\D/g, ""), 10) || 0) - cards.length);
      badge.textContent = n ? `(${n})` : "";
    }
  }, 200);
}

async function reviewVideo(btn, productId, verdict) {
  const card = btn.closest("[data-vcard]");
  const url = card.dataset.src;
  btn.disabled = true;
  const res = await apiFetch(`/admin/products/${productId}/video-review`, {
    method: "POST", body: JSON.stringify({ url, verdict }),
  });
  if (!res || !res.ok) { btn.disabled = false; alert("שמירה נכשלה"); return; }
  if (_videoStatus === "all") { loadVideosTab("all"); return; }
  card.style.transition = "opacity .2s";
  card.style.opacity = "0";
  setTimeout(() => {
    const product = card.closest("[data-vproduct]");
    card.remove();
    const left = product.querySelectorAll("[data-vcard]").length;
    const mem = _videoProducts.find(p => p.id === productId);
    if (mem) mem.videos = mem.videos.filter(v => v.url !== url);
    if (!left) { product.remove(); _dropVideoProduct(productId); }
    else product.querySelector("[data-vcount]").textContent = `🎥 ${left} סרטונים`;
    const badge = document.getElementById("videos-pending-badge");
    if (badge && (_videoStatus === "pending" || verdict === "pending")) {
      const cur = parseInt((badge.textContent || "").replace(/\D/g, ""), 10) || 0;
      const n = Math.max(0, cur + (verdict === "pending" ? 1 : -1));
      badge.textContent = n ? `(${n})` : "";
    }
  }, 200);
}
