'use client';

import { useEffect, useState } from 'react';
import { supabase, APP_NAME, CONFIGURED } from '../lib/supabase';
import Logo from './Logo';
import RepShell from './RepShell';
import ManagerShell from './ManagerShell';
import FounderShell from './FounderShell';

// موجّه الأدوار: مؤسس / مدير / مندوب — بعد طلب واحد my_app_context()
export default function App({ session }) {
  const [ctx, setCtx] = useState(undefined);
  const [err, setErr] = useState('');

  useEffect(() => {
    let live = true;
    supabase.rpc('my_app_context').then(({ data, error }) => {
      if (!live) return;
      if (error) return setErr(error.message);
      setCtx(data || { kind: 'none' });
    });
    return () => { live = false; };
  }, [session.user.id]);

  async function signOut() { await supabase.auth.signOut(); }

  if (err) {
    return (
      <div className="center">
        <div className="card login">
          <Logo size={56} />
          <h2>مش قادر أكمّل</h2>
          <p className="muted">{err}</p>
          {!CONFIGURED && <p className="muted">تأكد من متغيّرات البيئة ثم اعمل Redeploy.</p>}
          <p className="muted">لو السكيم لسه ما اتشغّلش: شغّل ملفات <code>sql/01 → 02 → 03 → 04</code> في Supabase.</p>
          <button className="btn" onClick={signOut}>تسجيل خروج</button>
        </div>
      </div>
    );
  }

  if (ctx === undefined) return <div className="center muted">جاري التحميل…</div>;

  if (ctx.kind === 'rep') return <RepShell rep={ctx.rep} ctx={ctx} session={session} />;

  if (ctx.kind === 'manager') return <ManagerShell session={session} ctx={ctx} />;
  if (ctx.kind === 'founder') return <FounderShell session={session} ctx={ctx} />;

  const info = {
    founder: { title: 'لوحة المؤسس', desc: 'الشركات والاشتراكات.' },
    manager: { title: 'لوحة الشركة', desc: 'الأصناف والمناديب والفواتير — في المرحلة3.' },
    expired: {
      title: ctx.suspended ? 'الاشتراك موقوف' : (ctx.is_trial ? 'التجربة انتهت' : 'الاشتراك انتهى'),
      desc: ctx.tenant_name ? `«${ctx.tenant_name}» — بياناتكم محفوظة، كلّم المسؤول عن النظام للتجديد.` : 'كلّم المسؤول عن النظام للتجديد.',
    },
    suspended_rep: { title: 'حسابك موقوف', desc: `أنت ${ctx.name || ''} — حسابك موقوف حاليًا. كلّم مدير الشركة.` },
    none: { title: 'غير مصرح', desc: `الحساب (${session.user.email}) مش مرتبط بشركة ولا بمندوب. كلّم المدير.` },
    anon: { title: 'غير مصرح', desc: 'الجلسة انتهت — سجّل دخول تاني.' },
  }[ctx.kind] || { title: 'غير مصرح', desc: 'حالة غير متوقعة — كلّم المسؤول.' };

  return (
    <div className="center">
      <div className="card login">
        <Logo size={56} />
        <h2>{info.title}</h2>
        <p className="muted">{info.desc}</p>
        <button className="btn" onClick={signOut}>تسجيل خروج</button>
      </div>
    </div>
  );
}
