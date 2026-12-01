const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const crypto = require('node:crypto');
const { saframorReviewRouter, configuracaoAvaliacaoSaframor } = require('../saframor_review');
const { verifyServiceToken } = require('../service_auth');
async function iniciar(t, options = {}) {
  const app = express(); app.use(express.json());
  app.use('/avaliacao', saframorReviewRouter({ codigo: 'codigo-ficticio-avaliacao', signingKey: 'chave-ficticia-avaliacao-com-32-caracteres', ...options }));
  const server = app.listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r));
  t.after(() => new Promise(r => { server.closeAllConnections(); server.close(r); }));
  return async (rota, dados) => fetch(`http://127.0.0.1:${server.address().port}/avaliacao/${rota}`, {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(dados)});
}
test('configuração ausente e códigos incorretos não liberam acesso', async t => {
  const desabilitado = await iniciar(t, {codigo:''}); assert.equal((await desabilitado('ativar',{codigo:'qualquer'})).status,503);
  const post = await iniciar(t);
  assert.equal((await post('ativar',{codigo:'incorreto'})).status,403);
  assert.equal((await post('ativar',{codigo:{}})).status,403);
});
test('credencial dura 30 dias e autoriza NF apenas do SAFRAMOR', async t => {
  let agora = 1000000;
  const post = await iniciar(t, {now:()=>agora});
  const r = await post('ativar',{codigo:'codigo-ficticio-avaliacao'}); assert.equal(r.headers.get('cache-control'),'no-store');
  const a = await r.json(); assert.equal(Date.parse(a.expiraEm),agora+30*86400000);
  assert.equal(verifyServiceToken(a.serviceToken,{now:agora, aplicativo:'saframor'}),true);
  assert.equal(verifyServiceToken(a.serviceToken,{now:agora}),false);
  assert.equal((await (await post('verificar',{token:a.token})).json()).autorizado,true);
  assert.equal((await (await post('verificar',{token:a.token+'x'})).json()).autorizado,false);
  agora=Date.parse(a.expiraEm);
  assert.equal((await (await post('verificar',{token:a.token})).json()).autorizado,false);
});
test('trocar chave revoga credenciais anteriores e limita tentativas', async t => {
  const post = await iniciar(t); const a=await (await post('ativar',{codigo:'codigo-ficticio-avaliacao'})).json();
  const outro = await iniciar(t,{signingKey:'outra-chave-ficticia-com-32-caracteres'});
  assert.equal((await (await outro('verificar',{token:a.token})).json()).autorizado,false);
  for(let i=0;i<9;i++) await post('ativar',{codigo:'errado'});
  assert.equal((await post('ativar',{codigo:'errado'})).status,429);
});

test('reutiliza configuração existente do SAFRATAB sem exigir novas variáveis', async t => {
  const key = 'chave-ficticia-existente-com-32-caracteres';
  const config = configuracaoAvaliacaoSaframor({SAFRATAB_REVIEW_CODE:'123456', SAFRATAB_REVIEW_SIGNING_KEY:key});
  const post = await iniciar(t, config);
  const r = await post('ativar',{codigo:'123456'}); assert.equal(r.status,200);
  const a = await r.json();
  assert.equal((await (await post('verificar',{token:a.token})).json()).autorizado,true);
  assert.equal(verifyServiceToken(a.serviceToken,{aplicativo:'saframor'}),true);
  assert.equal(verifyServiceToken(a.serviceToken),false);
  // Mesmo segredo de assinatura, mas uma credencial SAFRATAB não abre o SAFRAMOR.
  const tab = Buffer.from(JSON.stringify({type:'review',expiraEm:new Date(Date.now()+3600000).toISOString()})).toString('base64url');
  const assinatura = crypto.createHmac('sha256',key).update(tab).digest('base64url');
  assert.equal((await (await post('verificar',{token:`${tab}.${assinatura}`})).json()).autorizado,false);
  const proprio = configuracaoAvaliacaoSaframor({SAFRATAB_REVIEW_CODE:'123456',SAFRATAB_REVIEW_SIGNING_KEY:key,SAFRAMOR_REVIEW_CODE:'codigo-ficticio-proprio-do-morango',SAFRAMOR_REVIEW_SIGNING_KEY:'outra-chave-ficticia-com-32-caracteres'});
  assert.equal(proprio.codigo,'codigo-ficticio-proprio-do-morango');
  assert.equal(proprio.codigoMinimo,16);
  assert.notEqual(proprio.signingKey,key);
  const ausente = configuracaoAvaliacaoSaframor({});
  assert.equal((await (await iniciar(t,ausente))('ativar',{codigo:'123456'})).status,503);
});
