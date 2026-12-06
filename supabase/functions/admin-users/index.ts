// دالة إدارة المستخدمين (للمدير فقط): إضافة مستخدم بصلاحياته، تغيير كلمة المرور، حذف مستخدم.
// تعمل بصلاحية service_role على السيرفر، ولا يصل المفتاح للمتصفح أبداً.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const ROLES = ['admin', 'manager', 'owner'];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const svc = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const authz = req.headers.get('Authorization') ?? '';

    // 1) من المتصل؟
    const caller = createClient(url, anon, { global: { headers: { Authorization: authz } } });
    const { data: u } = await caller.auth.getUser();
    if (!u?.user) return json({ error: 'غير مصرّح' }, 401);

    // 2) هل هو مدير؟ (نقرأ دوره من قاعدة البيانات بصلاحياته، لا من الطلب)
    const { data: role } = await caller.rpc('my_role');
    if (role !== 'admin') return json({ error: 'هذه العملية للمدير فقط' }, 403);
    const me = { email: u.user.email ?? null };
    const admin = createClient(url, svc);

    const b = await req.json();
    const log = (action: string, detail: unknown, branch_id: string | null = null) =>
      admin.from('audit_log').insert({ user_id: u.user.id, email: me.email, branch_id, action, detail });

    if (b.action === 'create') {
      const email = String(b.email ?? '').trim().toLowerCase();
      const password = String(b.password ?? '');
      const role = String(b.role ?? '');
      const branch_id = b.branch_id || null;
      if (!EMAIL.test(email)) return json({ error: 'البريد الإلكتروني غير صحيح' }, 400);
      if (password.length < 8) return json({ error: 'كلمة المرور 8 أحرف على الأقل' }, 400);
      if (!ROLES.includes(role)) return json({ error: 'الدور غير صحيح' }, 400);
      if (role === 'manager' && !branch_id) return json({ error: 'اختر الفرع لمسؤول الفرع' }, 400);

      const { data: created, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name: b.full_name ?? '' },
      });
      if (error) return json({ error: error.message }, 400);

      const { error: e2 } = await admin.from('profiles').update({
        role, branch_id: role === 'manager' ? branch_id : null, full_name: String(b.full_name ?? '').trim() || null,
      }).eq('id', created.user.id);
      if (e2) {
        await admin.auth.admin.deleteUser(created.user.id);
        return json({ error: e2.message }, 400);
      }
      await log('user_create', { email, role }, role === 'manager' ? branch_id : null);
      return json({ ok: true, id: created.user.id });
    }

    if (b.action === 'set_password') {
      const password = String(b.password ?? '');
      if (password.length < 8) return json({ error: 'كلمة المرور 8 أحرف على الأقل' }, 400);
      const { error } = await admin.auth.admin.updateUserById(String(b.id), { password });
      if (error) return json({ error: error.message }, 400);
      await log('user_password', { id: b.id });
      return json({ ok: true });
    }

    if (b.action === 'delete') {
      if (b.id === u.user.id) return json({ error: 'لا يمكنك حذف حسابك' }, 400);
      const { data: t } = await admin.from('profiles').select('email').eq('id', String(b.id)).single();
      const { error } = await admin.auth.admin.deleteUser(String(b.id));
      if (error) return json({ error: error.message }, 400);
      await log('user_delete', { email: t?.email });
      return json({ ok: true });
    }

    return json({ error: 'عملية غير معروفة' }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
