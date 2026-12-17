'use client';

// ============================================================
// لقطة — فلو البيع (spec §4.4):5 خطوات + الفاتورة وطرق الطباعة
// لوكيشن → محل (بحث/جديد) → أصناف (±) → دفع → مراجعة → فاتورة
// لا نمنع البيع أبدًا: اللوكيشن اختياري دائمًا.
// ============================================================
import { useEffect, useState } from 'react';
import { saveEditing, clearEditing, queuePending, isOfflineError } from '../lib/offline';
import { supabase } from '../lib/supabase';
import { money, num, dateTime } from '../lib/format';
import InvoiceDoc from './InvoiceDoc';
import { renderInvoiceImage } from '../lib/invoiceImage';

export default function SaleWizard({ rep, tenantName, footerPhone, onClose, onDone, draft }) {
  // استعادة مسودة أوفلاين (spec §9) — المسودة ما تتحذفش
  const D0 = draft && draft.status !== 'pending' ? draft.payload || null : null;
  const [step, setStep] = useState(D0?.step || 'loc'); // loc | client | items | pay | review | done
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // لوكيشن
  const [loc, setLoc] = useState(D0?.loc || null);
  const [locMsg, setLocMsg] = useState('');

  // محل
  const [clients, setClients] = useState(undefined); // undefined=تحميل
  const [q, setQ] = useState('');
  const [newMode, setNewMode] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [client, setClient] = useState(D0?.client || null);

  // أصناف
  const [catalog, setCatalog] = useState(undefined);
  const [cart, setCart] = useState(D0?.cart || []); // {product_id, name, quantity}

  // دفع
  const [paid, setPaid] = useState(D0?.paid || 0);
  const [paidInput, setPaidInput] = useState('');

  // النتيجة
  const [result, setResult] = useState(null);

  // صنف مش في كتالوج الشركة (الأكتر سببًا: أصناف شركة تانية أو موقوفة)
  const [catErr, setCatErr] = useState(false);

  async function refreshCatalog() {
    // المندوب يبيع من عهدته فقط — مش كل كتالوج الشركة
    const { data, error } = await supabase
      .from('rep_stock')
      .select('product_id, name, unit, price, on_hand')
      .gt('on_hand', 0)
      .order('name');
    setCatalog(
      error
        ? []
        : (data || []).map((r) => ({
            id: r.product_id,
            name: r.name,
            unit: r.unit,
            price: r.price,
            on_hand: Number(r.on_hand),
          }))
    );
    setCatErr(false);
    setErr('');
  }

  const priceOf = (id) => {
    const p = (catalog || []).find((x) => x.id === id);
    return p ? Number(p.price) : 0;
  };
  const total = cart.reduce((s, it) => s + priceOf(it.product_id) * it.quantity, 0);
  const remaining = Math.max(0, total - paid);

  // ---------- تحميل البيانات عند الدخول ----------
  useEffect(() => {
    if (step === 'client' && clients === undefined) {
      supabase
        .from('clients')
        .select('id, name, phone')
        .order('name')
        .limit(200)
        .then(({ data, error }) => setClients(error ? [] : data || []));
    }
    if (step === 'items' && catalog === undefined) {
      refreshCatalog();
    }
  }, [step, clients, catalog]);

  // ---------- حفظ محلي بعد كل تغيير (أوفلاين — قبل أي إرسال) ----------
  useEffect(() => {
    if (step === 'done') return;
    if (!(client || cart.length)) return; // مفيش إدخال لسه
    saveEditing('sale', { step, loc, client, cart, paid });
  }, [step, loc, client, cart, paid]);

  // ---------- خطوة1: اللوكيشن ----------
  function askLoc() {
    setErr('');
    setLocMsg('');
    if (!navigator.geolocation) {
      setLocMsg('الجهاز مش بيدعم تحديد الموقع — تقدر تكمّل عادي.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setStep('client');
      },
      () => setLocMsg('مقدرتش آخد اللوكيشن — تقدر تكمّل من غيره عادي.'),
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  // ---------- خطوة2: المحل ----------
  function pickClient(c) {
    setClient(c);
    setErr('');
    setStep('items');
  }

  async function createNew() {
    if (!newName.trim()) {
      setErr('اكتب اسم المحل الأول.');
      return;
    }
    setBusy(true);
    setErr('');
    const { data, error } = await supabase.rpc('create_client', {
      p_name: newName.trim(),
      p_phone: newPhone.trim() || null,
      p_lat: loc?.lat ?? null,
      p_lng: loc?.lng ?? null,
    });
    setBusy(false);
    if (error) return setErr(error.message);
    const c = { id: data, name: newName.trim(), phone: newPhone.trim() || null };
    setClients((cs) => [...(cs || []), c].sort((a, b) => a.name.localeCompare(b.name, 'ar')));
    setNewMode(false);
    setNewName('');
    setNewPhone('');
    pickClient(c);
  }

  // ---------- خطوة3: الأصناف ----------
  function addItem(p) {
    const max = Number(p.on_hand ?? Infinity);
    setCart((cs) => {
      const i = cs.findIndex((x) => x.product_id === p.id);
      if (i >= 0) {
        if (cs[i].quantity >= max) return cs; // وصل للمتاح — مانزودش
        return cs.map((x, j) => (j === i ? { ...x, quantity: x.quantity + 1 } : x));
      }
      return [...cs, { product_id: p.id, name: p.name, quantity: Math.min(1, max) }];
    });
  }
  function setQty(id, q2) {
    const p = (catalog || []).find((x) => x.id === id);
    const max = p ? Number(p.on_hand ?? Infinity) : Infinity;
    const q3 = Math.min(q2, max); // مانبيعش أكتر من المتاح في العهدة
    setCart((cs) =>
      q3 <= 0
        ? cs.filter((x) => x.product_id !== id)
        : cs.map((x) => (x.product_id === id ? { ...x, quantity: q3 } : x))
    );
  }

  // ---------- خطوة4: الدفع ----------
  function applyPaid(v) {
    const n = Math.max(0, Math.min(total, Number(v) || 0));
    setPaid(n);
    setPaidInput('');
  }

  // ---------- خطوة5: التأكيد ----------
  async function confirm() {
    setBusy(true);
    setErr('');
    const p_items = cart.map((x) => ({ product_id: x.product_id, quantity: x.quantity }));
    const payload = {
      p_client_id: client.id,
      p_items,
      p_paid: paid,
      p_lat: loc?.lat ?? null,
      p_lng: loc?.lng ?? null,
      p_note: null,
    };
    try {
      // النت مقطوع → نحفظ في طابور الرفع ونغلق (بانر الرئيسية يرفعها أول ما يرجع)
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queuePending('sale', payload);
        await clearEditing('sale');
        onClose();
        return;
      }
      const { data, error } = await supabase.rpc('create_sale', payload);
      if (error) {
        if (isOfflineError(error)) {
          await queuePending('sale', payload);
          await clearEditing('sale');
          onClose();
          return;
        }
        if (/product not found/i.test(error.message || '')) {
          setCatErr(true);
          return setErr(
            `صنف في الفاتورة مش متاح في عهدتك — اضغط «تحديث الأصناف» وراجع اللي استلمته.`
          );
        }
        return setErr(error.message);
      }
      await clearEditing('sale');
      setResult(data);
      setStep('done');
      onDone && onDone();
    } finally {
      setBusy(false);
    }
  }

  // ---------- الفاتورة: طباعة / صورة / واتساب ----------
  function doPrint(kind) {
    document.body.setAttribute('data-print', kind);
    const cleanup = () => {
      document.body.removeAttribute('data-print');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 30000); // احتياطي لو afterprint ما اتبعتش
  }

  async function shareImage() {
    try {
      // رسم يدوي على Canvas — بدون قصّ وباتجاه RTL ثابت (lib/invoiceImage)
      const blob = await renderInvoiceImage({
        invoice: result || {},
        items: cart.map((x) => ({
          name: x.name,
          quantity: x.quantity,
          unit_price: priceOf(x.product_id),
        })),
        client,
        repName: rep?.name,
        tenantName,
        footerPhone,
        loc,
      });
      const file = new File([blob], `facture-${result?.invoice_no || 'sale'}.png`, {
        type: 'image/png',
      });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'فاتورة بيع' });
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
    } catch {
      setErr('مقدرتش أعمل صورة الفاتورة — جرّب «طباعة» ثم حفظ كـPDF.');
    }
  }

  function openWhatsapp() {
    const digits = (client?.phone || '').replace(/\D/g, '');
    if (!digits) return;
    const num2 = digits.startsWith('0') ? '2' + digits : digits;
    const lines = [
      `فاتورة بيع #${result?.invoice_no}`,
      `المحل: ${client?.name}`,
      ...cart.map((x) => `${x.name} × ${num(x.quantity)}`),
      `الإجمالي: ${money(result?.total)}`,
      `المدفوع: ${money(result?.paid)}`,
      `المتبقي: ${money(result?.remaining)}`,
    ];
    window.open(`https://wa.me/${num2}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank');
  }

  // ============================================================
  // الشاشات
  // ============================================================

  // -----1: اللوكيشن -----
  if (step === 'loc') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={onClose}>✕ إلغاء</button>
          <span className="t">💰 بيع بضاعة</span>
          <span className="muted" style={{ fontSize: 13, marginInlineStart: 'auto' }}>{tenantName}</span>
        </div>
        <div className="rf-body rf-center">
          <div className="big-emoji">📍</div>
          <h2>ابعت لوكيشن المحل</h2>
          <p className="muted">اختياري — يساعد الشركة تعرف مسارك وآخر زيارة.</p>
          {locMsg && <div className="banner warn">{locMsg}</div>}
          {err && <div className="banner danger">{err}</div>}
          <button className="btn primary big" onClick={askLoc}>📍 ابعت اللوكيشن</button>
          <button className="btn ghost" onClick={() => setStep('client')}>
            كمّل من غير لوكيشن ←
          </button>
        </div>
      </div>
    );
  }

  // -----2: المحل -----
  if (step === 'client') {
    const list = (clients || []).filter((c) =>
      q.trim() ? c.name.includes(q.trim()) : true
    );
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={() => setStep('loc')}>◀︎ رجوع</button>
          <span className="t">المحل</span>
        </div>
        <div className="rf-body">
          {err && <div className="banner danger">{err}</div>}
          {!newMode && (
            <>
              <input
                className="field"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="🔍 ابحث عن محل في «عملا لي»…"
              />
              {clients === undefined && <div className="muted center-pad">جاري التحميل…</div>}
              {clients !== undefined && clients.length === 0 && (
                <div className="banner info">مفيش عملاء لسه — اعمل «محل جديد» تحت.</div>
              )}
              <div className="rf-lines">
                {list.map((c) => (
                  <button key={c.id} className="rf-pick" onClick={() => pickClient(c)}>
                    <span className="pn">🏪 {c.name}</span>
                    {c.phone && <span className="pp">📲</span>}
                  </button>
                ))}
              </div>
              <button className="btn primary big" onClick={() => setNewMode(true)}>
                ＋ محل جديد
              </button>
            </>
          )}
          {newMode && (
            <div className="rf-lines">
              <h2>محل جديد</h2>
              <label className="field">
                <span>اسم المحل *</span>
                <input className="field" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="مثال: بقالة النور" />
              </label>
              <label className="field">
                <span>رقم الواتساب (اختياري)</span>
                <input className="field" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} inputMode="tel" placeholder="01xxxxxxxxx" />
              </label>
              {loc && <div className="banner info">📍 اللوكيشن هيتسجّل مع المحل</div>}
              <button className="btn primary big" disabled={busy} onClick={createNew}>
                {busy ? 'جاري الحفظ…' : '✔ إنشاء والمتابعة'}
              </button>
              <button className="btn ghost" onClick={() => setNewMode(false)}>إلغاء</button>
            </div>
          )}
        </div>
      </div>
    );
  }

  // -----3: الأصناف -----
  if (step === 'items') {
    const shown = catalog || [];
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={() => setStep('client')}>◀︎ رجوع</button>
          <span className="t">🏪 {client?.name}</span>
          <span className="muted" style={{ fontSize: 13, marginInlineStart: 'auto' }}>{tenantName}</span>
        </div>
        <div className="rf-body">
          {catalog === undefined && <div className="muted center-pad">جاري التحميل…</div>}
          {catalog !== undefined && shown.length === 0 && (
            <div className="banner warn">مفيش بضاعة في عهدتك — أول ما تستلم فاتورة هتظهر الأصناف هنا.</div>
          )}
          <div className="cat-grid">
            {shown.map((p) => (
              <button key={p.id} className="cat-tile" onClick={() => addItem(p)}>
                <span className="cn">{p.name}</span>
                <span className="cu">{p.unit} · متاح {num(p.on_hand)}</span>
              </button>
            ))}
          </div>

          {cart.length > 0 && (
            <div className="rf-lines">
              {cart.map((x) => (
                <div className="rf-line" key={x.product_id}>
                  <div className="nm">{x.name}</div>
                  <div className="stepper">
                    <button onClick={() => setQty(x.product_id, x.quantity - 1)}>−</button>
                    <span className="q">{num(x.quantity)}</span>
                    <button onClick={() => setQty(x.product_id, x.quantity + 1)}>＋</button>
                    <button className="del" onClick={() => setQty(x.product_id, 0)}>🗑</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="rf-foot">
          <div className="rf-sum">
            🧾 <b>{num(cart.length)}</b> أصناف
          </div>
          <button
            className="btn primary big grow"
            disabled={!cart.length}
            onClick={() => setStep('pay')}
          >
            مراجعة ←
          </button>
        </div>
      </div>
    );
  }

  // -----4: الدفع -----
  if (step === 'pay') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={() => setStep('items')}>◀︎ رجوع</button>
          <span className="t">الدفع</span>
        </div>
        <div className="rf-body">
          <div className="card" style={{ textAlign: 'center' }}>
            <div className="muted">إجمالي الفاتورة</div>
            <div className="kpi-val">{money(total)}</div>
          </div>
          <h3>المحل دفع كام دلوقتي؟</h3>
          <div className="pay-quick">
            <button className="btn big" onClick={() => applyPaid(0)}>💵 صفر — كله آجل</button>
            <button className="btn big" onClick={() => applyPaid(total)}>💰 الإجمالي</button>
            <button className="btn big" onClick={() => document.getElementById('paid-manual')?.focus()}>
              ✏️ مبلغ يدوي
            </button>
          </div>
          <label className="field">
            <span>أو اكتب المبلغ يدويًا</span>
            <input
              id="paid-manual"
              className="field"
              inputMode="decimal"
              value={paidInput}
              onChange={(e) => setPaidInput(e.target.value)}
              onBlur={() => paidInput && applyPaid(paidInput)}
              placeholder="0"
            />
          </label>
          <div className="card">
            <div className="sum-row">
              <span>المدفوع</span>
              <b>{money(paid)}</b>
            </div>
            <div className="sum-row rem" style={{ border: 'none' }}>
              <span>المتبقي = مديونية على المحل</span>
              <b>{money(remaining)}</b>
            </div>
          </div>
          {err && <div className="banner danger">{err}</div>}
        </div>
        <div className="rf-foot">
          <button className="btn primary big grow" onClick={() => setStep('review')}>
            مراجعة الفاتورة ←
          </button>
        </div>
      </div>
    );
  }

  // -----5: المراجعة -----
  if (step === 'review') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={() => setStep('pay')}>◀︎ رجوع</button>
          <span className="t">راجع الفاتورة</span>
          <span className="muted" style={{ fontSize: 13, marginInlineStart: 'auto' }}>{tenantName}</span>
        </div>
        <div className="rf-body">
          {catErr && (
            <button className="btn ghost" onClick={refreshCatalog}>
              🔄 تحديث الأصناف
            </button>
          )}
          <div className="card">
            <div className="sum-row">
              <span>المحل</span>
              <b>🏪 {client?.name}</b>
            </div>
            {loc && (
              <div className="sum-row">
                <span>اللوكيشن</span>
                <b style={{ color: 'var(--pri)' }}>📍 مُرسل</b>
              </div>
            )}
            {cart.map((x) => (
              <div className="sum-row" key={x.product_id}>
                <span>
                  {x.name} <span className="muted">× {num(x.quantity)}</span>
                </span>
                <b>{money(priceOf(x.product_id) * x.quantity)}</b>
              </div>
            ))}
            <div className="sum-row total">
              <span>الإجمالي</span>
              <span>{money(total)}</span>
            </div>
            <div className="sum-row">
              <span>المدفوع</span>
              <b>{money(paid)}</b>
            </div>
            <div className="sum-row rem" style={{ border: 'none' }}>
              <span>المتبقي</span>
              <b>{money(remaining)}</b>
            </div>
          </div>
          {err && <div className="banner danger">{err}</div>}
        </div>
        <div className="rf-foot">
          <button className="btn big" onClick={() => setStep('pay')}>◀︎ تعديل</button>
          <button className="btn primary big grow" disabled={busy} onClick={confirm}>
            {busy ? 'جاري التأكيد…' : '✔ أكّد البيع'}
          </button>
        </div>
      </div>
    );
  }

  // -----6: الفاتورة جاهزة -----
  const invoiceItems = cart.map((x) => ({
    name: x.name,
    quantity: x.quantity,
    unit_price: priceOf(x.product_id),
  }));
  return (
    <div className="rf">
      <div className="rf-top">
        <span className="t">✅ تم البيع — فاتورة #{result?.invoice_no}</span>
      </div>
      <div className="rf-body">
        {err && <div className="banner danger">{err}</div>}
        <InvoiceDoc
          invoice={result || {}}
          items={invoiceItems}
          client={client}
          repName={rep?.name}
          tenantName={tenantName}
          footerPhone={footerPhone}
          loc={loc}
        />
        <div className="inv-actions">
          <button className="btn" onClick={() => doPrint('thermal')}>🖨️ حرارية58mm</button>
          <button className="btn" onClick={() => doPrint('a4')}>🖨️ طباعة A4</button>
          <button className="btn" onClick={shareImage}>📷 حفظ صورة</button>
          {client?.phone && (
            <button className="btn wa" onClick={openWhatsapp}>📲 واتساب للمحل</button>
          )}
        </div>
        {!client?.phone && (
          <div className="banner info">لو عايز يتبعت واتساب للمحل: زوّدله رقم في «عملا لي».</div>
        )}
      </div>
      <div className="rf-foot">
        <button className="btn primary big grow" onClick={onClose}>✔ تمام — للرئيسية</button>
      </div>
    </div>
  );
}
