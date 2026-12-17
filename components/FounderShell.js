'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase, APP_NAME } from '../lib/supabase';
import { money, num, dateTime } from '../lib/format';
import Logo from './Logo';

const TABS = [
  ['companies', '🏢', 'الشركات'],
  ['manage', '🛠️', 'الإدارة'],
];

const STATES = {
  active:    ['نشط', 'ok'],
  expiring:  ['قريب الانتهاء', 'warn'],
  ended:     ['الاشتراك منتهي', 'danger'],
  suspended: ['موقوف', 'danger'],
};

function randPass() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 10 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
}

const dayStr = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

// لوحة المؤسس — المرحلة5: شركات + اشتراكات + إيقاف (بدون مبيعات — spec §3.1)
export default function FounderShell({ session, ctx }) {
  const [tab, setTab] = useState('companies');
  const [home, setHome] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [renewFor, setRenewFor] = useState(null);
  const [pwFor, setPwFor] = useState(null);
  const [delFor, setDelFor] = useState(null);
  const [delConfirm, setDelConfirm] = useState('');
  const [renewals, setRenewals] = useState(undefined);
  const [contacts, setContacts] = useState({}); // tenant_id → contact_name/phone
  const [openId, setOpenId] = useState(null); // تفاصيل الشركة المفتوحة

  const loadHome = useCallback(() => {
    supabase.rpc('founder_home').then(({ data, error }) => {
      if (error) return setErr(error.message);
      if (data && data.error) return setErr('الحساب ده مش مؤسس.');
      setHome(data);
    });
    // بيانات صاحب الشركة (اسم/تليفون) — tenants يقرأها المؤسس مباشرة
    supabase
      .from('tenants')
      .select('id, contact_name, contact_phone')
      .then(({ data, error }) => {
        if (error || !data) return;
        const m = {};
        data.forEach((r) => { m[r.id] = r; });
        setContacts(m);
      });
  }, []);

  useEffect(() => {
    loadHome();
  }, [loadHome]);

  useEffect(() => {
    if (tab !== 'manage') return;
    supabase
      .from('subscription_renewals')
      .select('id, tenant_id, until_date, amount, note, created_at')
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data, error }) => setRenewals(error ? [] : data || []));
  }, [tab]);

  const k = (home && home.kpis) || {};
  const companies = (home && home.companies) || [];
  const nameOf = (id) => (companies.find((c) => c.id === id) || {}).name || '—';

  async function setStatus(t, status) {
    setErr('');
    setMsg('');
    if (status === 'suspended' && !window.confirm(`إيقاف «${t.name}»؟ المدير والمناديب مش هيقدروا يفتحوا لحد ما تفعّلها.`)) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('set_tenant_status', { p_tenant_id: t.id, p_status: status });
    setBusy(false);
    if (error) return setErr(error.message);
    if (data && data.error) return setErr('مفيش صلاحية.');
    setMsg(status === 'suspended' ? `تم إيقاف «${t.name}».` : `تم تفعيل «${t.name}».`);
    loadHome();
  }

  async function renew(e) {
    e.preventDefault();
    const f = new FormData(e.target);
    setBusy(true);
    setErr('');
    const { data, error } = await supabase.rpc('renew_subscription', {
      p_tenant_id: renewFor.id,
      p_until: f.get('until'),
      p_amount: f.get('amount') ? Number(f.get('amount')) : null,
      p_note: f.get('note') || null,
    });
    setBusy(false);
    if (error) return setErr(error.message);
    if (data && data.error) {
      return setErr(data.error === 'bad_date' ? 'التاريخ لازم يكون من النهارده أو بعدها.' : 'مفيش صلاحية.');
    }
    setMsg(`تم تجديد «${renewFor.name}» لحد ${data.until} (${data.days_left} يوم).`);
    setRenewFor(null);
    loadHome();
    setTab('manage');
  }

  async function createCompany(e) {
    e.preventDefault();
    const f = new FormData(e.target);
    setBusy(true);
    setErr('');
    try {
      // توكن طازج (لو الخدمة خلصت بيتحدّث لوحده)
      const { data: sd } = await supabase.auth.getSession();
      const token = sd?.session?.access_token;
      if (!token) {
        setBusy(false);
        return setErr('انتهت الجلسة — اخرج وادخل تاني.');
      }
      const res = await fetch('/api/founder-actions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          action: 'create_company',
          name: f.get('name'),
          contact_name: f.get('contact_name'),
          contact_phone: f.get('contact_phone'),
          trial_days: Number(f.get('trial_days')) || 7,
          manager_email: f.get('manager_email'),
          manager_password: f.get('manager_password'),
        }),
      });
      const data = await res.json();
      setBusy(false);
      if (!res.ok || data.error) {
        const friendly = {
          missing_token: 'انتهت الجلسة — اخرج وادخل تاني.',
          invalid_token: 'انتهت الجلسة — اخرج وادخل تاني.',
          no_profile: 'الحساب ده مش مسجّل في النظام.',
          forbidden: 'غير مصرح — لازم تكون مؤسس.',
        };
        return setErr(friendly[data.error] || data.error || 'فشل الإنشاء');
      }
      setShowCreate(false);
      setMsg(`تم إنشاء «${data.name}» ✅ — دخول المدير: ${data.manager_email}`);
      loadHome();
    } catch (e2) {
      setBusy(false);
      setErr('تعذّر الاتصال بالسيرفر.');
    }
  }

  // ---------- أوامر جديدة: باسورد المدير + حذف الشركة ----------
  async function postFounder(payload) {
    const { data: sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    if (!token) return { error: 'انتهت الجلسة — اخرج وادخل تاني.' };
    try {
      const res = await fetch('/api/founder-actions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        const friendly = {
          missing_token: 'انتهت الجلسة — اخرج وادخل تاني.',
          invalid_token: 'انتهت الجلسة — اخرج وادخل تاني.',
          no_profile: 'الحساب ده مش مسجّل في النظام.',
          forbidden: 'غير مصرح — لازم تكون مؤسس.',
          no_manager: 'مفيش حساب مدير مرتبط بالشركة دي.',
          name_mismatch: 'الاسم متطابقش — اكتبه بالظبط.',
        };
        return { error: friendly[data.error] || data.error || 'فشلت العملية' };
      }
      return { data };
    } catch {
      return { error: 'تعذّر الاتصال بالسيرفر.' };
    }
  }

  async function changePw(e) {
    e.preventDefault();
    const password = new FormData(e.target).get('password');
    setBusy(true);
    setErr('');
    const r = await postFounder({ action: 'change_manager_password', tenant_id: pwFor.id, password });
    setBusy(false);
    if (r.error) return setErr(r.error);
    setMsg(`تم تغيير باسورد ${r.data.email} — الجديد: ${password}`);
    setPwFor(null);
  }

  async function deleteCompany(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const r = await postFounder({ action: 'delete_company', tenant_id: delFor.id, confirm_name: delConfirm });
    setBusy(false);
    if (r.error) return setErr(r.error);
    setMsg(`تم حذف «${r.data.name}» نهائيًا.`);
    setDelFor(null);
    setDelConfirm('');
    loadHome();
  }

  async function signOut() {
    await supabase.auth.signOut();
  }

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <Logo size={34} />
          <b>{APP_NAME}</b>
        </div>
        <div className="who">
          <span className="muted">👑 {ctx.full_name || 'المؤسس'}</span>
          <button className="btn tiny" onClick={signOut}>خروج</button>
        </div>
      </header>

      <main className="content">
        {err && <div className="banner danger">{err}</div>}
        {msg && <div className="banner success">{msg}</div>}

        {tab === 'companies' && (
          <>
            <div className="kpis">
              <div className="kpi">
                <div className="l">شركات نشطة</div>
                <div className="v">{k.active ?? '…'}</div>
              </div>
              <div className="kpi">
                <div className="l">موقوفة</div>
                <div className="v">{k.suspended ?? '…'}</div>
              </div>
              <div className="kpi">
                <div className="l">قريب الانتهاء (7 أيام)</div>
                <div className="v">{k.expiring_soon ?? '…'}</div>
              </div>
            </div>

            <div className="row" style={{ justifyContent: 'space-between' }}>
              <h2 style={{ margin: 0 }}>
                🏢 الشركات{' '}
                <span className="muted">
                  ({k.companies_total ?? companies.length} · تجارب: {k.trials ?? '—'} · مناديب: {k.reps_total ?? '—'})
                </span>
              </h2>
              <button className="btn primary" onClick={() => { setErr(''); setShowCreate(true); }}>
                + شركة جديدة
              </button>
            </div>

            {!home && <div className="muted">جاري التحميل…</div>}
            {home && companies.length === 0 && (
              <div className="card muted">مفيش شركات لسه — اعمل أول شركة.</div>
            )}

            {/* صفوف صغيرة: اسم الشركة + صاحبها — الضغط يفتح التفاصيل */}
            {!home && <div className="muted">جاري التحميل…</div>}
            {home && companies.length === 0 && (
              <div className="card muted">مفيش شركات لسه — اعمل أول شركة.</div>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {companies.map((t) => {
                const st = STATES[t.state] || STATES.active;
                const c = contacts[t.id] || {};
                const open = openId === t.id;
                const sub =
                  t.state === 'suspended'
                    ? 'موقوف'
                    : t.is_trial
                      ? `تجربة — ${t.days_left ?? '—'} يوم متبقٍ`
                      : t.ends_at
                        ? `مشترك لحد ${String(t.ends_at).slice(0, 10)} — ${t.days_left ?? '—'} يوم`
                        : 'بدون تاريخ انتهاء';
                return (
                  <div key={t.id}>
                    <div
                      className="mrow"
                      style={{ cursor: 'pointer' }}
                      onClick={() => setOpenId(open ? null : t.id)}
                    >
                      <div className="grow">
                        <div className="t">{t.name}</div>
                        <div className="s">👤 {c.contact_name || 'صاحب الشركة'}</div>
                      </div>
                      <span className={`badge ${st[1]}`}>{st[0]}</span>
                      <span className="muted" style={{ fontSize: 12 }}>{open ? '▲' : '▼'}</span>
                    </div>
                    {open && (
                      <div className="card" style={{ padding: 12, marginTop: 8 }}>
                        <div className="sum-row">
                          <span>📞 تليفون صاحب الشركة</span>
                          <b>{c.contact_phone || '—'}</b>
                        </div>
                        <div className="sum-row">
                          <span>📧 إيميل الدخول</span>
                          <b style={{ fontSize: 13 }}>{t.manager_email || '—'}</b>
                        </div>
                        <div className="sum-row">
                          <span>📦 مناديب · فواتير</span>
                          <b>{num(t.reps)} · {num(t.invoices)}</b>
                        </div>
                        <div className="sum-row" style={{ border: 'none' }}>
                          <span>📅 الاشتراك</span>
                          <b style={{ color: t.state === 'active' ? 'var(--pri-d)' : 'var(--danger)' }}>
                            {sub}
                          </b>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}

        {tab === 'manage' && (
          <>
            <div className="card">
              <h2>🛠️ إدارة الشركات</h2>
              <p className="muted" style={{ margin: '-4px 0 10px', fontSize: 13 }}>
                تجديد · إيقاف/تفعيل · تغيير باسورد · حذف
              </p>
              {!home && <div className="muted">جاري التحميل…</div>}
              {home && companies.length === 0 && <div className="muted">مفيش شركات.</div>}
              {companies.map((t) => {
                const st = STATES[t.state] || STATES.active;
                return (
                  <div className="mrow compact" key={t.id}>
                    <div className="grow">
                      <div className="t">{t.name}</div>
                      <div className="s">{t.manager_email || '—'}</div>
                    </div>
                    <span className={`badge ${st[1]}`}>{st[0]}</span>
                    <span className="row-actions founder-act">
                      <button className="btn tiny" disabled={busy} onClick={() => setRenewFor(t)}>
                        🔄 تجديد
                      </button>
                      <button className="btn tiny" disabled={busy} onClick={() => { setErr(''); setPwFor(t); }}>
                        🔑 باسورد
                      </button>
                      <button className="btn tiny" disabled={busy} onClick={() => { setErr(''); setDelConfirm(''); setDelFor(t); }}>
                        🗑️ حذف
                      </button>
                      {t.status === 'suspended' ? (
                        <button className="btn tiny" disabled={busy} onClick={() => setStatus(t, 'active')}>
                          ▶️ تفعيل
                        </button>
                      ) : (
                        <button className="btn tiny" disabled={busy} onClick={() => setStatus(t, 'suspended')}>
                          ⏸️ إيقاف
                        </button>
                      )}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="card">
              <h2>🔄 سجل التجديدات</h2>
              {renewals === undefined && <div className="muted">جاري التحميل…</div>}
              {renewals !== undefined && renewals.length === 0 && (
                <div className="muted">لسه مفيش تجديدات.</div>
              )}
              {(renewals || []).map((r) => (
                <div className="sum-row" key={r.id}>
                  <span>
                    {nameOf(r.tenant_id)}{' '}
                    <span className="muted">
                      · لحد {r.until_date}
                      {r.note ? ` · ${r.note}` : ''} · {dateTime(r.created_at)}
                    </span>
                  </span>
                  <b style={{ color: 'var(--pri-d)' }}>{r.amount != null ? money(r.amount) : '—'}</b>
                </div>
              ))}
            </div>
          </>
        )}
      </main>

      <nav className="bottomnav">
        {TABS.map(([k2, icon, label]) => (
          <button key={k2} className={'navbtn' + (tab === k2 ? ' on' : '')} onClick={() => setTab(k2)}>
            <span className="ni">{icon}</span>
            <span className="nl">{label}</span>
          </button>
        ))}
      </nav>

      {/* ---------- نافذة: شركة جديدة ---------- */}
      {showCreate && (
        <div className="modal-backdrop" onClick={() => !busy && setShowCreate(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>🏢 شركة جديدة</h2>
            <form onSubmit={createCompany}>
              <div className="form-grid">
                <label>
                  اسم الشركة *
                  <input name="name" required minLength={2} placeholder="مثال: شركة النور للتوزيع" autoFocus />
                </label>
                <label>
                  اسم جهة الاتصال
                  <input name="contact_name" placeholder="اسم صاحب الشركة" />
                </label>
                <label>
                  تليفون
                  <input name="contact_phone" placeholder="01xxxxxxxxx" />
                </label>
                <label>
                  مدة التجربة (يوم)
                  <input name="trial_days" type="number" min={1} max={365} defaultValue={7} />
                </label>
                <label>
                  إيميل المدير (للدخول) *
                  <input name="manager_email" type="email" required placeholder="manager@company.com" />
                </label>
                <label>
                  كلمة سر المدير *
                  <input name="manager_password" required minLength={6} defaultValue={randPass()} />
                </label>
              </div>
              <p className="muted" style={{ fontSize: 12.5 }}>
                حساب المدير ده اللي هيفتح «لوحة الشركة» — انسخ بيانات الدخول في مكان آمن.
              </p>
              <div className="row gap" style={{ marginTop: 6 }}>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setShowCreate(false)}>
                  إلغاء
                </button>
                <button type="submit" className="btn grow" disabled={busy}>
                  {busy ? 'جاري الإنشاء…' : 'إنشاء الشركة + حساب المدير'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------- نافذة: تجديد الاشتراك ---------- */}
      {renewFor && (
        <div className="modal-backdrop" onClick={() => !busy && setRenewFor(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>🔄 تجديد — {renewFor.name}</h2>
            <p className="muted" style={{ fontSize: 13 }}>
              الحالي: {renewFor.ends_at ? dateTime(renewFor.ends_at) : 'بدون تاريخ انتهاء'}
              {renewFor.state === 'suspended' && ' · (الشركة موقوفة — التجديد لوحده مش بيفعّلها، فعّلها بالزرار)'}
            </p>
            <form onSubmit={renew}>
              <div className="form-grid">
                <label>
                  جديد الاشتراك لحد *
                  <input name="until" type="date" required min={dayStr()} defaultValue={dayStr(30)} />
                </label>
                <label>
                  المبلغ (اختياري)
                  <input name="amount" type="number" min={0} step="0.01" placeholder="مثال: 1500" />
                </label>
                <label>
                  ملاحظة
                  <input name="note" placeholder="مثال: دفع نقدي —3 شهور" />
                </label>
              </div>
              <div className="row gap" style={{ marginTop: 6 }}>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setRenewFor(null)}>
                  إلغاء
                </button>
                <button type="submit" className="btn grow" disabled={busy}>
                  {busy ? 'جاري الحفظ…' : 'تأكيد التجديد'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------- نافذة: تغيير باسورد المدير ---------- */}
      {pwFor && (
        <div className="modal-backdrop" onClick={() => !busy && setPwFor(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>🔑 باسورد مدير «{pwFor.name}»</h2>
            <p className="muted" style={{ fontSize: 13 }}>
              {pwFor.manager_email || 'مفيش إيميل مدير ظاهر'} — الجديد بيسري فورًا على الدخول.
            </p>
            <form onSubmit={changePw}>
              <div className="form-grid">
                <label>
                  كلمة السر الجديدة *
                  <input name="password" required minLength={6} defaultValue={randPass()} autoFocus />
                </label>
              </div>
              <div className="row gap" style={{ marginTop: 6 }}>
                <button
                  type="button"
                  className="btn tiny"
                  onClick={(e) => {
                    const inp = e.target.closest('form').querySelector('[name="password"]');
                    if (inp) inp.value = randPass();
                  }}
                >
                  🎲 توليد
                </button>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setPwFor(null)}>
                  إلغاء
                </button>
                <button type="submit" className="btn grow" disabled={busy}>
                  {busy ? 'جاري التغيير…' : 'حفظ الباسورد'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ---------- نافذة: حذف الشركة نهائيًا ---------- */}
      {delFor && (
        <div className="modal-backdrop" onClick={() => !busy && setDelFor(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>🗑️ حذف «{delFor.name}» نهائيًا</h2>
            <div className="banner danger">
              هيمسح: الفواتير · العملاء · الأصناف · المناديب · صور الاستلام · حسابات الدخول (المدير والمناديب) —
              <b> مفيش تراجع.</b>
            </div>
            <form onSubmit={deleteCompany}>
              <div className="form-grid">
                <label>
                  اكتب اسم الشركة بالظبط للتأكيد: <b>{delFor.name}</b>
                  <input
                    value={delConfirm}
                    onChange={(e) => setDelConfirm(e.target.value)}
                    placeholder={delFor.name}
                    autoFocus
                  />
                </label>
              </div>
              <div className="row gap" style={{ marginTop: 6 }}>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setDelFor(null)}>
                  إلغاء
                </button>
                <button
                  type="submit"
                  className="btn grow"
                  disabled={busy || delConfirm.trim() !== delFor.name}
                  style={{ background: 'var(--danger)', color: '#fff' }}
                >
                  {busy ? 'جاري الحذف…' : 'احذف نهائيًا'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
