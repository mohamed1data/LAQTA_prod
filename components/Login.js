'use client';

import { useState, useEffect } from 'react';
import { supabase, APP_NAME, CONFIGURED } from '../lib/supabase';
import { authGuard } from '../lib/authGuard';
import Logo from './Logo';

const genPw = () => {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
};

// شاشة الدخول + التسجيل العام (OTP بريدي → تجربة7 أيام)
export default function Login() {
  const [mode, setMode] = useState('login'); // login | signup | otp | done
  const [pw, setPw] = useState(''); // كلمة مرور اللي المستخدم يختارها بنفسه

  // دخول
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  // تسجيل
  const [companyName, setCompanyName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [otp, setOtp] = useState('');
  const [pendingPw, setPendingPw] = useState('');
  const [pendingToken, setPendingToken] = useState('');
  const [shownPw, setShownPw] = useState('');

  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const cleanEmail = () => email.trim().toLowerCase();

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      const m = String(error.message || '');
      if (/fetch|network|failed/i.test(m) || error.status === 0) {
        setErr('مش قادر أتصل بقاعدة البيانات. راجع متغيّرات البيئة في Vercel وبعدها اعمل Redeploy.');
      } else if (/confirm/i.test(m)) {
        setErr('الإيميل لسه مؤكد. فعّل Auto Confirm للمستخدم في Supabase.');
      } else {
        setErr('الإيميل أو كلمة السر مش مظبوطين.');
      }
    }
    setBusy(false);
  }

  // ---------- التسجيل: إنشاء الحساب + إرسال كود OTP ----------
  async function doSignup(e) {
    e.preventDefault();
    if (phone.replace(/\D/g, '').length < 10) return setErr('اكتب رقم تليفون صحيح (10 أرقام على الأقل).');
    setBusy(true);
    setErr('');
    authGuard.ignore = true; // مانسيبش الشاشة تتبدل وإحنا بنعمل الحساب
    const password = pw.length >= 8 ? pw : genPw();
    const { data, error } = await supabase.auth.signUp({
      email: cleanEmail(),
      password,
      options: { data: { full_name: ownerName, phone, company_name: companyName } },
    });
    if (error) {
      authGuard.ignore = false;
      const m = String(error.message || '');
      if (/already registered/i.test(m)) setErr('الإيميل ده مسجّل بالفعل — سجّل دخول بدل كده.');
      else if (/rate/i.test(m)) setErr('كترت المحاولات — استنى شوية وجرّب تاني.');
      else if (/fetch|network|failed/i.test(m)) setErr('مش قادر أتصل — راجع النت وجرّب تاني.');
      else setErr(m);
      setBusy(false);
      return;
    }
    setPendingPw(password);

    // تأكيد الإيميل مقفول في المشروع → الجاهز على طول من غير كود
    if (data.session) {
      await finishSignup(data.session.access_token);
      return;
    }
    authGuard.ignore = false;
    setOtp('');
    setMode('otp');
    setBusy(false);
  }

  // ---------- إدخال الكود ----------
  async function verify(e) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    authGuard.ignore = true; // الجلسة المؤقتة ما تنقلبش الشاشة
    const { data, error } = await supabase.auth.verifyOtp({
      email: cleanEmail(),
      token: otp.trim(),
      type: 'signup',
    });
    if (error) {
      authGuard.ignore = false;
      setErr(/expired/i.test(String(error.message || '')) ? 'الكود انتهى — اطلب كود جديد.' : 'الكود مش مظبوط — جرب تاني.');
      setBusy(false);
      return;
    }
    await finishSignup(data.session?.access_token || '');
  }

  async function resend() {
    setErr('');
    setBusy(true);
    authGuard.ignore = true;
    const { error } = await supabase.auth.signUp({ email: cleanEmail(), password: pendingPw });
    setBusy(false);
    if (error && /already registered/i.test(String(error.message || ''))) {
      // الحساب اتعمل — الكود بيتبعث تاني مع أول signUp ناجح لاحقًا؛ نكتفي برسالة
      setErr('الكود اتبعت قبل كده — لو مش واصل استنى دقيقة وجرّب تاني.');
    } else if (error) {
      setErr('مش قدرت أعيد الإرسال — جرب بعد شوية.');
    } else {
      setErr('');
      alert('اتبعت كود جديد على إيميلك ✅');
    }
    authGuard.ignore = false;
  }

  // ---------- إنشاء الشركة بعد التأكيد ----------
  async function finishSignup(token) {
    // نخرج فورًا من الجلسة المؤقتة عشان المستخدم يفضل في شاشة التسجيل
    setPendingToken(token || '');
    await supabase.auth.signOut().catch(() => {});
    if (!token) {
      setErr('حصل مشكلة في التأكيد — جرب تاني.');
      setMode('signup');
      return;
    }
    const ok = await callSignup(token);
    authGuard.ignore = false;
    if (ok) {
      setShownPw(pendingPw);
      setMode('done');
    }
    // فشل → نفضل في شاشة الكود مع الرسالة وزارار إعادة المحاولة (من غير رجوع ل login)
  }

  async function callSignup(token) {
    try {
      const res = await fetch('/api/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          company_name: companyName,
          owner_name: ownerName,
          phone,
          email: cleanEmail(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.error) {
        const friendly = {
          already_registered: 'الإيميل ده عنده حساب بالفعل — سجّل دخول.',
          invalid_token: 'الكود انتهى — اطلب كود جديد وجرّب.',
          missing_token: 'حصل مشكلة — اضغط «إعادة المحاولة».',
        };
        setErr(friendly[data.error] || data.error || 'فشل إنشاء الشركة — اضغط «إعادة المحاولة».');
        return false;
      }
      return true;
    } catch {
      setErr('تعذّر الاتصال — اضغط «إعادة المحاولة».');
      return false;
    }
  }

  async function enterApp() {
    authGuard.ignore = false;
    setBusy(true);
    setErr('');
    const { error } = await supabase.auth.signInWithPassword({ email: cleanEmail(), password: shownPw });
    if (error) setErr('مش قادر أدخل دلوقتي — جرب كمان شوية.');
    setBusy(false);
  }

  // لو الشاشة اتقفلت بأي سبب — نشيل الحماية
  useEffect(() => () => { authGuard.ignore = false; }, []);

  // ===================== العرض =====================
  return (
    <div className="center">
      {mode === 'login' && (
        <form className="card login" onSubmit={submit}>
          <Logo full size={170} />
          <h1>{APP_NAME}</h1>
          <p className="muted sub">نظام فواتير الموزعين</p>

          {!CONFIGURED && (
            <div className="banner warn">
              ⚠️ متغيّرات Supabase مش واصلة للتطبيق. ضيف <code>NEXT_PUBLIC_SUPABASE_URL</code> و
              <code> NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> واعمل Redeploy.
            </div>
          )}

          <label className="field">
            <span>الإيميل</span>
            <input
              type="email" dir="ltr" placeholder="you@example.com"
              value={email} onChange={(e) => setEmail(e.target.value)}
              required autoComplete="username"
            />
          </label>
          <label className="field">
            <span>كلمة السر</span>
            <input
              type="password" dir="ltr" placeholder="••••••••"
              value={password} onChange={(e) => setPassword(e.target.value)}
              required autoComplete="current-password"
            />
          </label>

          {err && <div className="banner danger">{err}</div>}

          <button className="btn primary big" disabled={busy}>
            {busy ? 'جاري الدخول…' : 'دخول'}
          </button>

          <p className="muted foot" style={{ marginTop: 10 }}>
            مش مسجّل؟{' '}
            <button
              type="button"
              className="btn tiny"
              onClick={() => { authGuard.ignore = false; setErr(''); setMode('signup'); }}
            >
              سجّل شركتك 🚀
            </button>
          </p>
        </form>
      )}

      {mode === 'signup' && (
        <form className="card login" onSubmit={doSignup}>
          <Logo full size={140} />
          <h1>سجّل شركتك</h1>
          <p className="muted sub">تجربة7 أيام مجانًا — من غير كارت</p>

          <label className="field">
            <span>اسم الشركة / النشاط *</span>
            <input
              value={companyName} onChange={(e) => setCompanyName(e.target.value)}
              required minLength={2} placeholder="مثال: شركة النور للتوزيع"
            />
          </label>
          <label className="field">
            <span>اسمك (صاحب الشركة) *</span>
            <input
              value={ownerName} onChange={(e) => setOwnerName(e.target.value)}
              required minLength={2} placeholder="الاسم بالكامل"
            />
          </label>
          <label className="field">
            <span>رقم التليفون *</span>
            <input
              type="tel" dir="ltr" inputMode="tel"
              value={phone} onChange={(e) => setPhone(e.target.value)}
              required placeholder="01xxxxxxxxx"
            />
          </label>
          <label className="field">
            <span>الإيميل *</span>
            <input
              type="email" dir="ltr"
              value={email} onChange={(e) => setEmail(e.target.value)}
              required placeholder="you@example.com" autoComplete="email"
            />
          </label>

          <label className="field">
            <span>كلمة المرور (8 حروف على الأقل) *</span>
            <input
              type="password" dir="ltr" placeholder="••••••••"
              value={pw} onChange={(e) => setPw(e.target.value)}
              required minLength={8} autoComplete="new-password"
            />
          </label>

          {err && <div className="banner danger">{err}</div>}

          <button className="btn primary big" disabled={busy}>
            {busy ? 'جاري الإرسال…' : 'ابعتلي كود التأكيد 🔑'}
          </button>

          <p className="muted foot" style={{ marginTop: 10 }}>
            عندك حساب؟{' '}
            <button type="button" className="btn tiny" onClick={() => { authGuard.ignore = false; setErr(''); setMode('login'); }}>
              رجوع للدخول
            </button>
          </p>
        </form>
      )}

      {mode === 'otp' && (
        <form className="card login" onSubmit={verify}>
          <div className="big-emoji">📧</div>
          <h1>كود التأكيد</h1>
          <p className="muted sub">
            ابعتنا كود على <b dir="ltr">{cleanEmail()}</b> — افتح إيميلك واكتبه هنا (بيكون6 أو8 أرقام).
          </p>

          <label className="field">
            <span>الكود</span>
            <input
              dir="ltr" inputMode="numeric" maxLength={8}
              className="otp-input"
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
              required autoFocus
              style={{
                textAlign: 'center', fontSize: 26, letterSpacing: 10, fontWeight: 800,
              }}
            />
          </label>

          {err && <div className="banner danger">{err}</div>}
          {err && pendingToken && (
            <button
              type="button"
              className="btn ghost"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                const ok = await callSignup(pendingToken);
                if (ok) { setShownPw(pendingPw); setMode('done'); }
                setBusy(false);
              }}
            >
              ↻ إعادة المحاولة
            </button>
          )}

          <button className="btn primary big" disabled={busy || otp.length < 6 || otp.length > 8}>
            {busy ? 'جاري التحقق…' : 'تأكيد وتفعيل ✅'}
          </button>

          <div className="row" style={{ justifyContent: 'space-between', marginTop: 10 }}>
            <button type="button" className="btn tiny ghost" disabled={busy} onClick={() => { authGuard.ignore = false; setErr(''); setMode('signup'); }}>
              ◀︎ رجوع
            </button>
            <button type="button" className="btn tiny ghost" disabled={busy} onClick={resend}>
              🔄 إعادة إرسال الكود
            </button>
          </div>
        </form>
      )}

      {mode === 'done' && (
        <div className="card login">
          <div className="big-emoji">🎉</div>
          <h1>تم — شركتك جاهزة!</h1>
          <p className="muted sub">
            اتسجّلت لـ<b>{companyName}</b> · تجربة7 أيام — البيانات دي <b>هتظهر مرة واحدة</b>، انسخها دلوقتي:
          </p>

          <div className="banner info" style={{ textAlign: 'right' }}>
            <div>📧 الإيميل: <b dir="ltr">{cleanEmail()}</b></div>
            <div style={{ marginTop: 6 }}>
              🔑 الباسورد:{' '}
              <b dir="ltr" style={{ fontSize: 17, letterSpacing: 1 }}>
                {shownPw}
              </b>{' '}
              <button
                type="button"
                className="btn tiny"
                onClick={() => navigator.clipboard?.writeText(shownPw)}
              >
                نسخ
              </button>
            </div>
          </div>

          {err && <div className="banner danger">{err}</div>}

          <button className="btn primary big" disabled={busy} onClick={enterApp}>
            {busy ? 'جاري الدخول…' : 'دخول الآن إلى لوحتك ⬅️'}
          </button>
        </div>
      )}
    </div>
  );
}
