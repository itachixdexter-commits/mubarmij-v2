module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST فقط' });
  const key = process.env.GROQ_API_KEY;
  if (!key) return res.status(500).json({ error: 'أضف GROQ_API_KEY في Vercel ثم أعد النشر' });
  const models = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];
  const { messages, model } = req.body || {};
  const history = [];
  let size = 0;
  for (const m of (Array.isArray(messages) ? [...messages].reverse() : [])) {
    if (!['user', 'assistant'].includes(m?.role) || typeof m.content !== 'string') continue;
    size += m.content.length;
    if (size > 10000 && history.length) break;
    history.unshift({ role: m.role, content: m.content });
  }
  if (!history.length) return res.status(400).json({ error: 'اكتب سؤالك أول' });
  const ctrl = new AbortController();
  res.on('close', () => ctrl.abort());
  try {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: models.includes(model) ? model : models[0],
        stream: true,
        max_completion_tokens: 4000,
        messages: [{ role: 'system', content: 'أنت مبرمج خبير في كل لغات البرمجة. اكتب كوداً كاملاً يعمل داخل ``` مع اسم اللغة، واشرح باختصار بلغة المستخدم. للمواقع اكتب ملف HTML واحداً فيه CSS وJavaScript.' }, ...history]
      })
    });
    if (!r.ok) {
      const error = { 401: 'مفتاح Groq غير صحيح', 413: 'الطلب كبير على الحد المجاني، اختصره', 429: 'وصلت حد الاستخدام المجاني، جرّب بعد شوي' }[r.status] || 'فشل الطلب';
      return res.status(r.status).json({ error });
    }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of r.body) {
      const lines = (buf + dec.decode(chunk, { stream: true })).split('\n');
      buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data: ') || line.includes('[DONE]')) continue;
        const c = JSON.parse(line.slice(6)).choices?.[0];
        if (c?.delta?.content) res.write(c.delta.content);
        if (c?.finish_reason === 'length') res.write('\u0000');
      }
    }
    res.end();
  } catch {
    if (!res.headersSent) res.status(500).json({ error: 'تعذر الاتصال، حاول مرة ثانية' });
    else res.end();
  }
};
