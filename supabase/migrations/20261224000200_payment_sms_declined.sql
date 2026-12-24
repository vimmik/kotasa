-- Payment SMS on "Not received" too (Kavi, 2026-12-24): the person who said they paid gets an SMS.
-- Only widens the check: older app code keeps working before and after.
alter table public.payment_sms_logs drop constraint if exists payment_sms_logs_kind_check;
alter table public.payment_sms_logs add constraint payment_sms_logs_kind_check
  check (kind in ('marked', 'received', 'declined'));
