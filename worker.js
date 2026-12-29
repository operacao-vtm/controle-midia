/* =====================================================================
   CONTROLE DE MÍDIA · VTM — página + Assistente IA da Diretoria
   - Tudo que não é /api/ia é a própria página (index.html, demo, ícones).
   - /api/ia: só para quem entrou com perfil DIRETORIA. Lê as campanhas no
     Supabase com o login da própria pessoa e pede à IA do Cloudflare
     (Workers AI, a mesma do assistente do SGI, sem custo extra) uma resposta
     curta, em português, baseada só nesses dados.
   ===================================================================== */
const SB_URL = 'https://xqeyhsuoinayuwydyesu.supabase.co';
const SB_CHAVE = 'sb_publishable_in2r-6BF7LXXTfByeYP0Ew_Y8D_jCWx';
/* modelos em ordem de preferência: se um for aposentado pelo Cloudflare, usa o próximo */
const MODELOS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/zai-org/glm-4.7-flash', '@cf/qwen/qwen3-30b-a3b-fp8', '@cf/mistralai/mistral-small-3.1-24b-instruct'];

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/ia') return assistente(req, env);
    if (url.pathname === '/api/ia-demo') return assistenteDemo(req, env);
    if (url.pathname === '/api/cnpj') return consultaCnpj(req, url);
    return env.ASSETS.fetch(req);
  }
};

function resp(o, st) {
  return new Response(JSON.stringify(o), { status: st || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
}
async function sbGet(token, caminho) {
  return fetch(SB_URL + caminho, { headers: { apikey: SB_CHAVE, Authorization: 'Bearer ' + token } });
}

async function assistente(req, env) {
  if (req.method !== 'POST') return resp({ erro: 'Use POST.' }, 405);
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return resp({ erro: 'Entre no Controle de Mídia com o seu e-mail e senha.' }, 401);
  try {
    const u = await sbGet(token, '/auth/v1/user');
    if (!u.ok) return resp({ erro: 'O login expirou; entre de novo.' }, 401);
    const user = await u.json();
    const c = await sbGet(token, '/rest/v1/usuarios?select=nome,midia,ativo&id=eq.' + encodeURIComponent(user.id));
    const cad = c.ok ? (await c.json())[0] : null;
    if (!cad || cad.ativo === false || String(cad.midia || '').toLowerCase() !== 'diretoria') {
      return resp({ erro: 'O Assistente IA é só do perfil Diretoria.' }, 403);
    }
    let b = {}; try { b = await req.json(); } catch (e) {}
    const pergunta = String(b.pergunta || '').trim().slice(0, 1500);
    if (!pergunta) return resp({ erro: 'Escreva a pergunta.' }, 400);
    const historico = (Array.isArray(b.historico) ? b.historico : []).slice(-6)
      .map(h => ({ p: String(h.p || '').slice(0, 1500), r: String(h.r || '').slice(0, 3000) }));

    const campanhas = await lerCampanhas(token);
    return await responder(env, campanhas, pergunta, historico, '');
  } catch (e) {
    return resp({ erro: 'Não foi possível responder: ' + String(e.message || e).slice(0, 200) }, 500);
  }
}

function montarMsgs(campanhas, pergunta, historico, aviso) {
  const hoje = hojeManaus();
  return [
    { role: 'system', content:
      'Você é o Assistente do Controle de Mídia da VTM Mídia (Manaus) e responde à Diretoria. ' + (aviso || '') +
      'Responda em português do Brasil, de forma direta e curta, usando SOMENTE os dados abaixo. ' +
      'Se a resposta não estiver nos dados, diga que não encontrou essa informação no sistema; nunca invente números. ' +
      'Não responda assuntos que não sejam as campanhas deste sistema. ' +
      'Hoje é ' + dt(hoje) + '. Valores em reais no formato R$ 1.234,56; datas em dd/mm/aaaa. ' +
      'Some e conte com cuidado: quando der um total, diga quantas campanhas entraram na conta. ' +
      'Quando listar campanhas, use uma linha por campanha. Se pedirem tabela, responda com uma tabela Markdown. ' +
      'Situação: EM VEICULAÇÃO (entre início e fim), PROGRAMADA (começa depois de hoje), ENCERRADA (fim antes de hoje). ' +
      'Recebimento ATRASADO = faturado, vencimento já passou e não recebido. ' +
      '\n\nCAMPANHAS (' + campanhas.length + ', uma por linha):\n' + (campanhas.map(linha(hoje)).join('\n') || '(nenhuma campanha cadastrada)') },
    ...historico.flatMap(h => [{ role: 'user', content: h.p }, { role: 'assistant', content: h.r }]),
    { role: 'user', content: pergunta }
  ];
}
async function responder(env, campanhas, pergunta, historico, aviso) {
  const msgs = montarMsgs(campanhas, pergunta, historico, aviso);
  let ultimoErro = '';
  for (const modelo of MODELOS) {
    try {
      const r = await env.AI.run(modelo, { max_tokens: 1400, temperature: 0.1, messages: msgs });
      let t = (r && (r.response || (r.choices && r.choices[0] && r.choices[0].message && r.choices[0].message.content) || r.result || '')) || '';
      if (typeof t !== 'string') t = JSON.stringify(t);
      t = t.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (t) return resp({ resposta: t });
    } catch (e) { ultimoErro = String(e.message || e); }
  }
  return resp({ erro: 'Nenhum modelo de IA respondeu agora. ' + ultimoErro.slice(0, 160) }, 503);
}

/* DEMO: sem login; as campanhas fictícias vêm da própria página da demonstração.
   Só aceita pedido feito pela página da demo e com tamanho limitado. */
async function assistenteDemo(req, env) {
  if (req.method !== 'POST') return resp({ erro: 'Use POST.' }, 405);
  const origem = req.headers.get('Origin') || req.headers.get('Referer') || '';
  if (!/^https:\/\/(midia\.gestaovtm\.com\.br|controle-midia\.[a-z0-9-]+\.workers\.dev)(\/|$)/.test(origem)) {
    return resp({ erro: 'Este endereço só atende a página de demonstração.' }, 403);
  }
  const texto = await req.text();
  if (texto.length > 300000) return resp({ erro: 'Dados grandes demais para a demonstração.' }, 413);
  let b = {}; try { b = JSON.parse(texto); } catch (e) {}
  const pergunta = String(b.pergunta || '').trim().slice(0, 1000);
  if (!pergunta) return resp({ erro: 'Escreva a pergunta.' }, 400);
  const historico = (Array.isArray(b.historico) ? b.historico : []).slice(-4)
    .map(h => ({ p: String(h.p || '').slice(0, 1000), r: String(h.r || '').slice(0, 2500) }));
  const campanhas = (Array.isArray(b.campanhas) ? b.campanhas : []).slice(0, 150)
    .map(c => { const x = Object.assign({}, c); delete x.piArq; return x; });
  try {
    return await responder(env, campanhas, pergunta, historico, 'Esta é a DEMONSTRAÇÃO, com dados fictícios. ');
  } catch (e) {
    return resp({ erro: 'Não foi possível responder: ' + String(e.message || e).slice(0, 200) }, 500);
  }
}

/* CNPJ: consulta pública da Receita (BrasilAPI; se falhar, publica.cnpj.ws). Só atende a própria página. */
async function consultaCnpj(req, url) {
  const site = req.headers.get('Sec-Fetch-Site'), ref = req.headers.get('Referer') || '';
  if (site !== 'same-origin' && !/^https:\/\/(midia\.gestaovtm\.com\.br|controle-midia\.[a-z0-9-]+\.workers\.dev)\//.test(ref)) {
    return resp({ erro: 'Consulta só pela página do Controle de Mídia.' }, 403);
  }
  const n = String(url.searchParams.get('n') || '').replace(/\D/g, '');
  if (n.length !== 14) return resp({ erro: 'CNPJ precisa ter 14 números.' }, 400);
  const cache = caches.default, chave = new Request('https://cache.local/cnpj/' + n);
  const guardado = await cache.match(chave);
  if (guardado) return guardado;
  let dados = null;
  try {
    const r = await fetch('https://brasilapi.com.br/api/cnpj/v1/' + n, { headers: { 'User-Agent': 'ControleMidiaVTM/1.0' } });
    if (r.status === 404 || r.status === 400) return resp({ erro: 'CNPJ não encontrado na Receita.' }, 404);
    if (r.ok) { const j = await r.json(); dados = { cnpj: n, razao: j.razao_social || '', fantasia: j.nome_fantasia || '', situacao: j.descricao_situacao_cadastral || '', uf: j.uf || '', municipio: j.municipio || '' }; }
  } catch (e) {}
  if (!dados) {
    try {
      const r = await fetch('https://publica.cnpj.ws/cnpj/' + n, { headers: { 'User-Agent': 'ControleMidiaVTM/1.0' } });
      if (r.status === 404) return resp({ erro: 'CNPJ não encontrado na Receita.' }, 404);
      if (r.ok) { const j = await r.json(), e = j.estabelecimento || {};
        dados = { cnpj: n, razao: j.razao_social || '', fantasia: e.nome_fantasia || '', situacao: (e.situacao_cadastral || '').toUpperCase(), uf: (e.estado && e.estado.sigla) || '', municipio: (e.cidade && e.cidade.nome) || '' }; }
    } catch (e) {}
  }
  if (!dados) return resp({ erro: 'A consulta da Receita não respondeu agora; tente de novo em instantes.' }, 503);
  const saida = new Response(JSON.stringify(dados), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=86400' } });
  try { await cache.put(chave, saida.clone()); } catch (e) {}
  return saida;
}

async function lerCampanhas(token) {
  const L = [];
  for (let de = 0; de < 10000; de += 1000) {
    const r = await fetch(SB_URL + '/rest/v1/midia_campanhas?select=id,dados&excluida=eq.false&order=id', {
      headers: { apikey: SB_CHAVE, Authorization: 'Bearer ' + token, Range: de + '-' + (de + 999) } });
    if (!r.ok) break;
    const lote = await r.json();
    lote.forEach(x => L.push(x.dados || {}));
    if (lote.length < 1000) break;
  }
  return L;
}

function hojeManaus() {
  return new Date(Date.now() - 4 * 3600e3).toISOString().slice(0, 10);   // Manaus = UTC-4, sem horário de verão
}
const dt = s => s ? String(s).slice(0, 10).split('-').reverse().join('/') : '—';
const brl = v => (v === '' || v == null) ? '—' : 'R$ ' + (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function situacao(c, hoje) {
  if (!c.ini || !c.fim) return 'SEM PERÍODO';
  if (c.fim < hoje) return 'ENCERRADA';
  if (c.ini > hoje) return 'PROGRAMADA';
  return 'EM VEICULAÇÃO';
}
function recebimento(c, hoje) {
  const f = c.fat || {};
  if (f.rec === 'RECEBIDO') return 'RECEBIDO' + (f.recData ? ' em ' + dt(f.recData) : '');
  if (f.status !== 'REALIZADO') return 'NÃO FATURADO';
  if (f.venc && f.venc < hoje) return 'ATRASADO (venceu ' + dt(f.venc) + ')';
  return 'A RECEBER' + (f.venc ? ' (vence ' + dt(f.venc) + ')' : '');
}
const linha = hoje => c => {
  const veic = Object.keys(c.veic || {}).map(k => k + (c.veic[k] ? ' [' + c.veic[k] + ']' : '')).join(', ') || '—';
  const ci = c.ci || {}, cf = c.cf || {}, val = c.val || {}, f = c.fat || {};
  return [
    'Cliente: ' + (c.cliente || '—') + (c.clienteCnpj ? ' (CNPJ ' + c.clienteCnpj + ')' : ''),
    'Tipo de cliente: ' + (c.tipoCliente || 'PRIVADO'),
    'Empresa: ' + (c.empresa || '—'),
    'Vendedor: ' + (c.vendedor || '—'),
    'Agência: ' + (c.agencia || '—') + (c.agenciaCnpj ? ' (CNPJ ' + c.agenciaCnpj + ')' : ''),
    'PI: ' + (c.pi || '—'),
    'Frequência: ' + (c.frequencia || '—'),
    'Veiculação: ' + dt(c.ini) + ' a ' + dt(c.fim),
    'Situação: ' + situacao(c, hoje),
    'Veículos: ' + veic,
    'Vídeo: ' + ((c.tempos || []).join(', ') || '—'),
    'Check-in: ' + (ci.feito ? 'feito' : 'pendente') + (ci.resp ? ' (' + ci.resp + ')' : ''),
    'Comprovação final: ' + (cf.feito ? 'feita' : 'pendente') + (cf.resp ? ' (' + cf.resp + ')' : ''),
    'Arte: ' + ((c.arte && c.arte.st) || '—'),
    'Faturamento: ' + (f.status || '—') + (f.data ? ' em ' + dt(f.data) : ''),
    'Recebimento: ' + recebimento(c, hoje),
    'Tipo de valor: ' + (val.tipo || '—'),
    'Valor: ' + brl(val.valor),
    'BV da agência: ' + (Number(val.bv) > 0 ? brl(val.bv) + ' (' + (val.bvPct || 20) + '%)' : 'não tem')
  ].join(' | ');
};
