'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase, APP_NAME } from '../lib/supabase';
import { money, num } from '../lib/format';
import Logo from './Logo';
import ReceiveFlow from './ReceiveFlow';
import SaleWizard from './SaleWizard';

const TABS = [
  ['home', '🏠', 'الرئيسية'],
  ['invoices', '🧾', 'فواتيري'],
  ['clients', '🏪', 'عملا لي'],
  ['collections', '💵', 'تحصيلاتي'],
];

// لوحة المندوب — المرحلة1: الاستلام بالكاميرا شغّال (ReceiveFlow)
export default function RepShell({ rep, ctx, session }) {
  const [tab, setTab] = useState('home');
  const [home, setHome] = useState(null);
  const [err, setErr] = useState('');
  const [flow, setFlow] = useState(null); // 'receive' | null

  const loadHome = useCallback(() => {
    supabase.rpc('rep_home').then(({ data, error }) => {
      if (error) return setErr(error.message);
      if (data && data.error) return setErr('حسابك مش مربوط بمندوب نشط.');
      setHome(data);
    });
  }, []);

  useEffect(() => {
    loadHome();
  }, [loadHome]);

  async function signOut() { await supabase.auth.signOut(); }

  const stock = (home && home.stock) || [];

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand"><Logo size={34} /><b>{APP_NAME}</b></div>
        <div className="who">
          <span className="muted">👤 {rep.name}</span>
          <button className="btn tiny" onClick={signOut}>خروج</button>
        </div>
      </header>

      <main className="content">
        {err && <div className="banner danger">{err}</div>}

        {tab === 'home' && (
          <>
            <div className="kpis">
              <div className="kpi">
                <div className="l">بعنا النهارده</div>
                <div className="v">{home ? money(home.today_sales) : '…'}</div>
              </div>
              <div className="kpi">
                <div className="l">بضاعتي</div>
                <div className="v">{home ? money(home.custody_value) : '…'}</div>
              </div>
              <div className="kpi">
                <div className="l">عليه عملائي</div>
                <div className="v">{home ? money(home.clients_debt) : '…'}</div>
              </div>
            </div>

            <div className="row gap">
              <button
                className="btn primary big grow"
                onClick={() => setFlow('receive')}
              >
                📦 استلام بضاعة
              </button>
              <button
                className="btn accent big grow"
                onClick={() => setFlow('sale')}
              >
                💰 بيع بضاعة
              </button>
            </div>

            <div className="card">
              <h2>مربعات بضاعتي</h2>
              {!home && <div className="muted">جاري التحميل…</div>}
              {home && stock.length === 0 && (
                <div className="muted">مفيش بضاعة مسجّلة — أول ما تستلم فاتورة هتظهر هنا.</div>
              )}
              {stock.length > 0 && (
                <div className="tiles">
                  {stock.map((s) => (
                    <div className={'tile' + (Number(s.on_hand) <= 0 ? ' low' : '')} key={s.product_id}>
                      <div className="tname">{s.name}</div>
                      <div className="tqty">{num(s.on_hand)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {tab !== 'home' && (
          <div className="card center-pad">
            <div className="big-emoji">{TABS.find((t) => t[0] === tab)[1]}</div>
            <h2>{TABS.find((t) => t[0] === tab)[2]}</h2>
            <p className="muted">الشاشة دي هتتفعل في المرحلة الجاية من التنفيذ.</p>
          </div>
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

      {flow === 'receive' && (
        <ReceiveFlow
          session={session}
          onClose={() => {
            setFlow(null);
            loadHome(); // المربعات والكاش تتحدّث فورًا بعد الاستلام
          }}
        />
      )}

      {flow === 'sale' && (
        <SaleWizard
          rep={rep}
          tenantName={ctx?.tenant_name}
          footerPhone={ctx?.invoice_footer_phone}
          onClose={() => {
            setFlow(null);
            loadHome(); // بعنا → العهدة والكاش يتحدّثوا فورًا
          }}
        />
      )}
    </div>
  );
}
