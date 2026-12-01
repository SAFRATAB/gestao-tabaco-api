const express = require('express');
const rateLimit = require('express-rate-limit');

const destinatario = 'suporte.safratab@gmail.com';
const emailValido = /^[^@\s<>,;:"\p{Cc}]+@[\w-]+(?:\.[\w-]+)+$/u;

function suporteRouter({ env = process.env, fetchEmail = globalThis.fetch } = {}) {
  const router = express.Router();
  const limite = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Limite de mensagens atingido. Tente novamente mais tarde.' },
  });

  router.post('/', limite, express.json({ limit: '16kb' }), async (req, res) => {
    const { mensagem, canalResposta, email, whatsapp } = req.body ?? {};
    const chave = req.get('Idempotency-Key') ?? '';
    const texto = typeof mensagem === 'string' ? mensagem.trim() : '';
    const telefoneValido = typeof whatsapp === 'string' && /^55[1-9]\d{9,10}$/.test(whatsapp);
    const endereco = typeof email === 'string' ? email.trim() : '';
    if (!texto || [...texto].length > 2000 || !/^[\w-]{16,128}$/.test(chave) ||
        !['email', 'whatsapp'].includes(canalResposta) ||
        (canalResposta === 'email' && (endereco.length > 254 || !emailValido.test(endereco))) ||
        (canalResposta === 'whatsapp' && !telefoneValido) ||
        (whatsapp != null && !telefoneValido)) {
      return res.status(400).json({ error: 'Confira a mensagem e o contato para resposta.' });
    }

    const apiKey = env.SUPORTE_RESEND_API_KEY?.trim();
    const remetente = env.SUPORTE_EMAIL_REMETENTE?.trim();
    if (!apiKey || !remetente) {
      return res.status(503).json({ error: 'O envio de suporte está indisponível.' });
    }
    const dadosResposta = canalResposta === 'email'
      ? `Responder por e-mail: ${endereco}`
      : `Responder por WhatsApp: +${whatsapp}`;
    const linhas = [dadosResposta];
    if (canalResposta === 'email' && telefoneValido) linhas.push(`WhatsApp informado: +${whatsapp}`);
    try {
      const resposta = await fetchEmail('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `safratab-suporte/${chave}`,
        },
        body: JSON.stringify({
          from: remetente,
          to: [destinatario],
          subject: 'SafraTab — Mensagem de suporte',
          text: [...linhas, '', texto].join('\n'),
          ...(canalResposta === 'email' ? { reply_to: endereco } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (resposta.ok && (await resposta.json()).id) return res.status(202).json({ ok: true });
    } catch {
      // A mensagem e os contatos nunca são registrados no log do servidor.
    }
    return res.status(502).json({ error: 'Não foi possível encaminhar a mensagem.' });
  });
  return router;
}

module.exports = { suporteRouter };
