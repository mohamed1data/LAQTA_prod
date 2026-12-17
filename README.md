# لقطة (Laqta) — نظام فواتير الموزعين

نظام ويب (PWA) لإدارة مبيعات وتوزيع للمناديب: **استلام البضاعة بصورة فاتورة → البيع باللوكيشن → الفاتورة المطبوعة/PDF/واتساب** — مع تحصيل ومرتجع وتسليم نقدية. متعدد الشركات (مؤسس ← شركة ← مندوب).

> 📄 **المواصفات الكاملة:** [docs/spec.md](docs/spec.md) — اقرأها قبل أي تعديل.

## المراحل
| المرحلة | المحتوى | الحالة |
|---|---|---|
| **0** | السكيم + الصلاحيات + الدخول + هيكل الأدوار | ✅ جاهزة |
| **1** | فلو المندوب: استلام (كاميرا→AI→تأكيد) + المربعات | ✅ جاهزة |
| **2** | فلو البيع (5 خطوات) + الفاتورة + كل طرق الطباعة | ✅ جاهزة |
| **3** | حساب الشركة: أصناف + مندوبين + فواتير + نظرة عامة | ✅ جاهزة |
| **4** | التحصيل + المرتجع + تسليم نقدية (+ إيصالاتها) | ✅ جاهزة |
| **5** | المؤسس: شركات + اشتراكات + إيقاف/تجديد | ✅ جاهزة |
| **6** | تلميع الأوفلاين + فهارس الأداء + اختبار35 متزامن | ✅ جاهزة |

## الإعداد من الصفر

### 1) مشروع Supabase جديد
1. أنشئ مشروعًا جديدًا فاضيًا على [supabase.com](https://supabase.com).
2. افتح **SQL Editor** وشغّل الملفات **بالترتيب** (من مجلد `sql/`):
   - `01_schema.sql`
   - `02_rls.sql`
   - `03_rpcs.sql`
   - `04_confirm_rpcs.sql`
   > ⚠️ **مشروع جديد فاضي بس** — ما تشغّلهمش على قاعدة فيها بيانات.

### 2) حساب المؤسس (أنت)
1. **Authentication → Users → Add user** → اكتب إيميلك + كلمة سر → علّم **Auto Confirm User**.
2. رجّع SQL Editor وشغّل (غيّل الإيميل):
```sql
insert into profiles (auth_user_id, role, email, full_name)
select id, 'founder', 'YOU@EXAMPLE.COM', 'المؤسس'
from auth.users where lower(email) = 'you@example.com'
on conflict do nothing;
```

### 3) أول شركة + مديرها (يدويًا لحد ما تجهز لوحة المؤسس في المرحلة5)
```sql
-- أ) من Auth أنشئ حساب مدير الشركة (Auto Confirm) — إيميله: manager@company.com
-- ب) أنشئ الشركة (التجربة7 أيام):
insert into tenants (name, is_trial, subscription_ends_at)
values ('شركة النور للتوزيع', true, now() + interval '7 days')
returning id;   -- ← احتفظ بالـ id

-- ج) اربط المدير بالشركة (استبدل القيم):
insert into profiles (auth_user_id, role, tenant_id, email, full_name)
select id, 'manager', 'TENANT-ID-HERE', 'manager@company.com', 'مدير الشركة'
from auth.users where lower(email) = 'manager@company.com'
on conflict do nothing;

-- د) إعدادات الشركة (بتتعمل تلقائيًا بالترجِر، تأكد):
select * from settings;
```

### 4) بيانات تجربة (شغّل `sql/05_demo_seed.sql`)
1. من **Auth → Add user**: إيميل `rep@test.com` + أي كلمة سر → علّم ✅ **Auto Confirm**.
2. شغّل `sql/05_demo_seed.sql` في SQL Editor — بيبني: شركة تجريبية + مندوب +4 أصناف (وآمن للتكرار).
3. سجّل دخول على التطبيق بـ`rep@test.com` وجرّب **«📦 استلام بضاعة»**.

### 5) متغيّرات البيئة
انسخ `.env.example` إلى `.env.local` واملأ:
| المتغيّر | منين |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | نفس الصفحة (الـ `sb_publishable_...`) |
| `SUPABASE_SECRET_KEY` | نفس الصفحة (الـ `sb_secret_...`) — **Secret، بدون `NEXT_PUBLIC_`** |
| `GEMINI_API_KEY` | مجاني من [aistudio.google.com/apikey](https://aistudio.google.com/apikey) — قراءة الفاتورة بالـAI (من غيره: إدخال يدوي) |

> وضع احتياطي دائمًا: بدون `GEMINI_API_KEY` فلو الاستلام شغّال بس بالإدخال اليدوي (زرار «إدخال يدوي»).

### 6) التشغيل محليًا
```bash
npm install
npm run dev        # http://localhost:3000
npm run test:sql   # اختبار السكيم + الصلاحيات + الدوال على قاعدة محلية (من غير Supabase)
```

> اختبار `test:sql` بيشغّل `sql/01→04` على PostgreSQL محلية (PGlite) مع محاكاة أدوار
> (مؤسس/مدير/مندوب) — **شغّله قبل أي تعديل على ملفات SQL.**

### 7) النشر
- ارفع الريبو على GitHub → Import في **Vercel** → ضيف نفس المتغيّرات → Deploy.
- على الموبايل: افتح الرابط في Chrome/Safari → «إضافة إلى الشاشة الرئيسية».

## اختبار الأداء (35 متزامن — قبل التشغيل الفعلي)
```bash
# محتاج .env.local (متغيّرات Vercel نفسها) + حساب مندوب للتجربة:
TEST_EMAIL=rep@test.com TEST_PASSWORD=··· node --env-file=.env.local scripts/loadtest.mjs
```
بيشغّل: موجة دخول35 متزامن +3 موجات `rep_home` ×35 + موجة قراءة عملاء — ويطلع **p50/p95**. سجّل النتيجة قبل الديمو (المقبول: p95 أقل من ثانية).

## الأوفلاين (المسودة لا تضيع)
- كل إدخال بيتحفظ **محليًا أولًا** (IndexedDB) — الفاتورة/الاستلام/التحصيل/المرتجع/التسليم.
- النت قطع وسط الإدخال → أول ما يرجع ببانر **«عندك محفوظ محليًا — ارفعها»** وزرار رفع تلقائي.
- الصفحة اتقفلت وسط الفلو → ببانر **«عندك مسودة — تكمل؟»** بيرجّعك من مكانك.
- المسودة **ما تتحذفش أبدًا** إلا بعد الرفع الناجح.

## التسجيل العام (OTP على الإيميل — Brevo)
1. **Brevo.com** → حساب مجاني → SMTP & API → اعمل **SMTP Key** (المستخدم/الباسورد).
2. **Supabase Dashboard → Authentication → SMTP Settings** → الضيف بيانات Brevo (السيرفر `smtp-relay.brevo.com` منفذ587) وفعّلها — *البيانات دي بتتكتب عندك في الـDashboard مش في الكود*.
3. **Authentication → Providers → Email** → علّم **Confirm email** ✅.
4. **Authentication → Emails → Confirm signup** → تأكد فيه كود `{{ .Token }}` (الافتراضي موجود).
5. من التطبيق: زرار **«سجّل شركتك»** في شاشة الدخول → الاسم/التليفون/الإيميل → كود OTP → **شركة تجربة7 أيام + حساب مدير** أوتوماتيك.

## هيكل الملفات
```
app/            صفحات Next.js (page = بوابة الدخول، api/rep-account = حسابات المناديب · api/founder-actions = شركات جديدة · api/scan-invoice = قراءة الفاتورة)
components/     Login · App (موجّه الأدوار) · RepShell (لوحة المندوب) · ManagerShell (لوحة الشركة) · ReceiveFlow (استلام) · SaleWizard (بيع) · CashFlows (تحصيل/مرتجع/نقدية) · FounderShell (المؤسس) · InvoiceDoc (فاتورة/إيصال) · Logo
lib/            supabase (الاتصال) · format (المبالغ والأرقام) · offline (مسودات أوفلاين لا تُحذف) · invoiceImage (صورة الفاتورة)
sql/            01 السكيم · 02 الصلاحيات · 03 الدوال · 04 دوال التأكيد · 05 بيانات التجربة · 06 دوال البيع · 07 نظرة الشركة · 08 تحصيل ومرتجع ونقدية · 09 شركات وتجديد المؤسس · 10 فهارس الأداء
docs/           spec.md (المواصفات)
```

## قواعد ذهبية (من المواصفات)
1. **الأسعار والأصناف من حساب الشركة فقط** — المندوب يسكان، النظام يحسب (الكتابة عبر دوال SQL فقط — المتصفح مش بيقدر يزوّر سعرًا).
2. كل إدخال للمندوب **بصور وأرقام كبيرة** — بدون اعتماد على القراءة.
3. **المسودة ما تتحذفش أبدًا** — ترفع أول ما الشبكة ترجع.
4. الفواتير المؤكدة **لا تُحذف** — إلغاء بسبب من الشركة فقط.
