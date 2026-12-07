// قراءة الفواتير وتقارير الموازنة بواسطة Google Gemini (مجاني) من السيرفر: المفتاح محفوظ هنا كسرّ باسم GEMINI_API_KEY ولا يصل للمتصفح.
// مسموح للمدير ومسؤولي الفروع بس. التعليمات (prompts) ثابتة هنا، فلا يمكن استخدام الدالة لأي غرض آخر.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};
const json = (b: unknown, status = 200) =>
  new Response(JSON.stringify(b), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const RULES = `أعد كائن JSON صالحاً واحداً فقط بلا أي شرح أو علامات markdown. حوّل كل الأرقام (حتى الهندية ٠١٢٣) إلى أرقام غربية. لا تخمّن: إن لم يظهر رقم ضع null. التاريخ بصيغة YYYY-MM-DD (الفواتير السعودية غالباً تكتبه يوم/شهر/سنة، فحوّله؛ وإن كان هجرياً فحوّله لميلادي). رقم الفاتورة يظهر عادةً بجانب "رقم الفاتورة" أو "Invoice No" أو "فاتورة رقم". الضريبة هي مبلغ "ضريبة القيمة المضافة" أو "VAT" (وليست النسبة 15%).`;
const MULTI = `مهم: قد يحتوي الملف على عدة فواتير منفصلة (حتى في صفحة واحدة، أو فواتير متتالية من نفس المورد). أعد عنصراً مستقلاً لكل فاتورة بحسب رقمها، ولا تدمج فاتورتين، ولا تكتفِ بالأولى، ولا تكرر الفاتورة نفسها. الفاتورة الممتدة على عدة صفحات عنصر واحد. ضع "complete":false إن لم تظهر بداية الفاتورة أو إجمالياتها النهائية ضمن الصفحات المرسلة، وإلا true.`;
const PROMPT: Record<string, string> = {
  exp: `أنت تقرأ فواتير مصروفات (عربية أو إنجليزية، ضريبة القيمة المضافة غالباً 15%).\n${MULTI}\nالشكل المطلوب (هذه أوصاف الحقول وليست قيماً؛ لا تنسخ منها شيئاً، واملأ كل حقل من الفاتورة نفسها أو ضع null):\n{"invoices":[{"date":"<تاريخ إصدار الفاتورة كما يظهر فيها، بصيغة YYYY-MM-DD>","invoice_no":"<رقم الفاتورة كما يظهر فيها>","supplier":"<اسم البائع>","total_incl_tax":<رقم>,"total_tax":<رقم>,"total_excl_tax":<رقم>,"category":"food أو petty","complete":true أو false}]}\nحيث total_incl_tax هو الإجمالي النهائي المستحق شاملاً الضريبة.\nوحيث category تصنيف الفاتورة من بنودها الداخلية: "food" إن كانت بنودها مواد غذائية أو مشروبات أو خامات تُستعمل في تحضير الأطعمة والمشروبات (بن، حليب، خضار، لحوم، مخبوزات، عصائر، سكر، إلخ)، و"petty" لأي شيء آخر (صيانة، مطبوعات، تنظيف، أدوات، أكواب وتغليف، مواصلات، خدمات، إلخ). إن اختلطت البنود فاختر الغالب من حيث القيمة.\n${RULES}`,
  pur: `أنت تقرأ فواتير مشتريات لكافيه (عربية أو إنجليزية، ضريبة القيمة المضافة غالباً 15%). استخرج كل بنود كل فاتورة كما هي دون دمج أو إضافة، وتجاهل صفوف المجاميع والخصم العام.\n${MULTI}\nالشكل المطلوب (هذه أوصاف الحقول وليست قيماً؛ لا تنسخ منها شيئاً، واملأ كل حقل من الفاتورة نفسها أو ضع null):\n{"invoices":[{"date":"<تاريخ إصدار الفاتورة كما يظهر فيها، بصيغة YYYY-MM-DD>","invoice_no":"<رقم الفاتورة كما يظهر فيها>","supplier":"<اسم المورد>","total_incl_tax":<رقم>,"total_tax":<رقم>,"total_excl_tax":<رقم>,"complete":true أو false,"lines":[{"name":"<اسم البند>","qty":<رقم>,"unit":"<الوحدة>","net":<رقم>,"tax":<رقم أو null>,"total":<رقم أو null>}]}]}\nحيث net مبلغ البند قبل الضريبة، وtax ضريبة البند إن ظهرت، وtotal إجمالي البند شاملاً الضريبة إن ظهر، وإلا null.\n${RULES}`,
  bud: `أنت تقرأ تقرير موازنة (تسوية مبيعات الشبكة) لفرع كافيه (عربي أو إنجليزي). استخرج لكل يوم ظاهر في الملف تاريخه وإجمالي مبلغ الموازنة النهائي لذلك اليوم.\nالشكل المطلوب (هذه أوصاف الحقول وليست قيماً؛ لا تنسخ منها شيئاً):\n{"days":[{"date":"<تاريخ اليوم كما يظهر في الملف، بصيغة YYYY-MM-DD>","amount":<رقم>}],"label":"<اسم الرقم الذي اخترته كما يظهر في الملف>"}\nإن كان الملف ليوم واحد فأعد عنصراً واحداً. إن وُجدت عدة أرقام فاختر الإجمالي النهائي للموازنة وليس الأرقام الجزئية.\n${RULES}`,
};
const MODELS = [...new Set([Deno.env.get('GEMINI_MODEL'), 'gemini-flash-lite-latest', 'gemini-flash-latest'].filter(Boolean) as string[])];
const MAX_B64 = 9_000_000; // حوالي 6.5 ميجابايت للملف الأصلي
const DEADLINE_MS = 90_000; // حد Supabase 150 ثانية (شاملاً وقت الرفع من الجوال)، فبنسيب هامش كبير
const ATTEMPT_MS = 25_000; // مهلة كل محاولة
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const toB64 = (u8: Uint8Array) => {
  let s = '';
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(s);
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const tS = Date.now();
  const lap = (what: string) => console.log(`read-invoice ${what} +${Math.round((Date.now() - tS) / 100) / 10}s`);
  lap('start');
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const key = Deno.env.get('GEMINI_API_KEY');
    if (!key) return json({ error: 'مفتاح Gemini مش متسجل على السيرفر (GEMINI_API_KEY).' }, 500);

    const caller = createClient(url, anon, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: u } = await caller.auth.getUser();
    if (!u?.user) return json({ error: 'غير مصرّح' }, 401);
    const { data: role } = await caller.rpc('my_role');
    const allowed = ['admin', 'manager'].includes(role as string);
    if (!allowed) return json({ error: 'غير مسموح لك بقراءة الفواتير' }, 403);
    lap('auth');

    const { kind, mime, path, data: inline } = await req.json();
    lap('body');
    let data = inline;
    // الطريقة الجديدة: الملف مرفوع على bucket invoices، فبنقراه من هناك بصلاحيات المستخدم نفسه (RLS)
    if (path !== undefined) {
      if (typeof path !== 'string' || !/^[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,64}$/.test(path)) return json({ error: 'مسار الملف غلط' }, 400);
      const { data: blob, error } = await caller.storage.from('invoices').download(path);
      if (error || !blob) return json({ error: 'تعذّر فتح الملف المرفوع: ' + (error?.message ?? '') }, 404);
      data = toB64(new Uint8Array(await blob.arrayBuffer()));
      lap(`download ${Math.round(blob.size / 1024)}KB`);
    }
    if (!PROMPT[kind]) return json({ error: 'نوع غير معروف' }, 400);
    if (typeof data !== 'string' || !data) return json({ error: 'الملف فاضي' }, 400);
    if (data.length > MAX_B64) return json({ error: 'الملف كبير جداً (الحد حوالي 6 ميجابايت)' }, 413);
    if (!/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(String(mime))) return json({ error: 'نوع الملف مش مدعوم. ارفع صورة أو PDF.' }, 400);

    const body = {
      contents: [{ role: 'user', parts: [{ inline_data: { mime_type: mime, data } }, { text: PROMPT[kind] }] }],
      generationConfig: { temperature: 0, responseMimeType: 'application/json' } as Record<string, unknown>,
    };
    const t0 = Date.now();
    const seen: string[] = [];
    let busy = false, quota = false;
    for (const model of MODELS) {
      const gc = { ...body.generationConfig } as Record<string, unknown>;
      // التفكير بيبطّأ القراءة جداً: نقفله في 2.5، ونخليه أقل مستوى في الموديلات الأحدث (gemini-flash-latest وغيره)
      gc.thinkingConfig = model.startsWith('gemini-2.5') ? { thinkingBudget: 0 } : { thinkingLevel: 'low' };
      for (let attempt = 0; attempt < 2; attempt++) {
        const left = DEADLINE_MS - (Date.now() - t0);
        if (left < 12_000) break;
        const ac = new AbortController();
        const tm = setTimeout(() => ac.abort(), Math.min(model.includes('lite') ? ATTEMPT_MS : 40_000, left - 5_000));
        const ta = Date.now();
        let st = 0, t = '';
        try {
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
            body: JSON.stringify({ ...body, generationConfig: gc }),
            signal: ac.signal,
          });
          st = r.status; t = await r.text();
        } catch (e) {
          if ((e as Error).name !== 'AbortError') throw e;
          st = -1;
        } finally { clearTimeout(tm); }
        seen.push(`${model}:${st === -1 ? 'timeout' : st}:${Math.round((Date.now() - ta) / 1000)}s`);
        if (st >= 200 && st < 300) {
          let j: any = {};
          try { j = JSON.parse(t); } catch { /* */ }
          const text = (j?.candidates?.[0]?.content?.parts ?? []).map((p: any) => p?.text ?? '').join('').trim();
          if (text) { lap('ok ' + seen.join(' | ') + ' → ' + text.slice(0, 300)); return json({ text, model }); }
          break;
        }
        if (st === 401 || st === 403) return json({ error: 'مفتاح Gemini مش شغال (' + st + '). اعمل مفتاح جديد من Google AI Studio.' }, 502);
        if (st === 429) { quota = true; break; }
        if (st === -1) { busy = true; break; } // اتأخر: نجرب الموديل اللي بعده بدل ما نعيد نفس الموديل
        if (st === 503 || st === 500 || st === 504) { busy = true; if (attempt === 0) { await sleep(2000); continue; } break; }
        if (st === 400) console.log('read-invoice 400', model, t.slice(0, 300));
        break;
      }
    }
    lap('fail ' + seen.join(' | '));
    if (busy) return json({ error: 'خدمة Gemini عليها ضغط دلوقتي. جرّب تاني بعد دقايق.' }, 503);
    if (quota) return json({ error: 'الحد المجاني لقراءة الفواتير خلص مؤقتاً. جرّب بعد شوية أو بكرة، أو اكتب الفاتورة يدوي.' }, 429);
    return json({ error: 'تعذّرت قراءة الفاتورة (' + seen.join('، ') + ').' }, 502);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
