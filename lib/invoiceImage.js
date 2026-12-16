// ============================================================
// لقطة — رسم الفاتورة/الإيصال على Canvas وتصديرها PNG
// رسم يدوي (مش foreignObject) → بدون قصّ وباتجاه RTL ثابت.
// kind: sale · collection · return (مع رصيد بعد التحصيل/المرتجع)
// ============================================================
import { money, num, dateTime } from './format';

const NAVY = '#1e3156';
const ORANGE = '#e8641a';
const INK = '#16233a';
const MUTED = '#5c6675';
const LINE = '#d7dce6';
const FONT = "Tahoma, 'Segoe UI', Arial, sans-serif";

const TITLES = {
  sale: 'فاتورة بيع رقم',
  collection: 'إيصال تحصيل رقم',
  return: 'إيصال مرتجع رقم',
};

function fit(ctx, text, maxW) {
  const t = String(text ?? '');
  if (ctx.measureText(t).width <= maxW) return t;
  let s = t;
  while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
  return s + '…';
}

export function renderInvoiceImage({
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
  return new Promise((resolve, reject) => {
    try {
      const W = 420;
      const PAD = 16;
      const S = 2;
      const R = W - PAD;

      const infoLines = 2 + (client?.phone ? 1 : 0) + (loc ? 1 : 0);
      const showTable = items.length > 0;
      const H =
        PAD + 78 + 8 + infoLines * 22 + 14 +
        (showTable ? 26 + items.length * 26 + 12 : 8) +
        24 + 24 + 14 + (balanceAfter != null ? 24 : 0) + 44 + 20 + 40 + PAD + 40;

      const c = document.createElement('canvas');
      c.width = W * S;
      c.height = H * S;
      const ctx = c.getContext('2d');
      ctx.scale(S, S);
      ctx.direction = 'rtl';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, W, H);
      ctx.textBaseline = 'alphabetic';

      let y = PAD;

      // ---------- الرأس (وسط) ----------
      ctx.textAlign = 'center';
      ctx.fillStyle = NAVY;
      ctx.font = '800 20px ' + FONT;
      ctx.fillText(fit(ctx, tenantName || 'الشركة', W - 2 * PAD), W / 2, y + 18);
      ctx.fillStyle = MUTED;
      ctx.font = '13px ' + FONT;
      ctx.fillText(`${TITLES[kind] || 'فاتورة رقم'} ${invoice.invoice_no ?? '—'}`, W / 2, y + 40);
      ctx.font = '12px ' + FONT;
      ctx.fillText(dateTime(invoice.created_at), W / 2, y + 58);
      y += 70;
      ctx.strokeStyle = NAVY;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PAD, y);
      ctx.lineTo(R, y);
      ctx.stroke();

      // ---------- البيانات (يمين) ----------
      y += 22;
      ctx.fillStyle = INK;
      ctx.font = '13px ' + FONT;
      ctx.textAlign = 'right';
      ctx.fillText(fit(ctx, `المندوب: ${repName || ''}`, W - 2 * PAD), R, y);
      y += 22;
      ctx.fillText(
        fit(ctx, `المحل: ${client?.name || ''}${loc ? '  ·  📍' : ''}`, W - 2 * PAD),
        R,
        y
      );
      if (client?.phone) {
        y += 22;
        ctx.fillText(fit(ctx, `التليفون: ${client.phone}`, W - 2 * PAD), R, y);
      }
      y += 16;

      // ---------- الجدول (بيع/مرتجع) ----------
      if (showTable) {
        const colQty = 54;
        const colPrice = 80;
        const colTotal = 86;
        const colName = W - 2 * PAD - colQty - colPrice - colTotal;
        const xQtyC = R - colName - colQty / 2;
        const xPriceC = R - colName - colQty - colPrice / 2;
        const xTotalC = R - colName - colQty - colPrice - colTotal / 2;

        ctx.fillStyle = NAVY;
        ctx.fillRect(PAD, y, W - 2 * PAD, 26);
        ctx.fillStyle = '#fff';
        ctx.font = '700 12.5px ' + FONT;
        ctx.textAlign = 'center';
        ctx.fillText('الصنف', R - colName / 2, y + 17.5);
        ctx.fillText('كمية', xQtyC, y + 17.5);
        ctx.fillText('سعر', xPriceC, y + 17.5);
        ctx.fillText('إجمالي', xTotalC, y + 17.5);
        y += 26;

        ctx.font = '12.5px ' + FONT;
        for (const it of items) {
          ctx.strokeStyle = LINE;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(PAD, y + 26);
          ctx.lineTo(R, y + 26);
          ctx.stroke();
          ctx.fillStyle = INK;
          ctx.textAlign = 'right';
          ctx.fillText(fit(ctx, it.name, colName - 12), R - 5, y + 17.5);
          ctx.textAlign = 'center';
          ctx.fillText(num(it.quantity), xQtyC, y + 17.5);
          ctx.fillText(money(it.unit_price), xPriceC, y + 17.5);
          ctx.font = '700 12.5px ' + FONT;
          ctx.fillText(money(it.quantity * it.unit_price), xTotalC, y + 17.5);
          ctx.font = '12.5px ' + FONT;
          y += 26;
        }
        y += 14;
      }

      // ---------- الإجماليات حسب النوع ----------
      const box = (label, value, bg, fg) => {
        ctx.fillStyle = bg;
        ctx.beginPath();
        if (ctx.roundRect) {
          ctx.roundRect(PAD, y, W - 2 * PAD, 38, 8);
          ctx.fill();
        } else {
          ctx.fillRect(PAD, y, W - 2 * PAD, 38);
        }
        ctx.fillStyle = fg;
        ctx.font = '800 14.5px ' + FONT;
        ctx.textAlign = 'right';
        ctx.fillText(label, R - 12, y + 24);
        ctx.textAlign = 'left';
        ctx.fillText(value, PAD + 12, y + 24);
        y += 38 + 12;
      };
      const row = (label, value, bold) => {
        ctx.fillStyle = INK;
        ctx.font = `${bold ? '700 ' : ''}13.5px ` + FONT;
        ctx.textAlign = 'right';
        ctx.fillText(label, R, y + 14);
        ctx.textAlign = 'left';
        ctx.fillText(value, PAD, y + 14);
        y += 24;
      };

      if (kind === 'collection') {
        box('المبلغ المحصّل', money(invoice.paid), '#e9edf6', NAVY);
        if (balanceAfter != null) {
          row('رصيد المحل بعد التحصيل', money(balanceAfter), true);
        }
      } else if (kind === 'return') {
        box('قيمة المرتجع', money(invoice.total), '#fdeadd', ORANGE);
        if (balanceAfter != null) {
          row('المتبقي على المحل', money(balanceAfter), true);
        }
      } else {
        const total = Number(invoice.total || 0);
        const paid = Number(invoice.paid || 0);
        const rem = Number(invoice.remaining ?? total - paid);
        row('الإجمالي', money(total), true);
        row('المدفوع', money(paid), true);
        box('المتبقي (مديونية)', money(rem), rem > 0 ? '#fdeadd' : '#e9edf6', rem > 0 ? ORANGE : NAVY);
      }

      // ---------- التذييل ----------
      ctx.strokeStyle = LINE;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(PAD, y);
      ctx.lineTo(R, y);
      ctx.stroke();
      ctx.setLineDash([]);
      y += 17;
      ctx.fillStyle = MUTED;
      ctx.font = '11.5px ' + FONT;
      ctx.textAlign = 'center';
      if (footerPhone) {
        ctx.fillText(`للاستفسار: ${footerPhone}`, W / 2, y);
        y += 16;
      }
      ctx.fillText('شكرًا لتعاملكم معنا · أُنشئت بواسطة لقطة', W / 2, y);
      y += PAD;

      // ---------- قصّ الفراغ السفلي ----------
      const contentH = Math.min(H, Math.ceil(y));
      const out = document.createElement('canvas');
      out.width = W * S;
      out.height = contentH * S;
      const octx = out.getContext('2d');
      octx.fillStyle = '#fff';
      octx.fillRect(0, 0, out.width, out.height);
      octx.drawImage(c, 0, 0);

      out.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('toBlob failed'))),
        'image/png'
      );
    } catch (e) {
      reject(e);
    }
  });
}
