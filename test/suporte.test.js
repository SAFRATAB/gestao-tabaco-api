const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const express = require('express');
const { suporteRouter } = require('../suporte');

async function rota(t, options) {
  const app = express();
  app.use('/api/suporte', suporteRouter(options));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return (body, chave = 'teste-de-idempotencia') => fetch(`http://127.0.0.1:${server.address().port}/api/suporte`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': chave },
    body: JSON.stringify(body),
  });
}

const env = {
  SUPORTE_RESEND_API_KEY: 'chave-de-teste',
  SUPORTE_EMAIL_REMETENTE: 'SafraTab <app@example.com>',
};

test('envia apenas ao suporte com o canal e o contato escolhidos', async (t) => {
  const pedidos = [];
  const chamar = await rota(t, {
    env,
    fetchEmail: async (url, options) => {
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(options.headers.Authorization, 'Bearer chave-de-teste');
      assert.equal(options.headers['Idempotency-Key'], 'safratab-suporte/teste-de-idempotencia');
      pedidos.push(JSON.parse(options.body));
      return Response.json({ id: 'aceita' });
    },
  });
  const porEmail = await chamar({
    mensagem: ' Como recuperar os dados? ', canalResposta: 'email',
    email: 'produtor@example.com', whatsapp: '5551999991234', to: ['outro@example.com'],
  });
  const porWhatsApp = await chamar({
    mensagem: 'Sugestão de melhoria', canalResposta: 'whatsapp', whatsapp: '5551999991234',
  });
  assert.equal(porEmail.status, 202);
  assert.equal(porWhatsApp.status, 202);
  assert.deepEqual(pedidos[0].to, ['suporte.safratab@gmail.com']);
  assert.equal(pedidos[0].reply_to, 'produtor@example.com');
  assert.equal(pedidos[0].text, 'Responder por e-mail: produtor@example.com\nWhatsApp informado: +5551999991234\n\nComo recuperar os dados?');
  assert.equal(pedidos[1].reply_to, undefined);
  assert.match(pedidos[1].text, /Responder por WhatsApp: \+5551999991234/);
});

test('valida o contato, limita envios e retorna erro sem expor o provedor', async (t) => {
  let enviados = 0;
  const chamar = await rota(t, {
    env,
    fetchEmail: async () => {
      enviados++;
      return Response.json({ error: 'detalhe privado' }, { status: 403 });
    },
  });
  const mensagem = { mensagem: 'Sugestão', canalResposta: 'email', email: 'teste@example.com' };
  assert.equal((await chamar({ ...mensagem, email: 'teste@example.com\nBcc: x@example.com' })).status, 400);
  assert.equal((await chamar({ ...mensagem, canalResposta: 'whatsapp' })).status, 400);
  assert.equal((await chamar(mensagem, '')).status, 400);
  const erro = await chamar(mensagem);
  assert.equal(erro.status, 502);
  assert.deepEqual(await erro.json(), { error: 'Não foi possível encaminhar a mensagem.' });
  for (let i = 0; i < 4; i++) assert.equal((await chamar(mensagem)).status, 502);
  assert.equal((await chamar(mensagem)).status, 429);
  assert.equal(enviados, 5);
});

test('retorna indisponível sem configuração de e-mail', async (t) => {
  const chamar = await rota(t, { env: {} });
  const resposta = await chamar({
    mensagem: 'Sugestão', canalResposta: 'email', email: 'teste@example.com',
  });
  assert.equal(resposta.status, 503);
});
