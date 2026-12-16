'use client';

// ============================================================
// لقطة — المرحلة4: التحصيل · المرتجع · تسليم النقدية
// كلها تبدأ باختيار المحل وتنتهي بإيصال جاهز للطباعة/الصورة/واتساب.
// ============================================================
import { useEffect, useState } from 'react';
import { saveEditing, clearEditing, queuePending, isOfflineError } from '../lib/offline';
import { supabase } from '../lib/supabase';
import { money, num, dateTime } from '../lib/format';
import InvoiceDoc from './InvoiceDoc';
import { renderInvoiceImage } from '../lib/invoiceImage';

// ---------- مشترك: اختيار عميل (يعرض رصيده) ----------
function ClientPicker({ onPick, back }) {
  const [clients, setClients] = useState(undefined);
  const [balances, setBalances] = useState({});
  const [q, setQ] = useState('');

  useEffect(() => {
    supabase
      .from('clients')
      .select('id, name, phone')
      .order('name')
      .limit(200)
      .then(({ data, error }) => setClients(error ? [] : data || []));
    supabase
      .from('client_balances')
      .select('client_id, balance')
      .limit(2000)
      .then(({ data }) => {
        const m = {};
        (data || []).forEach((r) => { m[r.client_id] = Number(r.balance); });
        setBalances(m);
      });
  }, []);

  const list = (clients || []).filter((c) => (q.trim() ? c.name.includes(q.trim()) : true));

  return (
    <div className="rf">
      <div className="rf-top">
        <button className="btn tiny ghost" onClick={back}>◀︎ رجوع</button>
        <span className="t">اختر المحل</span>
      </div>
      <div className="rf-body">
        <input className="field" value={q} onChange={(e) => setQ(e.target.value)} placeholder="🔍 ابحث بالاسم…" />
        {clients === undefined && <div className="muted center-pad">جاري التحميل…</div>}
        {clients !== undefined && clients.length === 0 && (
          <div className="banner info">مفيش عملاء لسه — اعمل «محل جديد» من زرار البيع.</div>
        )}
        <div className="rf-lines">
          {list.map((c) => {
            const b = balances[c.id] ?? 0;
            return (
              <button key={c.id} className="rf-pick" onClick={() => onPick({ ...c, balance: b })}>
                <span className="pn">🏪 {c.name}</span>
                <span className="pp" style={{ color: b > 0 ? 'var(--accent)' : 'var(--muted)' }}>
                  {b > 0 ? `عليه ${money(b)}` : 'مدفوع ✓'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ---------- مشترك: إجراءات الإيصال (طباعة/صورة/واتساب) ----------
function useReceiptActions({ invoice, kind, items, client, repName, tenantName, footerPhone, balanceAfter }) {
  const [err, setErr] = useState('');

  function doPrint(mode) {
    document.body.setAttribute('data-print', mode);
    const cleanup = () => {
      document.body.removeAttribute('data-print');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    setTimeout(cleanup, 30000);
  }

  async function shareImage() {
    try {
      const blob = await renderInvoiceImage({
        kind, invoice, items, client, repName, tenantName, footerPhone, loc: null, balanceAfter,
      });
      const file = new File([blob], `receipt-${invoice.invoice_no}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'إيصال' });
        return;
      }
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
    } catch {
      setErr('مقدرتش أعمل صورة الإيصال — جرّب «طباعة» ثم حفظ كـPDF.');
    }
  }

  function openWhatsapp() {
    const digits = (client?.phone || '').replace(/\D/g, '');
    if (!digits) return;
    const n = digits.startsWith('0') ? '2' + digits : digits;
    const label = kind === 'collection' ? 'تحصيل' : kind === 'return' ? 'مرتجع' : 'فاتورة';
    const lines = [
      `${label} #${invoice.invoice_no}`,
      `المحل: ${client?.name}`,
      kind === 'collection'
        ? `المبلغ المحصّل: ${money(invoice.paid)}`
        : `القيمة: ${money(invoice.total)}`,
      `التاريخ: ${dateTime(invoice.created_at)}`,
    ];
    window.open(`https://wa.me/${n}?text=${encodeURIComponent(lines.join('\n'))}`, '_blank');
  }

  return { err, setErr, doPrint, shareImage, openWhatsapp };
}

function ReceiptActions({ wa, useWa, onErr, doPrint, shareImage, openWhatsapp }) {
  return (
    <>
      {onErr && <div className="banner danger">{onErr}</div>}
      <div className="inv-actions">
        <button className="btn" onClick={() => doPrint('thermal')}>🖨️ حرارية</button>
        <button className="btn" onClick={() => doPrint('a4')}>🖨️ A4</button>
        <button className="btn" onClick={shareImage}>📷 صورة</button>
        {useWa && <button className="btn wa" onClick={openWhatsapp}>📲 واتساب</button>}
      </div>
    </>
  );
}

// ============================================================
//1) التحصيل
// ============================================================
export function CollectionFlow({ rep, ctx, onClose, draft }) {
  const D0 = draft?.payload || null;
  const [step, setStep] = useState(D0 ? 'amount' : 'client');
  const [client, setClient] = useState(D0?.client || null);
  const [amount, setAmount] = useState(D0?.amount || '');
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const receipt = useReceiptActions({
    kind: 'collection',
    invoice: result
      ? { invoice_no: result.invoice_no, paid: result.amount, total: 0, remaining: 0, created_at: result.created_at }
      : {},
    items: [],
    client,
    repName: rep?.name,
    tenantName: ctx?.tenant_name,
    footerPhone: ctx?.invoice_footer_phone,
    balanceAfter: client && result ? client.balance - Number(result.amount) : null,
  });

  // حفظ محلي بعد كل تغيير (أوفلاين)
  useEffect(() => {
    if (step === 'done' || !client) return;
    saveEditing('collection', { client, amount });
  }, [client, amount, step]);

  async function confirm() {
    const amt = Number(amount);
    if (!(amt > 0)) return setErr('اكتب المبلغ اللي قبضته.');
    setBusy(true);
    setErr('');
    try {
      const payload = { p_client_id: client.id, p_amount: amt, p_note: null };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queuePending('collection', payload);
        await clearEditing('collection');
        onClose();
        return;
      }
      const { data, error } = await supabase.rpc('create_collection', payload);
      if (error) {
        if (isOfflineError(error)) {
          await queuePending('collection', payload);
          await clearEditing('collection');
          onClose();
          return;
        }
        return setErr(error.message);
      }
      await clearEditing('collection');
      setResult(data);
      setStep('done');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'client') {
    return (
      <ClientPicker
        back={onClose}
        onPick={(c) => {
          setClient(c);
          setAmount('');
          setStep('amount');
        }}
      />
    );
  }

  if (step === 'amount') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={() => setStep('client')}>◀︎ رجوع</button>
          <span className="t">💵 تحصيل — {client?.name}</span>
        </div>
        <div className="rf-body">
          <div className="card" style={{ textAlign: 'center' }}>
            <div className="muted">رصيد المحل عليه</div>
            <div className="kpi-val" style={{ color: client.balance > 0 ? 'var(--accent)' : 'var(--pri-d)' }}>
              {money(client.balance)}
            </div>
          </div>
          <h3>قبض كام النهارده؟</h3>
          <div className="pay-quick">
            {client.balance > 0 && (
              <button className="btn big" onClick={() => setAmount(String(client.balance))}>
                💰 كل الرصيد
              </button>
            )}
            <label className="field" style={{ flex: '1 1 100%' }}>
              <span>المبلغ (ج.م)</span>
              <input
                className="field"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0"
              />
            </label>
          </div>
          {err && <div className="banner danger">{err}</div>}
        </div>
        <div className="rf-foot">
          <button className="btn primary big grow" disabled={busy} onClick={confirm}>
            {busy ? 'جاري التسجيل…' : '✔ تسجيل التحصيل'}
          </button>
        </div>
      </div>
    );
  }

  // done — إيصال
  return (
    <div className="rf">
      <div className="rf-top"><span className="t">✅ تم التحصيل — إيصال #{result?.invoice_no}</span></div>
      <div className="rf-body">
        <InvoiceDoc
          kind="collection"
          invoice={{
            invoice_no: result?.invoice_no,
            paid: result?.amount,
            total: 0,
            remaining: 0,
            created_at: result?.created_at,
          }}
          items={[]}
          client={client}
          repName={rep?.name}
          tenantName={ctx?.tenant_name}
          footerPhone={ctx?.invoice_footer_phone}
          balanceAfter={client.balance - Number(result?.amount || 0)}
        />
        <ReceiptActions
          onErr={receipt.err}
          doPrint={receipt.doPrint}
          shareImage={receipt.shareImage}
          openWhatsapp={receipt.openWhatsapp}
          useWa={!!client?.phone}
        />
      </div>
      <div className="rf-foot">
        <button className="btn primary big grow" onClick={onClose}>✔ تمام</button>
      </div>
    </div>
  );
}

// ============================================================
//2) المرتجع
// ============================================================
export function ReturnFlow({ rep, ctx, onClose, draft }) {
  const D0 = draft?.payload || null;
  const [step, setStep] = useState(D0 ? 'items' : 'client');
  const [client, setClient] = useState(D0?.client || null);
  const [catalog, setCatalog] = useState(undefined);
  const [cart, setCart] = useState(D0?.cart || []);
  const [result, setResult] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const priceOf = (id) => {
    const p = (catalog || []).find((x) => x.id === id);
    return p ? Number(p.price) : 0;
  };
  const total = cart.reduce((s, it) => s + priceOf(it.product_id) * it.quantity, 0);

  const receipt = useReceiptActions({
    kind: 'return',
    invoice: result
      ? { invoice_no: result.invoice_no, total: result.total, paid: 0, remaining: 0, created_at: result.created_at }
      : {},
    items: cart.map((x) => ({ name: x.name, quantity: x.quantity, unit_price: priceOf(x.product_id) })),
    client,
    repName: rep?.name,
    tenantName: ctx?.tenant_name,
    footerPhone: ctx?.invoice_footer_phone,
    balanceAfter: client && result ? client.balance - Number(result.total) : null,
  });

  useEffect(() => {
    if (step === 'items' && catalog === undefined) {
      supabase
        .from('products')
        .select('id, name, unit, price')
        .eq('active', true)
        .order('name')
        .then(({ data, error }) => setCatalog(error ? [] : data || []));
    }
  }, [step, catalog]);

  function addItem(p) {
    setCart((cs) => {
      const i = cs.findIndex((x) => x.product_id === p.id);
      if (i >= 0) return cs.map((x, j) => (j === i ? { ...x, quantity: x.quantity + 1 } : x));
      return [...cs, { product_id: p.id, name: p.name, quantity: 1 }];
    });
  }
  function setQty(id, q) {
    setCart((cs) =>
      q <= 0 ? cs.filter((x) => x.product_id !== id)
             : cs.map((x) => (x.product_id === id ? { ...x, quantity: q } : x))
    );
  }

  // حفظ محلي بعد كل تغيير (أوفلاين)
  useEffect(() => {
    if (step === 'done' || !client) return;
    saveEditing('return', { client, cart });
  }, [client, cart, step]);

  async function confirm() {
    setBusy(true);
    setErr('');
    try {
      const payload = {
        p_client_id: client.id,
        p_items: cart.map((x) => ({ product_id: x.product_id, quantity: x.quantity })),
        p_note: null,
      };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queuePending('return', payload);
        await clearEditing('return');
        onClose();
        return;
      }
      const { data, error } = await supabase.rpc('create_return', payload);
      if (error) {
        if (isOfflineError(error)) {
          await queuePending('return', payload);
          await clearEditing('return');
          onClose();
          return;
        }
        return setErr(error.message);
      }
      await clearEditing('return');
      setResult(data);
      setStep('done');
    } finally {
      setBusy(false);
    }
  }

  if (step === 'client') {
    return (
      <ClientPicker
        back={onClose}
        onPick={(c) => {
          setClient(c);
          setCart([]);
          setStep('items');
        }}
      />
    );
  }

  if (step === 'items') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={() => setStep('client')}>◀︎ رجوع</button>
          <span className="t">↩️ مرتجع — {client?.name}</span>
        </div>
        <div className="rf-body">
          {catalog === undefined && <div className="muted center-pad">جاري التحميل…</div>}
          {catalog !== undefined && catalog.length === 0 && (
            <div className="banner warn">مفيش أصناف في الكتالوج.</div>
          )}
          <div className="cat-grid">
            {(catalog || []).map((p) => (
              <button key={p.id} className="cat-tile" onClick={() => addItem(p)}>
                <span className="cn">{p.name}</span>
                <span className="cu">{p.unit}</span>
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
                  <div className="money"><b>{money(priceOf(x.product_id) * x.quantity)}</b></div>
                </div>
              ))}
            </div>
          )}
          {err && <div className="banner danger">{err}</div>}
        </div>
        <div className="rf-foot">
          <div className="rf-sum">🧾 <b>{num(cart.length)}</b> · {money(total)}</div>
          <button className="btn primary big grow" disabled={!cart.length || busy} onClick={confirm}>
            {busy ? 'جاري التسجيل…' : '✔ تأكيد المرتجع'}
          </button>
        </div>
      </div>
    );
  }

  // done
  return (
    <div className="rf">
      <div className="rf-top"><span className="t">✅ تم المرتجع — إيصال #{result?.invoice_no}</span></div>
      <div className="rf-body">
        <InvoiceDoc
          kind="return"
          invoice={{
            invoice_no: result?.invoice_no,
            total: result?.total,
            paid: 0,
            remaining: 0,
            created_at: result?.created_at,
          }}
          items={cart.map((x) => ({ name: x.name, quantity: x.quantity, unit_price: priceOf(x.product_id) }))}
          client={client}
          repName={rep?.name}
          tenantName={ctx?.tenant_name}
          footerPhone={ctx?.invoice_footer_phone}
          balanceAfter={client.balance - Number(result?.total || 0)}
        />
        <ReceiptActions
          onErr={receipt.err}
          doPrint={receipt.doPrint}
          shareImage={receipt.shareImage}
          openWhatsapp={receipt.openWhatsapp}
          useWa={!!client?.phone}
        />
      </div>
      <div className="rf-foot">
        <button className="btn primary big grow" onClick={onClose}>✔ تمام</button>
      </div>
    </div>
  );
}

// ============================================================
//3) تسليم النقدية
// ============================================================
export function HandoverFlow({ home, onClose, draft }) {
  const D0 = draft?.payload || null;
  const [amount, setAmount] = useState(D0?.amount || '');
  const [note, setNote] = useState(D0?.note || '');
  const [done, setDone] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  // حفظ محلي بعد كل تغيير (أوفلاين)
  useEffect(() => {
    if (done || (!amount && !note)) return;
    saveEditing('handover', { amount, note });
  }, [amount, note, done]);

  async function confirm() {
    const amt = Number(amount);
    if (!(amt > 0)) return setErr('اكتب المبلغ اللي سلّمه.');
    if (home && amt > Number(home.cash_left) + 0.001) {
      return setErr(`أكبر من باقي عندك (${money(home.cash_left)}) — تأكد من المبلغ.`);
    }
    setBusy(true);
    setErr('');
    try {
      const payload = { p_amount: amt, p_note: note.trim() || null };
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queuePending('handover', payload);
        await clearEditing('handover');
        onClose();
        return;
      }
      const { data, error } = await supabase.rpc('handover_cash', payload);
      if (error) {
        if (isOfflineError(error)) {
          await queuePending('handover', payload);
          await clearEditing('handover');
          onClose();
          return;
        }
        return setErr(error.message);
      }
      await clearEditing('handover');
      setDone(data);
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="rf">
        <div className="rf-body rf-center">
          <div className="big-emoji">🪙</div>
          <h2>تم تسليم النقدية</h2>
          <p className="kpi-val">{money(done.amount)}</p>
          <p className="muted">
            باقي عندك: {money(Number(home?.cash_left || 0) - Number(done.amount))}
          </p>
          <p className="muted foot">الشركة بتشوف التسليم في حسابها فورًا.</p>
          <button className="btn primary big" onClick={onClose}>تمام</button>
        </div>
      </div>
    );
  }

  return (
    <div className="rf">
      <div className="rf-top">
        <button className="btn tiny ghost" onClick={onClose}>✕ إلغاء</button>
        <span className="t">🪙 سلّم نقدية</span>
      </div>
      <div className="rf-body">
        {home && (
          <div className="card">
            <div className="sum-row"><span>💵 محصّل النهارده</span><b>{money(home.collected_today)}</b></div>
            <div className="sum-row"><span>🪙 سلّمت النهارده</span><b>{money(home.handed_today)}</b></div>
            <div className="sum-row" style={{ border: 'none' }}>
              <span>🏦 باقي عندك (خزينة)</span>
              <b style={{ color: 'var(--pri-d)' }}>{money(home.cash_left)}</b>
            </div>
          </div>
        )}
        <label className="field">
          <span>سلّمت كام النهارده؟ (ج.م)</span>
          <input
            className="field"
            inputMode="decimal"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0"
          />
        </label>
        <label className="field">
          <span>ملاحظة (اختياري)</span>
          <input
            className="field"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="مثال: سلّمت لمدير المخزن"
          />
        </label>
        {err && <div className="banner danger">{err}</div>}
      </div>
      <div className="rf-foot">
        <button className="btn primary big grow" disabled={busy} onClick={confirm}>
          {busy ? 'جاري التسجيل…' : '✔ تأكيد التسليم'}
        </button>
      </div>
    </div>
  );
}
