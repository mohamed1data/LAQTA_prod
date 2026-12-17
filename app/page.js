'use client';

import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { authGuard } from '../lib/authGuard';
import Login from '../components/Login';
import App from '../components/App';

export default function Page() {
  const [session, setSession] = useState(undefined); // undefined = loading
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session || null));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      if (authGuard.ignore) return; // التسجيل شغّال — ما نبدّلش الشاشة
      setSession(s || null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  if (session === undefined) return <div className="center muted">جاري التحميل…</div>;
  if (!session) return <Login />;
  return <App session={session} />;
}
