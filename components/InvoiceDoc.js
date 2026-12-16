'use client';

// ============================================================
// لقطة — وثيقة الفاتورة/الإيصال (شاشة + طباعة58mm/A4 + صورة PNG)
// kind: sale (فاتورة بيع) · collection (إيصال تحصيل) · return (إيصال مرتجع)
// أنماط inline بالكامل حتى تُصدَّر الصورة عبر Canvas.
// ============================================================
import { money, num, dateTime } from '../lib/format';

const FONT = "Tahoma, 'Segoe UI', Arial, sans-serif";
const NAVY = '#1e3156';
const ORANGE = '#e8641a';
const LINE = '#d7dce6';

const TITLES = {
  sale: 'فاتورة بيع رقم',
  collection: 'إيصال تحصيل رقم',
  return: 'إيصال مرتجع رقم',
};

export default function InvoiceDoc({
  kind = 'sale',
  invoice,
  items = [],
  client,
  repName,
  tenantName,
  footerPhone,
  loc,
  balanceAfter = null,
}) {
  const remaining = Number(invoice.remaining ?? 0);
  const showTable = items.length > 0;

  return (
    <div
      id="print-root"
      className="print-root"
      style={{
        background: '#fff',
        border: `1px solid ${LINE}`,
        borderRadius: 12,
        padding: '14px 14px 10px',
        fontFamily: FONT,
        color: '#16233a',
        direction: 'rtl',
        width: '100%',
        maxWidth: 420,
        margin: '0 auto',
      }}
    >
      {/* الرأس */}
      <div style={{ textAlign: 'center', paddingBottom: 8, borderBottom: `2px solid ${NAVY}` }}>
        <div style={{ fontSize: 19, fontWeight: 800, color: NAVY }}>{tenantName || 'الشركة'}</div>
        <div style={{ fontSize: 12, color: '#5c6675', marginTop: 2 }}>
          {TITLES[kind] || 'فاتورة رقم'} {invoice.invoice_no ?? '—'}
        </div>
        <div style={{ fontSize: 11, color: '#5c6675' }}>{dateTime(invoice.created_at)}</div>
      </div>

      {/* البيانات */}
      <div style={{ fontSize: 12.5, lineHeight: 1.9, padding: '8px 2px' }}>
        <div><b>المندوب:</b> {repName}</div>
        <div>
          <b>المحل:</b> {client?.name}
          {loc && (
            <>
              {' · '}
              <a
                href={`https://www.google.com/maps?q=${loc.lat},${loc.lng}`}
                target="_blank"
                rel="noreferrer"
                style={{ color: ORANGE }}
              >
                📍 الموقع
              </a>
            </>
          )}
        </div>
        {client?.phone && <div><b>التليفون:</b> {client.phone}</div>}
      </div>

      {/* جدول الأصناف (بيع ومرتجع) */}
      {showTable && (
        <table className="inv-table" style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12.5 }}>
          <thead>
            <tr style={{ background: NAVY, color: '#fff' }}>
              <th style={{ padding: 6, textAlign: 'start' }}>الصنف</th>
              <th style={{ padding: 6 }}>كمية</th>
              <th style={{ padding: 6 }}>سعر</th>
              <th style={{ padding: 6 }}>إجمالي</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i} style={{ borderBottom: `1px solid ${LINE}` }}>
                <td style={{ padding: 6 }}>{it.name}</td>
                <td style={{ padding: 6, textAlign: 'center' }}>{num(it.quantity)}</td>
                <td style={{ padding: 6, textAlign: 'center' }}>{money(it.unit_price)}</td>
                <td style={{ padding: 6, textAlign: 'center', fontWeight: 700 }}>
                  {money(it.quantity * it.unit_price)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* الإجماليات حسب النوع */}
      <div style={{ marginTop: 8, fontSize: 13.5 }}>
        {kind === 'sale' && (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 2px' }}>
              <span>الإجمالي</span><b>{money(invoice.total)}</b>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 2px' }}>
              <span>المدفوع</span><b>{money(invoice.paid)}</b>
            </div>
            <div
              style={{
                display: 'flex', justifyContent: 'space-between', padding: '6px 8px',
                marginTop: 4, borderRadius: 8, fontWeight: 800, fontSize: 15,
                background: remaining > 0 ? '#fdeadd' : '#e9edf6',
                color: remaining > 0 ? ORANGE : NAVY,
              }}
            >
              <span>المتبقي (مديونية)</span><span>{money(remaining)}</span>
            </div>
          </>
        )}

        {kind === 'collection' && (
          <>
            <div
              style={{
                display: 'flex', justifyContent: 'space-between', padding: '8px',
                borderRadius: 8, fontWeight: 800, fontSize: 16,
                background: '#e9edf6', color: NAVY,
              }}
            >
              <span>المبلغ المحصّل</span><span>{money(invoice.paid)}</span>
            </div>
            {balanceAfter != null && (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 2px', marginTop: 4 }}>
                <span>رصيد المحل بعد التحصيل</span>
                <b style={{ color: balanceAfter > 0 ? ORANGE : NAVY }}>{money(balanceAfter)}</b>
              </div>
            )}
          </>
        )}

        {kind === 'return' && (
          <>
            <div
              style={{
                display: 'flex', justifyContent: 'space-between', padding: '8px',
                borderRadius: 8, fontWeight: 800, fontSize: 16,
                background: '#fdeadd', color: ORANGE,
              }}
            >
              <span>قيمة المرتجع</span><span>{money(invoice.total)}</span>
            </div>
            {balanceAfter != null && (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '6px 2px', marginTop: 4 }}>
                <span>المتبقي على المحل</span>
                <b style={{ color: balanceAfter > 0 ? ORANGE : NAVY }}>{money(balanceAfter)}</b>
              </div>
            )}
          </>
        )}
      </div>

      {/* التذييل */}
      <div style={{ marginTop: 10, paddingTop: 8, borderTop: `1px dashed ${LINE}`, fontSize: 11, color: '#5c6675', textAlign: 'center', lineHeight: 1.8 }}>
        {footerPhone && <div>للاستفسار: {footerPhone}</div>}
        <div>شكرًا لتعاملكم معنا · أُنشئت بواسطة لقطة</div>
      </div>
    </div>
  );
}
