const { createHash } = require('node:crypto');
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const { SupabaseBackupStore } = require('./backup_access');

function validateProperty(body, contatoObrigatorio) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { nome, produtor, email, whatsapp, municipio, areaTotal, latitudeTempo, longitudeTempo, observacao } = body;
  const text = (value, limit) => typeof value === 'string' && !value.includes('\0') && value.length <= limit;
  const number = (value, lower, upper) => Number.isFinite(value) && value >= lower && value <= upper;
  if (!text(nome, 200) || !nome.trim() || !text(produtor, 200) || !produtor.trim() ||
      !text(municipio, 200) || !text(observacao, 4000) ||
      !number(areaTotal, 0, Number.MAX_VALUE) ||
      (email != null && (!text(email, 254) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) ||
      (whatsapp != null && (typeof whatsapp !== 'string' || !/^55[1-9]\d{9,10}$/.test(whatsapp))) ||
      (contatoObrigatorio && email == null && whatsapp == null)) return null;
  const semLocalizacao = latitudeTempo == null && longitudeTempo == null;
  if (!semLocalizacao && (!number(latitudeTempo, -90, 90) || !number(longitudeTempo, -180, 180))) return null;
  return {
    nome: nome.trim(), produtor: produtor.trim(), email: email ?? null, whatsapp: whatsapp ?? null,
    municipio: municipio.trim(), areaTotal, latitudeTempo: latitudeTempo ?? null,
    longitudeTempo: longitudeTempo ?? null, observacao: observacao.trim(),
  };
}

class PropertyRegistrationStore extends SupabaseBackupStore {
  async saveProperty(credentialHash, revision, property) {
    await this.call('/rest/v1/rpc/safratab_save_property_registration', {
      method: 'POST',
      body: { p_credential_hash: credentialHash, p_revision: revision, p_property: property },
    });
  }
}

function propertyRegistrationRouter(getStore = () => new PropertyRegistrationStore(), { aplicativo = 'safratab' } = {}) {
  const router = express.Router();
  router.put('/propriedade',
    rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-8', legacyHeaders: false }),
    express.json({ limit: '24kb' }),
    async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const credential = /^Bearer ([a-f0-9]{64})$/.exec(req.get('Authorization') || '')?.[1];
      if (!credential) return res.status(401).json({ error: 'Credencial de cadastro inválida.' });
      const morango = aplicativo === 'saframor';
      const property = morango && req.body?.remover === true
        ? { aplicativo, removido: true }
        : validateProperty(req.body, !morango);
      const revision = req.body?.revisao;
      if (!property || !Number.isSafeInteger(revision) || revision <= 0) return res.status(400).json({ error: morango ? 'Confira os dados da propriedade.' : 'Confira os dados da propriedade e informe um contato válido.' });
      try {
        const credentialHash = createHash('sha256').update(morango ? `saframor:${credential}` : credential).digest('hex');
        await getStore().saveProperty(credentialHash, revision, morango ? { ...property, aplicativo } : property);
        return res.status(204).end();
      } catch (_) {
        return res.status(503).json({ error: 'O cadastro está indisponível. Tente novamente.' });
      }
    },
  );
  router.use((error, req, res, next) => {
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
      return res.status(error.status).json({ error: 'Dados de cadastro inválidos.' });
    }
    next(error);
  });
  return router;
}

module.exports = { propertyRegistrationRouter };
