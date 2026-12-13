// لوجو لقطة — عدسة + ورقة فاتورة (SVG خفيف بدون ملفات خارجية)
export default function Logo({ size = 64 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-label="لقطة">
      <rect width="64" height="64" rx="16" fill="#0E7A50" />
      {/* ورقة الفاتورة */}
      <path d="M22 14h16l6 6v26a2 2 0 0 1-2 2H22a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z" fill="#fff" />
      <path d="M38 14l6 6h-6V14z" fill="#CDE9DD" />
      <rect x="25" y="28" width="12" height="2.5" rx="1.25" fill="#0E7A50" />
      <rect x="25" y="33" width="14" height="2.5" rx="1.25" fill="#0E7A50" />
      <rect x="25" y="38" width="9" height="2.5" rx="1.25" fill="#0E7A50" />
      {/* عدسة التصوير */}
      <circle cx="43" cy="43" r="11" fill="#0E7A50" stroke="#fff" strokeWidth="4" />
      <circle cx="43" cy="43" r="4.5" fill="#fff" />
      <circle cx="47.5" cy="38.5" r="1.6" fill="#fff" />
    </svg>
  );
}
