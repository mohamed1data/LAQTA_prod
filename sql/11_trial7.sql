-- ============================================================
-- قلّل كل تجارب الشركات الحالية إلى7 أيام من تاريخ إنشائها
-- (قرار: التجربة7 أيام — شغّل مرة واحدة على Supabase)
-- ============================================================
update tenants
set subscription_ends_at = created_at + interval '7 days'
where is_trial
  and status = 'active'
  and (subscription_ends_at is null
       or subscription_ends_at > created_at + interval '7 days');
