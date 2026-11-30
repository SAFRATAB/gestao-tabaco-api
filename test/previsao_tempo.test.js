const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { once } = require('node:events');
const { previsaoRouter } = require('../previsao_tempo');

const clima = { forecast: { forecastday: [{ date: '2026-11-30', day: {
  mintemp_c: 17, maxtemp_c: 28, totalprecip_mm: 9.3, daily_chance_of_rain: 70,
  maxwind_kph: 15, condition: { text: ' Chuva moderada ', code: 1189 },
} }] } };

async function rota(t, options) {
  const app = express();
  app.use(express.json());
  app.use('/api/previsao-tempo', previsaoRouter(options));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (body) => fetch('http://127.0.0.1:' + server.address().port + '/api/previsao-tempo', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('prioriza coordenadas aproximadas e reutiliza a mesma previsão', async (t) => {
  const consultas = [];
  const chamar = await rota(t, {
    chave: 'chave-de-teste',
    consultar: async (url) => {
      consultas.push(url);
      return Response.json(clima);
    },
  });
  const [resposta, repeticao] = await Promise.all([
    chamar({ lat: -31.39231, lng: -52.6761, municipio: 'Canguçu' }),
    chamar({ lat: -31.3901, lng: -52.68002 }),
  ]);
  assert.equal(resposta.status, 200);
  assert.equal(consultas.length, 1);
  assert.equal(consultas[0].searchParams.get('q'), '-31.39,-52.68');
  assert.equal(consultas[0].searchParams.get('days'), '3');
  const dados = await resposta.json();
  assert.deepEqual(await repeticao.json(), dados);
  assert.deepEqual(dados.dias[0], {
    data: '2026-11-30', minima: 17, maxima: 28, chuva: 9.3, probabilidade: 70,
    vento: 15, condicao: 'Chuva moderada', codigo: 1189,
  });
  assert.ok(Number.isFinite(Date.parse(dados.atualizadoEm)));
});

test('usa município brasileiro e UF sem adivinhar em caso de homônimo', async (t) => {
  const consultar = async (url) => {
    if (url.pathname.endsWith('/search.json')) {
      assert.equal(url.searchParams.get('q'), 'Santa Cruz');
      return Response.json([
        { id: 1, name: 'Santa Cruz', region: 'Pernambuco', country: 'Brazil' },
        { id: 2, name: 'Santa Cruz', region: 'Paraíba', country: 'Brazil' },
        { id: 3, name: 'Santa Cruz', region: 'Azores', country: 'Portugal' },
      ]);
    }
    assert.equal(url.searchParams.get('q'), 'id:2');
    return Response.json(clima);
  };
  const chamar = await rota(t, { chave: 'teste', consultar });
  assert.equal((await chamar({ municipio: 'Santa Cruz' })).status, 404);
  const resposta = await chamar({ municipio: 'Santa Cruz, PB' });
  assert.equal(resposta.status, 200);
  assert.equal((await resposta.json()).municipio, 'Santa Cruz, Paraíba');
});

test('responde com erro estável sem expor a chave quando o provedor falha', async (t) => {
  const chamar = await rota(t, {
    chave: 'segredo',
    consultar: async () => { throw new Error('segredo'); },
  });
  const resposta = await chamar({ lat: -25, lng: -50 });
  assert.equal(resposta.status, 503);
  assert.deepEqual(await resposta.json(), { erro: 'previsao_indisponivel' });
  assert.equal((await chamar({ lat: 500, lng: -50 })).status, 400);
});

test('tenta consulta direta para município com UF e confere a localização retornada', async (t) => {
  let regiao = 'Rio Grande do Sul';
  const chamar = await rota(t, {
    chave: 'teste',
    consultar: async url => {
      if (url.pathname.endsWith('/search.json')) return Response.json([]);
      assert.equal(url.searchParams.get('q'), 'Santa Cruz do Sul, Rio Grande do Sul, Brazil');
      return Response.json({
        ...clima,
        location: { name: 'Santa Cruz do Sul', country: 'Brazil', region: regiao },
      });
    },
  });
  regiao = 'Santa Catarina';
  assert.equal((await chamar({ municipio: 'Santa Cruz do Sul (RS)' })).status, 404);
  regiao = 'Rio Grande do Sul';
  const resposta = await chamar({ municipio: 'Santa Cruz do Sul-RS' });
  assert.equal(resposta.status, 200);
  assert.equal((await resposta.json()).municipio, 'Santa Cruz do Sul, Rio Grande do Sul');
});

test('distingue chave rejeitada e limite sem retornar detalhes do provedor', async (t) => {
  let code = 2006;
  const chamar = await rota(t, {
    chave: 'teste',
    consultar: async () => Response.json({ error: { code, message: 'detalhe privado' } }, { status: 403 }),
  });
  const consulta = { lat: -25, lng: -50 };
  assert.deepEqual(await (await chamar(consulta)).json(), { erro: 'previsao_nao_configurada' });
  code = 2007;
  assert.deepEqual(await (await chamar(consulta)).json(), { erro: 'previsao_limite_atingido' });
});
