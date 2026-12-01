const crypto = require('node:crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const { issueServiceToken } = require('./service_auth');
const TTL = 30 * 86400000;
const igual = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(), crypto.createHash('sha256').update(b).digest());
function saframorReviewRouter({ codigo = process.env.SAFRAMOR_REVIEW_CODE || '', signingKey = process.env.SAFRAMOR_REVIEW_SIGNING_KEY || '', now = Date.now } = {}) {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Aguarde antes de tentar autorizar a avaliação novamente.' } }));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (codigo.length < 16 || codigo.length > 200 || codigo !== codigo.trim() || signingKey.length < 32 || codigo === signingKey) {
      return res.status(503).json({ error: 'Acesso de avaliação do SAFRAMOR ainda não configurado.' });
    }
    next();
  });
  const assinar = p => crypto.createHmac('sha256', signingKey).update(p).digest('base64url');
  const dados = exp => ({ autorizado: true, expiraEm: new Date(exp).toISOString(),
    serviceToken: issueServiceToken({ aplicativo: 'saframor', now: now(), expiresAt: exp }),
    serviceExpiraEm: new Date(Math.min(now() + 3600000, exp)).toISOString() });
  router.post('/ativar', (req, res) => {
    const recebido = req.body?.codigo;
    if (typeof recebido !== 'string' || recebido.length > 200 || !igual(recebido, codigo)) return res.status(403).json({ error: 'Código de avaliação inválido.' });
    const exp = now() + TTL;
    const payload = Buffer.from(JSON.stringify({ aplicativo: 'saframor', tipo: 'avaliacao', exp })).toString('base64url');
    res.json({ ...dados(exp), token: `${payload}.${assinar(payload)}` });
  });
  router.post('/verificar', (req, res) => {
    const token = req.body?.token;
    const negar = () => res.json({ autorizado: false });
    if (typeof token !== 'string' || token.length > 2000) return negar();
    const partes = token.split('.');
    if (partes.length !== 2 || !igual(partes[1], assinar(partes[0]))) return negar();
    try {
      const p = JSON.parse(Buffer.from(partes[0], 'base64url').toString('utf8'));
      if (p.aplicativo !== 'saframor' || p.tipo !== 'avaliacao' || !Number.isFinite(p.exp) || p.exp <= now()) return negar();
      return res.json(dados(p.exp));
    } catch { return negar(); }
  });
  return router;
}
module.exports = { saframorReviewRouter };
