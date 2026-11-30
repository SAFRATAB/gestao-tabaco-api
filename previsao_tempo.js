const express = require('express');
const rateLimit = require('express-rate-limit');

const estados = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia',
  CE: 'Ceará', DF: 'Distrito Federal', ES: 'Espírito Santo', GO: 'Goiás',
  MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais',
  PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí',
  RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte', RS: 'Rio Grande do Sul',
  RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo',
  SE: 'Sergipe', TO: 'Tocantins',
};

function normalizar(texto = '') {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
}

function localConsulta({ lat, lng, municipio }) {
  if (Number.isFinite(lat) && Number.isFinite(lng) &&
      Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
    return { coordenadas: lat.toFixed(2) + ',' + lng.toFixed(2) };
  }
  if (typeof municipio !== 'string' || municipio.length > 120) return null;
  const [nome, ...localidades] = municipio.trim().split(/\s*[,/–—]\s*|\s+-\s+/);
  if (!nome || !/^\p{L}[\p{L}\p{M}\s.'’-]*$/u.test(nome)) return null;
  const estado = localidades.at(-1) || '';
  const uf = Object.keys(estados).find((sigla) =>
    sigla === estado.toUpperCase() || normalizar(estados[sigla]) === normalizar(estado));
  return { nome, uf };
}

function previsaoRouter({ chave = process.env.WEATHERAPI_KEY?.trim(), consultar = fetch } = {}) {
  const router = express.Router();
  const cache = new Map();
  const pendentes = new Map();
  const umaHora = 60 * 60 * 1000;

  async function weatherApi(recurso, params) {
    const url = new URL('https://api.weatherapi.com/v1/' + recurso + '.json');
    url.search = new URLSearchParams({ ...params, key: chave });
    const resposta = await consultar(url, { signal: AbortSignal.timeout(5000) });
    if (!resposta.ok) throw new Error('Serviço meteorológico indisponível');
    return resposta.json();
  }

  async function buscar(local) {
    let q = local.coordenadas;
    let municipio;
    if (!q) {
      const encontrados = await weatherApi('search', { q: local.nome });
      const municipios = encontrados.filter((item) =>
        ['brazil', 'brasil'].includes(normalizar(item.country)) &&
        normalizar(item.name) === normalizar(local.nome) &&
        (!local.uf || [local.uf, estados[local.uf]].some((regiao) =>
          normalizar(regiao) === normalizar(item.region))));
      if (municipios.length !== 1) return null;
      const cidade = municipios[0];
      q = 'id:' + cidade.id;
      municipio = [cidade.name, cidade.region].filter(Boolean).join(', ');
    }

    const dados = await weatherApi('forecast', {
      q, days: '3', lang: 'pt', aqi: 'no', alerts: 'no',
    });
    const dias = dados.forecast.forecastday.map(({ date, day }) => ({
      data: date,
      condicao: day.condition.text.trim(),
      codigo: day.condition.code,
      minima: day.mintemp_c,
      maxima: day.maxtemp_c,
      chuva: day.totalprecip_mm,
      probabilidade: day.daily_chance_of_rain,
      vento: day.maxwind_kph,
    }));
    if (dias.length === 0) throw new Error('Previsão vazia');
    return { municipio, atualizadoEm: new Date().toISOString(), dias };
  }

  router.post('/', rateLimit({ windowMs: 60_000, limit: 15 }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const local = localConsulta(req.body ?? {});
    if (!local) return res.status(400).json({ erro: 'local_invalido' });
    if (!chave) return res.status(503).json({ erro: 'previsao_indisponivel' });

    const id = local.coordenadas ?? [normalizar(local.nome), local.uf].join('/');
    const salvo = cache.get(id);
    if (salvo && Date.now() < salvo.ate) {
      return res.json(salvo.dados);
    }
    try {
      let consulta = pendentes.get(id);
      if (!consulta) {
        // Limita concorrência e evita cobrar duas consultas para o mesmo local.
        if (pendentes.size >= 5) return res.status(503).json({ erro: 'previsao_indisponivel' });
        consulta = buscar(local).finally(() => pendentes.delete(id));
        pendentes.set(id, consulta);
      }
      const dados = await consulta;
      if (!dados) return res.status(404).json({ erro: 'municipio_nao_identificado' });
      cache.delete(id);
      for (const [localId, entrada] of cache) {
        if (Date.now() >= entrada.ate) cache.delete(localId);
      }
      if (cache.size >= 1000) cache.delete(cache.keys().next().value);
      cache.set(id, { dados, ate: Date.parse(dados.atualizadoEm) + umaHora });
      return res.json(dados);
    } catch {
      return res.status(503).json({ erro: 'previsao_indisponivel' });
    }
  });
  return router;
}

module.exports = { previsaoRouter };
