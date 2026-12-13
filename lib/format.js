export function money(n) {
  const v = Number(n || 0);
  return v.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ج.م';
}

export function num(n) {
  return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function dateTime(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('ar-EG', {
      day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
    });
  } catch (e) {
    return String(iso);
  }
}
