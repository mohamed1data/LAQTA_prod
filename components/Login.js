'use client';

import { useState } from 'react';
import { supabase, APP_NAME, CONFIGURED } from '../lib/supabase';
import Logo from './Logo';

export default function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true); setErr('');
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      const m = String(error.message || '');
      if (/fetch|network|failed/i.test(m) || error.status === 0) {
        setErr('مش قادر أتصل بقاعدة البيانات. راجع متغيرات البيئة في Vercel وبعدها اعمل Redeploy.');
      } else if (/confirm/i.test(m)) {
        setErr('الإيميل لسه مؤكد. فعّل Auto Confirm للمستخدم في Supabase.');
      } else {
        setErr('الإيميل أو كلمة السر مش مظبوطين.');
      }
    }
    setBusy(false);
  }

  return (
    <div className="center">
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
      </form>
      <p className="muted foot">حسابك بيعملك المدير — لو نسيت كلمة السر كلمه.</p>
    </div>
  );
}
