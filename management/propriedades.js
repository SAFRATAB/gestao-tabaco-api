const campo = id => document.getElementById(id);
const solicitar = campo('solicitar');
const entrar = campo('entrar');
const resultados = campo('resultados');
const lista = campo('propriedades');
const anterior = campo('anterior');
const proximo = campo('proximo');
const aplicativo = campo('aplicativo');
let token;
let offset = 0;
let proximoOffset;
let ocupado = false;

function status(texto, erro = false) {
  const aviso = campo('status');
  aviso.textContent = texto;
  aviso.toggleAttribute('data-error', erro);
}

async function api(caminho, dados) {
  const response = await fetch(caminho, {
    cache: 'no-store',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(dados ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(dados ? { method: 'POST', body: JSON.stringify(dados) } : {}),
  });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 401 && token) sair();
    throw new Error(body.error || 'Não foi possível concluir a solicitação.');
  }
  return body;
}

async function executar(acao) {
  if (ocupado) return;
  ocupado = true;
  const botoes = document.querySelectorAll('button, select');
  botoes.forEach(botao => botao.disabled = true);
  status('Aguarde…');
  try {
    await acao();
  } catch (erro) {
    status(erro.message, true);
  } finally {
    botoes.forEach(botao => botao.disabled = false);
    ocupado = false;
  }
}

function sair() {
  token = undefined;
  lista.replaceChildren();
  resultados.hidden = entrar.hidden = true;
  solicitar.hidden = false;
  campo('codigo').value = '';
  status('');
}

const numeros = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 });
const datas = new Intl.DateTimeFormat('pt-BR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
});

function cartao({ property, created_at, updated_at }) {
  const item = document.createElement('article');
  const titulo = document.createElement('h2');
  titulo.textContent = property.nome;
  const detalhes = document.createElement('dl');
  const linhas = [
    ['Aplicativo', property.aplicativo === 'saframor' ? 'SAFRAMOR' : 'SAFRATAB'],
    ['Produtor', property.produtor],
    ['E-mail', property.email],
    ['WhatsApp', property.whatsapp && `+${property.whatsapp}`],
    ['Município', property.municipio],
    ['Área', `${numeros.format(property.areaTotal)} ha`],
    ['Latitude', property.latitudeTempo == null ? null : numeros.format(property.latitudeTempo)],
    ['Longitude', property.longitudeTempo == null ? null : numeros.format(property.longitudeTempo)],
    ['Observações', property.observacao],
    ['Cadastro', datas.format(new Date(created_at))],
    ['Atualização', datas.format(new Date(updated_at))],
  ];
  for (const [rotulo, valor] of linhas) {
    if (!valor) continue;
    const termo = document.createElement('dt');
    termo.textContent = rotulo;
    const descricao = document.createElement('dd');
    descricao.textContent = valor;
    detalhes.append(termo, descricao);
  }
  item.append(titulo, detalhes);
  return item;
}

async function carregar(pagina) {
  const parametros = new URLSearchParams({ offset: pagina });
  if (aplicativo.value) parametros.set('aplicativo', aplicativo.value);
  const resposta = await api(`/api/gestao/propriedades?${parametros}`);
  offset = pagina;
  proximoOffset = resposta.proximo;
  lista.replaceChildren(...resposta.propriedades.map(cartao));
  resultados.hidden = false;
  anterior.hidden = offset === 0;
  proximo.hidden = proximoOffset == null;
  status(resposta.propriedades.length ? '' : 'Nenhuma propriedade nesta página.');
}

solicitar.addEventListener('submit', event => {
  event.preventDefault();
  executar(async () => {
    await api('/api/backups/codigo', { email: campo('email').value.trim() });
    solicitar.hidden = true;
    entrar.hidden = false;
    status('Confira o código no seu e-mail.');
    campo('codigo').focus();
  });
});

entrar.addEventListener('submit', event => {
  event.preventDefault();
  executar(async () => {
    const sessao = await api('/api/backups/entrar', {
      email: campo('email').value.trim(), code: campo('codigo').value.trim(),
    });
    token = sessao.accessToken;
    try {
      await carregar(0);
      entrar.hidden = true;
      campo('codigo').value = '';
    } catch (erro) {
      sair();
      throw erro;
    }
  });
});

campo('outro-email').addEventListener('click', sair);
campo('sair').addEventListener('click', sair);
campo('atualizar').addEventListener('click', () => executar(() => carregar(0)));
anterior.addEventListener('click', () => executar(() => carregar(Math.max(0, offset - 50))));
proximo.addEventListener('click', () => executar(() => carregar(proximoOffset)));

aplicativo.addEventListener('change', () => executar(() => carregar(0)));
