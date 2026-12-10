const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { test } = require('node:test');
const express = require('express');
const { ManagementStore, managementRouter } = require('../management_access');
const { propertyRegistrationRouter } = require('../property_registration');

const property = {
  nome: 'Sítio Boa Vista',
  produtor: 'Maria',
  email: null,
  whatsapp: '5553999999999',
  municipio: 'Canguçu, RS',
  areaTotal: 25.5,
  latitudeTempo: -31.4,
  longitudeTempo: -52.7,
  observacao: 'Cadastro para teste',
};

async function serve(t, router) {
  const app = express();
  app.use(router);
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('cadastro aceita WhatsApp sem e-mail, usa o hash da credencial e envia a revisão', async t => {
  const writes = [];
  const url = await serve(t, propertyRegistrationRouter(() => ({
    saveProperty: async (...args) => writes.push(args),
  })));
  const secret = 'ab'.repeat(32);
  const send = (body, token = secret) => fetch(`${url}/propriedade`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  assert.equal((await send({ ...property, revisao: 11 }, 'inválido')).status, 401);
  assert.equal((await send({ ...property, revisao: 11, whatsapp: null })).status, 400);
  assert.equal((await send({ ...property, revisao: 11, latitudeTempo: null })).status, 400);
  assert.equal((await send(property)).status, 400);
  assert.equal((await send({ ...property, revisao: 11 })).status, 204);
  assert.equal((await send({ ...property, revisao: 12, nome: 'Sítio atualizado' })).status, 204);
  const hash = createHash('sha256').update(secret).digest('hex');
  assert.deepEqual(writes, [
    [hash, 11, property],
    [hash, 12, { ...property, nome: 'Sítio atualizado' }],
  ]);
});

test('lista exige sessão e papel de administrador e audita a consulta paginada', async t => {
  const admin = '11111111-1111-4111-8111-111111111111';
  const calls = [];
  const store = new ManagementStore({
    url: 'https://example.supabase.co',
    key: 'server-only',
    request: async (address, options) => {
      const { pathname, searchParams } = new URL(address);
      calls.push(pathname);
      if (pathname.endsWith('/safratab_admin_roles')) {
        assert.equal(searchParams.get('user_id'), `eq.${admin}`);
        return Response.json(authorized ? [{ user_id: admin }] : []);
      }
      if (pathname.endsWith('/safratab_property_registrations')) {
        assert.equal(searchParams.get('select'), 'id,property,created_at,updated_at');
        assert.equal(searchParams.get('property->>removido'), 'is.null');
        assert.equal(searchParams.get('offset'), '50');
        return Response.json(Array.from({ length: 51 }, (_, id) => ({ id, property })));
      }
      assert.ok(pathname.endsWith('/safratab_management_audit'));
      assert.deepEqual(JSON.parse(options.body), {
        admin_user_id: admin, producer_user_id: null, action: 'list_properties',
      });
      return Response.json({});
    },
  });
  let authorized = false;
  store.identify = async () => admin;
  const url = `${await serve(t, managementRouter(() => store))}/propriedades`;
  assert.equal((await fetch(url)).status, 401);
  const headers = { Authorization: 'Bearer token-administrativo-de-teste' };
  assert.equal((await fetch(url, { headers })).status, 403);
  assert.equal(calls.length, 1);
  authorized = true;
  const response = await fetch(`${url}?offset=50`, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.equal(body.proximo, 100);
  assert.equal(body.propriedades.length, 50);
  assert.equal(body.propriedades[0].property.whatsapp, property.whatsapp);
  assert.ok(calls.at(-1).endsWith('/safratab_management_audit'));
});

test('SAFRAMOR mantém cadastro separado e retira dados do painel por revisão', async t => {
  const writes = [];
  const url = await serve(t, propertyRegistrationRouter(() => ({
    saveProperty: async (...args) => writes.push(args),
  }), { aplicativo: 'saframor' }));
  const secret = 'ab'.repeat(32);
  async function send(body) {
    return fetch(`${url}/propriedade`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  assert.equal((await send({ ...property, aplicativo: 'safratab', revisao: 11 })).status, 204);
  assert.equal((await send({ ...property, whatsapp: null, revisao: 12 })).status, 204);
  assert.equal((await send({ remover: true, revisao: 13 })).status, 204);
  const hash = createHash('sha256').update(`saframor:${secret}`).digest('hex');
  assert.deepEqual(writes, [
    [hash, 11, { ...property, aplicativo: 'saframor' }],
    [hash, 12, { ...property, whatsapp: null, aplicativo: 'saframor' }],
    [hash, 13, { aplicativo: 'saframor', removido: true }],
  ]);
});
