import './globals.css';

export const metadata = {
  title: 'لقطة — نظام فواتير الموزعين',
  description: 'استلام البضاعة بالصورة، البيع باللوكيشن، والفاتورة المطبوعة — لكل مندوب على موبايله.',
  manifest: '/manifest.webmanifest',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  themeColor: '#1E3156',
};

export default function RootLayout({ children }) {
  return (
    <html lang="ar" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
