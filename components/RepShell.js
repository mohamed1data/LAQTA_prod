'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase, APP_NAME } from '../lib/supabase';
import { money, num, dateTime } from '../lib/format';
import Logo from './Logo';
import ReceiveFlow from './ReceiveFlow';
import SaleWizard from './SaleWizard';
import { CollectionFlow, ReturnFlow, HandoverFlow } from './CashFlows';
import { pendingDrafts, editingDrafts, deleteDraft, isOfflineError } from '../lib/offline';

const TABS = [
  ['home', '🏠', 'الرئيسية'],
  ['invoices', '🧾', 'فواتيري'],
  ['clients', '🏪', 'عملا لي'],
  ['collections', '💵', 'تحصيلاتي'],
];

// لوحة المندوب — المرحلة1-4: استلام · بيع · تحصيل · مرتجع · تسليم نقدية
export default function RepShell({ rep, ctx, session }) {
  const [tab, setTab] = useState('home');
  const [home, setHome] = useState(null);
  const [err, setErr] = useState('');
  const [flow, setFlow] = useState(null); // receive | sale | collection | return | handover

  const [collections, setCollections] = useState(undefined);
  const [handovers, setHandovers] = useState(undefined);

  // طابور الأوفلاين (spec §9): مسودات لم تُرفع + تعديل قيد التنفيذ
  const [queue, setQueue] = useState({ pending: [], editing: [] });
  const [flowDraft, setFlowDraft] = useState(null);
  const [qMsg, setQMsg] = useState('');

  const loadHome = useCallback(() => {
    supabase.rpc('rep_home').then(({ data, error }) => {
      if (error) return setErr(error.message);
      if (data && data.error) return setErr('حسابك مش مربوط بمندوب نشط.');
      setHome(data);
    });
  }, []);

  const loadCollections = useCallback(() => {
    supabase
      .from('invoices')
      .select('id, invoice_no, paid, status, created_at, client:clients(name)')
      .eq('kind', 'collection')
      .order('created_at', { ascending: false })
      .limit(50)
      .then(({ data, error }) => setCollections(error ? [] : data || []));
    supabase
      .from('cash_handovers')
      .select('id, amount, note, created_at')
      .order('created_at', { ascending: false })
      .limit(50)
      .then(({ data, error }) => setHandovers(error ? [] : data || []));
  }, []);

  const refreshQueue = useCallback(() => {
    Promise.all([pendingDrafts(), editingDrafts()])
      .then(([p, e]) => setQueue({ pending: p, editing: e }))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadHome();
  }, [loadHome]);

  // فحص الطابور عند الفتح + أول ما النت يرجع
  useEffect(() => {
    refreshQueue();
    const on = () => refreshQueue();
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [refreshQueue]);

  useEffect(() => {
    if (tab === 'collections') loadCollections();
  }, [tab, loadCollections]);

  async function signOut() { await supabase.auth.signOut(); }

  function closeFlow() {
    setFlow(null);
    setFlowDraft(null);
    loadHome();
    refreshQueue();
  }

  const KIND_LABEL = {
    sale: 'فاتورة بيع',
    receive: 'فاتورة استلام',
    collection: 'إيصال تحصيل',
    return: 'إيصال مرتجع',
    handover: 'تسليم نقدي',
  };

  async function uploadDraft(d) {
    const pay = d.payload || {};
    setErr('');
    setQMsg('');
    try {
      if (d.kind === 'receive') {
        // الاستلام محتاج تأكيد يدوي → نفتح الشاشة بالمحفوظ
        setFlowDraft(d);
        setFlow('receive');
        return;
      }
      let error = null;
      if (d.kind === 'sale') ({ error } = await supabase.rpc('create_sale', pay));
      else if (d.kind === 'collection') ({ error } = await supabase.rpc('create_collection', pay));
      else if (d.kind === 'return') ({ error } = await supabase.rpc('create_return', pay));
      else if (d.kind === 'handover') ({ error } = await supabase.rpc('handover_cash', pay));
      if (error) {
        if (isOfflineError({ message: error.message })) {
          return setErr('لسه مفيش شبكة — هنعيد الرفع أول ما ترجع.');
        }
        // خطأ دائم (مش أوفلاين) → نخرج المسودة ونورّي السبب
        await deleteDraft(d.id);
        refreshQueue();
        return setErr(error.message);
      }
      await deleteDraft(d.id);
      setQMsg(`تم رفع ${KIND_LABEL[d.kind] || 'المحفوظ'} ✅`);
      refreshQueue();
      loadHome();
    } catch {
      setErr('تعذّر الرفع — جرّب تاني.');
    }
  }

  async function uploadAll() {
    for (const d of [...queue.pending]) await uploadDraft(d);
  }

  function resumeDraft(d) {
    setFlowDraft(d);
    setFlow(d.kind);
  }

  const stock = (home && home.stock) || [];

  // مربع بالسالب/صفر → توضيح للمندوب
  const [negInfo, setNegInfo] = useState(null);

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
        {qMsg && <div className="banner success">{qMsg}</div>}
        {queue.pending.length > 0 && (
          <div className="banner warn">
            📦 عندك {queue.pending.length} محفوظ محليًا (
            {queue.pending.map((d) => KIND_LABEL[d.kind] || d.kind).join('، ')})
            {typeof navigator !== 'undefined' && navigator.onLine
              ? ' — الشبكة رجعت، ارفعها دلوقتي:'
              : ' — هترفع أول ما النت يرجع.'}
            <button className="btn tiny" style={{ marginInlineStart: 8 }} onClick={uploadAll}>
              ⬆️ ارفعها
            </button>
          </div>
        )}
        {queue.pending.length === 0 && queue.editing.length > 0 && (
          <div className="banner info">
            ✏️ عندك مسودة {KIND_LABEL[queue.editing[0].kind] || ''} لم تُرفع — تكمل؟{' '}
            <button className="btn tiny" onClick={() => resumeDraft(queue.editing[0])}>
              تكمل
            </button>
          </div>
        )}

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

            {/* الخزينة */}
            {home && (
              <div className="card" style={{ padding: '8px 14px' }}>
                <div className="sum-row"><span>💵 محصّل النهارده</span><b>{money(home.collected_today)}</b></div>
                <div className="sum-row"><span>🪙 سلّمت النهارده</span><b>{money(home.handed_today)}</b></div>
                <div className="sum-row" style={{ border: 'none' }}>
                  <span>🏦 باقي عندي (خزينة)</span>
                  <b style={{ color: 'var(--pri-d)' }}>{money(home.cash_left)}</b>
                </div>
              </div>
            )}

            <div className="row gap">
              <button className="btn primary big grow" onClick={() => setFlow('receive')}>
                📦 استلام بضاعة
              </button>
              <button className="btn accent big grow" onClick={() => setFlow('sale')}>
                💰 بيع بضاعة
              </button>
            </div>
            <div className="row gap">
              <button className="btn big grow" onClick={() => setFlow('collection')}>
                💵 تحصيل
              </button>
              <button className="btn big grow" onClick={() => setFlow('return')}>
                ↩️ مرتجع
              </button>
            </div>
            <button
              className="btn ghost big"
              style={{ width: '100%' }}
              onClick={() => setFlow('handover')}
            >
              🪙 سلّم نقدية
            </button>

            <div className="card">
              <h2>مربعات بضاعتي</h2>
              {!home && <div className="muted">جاري التحميل…</div>}
              {home && stock.length === 0 && (
                <div className="muted">مفيش بضاعة مسجّلة — أول ما تستلم فاتورة هتظهر هنا.</div>
              )}
              {stock.length > 0 && (
                <div className="tiles">
                  {stock.map((s) => (
                    <div
                      className={'tile' + (Number(s.on_hand) <= 0 ? ' low' : '')}
                      key={s.product_id}
                      style={Number(s.on_hand) <= 0 ? { cursor: 'pointer' } : undefined}
                      title={Number(s.on_hand) <= 0 ? 'اضغط لتوضيح الرقم' : undefined}
                      onClick={Number(s.on_hand) <= 0 ? () => setNegInfo(s) : undefined}
                    >
                      <div className="tname">{s.name}</div>
                      <div className="tqty">{num(s.on_hand)}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {/* ================= تحصيلاتي ================= */}
        {tab === 'collections' && (
          <>
            <div className="card">
              <h2>💵 تحصيلاتي</h2>
              {collections === undefined && <div className="muted">جاري التحميل…</div>}
              {collections !== undefined && collections.length === 0 && (
                <div className="muted">لسه مفيش تحصيلات.</div>
              )}
              {(collections || []).map((c) => (
                <div className="sum-row" key={c.id}>
                  <span>
                    {c.client?.name || '—'}{' '}
                    <span className="muted">· #{c.invoice_no} · {dateTime(c.created_at)}</span>
                    {c.status === 'cancelled' && <span className="badge danger">ملغاة</span>}
                  </span>
                  <b style={{ color: 'var(--pri-d)' }}>{money(c.paid)}</b>
                </div>
              ))}
            </div>

            <div className="card">
              <h2>🪙 تسليماتي النقدية</h2>
              {handovers === undefined && <div className="muted">جاري التحميل…</div>}
              {handovers !== undefined && handovers.length === 0 && (
                <div className="muted">لسه مفيش تسليمات.</div>
              )}
              {(handovers || []).map((h) => (
                <div className="sum-row" key={h.id}>
                  <span>
                    {h.note || 'تسليم نقدي'}{' '}
                    <span className="muted">· {dateTime(h.created_at)}</span>
                  </span>
                  <b style={{ color: 'var(--accent)' }}>{money(h.amount)}</b>
                </div>
              ))}
            </div>

            {home && (
              <div className="card" style={{ padding: '8px 14px' }}>
                <div className="sum-row"><span>المحصّل كل الفترات</span><b>{money(home.collected_today)}</b></div>
                <div className="sum-row" style={{ border: 'none' }}>
                  <span>🏦 باقي عندي (خزينة)</span>
                  <b style={{ color: 'var(--pri-d)' }}>{money(home.cash_left)}</b>
                </div>
              </div>
            )}
          </>
        )}

        {tab === 'invoices' && (
          <div className="card center-pad">
            <div className="big-emoji">🧾</div>
            <h2>فواتيري</h2>
            <p className="muted">الشاشة دي هتتفعل قريبًا — الفواتير ظاهرة لشركة الآن.</p>
          </div>
        )}

        {tab === 'clients' && (
          <div className="card center-pad">
            <div className="big-emoji">🏪</div>
            <h2>عملا لي</h2>
            <p className="muted">قائمة العملاء بتشوفها في شاشات البيع/التحصيل.</p>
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

      {negInfo && (
        <div className="modal-backdrop" onClick={() => setNegInfo(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>{Number(negInfo.on_hand) < 0 ? '🟰 الرقم السالب ده إيه؟' : '✅ الصنف خلص'}</h2>
            {Number(negInfo.on_hand) < 0 ? (
              <>
                <p>
                  <b>{negInfo.name}</b> ظاهر عندك بالسالب (<b>{num(negInfo.on_hand)}</b>) — يعني إن على
                  عهدتك منه <b>أقل من الصفر</b>.
                </p>
                <p className="muted">
                  الأكتر سببًا: بعت منه أكتر مما استلمت فعلًا — إما <b>فاتورة استلام ناقصة أو متأخرة</b> أو{' '}
                  <b>مرتجع اتسجّل عليك من غير استلام كافٍ</b>. الأرقام دي مش فيك:{' '}
                  <b>كلّم المدير</b> يراجع فواتير الاستلام والمرتجع بتاعتك ويظبطها.
                </p>
              </>
            ) : (
              <p className="muted">
                الكمية اللي عندك من <b>{negInfo.name}</b> وصلت صفر. أول ما تستلم فاتورة جديدة هترجع
                متاحة للبيع.
              </p>
            )}
            <button className="btn primary" onClick={() => setNegInfo(null)}>
              تمام
            </button>
          </div>
        </div>
      )}

      {flow === 'receive' && (
        <ReceiveFlow session={session} onClose={closeFlow} draft={flowDraft} />
      )}
      {flow === 'sale' && (
        <SaleWizard
          rep={rep}
          tenantName={ctx?.tenant_name}
          footerPhone={ctx?.invoice_footer_phone}
          onClose={closeFlow}
          draft={flowDraft}
        />
      )}
      {flow === 'collection' && (
        <CollectionFlow rep={rep} ctx={ctx} onClose={closeFlow} draft={flowDraft} />
      )}
      {flow === 'return' && (
        <ReturnFlow rep={rep} ctx={ctx} onClose={closeFlow} draft={flowDraft} />
      )}
      {flow === 'handover' && (
        <HandoverFlow home={home} onClose={closeFlow} draft={flowDraft} />
      )}
    </div>
  );
}
