// ============================================================
// لقطة — اختبار الحِمل:35 مندوب متزامن (spec §8.6)
//
// التشغيل (من فولدر المشروع):
//   node --env-file=.env.local scripts/loadtest.mjs
// المطلوب في env: NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY
// + TEST_EMAIL + TEST_PASSWORD (حساب مندوب تجريبي)
//
// يقيس: موجة دخول35 متزامن +3 موجات rep_home ×35 (p50/p95).
// ============================================================
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';

// تحميل .env.local يدويًا لو متغيرات النظام مش موجودة
try {
  const env = readFileSync(new URL('../.env.local', import.meta.url), 'utf8');
  for (const line of env.split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
} catch { /* مفيش ملف */ }

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const EMAIL = process.env.TEST_EMAIL;
const PASS = process.env.TEST_PASSWORD;
const N = 35;

if (!URL_ || !ANON || !EMAIL || !PASS) {
  console.error('❌ محتاج: NEXT_PUBLIC_SUPABASE_URL + NEXT_PUBLIC_SUPABASE_ANON_KEY + TEST_EMAIL + TEST_PASSWORD');
  process.exit(1);
}

const pct = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const fmt = (ms) => `${Math.round(ms)}ms`;

async function wave(name, fn, n = N) {
  const t0 = Date.now();
  const results = await Promise.allSettled(Array.from({ length: n }, (_, i) => fn(i)));
  const ok = results.filter((r) => r.status === 'fulfilled' && !r.value?.error).map((r) => r.value.ms);
  const fail = results.length - ok.length;
  console.log(
    `\n📊 ${name}: ${ok.length}/${n} نجح` +
      (fail ? ` · فشل: ${fail}` : '') +
      (ok.length
        ? ` · p50=${fmt(pct(ok, 50))} · p95=${fmt(pct(ok, 95))} · أبطأ=${fmt(Math.max(...ok))} · إجمالي=${fmt(Date.now() - t0)}`
        : '')
  );
  return { ok: ok.length, fail };
}

async function timed(fn) {
  const t0 = Date.now();
  const data = await fn();
  return { data, ms: Date.now() - t0 };
}

console.log(`🚀 اختبار حِمل لقطة — ${N} متزامن · ${new Date().toISOString()}`);
console.log(`الهدف: ${URL_}`);

// ---------- موجة1: دخول35 متزامن (أول يوم فقط — بعدها جلسة محفوظة) ----------
const clients = Array.from({ length: N }, () => createClient(URL_, ANON, { auth: { persistSession: false } }));
await wave('موجة دخول (sign-in)', async (i) => {
  const r = await timed(() => clients[i].auth.signInWithPassword({ email: EMAIL, password: PASS }));
  if (r.data.error) throw new Error(r.data.error.message);
  return r;
});

// ---------- موجات rep_home ×35 (الRPC المجمّع — قلب الحِمل) ----------
const home = createClient(URL_, ANON, { auth: { persistSession: false } });
const { error: lerr } = await home.auth.signInWithPassword({ email: EMAIL, password: PASS });
if (lerr) {
  console.error('❌ فشل الدخول الأساسي:', lerr.message);
  process.exit(1);
}

for (let round = 1; round <= 3; round++) {
  await wave(`موجة rep_home #${round}`, async () => {
    const r = await timed(() => home.rpc('rep_home'));
    if (r.data.error) throw new Error(JSON.stringify(r.data.error));
    return r;
  });
}

// ---------- موجة قراءة قوائم (clients + products) ----------
await wave('موجة قراءة العملاء', async () => {
  const r = await timed(() => home.from('clients').select('id, name, phone').limit(200));
  if (r.data.error) throw new Error(r.data.error.message);
  return r;
});

console.log('\n✅ خلص الاختبار — راجع أرقام p50/p95 فوق (المعقول: p95 < 1s).');
