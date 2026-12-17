'use client';

// ============================================================
// لقطة — لوحة حساب الشركة (المرحلة3):
// نظرة عامة · الأصناف · المناديب · الفواتير (+ إلغاء وطباعة)
// ============================================================
import { useCallback, useEffect, useState } from 'react';
import { supabase, APP_NAME } from '../lib/supabase';
import { money, num, dateTime } from '../lib/format';
import Logo from './Logo';
import InvoiceDoc from './InvoiceDoc';
import { renderInvoiceImage } from '../lib/invoiceImage';

const TABS = [
  ['home', '🏠', 'نظرة عامة'],
  ['products', '📦', 'الأصناف'],
  ['reps', '👥', 'المناديب'],
  ['invoices', '🧾', 'الفواتير'],
];
const KIND = { sale: ['بيع', 'badge'], collection: ['تحصيل', 'badge warn'], return: ['مرتجع', 'badge gray'] };

export default function ManagerShell({ session, ctx }) {
  const [tab, setTab] = useState('home');
  const [err, setErr] = useState('');
  const [notice, setNotice] = useState('');
  const [pwOpen, setPwOpen] = useState(false);
  const [pw1, setPw1] = useState('');
  const [pw2, setPw2] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  const [home, setHome] = useState(null);
  const [footerPhone, setFooterPhone] = useState('');

  const [products, setProducts] = useState(undefined);
  const [pForm, setPForm] = useState(null); // {id?, name, unit, price}

  const [reps, setReps] = useState(undefined);
  const [rForm, setRForm] = useState(null); // {mode, rep_id?, name, email, password}

  const [invoices, setInvoices] = useState(undefined);
  const [openInv, setOpenInv] = useState(null);
  const [invItems, setInvItems] = useState(null);
  const [cancelReason, setCancelReason] = useState('');

  const api = async (body) => {
    // توكن طازج قبل كل طلب (لو الخدمة خلصت بيتحدّث)
    const { data: sd } = await supabase.auth.getSession();
    const token = sd?.session?.access_token;
    if (!token) return { ok: false, data: { error: 'انتهت الجلسة — اخرج وادخل تاني.' } };
    const r = await fetch('/api/rep-account', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  };

  // ---------- التحميل ----------
  const loadHome = useCallback(() => {
    supabase.rpc('manager_home').then(({ data, error }) => {
      if (error) return setErr(error.message);
      if (data && data.error) return setErr('الحساب مش مرتبط بشركة.');
      setHome(data);
    });
  }, []);

  const loadProducts = useCallback(() => {
    supabase
      .from('products')
      .select('id, name, unit, price, active')
      .order('active', { ascending: false })
      .order('name')
        .limit(500)
      .then(({ data, error }) => setProducts(error ? [] : data || []));
  }, []);

  const loadReps = useCallback(() => {
    supabase
      .from('reps')
      .select('id, name, email, auth_user_id, active')
      .order('name')
      .then(({ data, error }) => setReps(error ? [] : data || []));
  }, []);

  const loadInvoices = useCallback(() => {
    supabase
      .from('invoices')
      .select(
        'id, kind, invoice_no, total, paid, status, cancel_reason, created_at, client:clients(name), rep:reps(name)'
      )
      .order('created_at', { ascending: false })
      .limit(100)
      .then(({ data, error }) => setInvoices(error ? [] : data || []));
  }, []);

  useEffect(() => {
    if (tab === 'home') loadHome();
    if (tab === 'products') loadProducts();
    if (tab === 'reps') loadReps();
    if (tab === 'invoices') loadInvoices();
  }, [tab, loadHome, loadProducts, loadReps, loadInvoices]);

  useEffect(() => {
    supabase
      .from('settings')
      .select('invoice_footer_phone')
      .eq('tenant_id', ctx.tenant_id)
      .maybeSingle()
      .then(({ data }) => {
        if (data) setFooterPhone(data.invoice_footer_phone || '');
      });
  }, [ctx.tenant_id]);

  async function signOut() {
    await supabase.auth.signOut();
  }

  // ---------- تغيير باسورد الحساب (الأولي مؤقت من المؤسس) ----------
  async function changeMyPw(e) {
    e.preventDefault();
    if (pw1.length < 6) return setErr('كلمة السر6 أحرف على الأقل');
    if (pw1 !== pw2) return setErr('الباسوردين مش متطابقين');
    setErr('');
    setPwBusy(true);
    const { error } = await supabase.auth.updateUser({ password: pw1 });
    setPwBusy(false);
    if (error) return setErr(error.message);
    setPwOpen(false);
    setPw1('');
    setPw2('');
    setNotice('تم تغيير باسوردك ✅ — احفظه في مكان آمن.');
  }

  // ---------- تليفون الفاتورة ----------
  async function saveFooter() {
    setErr('');
    const { error } = await supabase.from('settings').upsert(
      { tenant_id: ctx.tenant_id, invoice_footer_phone: footerPhone.trim() || null },
      { onConflict: 'tenant_id' }
    );
    if (error) return setErr(error.message);
    setNotice('تم حفظ تليفون الفاتورة ✅');
  }

  // ---------- الأصناف ----------
  async function saveProduct() {
    setErr('');
    const name = (pForm.name || '').trim();
    const price = Number(pForm.price);
    if (!name) return setErr('اكتب اسم الصنف.');
    if (!(price >= 0)) return setErr('اكتب سعرًا صحيحًا (0 أو أكتر).');
    const payload = { name, unit: (pForm.unit || 'قطعة').trim(), price };
    const { error } = pForm.id
      ? await supabase.from('products').update(payload).eq('id', pForm.id)
      : await supabase.from('products').insert({ ...payload, tenant_id: ctx.tenant_id });
    if (error) return setErr(/duplicate|unique/i.test(error.message) ? 'في صنف بنفس الاسم بالفعل.' : error.message);
    setPForm(null);
    setNotice('تم الحفظ ✅');
    loadProducts();
  }

  async function toggleProduct(p) {
    const { error } = await supabase.from('products').update({ active: !p.active }).eq('id', p.id);
    if (error) return setErr(error.message);
    loadProducts();
  }

  async function deleteProduct(p) {
    setErr('');
    const { error } = await supabase.from('products').delete().eq('id', p.id);
    if (error) {
      // مرتبط بفواتير → إيقاف بدل الحذف
      const { error: e2 } = await supabase.from('products').update({ active: false }).eq('id', p.id);
      if (e2) return setErr(e2.message);
      setNotice('الصنف ده مستخدم في فواتير — اتوقف بدل ما يتحذف.');
      return loadProducts();
    }
    loadProducts();
  }

  // ---------- المناديب ----------
  async function saveRep() {
    setErr('');
    const name = (rForm.name || '').trim();
    const email = (rForm.email || '').trim().toLowerCase();
    const password = rForm.password || '';
    if (!name) return setErr('اكتب اسم المندوب.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setErr('الإيميل غير صحيح.');
    if (password.length < 8) return setErr('كلمة السر8 حروف على الأقل.');

    let repId = rForm.rep_id;
    if (!repId) {
      const { data, error } = await supabase
        .from('reps')
        .insert({ tenant_id: ctx.tenant_id, name, email })
        .select('id')
        .single();
      if (error) return setErr(/duplicate|unique/i.test(error.message) ? 'الإيميل ده مستخدم لمندوب تاني.' : error.message);
      repId = data.id;
    }

    const res = await api({ action: rForm.mode === 'login' ? 'create' : 'create', rep_id: repId, email, password });
    if (!res.ok) {
      setRForm({ ...rForm, rep_id: repId }); // إعادة المحاولة بنفس الصف
      return setErr(res.data.error || 'تعذّر إنشاء حساب الدخول — جرّب تاني.');
    }
    setRForm(null);
    setNotice(`تم إنشاء دخول «${name}» — الإيميل: ${email} · كلمة السر: ${password}`);
    loadReps();
  }

  // ---------- تفاصيل مندوب: بضاعة العهدة + صور الاستلام ----------
  const [repDetail, setRepDetail] = useState(null);
  const [linkItem, setLinkItem] = useState(null); // سطر غير مربوط هنربطه دلوقتي
  const [linkQ, setLinkQ] = useState('');

  async function fetchRepDetail(r) {
    let stock = [];
    let photos = [];
    let failed = false;

    //1) البضاعة أولًا — دايمًا نعرضها
    try {
      const { data, error } = await supabase
        .from('rep_stock')
        .select('name, unit, on_hand')
        .eq('rep_id', r.id)
        .order('name');
      if (error) failed = true;
      else stock = data || [];
    } catch {
      failed = true;
    }

    //2) الصور تانيًا
    try {
      const { data: docs, error } = await supabase
        .from('stock_docs')
        .select('id, photo_path, created_at, kind')
        .eq('rep_id', r.id)
        .not('photo_path', 'is', null)
        .order('created_at', { ascending: false })
        .limit(12);
      if (error) failed = true;
      else {
        photos = (
          await Promise.all(
            (docs || []).map(async (d) => {
              try {
                const { data } = await supabase.storage
                  .from('invoices')
                  .createSignedUrl(d.photo_path, 3600);
                return data?.signedUrl ? { id: d.id, url: data.signedUrl } : null;
              } catch {
                return null;
              }
            })
          )
        ).filter(Boolean);
      }
    } catch {
      failed = true;
    }

    // اللوحة تمتلئ على طول — مانسيبش «جاري التحميل» عالق
    setRepDetail({ rep: r, stock, photos, unlinked: [], loadFailed: failed });

    //3) الأصناف غير المربوطة بعدها ومستقلة — لو فشلت مش هتوقف اللوحة
    try {
      const { data: un, error } = await supabase
        .from('stock_doc_items')
        .select('id, product_text, quantity, stock_docs!inner(rep_id)')
        .eq('stock_docs.rep_id', r.id)
        .is('product_id', null)
        .limit(50);
      const rows = error ? [] : un || [];
      setRepDetail((d) => (d && d.rep.id === r.id ? { ...d, unlinked: rows } : d));
    } catch {
      setRepDetail((d) => (d && d.rep.id === r.id ? { ...d, unlinked: [] } : d));
    }
  }

  function openRepDetail(r) {
    if (repDetail && repDetail.rep.id === r.id) { setRepDetail(null); return; }
    setRepDetail({ rep: r, stock: undefined, photos: undefined });
    fetchRepDetail(r);
  }

  function openLinkItem(u) {
    setLinkItem(u);
    setLinkQ('');
    if (products === undefined) loadProducts();
  }

  async function confirmLink(pid) {
    const { error } = await supabase
      .from('stock_doc_items')
      .update({ product_id: pid })
      .eq('id', linkItem.id);
    if (error) return setErr('فشل الربط: ' + error.message);
    setLinkItem(null);
    if (repDetail) fetchRepDetail(repDetail.rep);
  }

  async function resetRep(r) {
    setErr('');
    const password = rForm.password || '';
    if (password.length < 8) return setErr('كلمة السر8 حروف على الأقل.');
    const res = await api({ action: 'reset', rep_id: r.id, password });
    if (!res.ok) return setErr(res.data.error || 'تعذّر تغيير كلمة السر.');
    setRForm(null);
    setNotice(`تم — كلمة سر «${r.name}» الجديدة: ${password} (ابعتها له مرة واحدة)`);
  }

  async function toggleRep(r) {
    const { error } = await supabase.from('reps').update({ active: !r.active }).eq('id', r.id);
    if (error) return setErr(error.message);
    loadReps();
  }

  // ---------- الفواتير ----------
  async function openInvoice(inv) {
    setOpenInv(inv);
    setInvItems(null);
    setCancelReason('');
    if (inv.kind !== 'collection') {
      const { data } = await supabase
        .from('invoice_items')
        .select('quantity, unit_price, product_text, products(name)')
        .eq('invoice_id', inv.id);
      setInvItems(
        (data || []).map((i) => ({
          name: i.products?.name || i.product_text || '—',
          quantity: i.quantity,
          unit_price: i.unit_price,
        }))
      );
    }
  }

  async function cancelInvoice() {
    if (!cancelReason.trim()) return setErr('اكتب سبب الإلغاء.');
    const { error } = await supabase.rpc('cancel_doc', {
      p_doc_id: openInv.id,
      p_reason: cancelReason.trim(),
    });
    if (error) return setErr(error.message);
    setOpenInv(null);
    setNotice('تم إلغاء الفاتورة (محسوبة من العهدة والديون).');
    loadInvoices();
    if (tab === 'home') loadHome();
  }

  function doPrint(kind) {
    document.body.setAttribute('data-print', kind);
    const cleanup = () => {
      document.body.removeAttribute('data-print');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 30000);
  }

  async function shareInvoiceImage() {
    try {
      const blob = await renderInvoiceImage({
        kind: openInv.kind,
        invoice: {
          invoice_no: openInv.invoice_no,
          total: openInv.total,
          paid: openInv.paid,
          remaining: Number(openInv.total) - Number(openInv.paid),
          created_at: openInv.created_at,
        },
        items: invItems || [],
        client: { name: openInv.client?.name },
        repName: openInv.rep?.name,
        tenantName: ctx.tenant_name,
        footerPhone,
        loc: null,
      });
      const file = new File([blob], `facture-${openInv.invoice_no}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `فاتورة #${openInv.invoice_no}` });
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
    } catch {
      setErr('مقدرتش أعمل الصورة — جرّب «طباعة» ثم حفظ كـPDF.');
    }
  }

  // ============================================================
  // العرض
  // ============================================================
  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><Logo size={34} /><b>{APP_NAME}</b></div>
        <div className="who">
          <span className="muted">👤 {ctx.full_name || 'المدير'}</span>
          <button className="btn tiny" onClick={() => { setErr(''); setPwOpen(true); }}>🔑 باسورد</button>
          <button className="btn tiny" onClick={signOut}>خروج</button>
        </div>
      </header>

      <main className="content">
        {err && <div className="banner danger" onClick={() => setErr('')}>{err}</div>}
        {notice && <div className="banner info" onClick={() => setNotice('')}>{notice} ✕</div>}

        {/* ================= نظرة عامة ================= */}
        {tab === 'home' && (
          <>
            {ctx.is_trial && (
              <div className="banner warn">
                فترة التجربة: {num(ctx.days_left)} يوم متبقي — كلّم مسؤول النظام للتجديد.
              </div>
            )}
            {!home && <div className="muted">جاري التحميل…</div>}
            {home && (
              <>
                <div className="kpis">
                  <div className="kpi"><div className="l">بعنا النهارده</div><div className="v">{money(home.today_sales)}</div></div>
                  <div className="kpi"><div className="l">بعنا الشهر</div><div className="v">{money(home.month_sales)}</div></div>
                  <div className="kpi"><div className="l">محصّل الشهر</div><div className="v">{money(home.collected_month)}</div></div>
                </div>
                <div className="kpis">
                  <div className="kpi"><div className="l">متبقّي (ديون)</div><div className="v" style={{ color: 'var(--accent)' }}>{money(home.outstanding)}</div></div>
                  <div className="kpi"><div className="l">فواتير الشهر</div><div className="v">{num(home.invoice_count)}</div></div>
                  <div className="kpi"><div className="l">مناديب · أصناف</div><div className="v">{num(home.reps_active)} · {num(home.products_active)}</div></div>
                </div>

                <div className="card">
                  <h2>مبيعات حسب المندوب (الشهر)</h2>
                  {home.by_rep.length === 0 && <div className="muted">لسه مفيش مبيعات الشهر.</div>}
                  {home.by_rep.map((r, i) => (
                    <div className="sum-row" key={i}>
                      <span>🎖 {r.name}</span>
                      <b>{money(r.sales)}</b>
                    </div>
                  ))}
                </div>

                <div className="card">
                  <h2>تليفون الفاتورة</h2>
                  <p className="muted sub">بيظهر أسفل الفواتير المطبوعة (للاستفسار).</p>
                  <label className="field">
                    <input
                      className="field"
                      value={footerPhone}
                      onChange={(e) => setFooterPhone(e.target.value)}
                      inputMode="tel"
                      placeholder="01xxxxxxxxx"
                    />
                  </label>
                  <button className="btn primary" style={{ marginTop: 10 }} onClick={saveFooter}>
                    حفظ التليفون
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {/* ================= الأصناف ================= */}
        {tab === 'products' && (
          <>
            {products === undefined && <div className="muted">جاري التحميل…</div>}
            {products !== undefined && products.length === 0 && !pForm && (
              <div className="banner info">مفيش أصناف بعد — اضغط «+ صنف جديد» وابدأ الكتالوج.</div>
            )}

            {pForm && (
              <div className="card form-grid">
                <h2>{pForm.id ? 'تعديل صنف' : 'صنف جديد'}</h2>
                <label className="field">
                  <span>اسم الصنف (بالوحدة)</span>
                  <input className="field" value={pForm.name} onChange={(e) => setPForm({ ...pForm, name: e.target.value })} placeholder="مثال: كرتونة شيبسي" />
                </label>
                <label className="field">
                  <span>الوحدة</span>
                  <input className="field" value={pForm.unit} onChange={(e) => setPForm({ ...pForm, unit: e.target.value })} placeholder="كرتونة / علبة / قطعة" />
                </label>
                <label className="field">
                  <span>السعر (ج.م)</span>
                  <input className="field" inputMode="decimal" value={pForm.price} onChange={(e) => setPForm({ ...pForm, price: e.target.value })} placeholder="120" />
                </label>
                <div className="row-actions">
                  <button className="btn primary grow" onClick={saveProduct}>✔ حفظ</button>
                  <button className="btn ghost" onClick={() => setPForm(null)}>إلغاء</button>
                </div>
              </div>
            )}

            <div className="row-actions">
              <button className="btn primary big grow" onClick={() => setPForm({ name: '', unit: 'كرتونة', price: '' })}>
                ＋ صنف جديد
              </button>
            </div>

            <div className="rf-lines">
              {(products || []).map((p) => (
                <div className="mrow" key={p.id} style={{ opacity: p.active ? 1 : 0.55 }}>
                  <div className="grow">
                    <div className="t">{p.name} {!p.active && <span className="badge gray">موقوف</span>}</div>
                    <div className="s">{p.unit}</div>
                  </div>
                  <div className="v">{money(p.price)}</div>
                  <div className="row-actions">
                    <button className="btn tiny" onClick={() => setPForm({ id: p.id, name: p.name, unit: p.unit, price: String(p.price) })}>✏️</button>
                    <button className="btn tiny" onClick={() => toggleProduct(p)} title={p.active ? 'إيقاف' : 'تفعيل'}>
                      {p.active ? '⏸' : '▶️'}
                    </button>
                    <button className="btn tiny" onClick={() => deleteProduct(p)} title="حذف">🗑</button>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* ================= المناديب ================= */}
        {tab === 'reps' && (
          <>
            {reps === undefined && <div className="muted">جاري التحميل…</div>}

            {rForm && (
              <div className="card form-grid">
                <h2>
                  {rForm.mode === 'reset' ? `كلمة سر جديدة — ${rForm.name}` : rForm.rep_id ? 'إنشاء دخول للمندوب' : 'مندوب جديد'}
                </h2>
                {!rForm.rep_id && (
                  <>
                    <label className="field">
                      <span>الاسم</span>
                      <input className="field" value={rForm.name} onChange={(e) => setRForm({ ...rForm, name: e.target.value })} placeholder="مثال: أحمد محمود" />
                    </label>
                    <label className="field">
                      <span>إيميل الدخول</span>
                      <input className="field" value={rForm.email} onChange={(e) => setRForm({ ...rForm, email: e.target.value })} placeholder="rep@company.com" autoCapitalize="none" />
                    </label>
                  </>
                )}
                <label className="field">
                  <span>كلمة السر (8 حروف على الأقل)</span>
                  <input className="field" type="text" value={rForm.password} onChange={(e) => setRForm({ ...rForm, password: e.target.value })} placeholder="••••••••" />
                </label>
                <div className="row-actions">
                  <button
                    className="btn primary grow"
                    onClick={() => (rForm.mode === 'reset' ? resetRep({ id: rForm.rep_id, name: rForm.name }) : saveRep())}
                  >
                    ✔ {rForm.mode === 'reset' ? 'تغيير كلمة السر' : 'حفظ وإنشاء الدخول'}
                  </button>
                  <button className="btn ghost" onClick={() => setRForm(null)}>إلغاء</button>
                </div>
              </div>
            )}

            <div className="row-actions">
              <button
                className="btn primary big grow"
                onClick={() => setRForm({ mode: 'create', rep_id: null, name: '', email: '', password: '' })}
              >
                ＋ مندوب جديد
              </button>
            </div>

            <div className="rf-lines">
              {(reps || []).map((r) => (
                <div key={r.id}>
                <div className="mrow" style={{ opacity: r.active ? 1 : 0.55 }}>
                  <div
                    className="grow"
                    style={{ cursor: 'pointer' }}
                    title="اضغط لعرض بضاعته وصور استلامه"
                    onClick={() => openRepDetail(r)}
                  >
                    <div className="t">
                      👁️ {r.name} {!r.active && <span className="badge danger">موقوف</span>}
                    </div>
                    <div className="s">{r.email || '—'} · اضغط لعرض البضاعة والصور</div>
                  </div>
                  {!r.auth_user_id && <span className="badge warn">بدون دخول</span>}
                  <div className="row-actions">
                    {!r.auth_user_id && (
                      <button
                        className="btn tiny primary"
                        onClick={() => setRForm({ mode: 'login', rep_id: r.id, name: r.name, email: r.email || '', password: '' })}
                      >
                        إنشاء دخول
                      </button>
                    )}
                    {r.auth_user_id && (
                      <button
                        className="btn tiny"
                        onClick={() => setRForm({ mode: 'reset', rep_id: r.id, name: r.name, email: r.email, password: '' })}
                        title="كلمة سر جديدة"
                      >
                        🔑
                      </button>
                    )}
                    <button className="btn tiny" onClick={() => toggleRep(r)} title={r.active ? 'إيقاف' : 'تفعيل'}>
                      {r.active ? '⏸' : '▶️'}
                    </button>
                  </div>
                </div>

                {repDetail && repDetail.rep.id === r.id && (
                  <div className="card" style={{ padding: 12, marginTop: 6 }}>
                    <h2 style={{ fontSize: 15 }}>📦 بضاعة {r.name} (العهدة)</h2>
                    {repDetail.loadFailed && (
                      <div className="banner danger">تعذّر تحميل كل البيانات — اقفل اللوحة واضغط تاني.</div>
                    )}
                    {repDetail.stock === undefined && <div className="muted">جاري التحميل…</div>}
                    {repDetail.stock && repDetail.stock.length === 0 && (
                      <div className="muted">مفيش بضاعة على عهدته.</div>
                    )}
                    {repDetail.stock && repDetail.stock.length > 0 && (
                      <div className="tiles">
                        {repDetail.stock.map((st2, i) => (
                          <div className={'tile' + (Number(st2.on_hand) <= 0 ? ' low' : '')} key={i}>
                            <div className="tname">{st2.name}</div>
                            <div className="tqty">{st2.on_hand}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    {repDetail.unlinked && repDetail.unlinked.length > 0 && (
                      <div className="banner warn" style={{ marginTop: 10 }}>
                        📝 وصل بالنص بس ومش في العهدة — <b>اضغط على الصنف لربطه بالكتالوج</b> (هيدخل على طول):{' '}
                        {repDetail.unlinked.map((u) => (
                          <button
                            key={u.id}
                            className="btn tiny"
                            style={{ margin: 4 }}
                            onClick={() => openLinkItem(u)}
                          >
                            {u.product_text || 'غير معروف'} ×{num(u.quantity)} 🔗
                          </button>
                        ))}
                      </div>
                    )}

                    <h2 style={{ fontSize: 15, marginTop: 12 }}>📸 صور استلامه</h2>
                    {repDetail.photos === undefined && <div className="muted">جاري التحميل…</div>}
                    {repDetail.photos && repDetail.photos.length === 0 && (
                      <div className="muted">مفيش صور مرفوعة.</div>
                    )}
                    {repDetail.photos && repDetail.photos.length > 0 && (
                      <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                        {repDetail.photos.map((ph) => (
                          <img
                            key={ph.id}
                            src={ph.url}
                            alt=""
                            loading="lazy"
                            onClick={() => window.open(ph.url, '_blank')}
                            style={{
                              height: 84,
                              borderRadius: 8,
                              border: '1px solid var(--line)',
                              cursor: 'zoom-in',
                              flex: '0 0 auto',
                              objectFit: 'cover',
                            }}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )}
                </div>
              ))}
            </div>
            <div className="banner info">
              إيقاف مندوب = بيفتح التطبيق يشوف «حسابك موقوف» وبياناته محفوظة.
            </div>

            {linkItem && (
              <div className="modal-backdrop" onClick={() => setLinkItem(null)}>
                <div className="modal" onClick={(e) => e.stopPropagation()}>
                  <h2>🔗 ربط «{linkItem.product_text || 'غير معروف'}» ×{num(linkItem.quantity)}</h2>
                  <p className="s" style={{ marginBottom: 8 }}>
                    اختار الصنف من كتالوج الشركة — هيدخل عهدة المندوب على طول:
                  </p>
                  <input
                    className="field"
                    placeholder="🔍 بحث بالاسم…"
                    value={linkQ}
                    onChange={(e) => setLinkQ(e.target.value)}
                    autoFocus
                  />
                  <div style={{ maxHeight: 260, overflowY: 'auto', margin: '8px 0' }}>
                    {products === undefined && <div className="muted">جاري التحميل…</div>}
                    {products && products.length === 0 && (
                      <div className="muted">الكتالوج فاضي — أضف الصنف من تبويب الأصناف الأول.</div>
                    )}
                    {(products || [])
                      .filter((pr) => !linkQ || pr.name.includes(linkQ))
                      .map((pr) => (
                        <button key={pr.id} className="rf-pick" style={{ width: '100%', marginBottom: 6 }} onClick={() => confirmLink(pr.id)}>
                          <span className="pn">{pr.name}</span>
                          <span className="pp">{money(pr.price)}</span>
                        </button>
                      ))}
                  </div>
                  <button className="btn ghost" onClick={() => setLinkItem(null)}>إلغاء</button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ================= الفواتير ================= */}
        {tab === 'invoices' && (
          <>
            {invoices === undefined && <div className="muted">جاري التحميل…</div>}
            {invoices !== undefined && invoices.length === 0 && (
              <div className="banner info">لسه مفيش فواتير.</div>
            )}
            <div className="rf-lines">
              {(invoices || []).map((inv) => {
                const k = KIND[inv.kind] || [inv.kind, 'badge'];
                const cancelled = inv.status === 'cancelled';
                return (
                  <button
                    className="mrow"
                    key={inv.id}
                    onClick={() => openInvoice(inv)}
                    style={{ opacity: cancelled ? 0.55 : 1, cursor: 'pointer', font: 'inherit', textAlign: 'start' }}
                  >
                    <div className="grow">
                      <div className="t">
                        #{inv.invoice_no} <span className={k[1]}>{k[0]}</span>{' '}
                        {cancelled && <span className="badge danger">ملغاة</span>}
                      </div>
                      <div className="s">{inv.client?.name || '—'} · {inv.rep?.name} · {dateTime(inv.created_at)}</div>
                    </div>
                    <div className="v">
                      {inv.kind === 'collection' ? money(inv.paid) : money(inv.total)}
                    </div>
                  </button>
                );
              })}
            </div>
          </>
        )}
      </main>

      <nav className="bottomnav">
        {TABS.map(([k, icon, label]) => (
          <button key={k} className={'navbtn' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>
            <span className="ni">{icon}</span>
            <span className="nl">{label}</span>
          </button>
        ))}
      </nav>

      {/* ================= تفاصيل الفاتورة ================= */}
      {openInv && (
        <div className="rf">
          <div className="rf-top">
            <button className="btn tiny ghost" onClick={() => setOpenInv(null)}>◀︎ رجوع</button>
            <span className="t">
              فاتورة #{openInv.invoice_no} {openInv.status === 'cancelled' && '· ملغاة'}
            </span>
          </div>
          <div className="rf-body">
            {err && <div className="banner danger">{err}</div>}

            {openInv.status === 'cancelled' && (
              <div className="banner danger">
                أُلغيت بسبب: {openInv.cancel_reason || '—'}
              </div>
            )}

            {openInv.kind !== 'collection' && invItems === null && (
              <div className="muted">جاري التحميل…</div>
            )}
            {(invItems !== null || openInv.kind === 'collection') && (
              <InvoiceDoc
                kind={openInv.kind}
                invoice={{
                  invoice_no: openInv.invoice_no,
                  total: openInv.total,
                  paid: openInv.paid,
                  remaining: Number(openInv.total) - Number(openInv.paid),
                  created_at: openInv.created_at,
                }}
                items={openInv.kind === 'collection' ? [] : invItems || []}
                client={{ name: openInv.client?.name }}
                repName={openInv.rep?.name}
                tenantName={ctx.tenant_name}
                footerPhone={footerPhone}
                loc={null}
              />
            )}

            {openInv.status !== 'cancelled' && (
              <>
                <div className="inv-actions">
                  {openInv.kind === 'sale' && (
                    <>
                      <button className="btn" onClick={() => doPrint('thermal')}>🖨️ حرارية</button>
                      <button className="btn" onClick={() => doPrint('a4')}>🖨️ A4</button>
                      <button className="btn" onClick={shareInvoiceImage}>📷 صورة</button>
                    </>
                  )}
                </div>

                {!cancelReason && (
                  <button className="btn ghost" style={{ color: 'var(--danger)' }} onClick={() => setCancelReason(' ')}>
                    ✖ إلغاء الفاتورة…
                  </button>
                )}
                {cancelReason && (
                  <div className="card form-grid">
                    <h3 style={{ color: 'var(--danger)' }}>إلغاء فاتورة #{openInv.invoice_no}</h3>
                    <p className="muted sub">هترجع البضاعة للعهدة وتقلّ ديون المحل — السبب بيتسجّل.</p>
                    <label className="field">
                      <span>سبب الإلغاء *</span>
                      <input className="field" value={cancelReason.trim()} onChange={(e) => setCancelReason(e.target.value)} placeholder="مثال: خطأ في الأصناف" />
                    </label>
                    <div className="row-actions">
                      <button className="btn" style={{ background: 'var(--danger)', color: '#fff', borderColor: 'var(--danger)' }} onClick={cancelInvoice}>
                        ✔ تأكيد الإلغاء
                      </button>
                      <button className="btn ghost" onClick={() => setCancelReason('')}>تراجع</button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* ---------- تغيير باسورد الحساب ---------- */}
      {pwOpen && (
        <div className="modal-backdrop" onClick={() => !pwBusy && setPwOpen(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>🔑 تغيير الباسورد</h2>
            <p className="muted" style={{ fontSize: 13 }}>
              الباسورد اللي وصلك من المؤسس مؤقت — حطّ هنا الباسورد بتاعك الخاص وسجّل دخول بعده بيه.
            </p>
            <form onSubmit={changeMyPw}>
              <div className="form-grid">
                <label>
                  الباسورد الجديد *
                  <input type="password" required minLength={6} value={pw1} onChange={(e) => setPw1(e.target.value)} autoFocus />
                </label>
                <label>
                  تأكيد الباسورد *
                  <input type="password" required minLength={6} value={pw2} onChange={(e) => setPw2(e.target.value)} />
                </label>
              </div>
              <div className="row gap" style={{ marginTop: 6 }}>
                <button type="button" className="btn ghost" disabled={pwBusy} onClick={() => setPwOpen(false)}>
                  إلغاء
                </button>
                <button type="submit" className="btn primary grow" disabled={pwBusy}>
                  {pwBusy ? 'جاري التغيير…' : 'حفظ الباسورد'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
