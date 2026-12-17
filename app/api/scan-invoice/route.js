// ============================================================
// لقطة — /api/scan-invoice
// استقبل صورة فاتورة → ارفعها للباكيت → اقرأها بـGemini (مجاني)
// → طابقها مع كتالوج الشركة → أعد خطوط التأكيد (spec §4.3, §10).
// الأسعار لا تُؤخذ من الـAI أبدًا — تأتي من الكتالوج هنا،
// وconfirm_receive تعتمد كتالوج الشركة على السيرفر.
// ============================================================
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';
export const maxDuration = 60;

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SUPA_SECRET = process.env.SUPABASE_SECRET_KEY;
const GEMINI_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';

function admin() {
  if (!SUPA_URL || !SUPA_SECRET) return null;
  return createClient(SUPA_URL, SUPA_SECRET, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// تطبيع الاسم للمطابقة: صغير + بدون تشكيل/ترقيم + مسافات مضغوطة
function norm(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// تشابه حرفين (Dice bigrams) — للأخطاء الإملائية من الصورة: توينكز ≈ توينكيز
function dice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = [];
  const B = [];
  for (let i = 0; i < a.length - 1; i++) A.push(a.slice(i, i + 2));
  for (let i = 0; i < b.length - 1; i++) B.push(b.slice(i, i + 2));
  if (!A.length || !B.length) return 0;
  const bc = {};
  for (const g of B) bc[g] = (bc[g] || 0) + 1;
  let hit = 0;
  for (const g of A) if (bc[g] > 0) { hit++; bc[g]--; }
  return (2 * hit) / (A.length + B.length);
}

// مطابقة نص الفاتورة لأقرب صنف في الكتالوج: تام → يشمل → تقريب إملائي ≥0.72 → تداخل كلمات ≥0.6
function matchProduct(raw, products) {
  const n = norm(raw);
  if (!n) return null;
  let p = products.find((x) => norm(x.name) === n);
  if (p) return p;
  p = products.find((x) => {
    const xn = norm(x.name);
    return xn && (xn.includes(n) || n.includes(xn));
  });
  if (p) return p;
  // تطابق تقريبي للأخطاء الإملائية (توينكز ← توينكيز): أفضل تشابه ≥0.72
  let bestF = null;
  let bestS = 0;
  for (const x of products) {
    const sc = dice(n, norm(x.name));
    if (sc > bestS) {
      bestS = sc;
      bestF = x;
    }
  }
  if (bestS >= 0.72) return bestF;
  const nt = new Set(n.split(' ').filter(Boolean));
  let best = null;
  let bestR = 0;
  for (const x of products) {
    const xt = norm(x.name).split(' ').filter(Boolean);
    if (!xt.length) continue;
    let hit = 0;
    for (const t of xt) if (nt.has(t)) hit += 1;
    const r = hit / Math.max(xt.length, nt.size);
    if (r > bestR) {
      bestR = r;
      best = x;
    }
  }
  return bestR >= 0.6 ? best : null;
}

// قراءة الصورة عبر Gemini — يُرمي استثناء عند أي فشل (المتصل يحوّله لوضع يدوي)
async function geminiRead(imageB64, catalog) {
  const prompt = [
    'أنت قارئ فواتير استلام بضاعة (عربي أو إنجليزي).',
    'أعد JSON فقط: مصفوفة من كائنات بالشكل {"name": "اسم الصنف كما هو مكتوب في الفاتورة", "quantity": رقم موجب}.',
    'ممنوع أي نص آخر قبل أو بعد، وممنوع تخترع أصنافًا غير موجودة في الصورة.',
    'لو الكمية غير واضحة ضع 1.',
    'الأصناف المعروفة في الكتالوج: ' + JSON.stringify(catalog),
  ].join('\n');

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': GEMINI_KEY },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inlineData: { mimeType: 'image/jpeg', data: imageB64 } },
            ],
          },
        ],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(45000),
    }
  );
  if (!res.ok) throw new Error(`gemini_${res.status}`);
  const data = await res.json();
  const text = (data?.candidates?.[0]?.content?.parts || [])
    .map((p) => p.text || '')
    .join('');
  let arr;
  try {
    arr = JSON.parse(
      text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '')
    );
  } catch {
    throw new Error('bad_json');
  }
  if (!Array.isArray(arr)) throw new Error('bad_json');
  return arr
    .map((r) => ({
      name: String(r?.name || r?.product || '').trim(),
      quantity: Math.max(1, Number(r?.quantity ?? r?.qty ?? 1) || 1),
    }))
    .filter((r) => r.name);
}

export async function POST(req) {
  try {
    const body = await req.json().catch(() => ({}));
    const imageB64 = String(body.image_b64 || '').replace(
      /^data:image\/\w+;base64,/,
      ''
    );
    if (!imageB64 || imageB64.length < 100) {
      return Response.json({ error: 'no_image' }, { status: 400 });
    }

    const token = (req.headers.get('authorization') || '').replace(
      /^Bearer\s+/i,
      ''
    );
    if (!token) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }

    const db = admin();
    if (!db) {
      return Response.json({ error: 'server_not_configured' }, { status: 500 });
    }

    const { data: userData, error: userErr } = await db.auth.getUser(token);
    if (userErr || !userData?.user) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }

    const { data: rep, error: repErr } = await db
      .from('reps')
      .select('id, tenant_id, name')
      .eq('auth_user_id', userData.user.id)
      .eq('active', true)
      .maybeSingle();
    if (repErr) throw repErr;
    if (!rep) return Response.json({ error: 'not_rep' }, { status: 403 });

    const { data: products, error: prodErr } = await db
      .from('products')
      .select('id, name, unit, price')
      .eq('tenant_id', rep.tenant_id)
      .eq('active', true)
      .order('sort');
    if (prodErr) throw prodErr;
    const catalog = products || [];

    // رفع الصورة للباكيت الخاص {tenant}/{rep}/{time}.jpg
    let photoPath = null;
    let photoUrl = null;
    let uploadError = null;
    const path = `${rep.tenant_id}/${rep.id}/${Date.now()}.jpg`;
    const buf = Buffer.from(imageB64, 'base64');
    const { error: upErr } = await db.storage
      .from('invoices')
      .upload(path, buf, { contentType: 'image/jpeg', upsert: false });
    if (!upErr) {
      photoPath = path;
      const { data: signed } = await db.storage
        .from('invoices')
        .createSignedUrl(path, 3600);
      photoUrl = signed?.signedUrl || null;
    } else {
      uploadError = true; // الصورة مش هتتحفظ — الفاتورة تتأكد من غيرها
    }

    // القراءة الذكية — أي فشل هنا ما يوقفش المندوب (يرجع سطور فاضية + سبب)
    let lines = [];
    let scanned = false;
    let scanError = null;
    if (!GEMINI_KEY) {
      scanError = 'no_ai_key';
    } else {
      try {
        // إعادة محاولة خفيفة — المجاني ليه سقف طلبات/دقيقة و35 في نفس الدقيقة (spec §8.5)
        let raw = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            raw = await geminiRead(imageB64, catalog);
            break;
          } catch (e) {
            if (attempt === 2) throw e;
            await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          }
        }
        scanned = true;
        lines = raw.map((r) => {
          const m = matchProduct(r.name, catalog);
          if (m) {
            return {
              product_id: m.id,
              name: m.name,
              unit_price: m.price,
              quantity: r.quantity,
            };
          }
          return { product_text: r.name, name: r.name, quantity: r.quantity };
        });
      } catch {
        scanError = 'scan_failed';
      }
    }

    return Response.json({
      photo_path: photoPath,
      photo_url: photoUrl,
      upload_error: uploadError,
      lines,
      scanned,
      scan_error: scanError,
    });
  } catch (e) {
    return Response.json(
      { error: 'server', detail: String(e?.message || e) },
      { status: 500 }
    );
  }
}
