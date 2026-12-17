'use client';

// ============================================================
// لقطة — فلو الاستلام (spec §4.3):
// كاميرا → قراءة ذكية → شاشة تأكيد (±/حذف/إضافة صنف) → confirm_receive
// الاحتياطي دائمًا: إدخال يدوي (أي فشل في القراءة لا يوقف المندوب).
// ============================================================
import { useEffect, useRef, useState } from 'react';
import { saveEditing, clearEditing, queuePending, isOfflineError } from '../lib/offline';
import { supabase } from '../lib/supabase';
import { money, num } from '../lib/format';

const SCAN_MSG = {
  no_ai_key: 'القراءة الذكية مش مفعّلة (مفتاح AI ناقص في الإعدادات) — راجع الأصناف يدويًا وسجّل.',
  scan_failed: 'القراءة الذكية فشلت هالمرة — راجع الصفوف يدويًا قبل التأكيد.',
  network: 'مفيش اتصال بالإنترنت — اتأكد من النت وجرب تاني.',
  server: 'إعدادات السيرفر ناقصة (SUPABASE_SECRET_KEY) — سجّل يدويًا.',
  auth: 'جلستك انتهت — ارجع وسجّل دخول تاني.',
  manual: 'إدخال يدوي — زوّد الأصناف بنفسك.',
};

// تصغير الصورة قبل الإرسال (أداء + حدود الطلب)
function fileToB64(file, max = 1600, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', quality).split(',')[1]);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('bad_image'));
    };
    img.src = url;
  });
}

export default function ReceiveFlow({ session, onClose, draft }) {
  const [step, setStep] = useState('capture'); // capture | scanning | confirm | done
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [photoB64, setPhotoB64] = useState(null);
  const [photoPath, setPhotoPath] = useState(null);
  const [photoUrl, setPhotoUrl] = useState(null);
  const [scanned, setScanned] = useState(false);
  const [scanError, setScanError] = useState(null);
  const [lines, setLines] = useState([]);
  const [result, setResult] = useState(null);
  const [picker, setPicker] = useState(false);
  const [linkIdx, setLinkIdx] = useState(null); // فهرس السطر اللي هنربطه بالكتالوج
  const [cat, setCat] = useState(undefined); // undefined=تحميل · []=فارغ/خطأ · array
  const [catQ, setCatQ] = useState('');

  // استعادة مسودة أوفلاين: صورة محفوظة (+ سطور) — مرة واحدة عند الفتح
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    const p = draft?.payload;
    if (!p) return;
    if (!p.photoB64 && !((p.lines || []).length && p.atConfirm)) return;
    restoredRef.current = true;
    setPhotoB64(p.photoB64 || null);
    if (p.atConfirm) {
      setLines(p.lines || []);
      setScanned(!!p.scanned);
      setScanError(p.scanError || null);
      setPhotoPath(p.photoPath || null);
      setPhotoUrl(p.photoUrl || null);
      setStep('confirm');
    } else {
      setStep('scanning');
      doScan(p.photoB64);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const fileRef = useRef(null);

  function reset() {
    setErr('');
    setPhotoB64(null);
    setPhotoPath(null);
    setPhotoUrl(null);
    setScanned(false);
    setScanError(null);
    setLines([]);
    setResult(null);
    setBusy(false);
  }

  function backToCapture() {
    reset();
    setStep('capture');
  }

  async function onFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setErr('');
    try {
      const b64 = await fileToB64(f);
      setPhotoB64(b64);
      saveEditing('receive', { photoB64: b64 }); // محلي أولًا (spec §9)
      setStep('scanning');
      await doScan(b64);
    } catch {
      setErr('مش قدرت أقرا الصورة دي — جرّب صورة تانية.');
    }
  }

  async function doScan(b64) {
    setBusy(true);
    setScanError(null);
    setErr('');
    try {
      const res = await fetch('/api/scan-invoice', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ image_b64: b64 }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.error === 'unauthorized' || data.error === 'not_rep') {
          setScanError('auth');
        } else if (data.error === 'server_not_configured') {
          setScanError('server');
        } else {
          setScanError('network');
        }
        return; // نبقى على شاشة القراءة مع أزرار الاحتياطي
      }
      setPhotoPath(data.photo_path || null);
      setPhotoUrl(data.photo_url || null);
      setScanned(!!data.scanned);
      setScanError(data.scan_error || null);
      setLines(Array.isArray(data.lines) ? data.lines : []);
      setStep('confirm');
    } catch {
      setScanError('network');
    } finally {
      setBusy(false);
    }
  }

  function manualEntry() {
    setPhotoPath(null);
    setPhotoUrl(null);
    setPhotoB64(null);
    setScanned(false);
    setScanError('manual');
    setLines([]);
    setStep('confirm');
  }

  // ---------- شاشة التأكيد ----------
  function setQty(i, q) {
    setLines((ls) =>
      ls.map((l, j) => (j === i ? { ...l, quantity: Math.max(1, q) } : l))
    );
  }
  function delLine(i) {
    setLines((ls) => ls.filter((_, j) => j !== i));
  }
  function renameLine(i, v) {
    setLines((ls) =>
      ls.map((l, j) => (j === i ? { ...l, product_text: v, name: v } : l))
    );
  }
  function addProduct(p) {
    if (linkIdx != null) {
      const idx = linkIdx;
      setLines((ls) =>
        ls.map((l, j) =>
          j === idx
            ? { ...l, product_id: p.id, name: p.name, product_text: p.name, unit_price: p.price }
            : l
        )
      );
      setLinkIdx(null);
      return;
    }
    setLines((ls) => {
      const i = ls.findIndex((l) => l.product_id === p.id);
      if (i >= 0) {
        return ls.map((l, j) =>
          j === i ? { ...l, quantity: l.quantity + 1 } : l
        );
      }
      return [
        ...ls,
        { product_id: p.id, name: p.name, unit_price: p.price, quantity: 1 },
      ];
    });
  }

  async function openPicker(i = null) {
    setLinkIdx(i);
    setPicker(true);
    if (cat !== undefined) return;
    const { data, error } = await supabase
      .from('products')
      .select('id, name, unit, price')
      .eq('active', true)
      .order('name');
    setCat(error ? [] : data || []);
  }

  async function confirm() {
    setBusy(true);
    setErr('');
    try {
      const p_items = lines.map((l) =>
        l.product_id
          ? { product_id: l.product_id, quantity: l.quantity }
          : { product_text: (l.product_text || l.name || '').trim(), quantity: l.quantity }
      );
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        await queuePending('receive', { photoB64, lines, scanned, scanError, photoPath, photoUrl, atConfirm: true });
        await clearEditing('receive');
        onClose();
        return;
      }
      const { data, error } = await supabase.rpc('confirm_receive', {
        p_items,
        p_photo_path: photoPath,
      });
      if (error) {
        if (isOfflineError(error)) {
          await queuePending('receive', { photoB64, lines, scanned, scanError, photoPath, photoUrl, atConfirm: true });
          await clearEditing('receive');
          onClose();
          return;
        }
        setErr(error.message);
        return;
      }
      await clearEditing('receive');
      setResult(data);
      setStep('done');
    } finally {
      setBusy(false);
    }
  }

  // حفظ تلقائي في شاشة التأكيد (كل تعديل على السطور/الصورة)
  useEffect(() => {
    if (step !== 'confirm') return;
    saveEditing('receive', { photoB64, lines, scanned, scanError, photoPath, photoUrl, atConfirm: true });
  }, [step, lines, photoB64, scanned, scanError, photoPath, photoUrl]);

  const total = lines.reduce(
    (s, l) => s + (Number(l.unit_price) || 0) * Number(l.quantity || 0),
    0
  );
  const unknownCount = lines.filter((l) => !l.product_id).length;
  const photoSrc = photoUrl || (photoB64 ? `data:image/jpeg;base64,${photoB64}` : null);
  const filteredCat = (cat || []).filter((p) =>
    catQ.trim() ? p.name.includes(catQ.trim()) : true
  );

  // ===================== capture =====================
  if (step === 'capture') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={onClose}>✕ إلغاء</button>
          <span className="t">📦 استلام بضاعة</span>
        </div>
        <div className="rf-body rf-center">
          <div className="big-emoji">🧾</div>
          <h2>صوّر فاتورة المخزن</h2>
          <p className="muted">الأصناف هتتقرو تلقائيًا — تراجعها وتأكد.</p>
          {err && <div className="banner danger">{err}</div>}
          <button className="btn primary big" onClick={() => fileRef.current?.click()}>
            📷 التقاط صورة
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={onFile}
          />
          <button className="btn ghost" onClick={manualEntry}>
            ✏️ إدخال يدوي بدون صورة
          </button>
        </div>
      </div>
    );
  }

  // ===================== scanning =====================
  if (step === 'scanning') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={backToCapture}>◀︎ رجوع</button>
          <span className="t">جاري القراءة</span>
        </div>
        <div className="rf-body rf-center">
          {photoSrc && <img className="rf-photo" src={photoSrc} alt="الفاتورة" />}
          {!scanError && (
            <>
              <div className="spin" />
              <h3>جاري قراءة الفاتورة…</h3>
              <p className="muted">ثانية أو تنين — الذكاء الاصطناعي بيقرأ الأصناف.</p>
              <button className="btn ghost" onClick={backToCapture} disabled={busy}>
                إلغاء
              </button>
            </>
          )}
          {scanError && (
            <>
              <div className="banner warn">{SCAN_MSG[scanError] || SCAN_MSG.scan_failed}</div>
              {(scanError === 'network' || scanError === 'scan_failed') && (
                <button
                  className="btn primary big"
                  disabled={busy || !photoB64}
                  onClick={() => doScan(photoB64)}
                >
                  🔄 إعادة المحاولة
                </button>
              )}
              {scanError !== 'auth' && (
                <button className="btn primary big" onClick={manualEntry}>
                  ✏️ إدخال يدوي
                </button>
              )}
              <button className="btn ghost" onClick={backToCapture}>
                📷 صورة تانية
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  // ===================== confirm =====================
  if (step === 'confirm') {
    return (
      <div className="rf">
        <div className="rf-top">
          <button className="btn tiny ghost" onClick={backToCapture}>◀︎ رجوع</button>
          <span className="t">راجع الفاتورة</span>
        </div>
        <div className="rf-body">
          {photoSrc && <img className="rf-photo" src={photoSrc} alt="الفاتورة" />}
          {!scanned && scanError && (
            <div className="banner warn">{SCAN_MSG[scanError] || SCAN_MSG.manual}</div>
          )}
          {err && <div className="banner danger">{err}</div>}

          {lines.length === 0 && (
            <div className="muted center-pad">
              لسه مفيش أصناف — زوّد بالزرار اللي تحت.
            </div>
          )}

          <div className="rf-lines">
            {lines.map((l, i) => (
              <div className="rf-line" key={i}>
                <div className="nm">
                  {l.product_id ? (
                    l.name
                  ) : (
                    <input
                      className="txt"
                      value={l.product_text ?? l.name ?? ''}
                      onChange={(e) => renameLine(i, e.target.value)}
                      placeholder="اسم الصنف"
                    />
                  )}
                </div>
                <div className="stepper">
                  <button onClick={() => setQty(i, l.quantity - 1)} aria-label="ناقص">−</button>
                  <span className="q">{num(l.quantity)}</span>
                  <button onClick={() => setQty(i, l.quantity + 1)} aria-label="زائد">＋</button>
                  {l.product_id == null && (
                    <button
                      onClick={() => openPicker(i)}
                      title="اربط الصنف ده بكتالوج الشركة"
                      style={{ background: 'var(--accent-bg)', color: 'var(--accent)', borderColor: '#f5cfc0' }}
                    >
                      🔗
                    </button>
                  )}
                  <button className="del" onClick={() => delLine(i)} aria-label="حذف">🗑</button>
                </div>
                <div className="money">
                  {l.unit_price != null ? (
                    <>
                      <b>{money(l.quantity * l.unit_price)}</b>
                      <span className="sub">{money(l.unit_price)} × {num(l.quantity)}</span>
                    </>
                  ) : (
                    <span className="sub">بدون سعر</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          <button className="btn ghost" onClick={openPicker}>＋ إضافة صنف من الكتالوج</button>
          {unknownCount > 0 && (
            <div className="banner warn">
              ⚠️ {unknownCount} صنف مش مربوط بالكتالوج — <b>مش هيدخل عهدة المندوب</b> ولا يتباع.{' '}
              اضغط <b>🔗</b> جنبه واختار الصنف من الكتالوج (ولازم يكون الصنف مضاف عند الشركة الأول).
            </div>
          )}

          {picker && (
            <div className="rf-picker">
              <div className="rf-top">
                <button className="btn tiny ghost" onClick={() => setPicker(false)}>◀︎ رجوع</button>
                <span className="t">{linkIdx == null ? 'إضافة صنف' : '🔗 ربط صنف بالكتالوج'}</span>
              </div>
              <div className="rf-body">
                <input
                  className="field"
                  value={catQ}
                  onChange={(e) => setCatQ(e.target.value)}
                  placeholder="🔍 بحث بالاسم…"
                />
                {cat === undefined && <div className="muted center-pad">جاري التحميل…</div>}
                {cat !== undefined && cat.length === 0 && (
                  <div className="muted center-pad">
                    مفيش أصناف — لازم شركة تضيف كتالوجها الأول.
                  </div>
                )}
                <div className="rf-lines">
                  {filteredCat.map((p) => (
                    <button
                      key={p.id}
                      className="rf-pick"
                      onClick={() => {
                        addProduct(p);
                        setPicker(false);
                        setCatQ('');
                      }}
                    >
                      <span className="pn">{p.name}</span>
                      <span className="pp">{money(p.price)}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="rf-foot">
          <div className="rf-sum">
            <b>{num(lines.length)}</b> أصناف · {money(total)}
          </div>
          <button
            className="btn primary big grow"
            disabled={!lines.length || busy}
            onClick={confirm}
          >
            ✔ تأكيد الاستلام
          </button>
        </div>
      </div>
    );
  }

  // ===================== done =====================
  return (
    <div className="rf">
      <div className="rf-body rf-center">
        <div className="big-emoji">✅</div>
        <h2>تم استلام البضاعة</h2>
        <p className="kpi-val">{money(result?.total)}</p>
        <p className="muted">
          {num(result?.items)} صنف في الفاتورة
          {Number(result?.unmatched) > 0
            ? ` · ${num(result.unmatched)} غير مطابق (بدون سعر)`
            : ''}
        </p>
        <p className="muted foot">مربعات بضاعتي اتحدّثت — ارجع للرئيسية تشوفها.</p>
        <button className="btn primary big" onClick={onClose}>تمام</button>
      </div>
    </div>
  );
}
