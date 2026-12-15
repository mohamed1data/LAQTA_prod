// لوجو لقطة — الملف الرسمي المعتمد (خلفية شفافة)
// icon: العدسة + الصندوق (للأحجام الصغيرة: الهيدر، الأدوار، تبويب المتصفح)
// full: اللوجو كاملًا بكلمة «لقطة» (شاشة الدخول)
export default function Logo({ size = 64, full = false }) {
  if (full) {
    return (
      <img
        src="/logo-full.png"
        alt="لقطة"
        width={size}
        style={{ display: 'block', margin: '0 auto' }}
      />
    );
  }
  return (
    <img
      src="/logo-icon.png"
      alt="لقطة"
      width={size}
      height={size}
      style={{ display: 'block' }}
    />
  );
}
