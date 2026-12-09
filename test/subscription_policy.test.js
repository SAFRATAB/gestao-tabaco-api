const test = require('node:test');
const assert = require('node:assert/strict');
const { subscriptionStatus } = require('../subscription_policy');
const now = Date.parse('2026-01-01');
const product = 'gestao_tabaco_premium';
function purchase(state, expiry = '2026-02-01', productId = product) {
  return { subscriptionState: state, lineItems: [{ productId, expiryTime: expiry }] };
}
test('aceita assinatura ativa, carência e cancelada ainda vigente', () => {
  for (const state of ['ACTIVE', 'IN_GRACE_PERIOD', 'CANCELED']) {
    assert.equal(subscriptionStatus(purchase(`SUBSCRIPTION_STATE_${state}`), product, now).ativa, true);
  }
});
test('rejeita expirada, suspensa, produto incorreto e resposta incompleta', () => {
  for (const value of [purchase('SUBSCRIPTION_STATE_ACTIVE','2025-12-31'),
    purchase('SUBSCRIPTION_STATE_ON_HOLD'), purchase('SUBSCRIPTION_STATE_EXPIRED'),
    purchase('SUBSCRIPTION_STATE_ACTIVE','2026-02-01','outro-produto'), {},
    purchase('SUBSCRIPTION_STATE_ACTIVE','data-invalida')]) {
    assert.equal(subscriptionStatus(value,product,now).ativa,false);
  }
});

test('rota SAFRAMOR valida o pacote e o produto próprios e emite sessão de NF do SAFRAMOR', async (t) => {
  const { generateKeyPairSync } = require('node:crypto');
  const { verifyServiceToken } = require('../service_auth');
  const app = require('../server');
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const anterior = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({
    type: 'service_account',
    client_email: 'conta-de-teste@example.invalid',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  });
  t.after(() => {
    if (anterior === undefined) delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    else process.env.GOOGLE_SERVICE_ACCOUNT_JSON = anterior;
  });

  const fetchLocal = global.fetch;
  let produto = 'gestao_tabaco_premium';
  const expiraEm = new Date(Date.now() + 600_000).toISOString();
  t.mock.method(global, 'fetch', async (url) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      return Response.json({ access_token: 'token-de-teste' });
    }
    assert.equal(url, 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/br.com.saframor.app/purchases/subscriptionsv2/tokens/compra-de-teste');
    return Response.json(purchase('SUBSCRIPTION_STATE_ACTIVE', expiraEm, produto));
  });
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise(resolve => server.once('listening', resolve));
  const validar = () => fetchLocal(
    `http://127.0.0.1:${server.address().port}/api/saframor/assinatura/verificar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ purchaseToken: 'compra-de-teste' }),
    },
  ).then(response => response.json());

  assert.equal((await validar()).ativa, false);
  produto = 'saframor_premium';
  const resultado = await validar();
  assert.equal(resultado.ativa, true);
  assert.equal(verifyServiceToken(resultado.serviceToken, { aplicativo: 'saframor' }), true);
  assert.equal(verifyServiceToken(resultado.serviceToken), false);
  assert.equal(verifyServiceToken(resultado.serviceToken, {
    aplicativo: 'saframor',
    now: Date.parse(expiraEm),
  }), false);
});
