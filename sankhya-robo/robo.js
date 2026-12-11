// Robô Sankhya: entra no Sankhya Om pelo navegador (identificado como Microsoft Edge),
// tira um print de cada etapa e baixa relatórios.
// Credenciais: variáveis de ambiente SANKHYA_USUARIO e SANKHYA_SENHA (nunca no código).
//
// Uso:
//   node robo.js login        -> faz login e tira prints (passo a passo)
//   node robo.js abrir "<nome>" -> login + abre a tela pelo Pesquisar e lista os filtros
//   node robo.js mes 01/11/2026 30/11/2026 -> aplica filtros (empresas, CRs) e gera o relatório do período
//   node robo.js historico [MM/AAAA] -> baixa mês a mês desde MM/AAAA (padrão 01/2024) até o mês atual
//   node robo.js estoque [ini] [fim] -> Posição de Estoque (padrão 01/01/2018 até hoje), mesmas empresas
//   node robo.js explorar [termo] -> login + pesquisa o termo e abre o Menu do Sistema (prints e vídeo)
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const URL_SANKHYA = process.env.SANKHYA_URL || 'https://sankhya.dcco.net.br/mge/system.jsp';
const PASTA_PRINTS = process.env.PASTA_PRINTS || path.join(__dirname, 'saida', 'prints');
const PASTA_VIDEOS = process.env.PASTA_VIDEOS || path.join(__dirname, 'saida', 'videos');
const PASTA_DOWNLOADS = process.env.PASTA_DOWNLOADS || path.join(__dirname, 'saida', 'downloads');

let etapa = 0;
async function print(page, nome) {
  etapa += 1;
  const arq = path.join(PASTA_PRINTS, `${String(etapa).padStart(2, '0')}-${nome}.png`);
  await page.screenshot({ path: arq });
  console.log(`[print] ${arq}`);
  return arq;
}

async function abrirNavegador() {
  fs.mkdirSync(PASTA_PRINTS, { recursive: true });
  fs.mkdirSync(PASTA_DOWNLOADS, { recursive: true });
  fs.mkdirSync(PASTA_VIDEOS, { recursive: true });
  const browser = await chromium.launch();
  const v = browser.version(); // mesma base Chromium do Edge
  const userAgent =
    `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ` +
    `Chrome/${v} Safari/537.36 Edg/${v}`;
  const context = await browser.newContext({
    userAgent,
    viewport: { width: 1366, height: 800 },
    deviceScaleFactor: 2,
    locale: 'pt-BR',
    timezoneId: 'America/Sao_Paulo',
    acceptDownloads: true,
    ...(process.env.SEM_VIDEO ? {} : { recordVideo: { dir: PASTA_VIDEOS, size: { width: 1366, height: 800 } } }),
  });
  const page = await context.newPage();
  if (process.env.DEBUG) {
    page.on('console', m => { if (/error|warn/i.test(m.type())) console.log('[console]', m.type(), m.text().slice(0, 200)); });
    page.on('pageerror', e => console.log('[pageerror]', e.message.slice(0, 200)));
    page.on('requestfailed', r => console.log('[reqfail]', r.url().slice(0, 150), r.failure() && r.failure().errorText));
    context.on('page', p => console.log('[nova janela]', p.url()));
  }
  return { browser, context, page };
}

async function passarAvisoWebConnection(page) {
  for (let i = 0; i < 3; i++) {
    let clicou = false;
    for (const f of page.frames()) {
      const btn = f.getByRole('button', { name: /continuar mesmo assim/i });
      if (await btn.count().catch(() => 0)) {
        if (!clicou) await print(page, 'aviso-webconnection');
        await btn.first().click().catch(() => {});
        clicou = true;
      }
    }
    if (!clicou) return;
    await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(8000);
  }
}

async function login(page) {
  const usuario = process.env.SANKHYA_USUARIO;
  const senha = process.env.SANKHYA_SENHA;
  if (!usuario || !senha) {
    throw new Error('Faltam as variáveis SANKHYA_USUARIO e/ou SANKHYA_SENHA no ambiente.');
  }

  await page.goto(URL_SANKHYA, { waitUntil: 'networkidle', timeout: 60000 });
  await print(page, 'tela-login');

  // Etapa 1: usuário
  await page.locator('#user').fill(usuario);
  await page.getByRole('button', { name: /prosseguir/i }).click();

  // Etapa 2: senha
  const campoSenha = page.locator('input[type="password"]:visible').first();
  await campoSenha.waitFor({ timeout: 30000 });
  await print(page, 'tela-senha');
  await campoSenha.fill(senha);
  await campoSenha.press('Enter');

  // Aguarda sair da tela de login
  await page.waitForURL(u => !/login/i.test(u.toString()), { timeout: 60000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(4000);

  // Aviso "Web Connection não encontrado" (componente desktop, não existe no robô): segue mesmo assim
  await passarAvisoWebConnection(page);

  if (/login/i.test(page.url())) {
    await print(page, 'login-falhou');
    throw new Error('Login não concluído — veja o print "login-falhou".');
  }
  await print(page, 'tela-inicial');
  await fecharAvisos(page);
  console.log('[ok] Login feito:', page.url());
}

// Fecha avisos que aparecem por cima da tela inicial (ex.: "Problemas na licença de uso do sistema")
async function fecharAvisos(page) {
  for (let i = 0; i < 3; i++) {
    let fechou = false;
    for (const f of page.frames()) {
      const aviso = f.getByText(/Problemas na licença|Atenção|Aviso/i).first();
      if (!await aviso.isVisible().catch(() => false)) continue;
      const txt = (await aviso.textContent().catch(() => '') || '').trim();
      const ok = f.getByRole('button', { name: /^\s*(ok|fechar)\s*$/i }).first();
      if (await ok.isVisible().catch(() => false)) {
        await ok.click().catch(() => {});
        console.log('[aviso fechado]', txt.slice(0, 80));
        fechou = true;
      }
    }
    if (!fechou) break;
    await page.waitForTimeout(1500);
  }
}

// Explora o Sankhya: pesquisa um termo no campo "Pesquisar" e abre o Menu do Sistema,
// tirando prints e listando no console o que aparece (para descobrir o caminho do relatório).
async function textoVisivel(page, filtro) {
  const linhas = new Set();
  for (const f of page.frames()) {
    const t = await f.evaluate(() => document.body ? document.body.innerText : '').catch(() => '');
    for (const l of t.split('\n')) {
      const x = l.trim();
      if (x && (!filtro || filtro.test(x))) linhas.add(x);
    }
  }
  return [...linhas];
}

// clica no primeiro elemento visível (em qualquer frame) cujo texto bate com a regex; devolve true/false
async function clicarTexto(page, re, opts = {}) {
  for (const f of page.frames()) {
    const loc = f.getByText(re, { exact: false });
    const n = await loc.count().catch(() => 0);
    for (let i = 0; i < n; i++) {
      const el = loc.nth(i);
      if (await el.isVisible().catch(() => false)) {
        await el.click({ timeout: 10000, ...opts }).catch(e => { throw new Error(`clique em ${re}: ${e.message}`); });
        return true;
      }
    }
  }
  return false;
}

// espera um texto aparecer em qualquer frame da página
async function esperarTexto(page, re, segundos = 120) {
  for (let i = 0; i < segundos; i++) {
    if ((await textoVisivel(page, re)).length) return true;
    await page.waitForTimeout(1000);
  }
  return false;
}

async function despejar(page, nome, max = 80) {
  await print(page, nome);
  for (const f of page.frames()) console.log('[frame]', f.name(), f.url().slice(0, 140));
  for (const l of (await textoVisivel(page)).slice(0, max)) console.log('   -', l);
}

async function explorar(page, termo) {
  await login(page);

  // 1) Campo Pesquisar do topo
  const busca = page.getByPlaceholder(/pesquisar/i).first();
  await busca.click();
  await page.waitForTimeout(1500);
  await busca.pressSequentially(termo, { delay: 120 });
  await page.waitForTimeout(5000);
  await print(page, `pesquisa-${termo}`);
  console.log(`[pesquisa "${termo}"]`);
  for (const l of await textoVisivel(page, new RegExp(termo, 'i'))) console.log('   -', l);
  await page.keyboard.press('Escape').catch(() => {});
  await page.waitForTimeout(1500);

  // 2) Menu do Sistema (ícone ☰ no canto superior esquerdo)
  await page.mouse.move(20, 20);
  await page.mouse.click(20, 20);
  await page.waitForTimeout(6000);
  await print(page, 'menu-do-sistema');
  for (const grupo of (process.env.GRUPOS || 'Relatórios Personalizados,Comercial').split(',')) {
    const antes = new Set(await textoVisivel(page));
    let alvo = null;
    for (const f of page.frames()) {
      const l = f.getByText(grupo.trim(), { exact: true }).first();
      if (await l.count().catch(() => 0)) { alvo = l; break; }
    }
    if (!alvo) { console.log(`[menu] grupo não encontrado: ${grupo}`); continue; }
    await alvo.click().catch(() => {});
    await page.waitForTimeout(3000);
    await print(page, 'menu-' + grupo.trim().toLowerCase().replace(/[^a-z0-9]+/gi, '-'));
    console.log(`[menu > ${grupo.trim()}]`);
    for (const l of await textoVisivel(page)) if (!antes.has(l)) console.log('   -', l);
  }
  if (process.env.DEBUG) for (const f of page.frames()) console.log('[frame]', f.name(), f.url().slice(0, 150));
  console.log('[menu do sistema]');
  for (const l of (await textoVisivel(page)).slice(0, 120)) console.log('   -', l);
}

// Abre uma tela/relatório pelo campo Pesquisar do topo e mostra o que aparece (filtros etc.)
async function abrirPelaPesquisa(page, nome) {
  const busca = page.getByPlaceholder(/pesquisar/i).first();
  await busca.click();
  await page.waitForTimeout(1500);
  await busca.pressSequentially(nome, { delay: 80 });
  await page.waitForTimeout(5000);
  await print(page, 'pesquisa-relatorio');
  let item = null;
  for (const f of page.frames()) {
    const l = f.getByText(nome, { exact: true }).first();
    if (await l.count().catch(() => 0)) { item = l; break; }
  }
  if (!item) throw new Error(`Não achei "${nome}" na pesquisa.`);
  // O Sankhya abre o relatório numa janela nova (tabContent.jsp)
  const novaJanela = page.context().waitForEvent('page', { timeout: 30000 }).catch(() => null);
  await item.click();
  const rel = (await novaJanela) || page;
  if (process.env.DEBUG) {
    rel.on('requestfailed', r => console.log('[rel reqfail]', r.url().slice(0, 140), r.failure() && r.failure().errorText));
    rel.on('pageerror', e => console.log('[rel pageerror]', e.message.slice(0, 200)));
    rel.on('console', m => { if (m.type() === 'error') console.log('[rel console]', m.text().slice(0, 200)); });
    rel.on('response', r => { if (r.status() >= 400) console.log('[rel http]', r.status(), r.url().slice(0, 140)); });
  }
  rel.on('crash', () => console.log('[relatório] a janela do relatório travou (crash)'));
  rel.on('close', () => console.log('[relatório] a janela do relatório foi fechada', new Date().toISOString()));
  rel.context().on('page', pg => console.log('[relatório] nova janela', new Date().toISOString(), pg.url().slice(0, 150)));
  await rel.waitForLoadState('networkidle', { timeout: 90000 }).catch(() => {});
  await rel.waitForTimeout(15000);
  await print(rel, 'relatorio-aberto');
  // Fecha mensagens de erro iniciais (o painel tenta rodar antes dos filtros)
  for (const f of rel.frames()) {
    const ok = f.getByRole('button', { name: /^ok$/i });
    if (await ok.count().catch(() => 0)) await ok.first().click().catch(() => {});
  }
  await rel.waitForTimeout(3000);
  // Abre o painel lateral esquerdo de filtros (setinha ▸)
  await rel.mouse.click(10, 400);
  await rel.waitForTimeout(5000);
  await print(rel, 'filtros-lateral');
  return rel;
}

async function listarCampos(page) {
  for (const f of page.frames()) {
    const campos = await f.evaluate(() => {
      const vis = e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
      return [...document.querySelectorAll('input, select, textarea, button, [role=button], [role=checkbox], label')]
        .filter(vis)
        .map(e => `${e.tagName.toLowerCase()}${e.type ? '[' + e.type + ']' : ''} ${(e.getAttribute('aria-label') || e.placeholder || e.innerText || e.value || e.name || e.id || '').toString().trim().slice(0, 80)}`)
        .filter(x => x.trim().length > 6);
    }).catch(() => []);
    if (campos.length) {
      console.log(`[campos] frame ${f.name() || '-'} ${f.url().slice(0, 90)}`);
      for (const c of campos.slice(0, 80)) console.log('   ·', c);
    }
  }
}

async function abrir(page, nome) {
  await login(page);
  const rel = await abrirPelaPesquisa(page, nome);
  page = rel;
  if (process.env.DEBUG) {
    console.log('[pages]', page.context().pages().map(p => p.url()).join(' | '));
    for (const f of page.frames()) console.log('[frame]', f.name(), f.url().slice(0, 200));
    const html = await page.evaluate(() => {
      const out = [];
      document.querySelectorAll('*').forEach(e => {
        const t = (e.childElementCount === 0 ? e.textContent : '').trim();
        if (/carregando|por onde come|evolu/i.test(t)) {
          const r = e.getBoundingClientRect();
          out.push(`${e.tagName}.${e.className} vis=${r.width}x${r.height} txt=${t.slice(0, 40)} parent=${e.parentElement && e.parentElement.className}`);
        }
      });
      return out;
    });
    html.forEach(h => console.log('[dom]', h));
  }
  console.log('[texto da tela]');
  for (const l of (await textoVisivel(page)).slice(0, Number(process.env.MAXLINHAS || 150))) console.log('   -', l);
  await listarCampos(page);
}

// ---------- Filtros do painel "Evolução Maiores Clientes por Período" ----------
const EMPRESAS = (process.env.EMPRESAS || '1,2,3,4,5,6,7,8,9,11,16,17,18,19,50,51,52,53,54,55,56').split(',').map(x => x.trim());
const RELATORIOS = {
  clientes: {
    nome: 'Maiores Clientes por Período', prefixo: 'maiores-clientes',
    secoes: () => [[/Empresa/, EMPRESAS], [/Grupo de Produto/, null], [/Centro de Resultado/, CRS]],
  },
  estoque: {
    nome: 'Posição de Estoque', prefixo: 'posicao-estoque',
    secoes: () => [[/Empresa/, EMPRESAS_ATUAIS || EMPRESAS]],
  },
};
let CFG = RELATORIOS.clientes;
let EMPRESAS_ATUAIS = null;
const RELATORIO = process.env.RELATORIO || CFG.nome;
const CRS = (process.env.CRS || '11100,11200,11600,11800,11900,12000,12100,12200,12300,12500').split(',').map(x => x.trim());

function frameFiltros(rel) {
  return rel.frames().find(f => /Dashboard\.html5/.test(f.url())) || rel.mainFrame();
}

// Marca exatamente os códigos pedidos numa seção (desmarca os demais). codigos = null -> marca tudo
async function marcarSecao(f, secaoRe, codigos) {
  const alvos = await f.evaluate(({ secaoSrc, codigos }) => {
    const secaoRe = new RegExp(secaoSrc, 'i');
    const headerRe = /^([A-Z] - .+|Grupo de Produto)$/;
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    const caixas = [...document.querySelectorAll('input[type=checkbox]')];
    let secao = '', n;
    const res = [];
    while ((n = walker.nextNode())) {
      if (n.childElementCount === 0) {
        const t = (n.textContent || '').replace(/\*/g, '').trim();
        if (headerRe.test(t)) secao = t;
      }
      if (n.tagName === 'INPUT' && n.type === 'checkbox' && secaoRe.test(secao)) {
        const linha = n.closest('tr, li, div');
        const txt = ((linha && linha.innerText) || '').trim();
        const m = txt.match(/^(\d+)\s*-/);
        if (!m) continue; // caixa "marcar todos" do cabeçalho
        const quer = codigos === null ? true : codigos.includes(m[1]);
        if (quer !== n.checked) res.push({ idx: caixas.indexOf(n), cod: m[1], quer });
      }
    }
    return res;
  }, { secaoSrc: secaoRe.source, codigos });
  const caixas = f.locator('input[type=checkbox]');
  for (const a of alvos) await caixas.nth(a.idx).click({ force: true });
  console.log(`[filtro] ${secaoRe.source}: ${alvos.length} caixas alteradas`);
}

async function preencherData(f, idx, valor) {
  const indices = await f.evaluate(() => [...document.querySelectorAll('input[type=text]')]
    .map((e, i) => (/^\d{2}\/\d{2}\/\d{4}$/.test(e.value) ? i : -1)).filter(i => i >= 0));
  const alvo = indices.length >= 2 ? indices[idx] : idx; // campos vazios: período = 2 primeiros campos de texto
  const campo = f.locator('input[type=text]').nth(alvo);
  await campo.click({ clickCount: 3 });
  await campo.fill(valor);
  await campo.press('Tab');
  return true;
}

async function aplicarFiltros(rel, ini, fim) {
  const f = frameFiltros(rel);
  const painelAberto = await f.getByRole('button', { name: /atualizar/i }).isVisible().catch(() => false);
  if (!painelAberto) { await rel.mouse.click(10, 400); await rel.waitForTimeout(3000); }
  // espera os campos de filtro carregarem (às vezes o painel fica em "Aguarde..." por 1–2 min)
  for (let i = 0; i < 180; i++) {
    const pronto = await f.getByText(/Empresa/).first().isVisible().catch(() => false);
    if (pronto) break;
    if (i % 30 === 29) console.log(`[filtros] ainda carregando (${i + 1}s)`);
    await rel.waitForTimeout(1000);
  }
  // datas: campos com dd/mm/aaaa (início e fim do período)
  await preencherData(f, 0, ini); await preencherData(f, 1, fim);
  for (const [re, cods] of CFG.secoes()) await marcarSecao(f, re, cods);
  await print(rel, 'filtros-preenchidos');
  const anterior = await acharContador(rel);
  console.log('[relatório] clicando Atualizar', new Date().toISOString());
  await f.getByRole('button', { name: /atualizar/i }).click();
  // espera a grade antiga sumir ou o total mudar (senão exporta o resultado do filtro anterior)
  for (let i = 0; i < 30 && anterior; i++) {
    const c = await acharContador(rel);
    if (!c || c.total !== anterior.total) break;
    await rel.waitForTimeout(1000);
  }
  await rel.waitForLoadState('networkidle', { timeout: 120000 }).catch(() => {});
  await rel.waitForTimeout(15000);
  // espera sumir o "Carregando..." (relatórios grandes demoram), até 15 min
  const t0 = Date.now();
  while (Date.now() - t0 < 15 * 60000) {
    if (await acharContador(rel)) break;
    const erroTela = await f.getByText(/parâmetros obrigatórios|Não foi possível/i).first().isVisible().catch(() => false);
    if (erroTela) throw new Error('O relatório exibiu erro/aviso em vez de dados (veja o print).');
    // mantém a sessão ativa (o Sankhya fecha a janela por inatividade)
    const n = Math.round((Date.now() - t0) / 10000);
    for (const pg of rel.context().pages()) await pg.mouse.move(200 + (n % 5) * 10, 300).catch(() => {});
    if (n % 12 === 0) await print(rel, `carregando-${n / 6}min`).catch(() => {});
    await rel.waitForTimeout(10000);
  }
  console.log(`[relatório] carregado em ${Math.round((Date.now() - t0) / 1000) + 15}s`);
  await print(rel, 'relatorio-gerado');
}

// Contador de registros da grade (ex.: "2919"), canto superior direito. Indica que o relatório carregou
// e serve de referência para achar a seta ▾ do botão de exportar (fica logo à esquerda dele).
async function acharContador(rel) {
  for (const fr of rel.frames()) {
    const cands = fr.locator('div, span, button, td').filter({ hasText: /^\s*\d+\s*$/ });
    const n = Math.min(await cands.count().catch(() => 0), 200);
    for (let i = 0; i < n; i++) {
      const c = cands.nth(i);
      const t = ((await c.innerText().catch(() => '')) || '').trim();
      if (!/^\d+$/.test(t)) continue;
      const b = await c.boundingBox().catch(() => null);
      if (b && b.y < 130 && b.x > 1000 && b.width < 120 && b.height < 60) return { total: Number(t), box: b };
    }
  }
  return null;
}

async function exportarPlanilha(rel, ini) {
  const c0 = await acharContador(rel);
  if (c0 && c0.total === 0) { console.log('[export] 0 registros — nada a exportar'); return null; }
  const cont = await acharContador(rel);
  if (cont) await rel.mouse.click(cont.box.x - 15, cont.box.y + cont.box.height / 2); // seta ▾ do botão exportar
  else await rel.mouse.click(1292, 100);
  console.log('[export] registros na grade:', cont ? cont.total : '?');
  await rel.waitForTimeout(2500);
  await print(rel, 'menu-exportar');
  // Exportar como planilha -> baixa o arquivo
  const ctx = rel.context();
  const download = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Download da planilha não chegou em 120s')), 120000);
    const ouvir = pg => pg.on('download', d => { clearTimeout(t); resolve(d); });
    ctx.pages().forEach(ouvir);
    ctx.once('page', pg => { console.log('[export] janela nova:', pg.url().slice(0, 120)); ouvir(pg); });
  });
  const logResp = r => {
    const h = r.headers();
    if (/excel|spreadsheet|octet|attachment|csv/i.test((h['content-type'] || '') + (h['content-disposition'] || '')))
      console.log('[export] resposta:', r.status(), r.url().slice(0, 140), h['content-type'], h['content-disposition'] || '');
  };
  ctx.on('response', logResp);
  let item = null;
  for (const re of [/exportar para planilha \(xlsx\)/i, /exportar (como|para) planilha/i]) {
    for (const fr of rel.frames()) {
      const l = fr.getByText(re).first();
      if (await l.isVisible().catch(() => false)) { item = l; break; }
    }
    if (item) break;
  }
  if (!item) throw new Error('Opção "Exportar como planilha" não encontrada.');
  await item.click();
  await rel.waitForTimeout(3000);
  await print(rel, 'exportando');
  const d = await download;
  const [dd, mm, aaaa] = ini.split('/');
  const sufixo = CFG.prefixo === 'maiores-clientes' ? `${aaaa}-${mm}` : `empresa-${String(EMPRESAS_ATUAIS ? EMPRESAS_ATUAIS[0] : 'todas').padStart(2, '0')}`;
  const destino = path.join(PASTA_DOWNLOADS, `${CFG.prefixo}-${sufixo}${path.extname(d.suggestedFilename()) || '.xls'}`);
  await d.saveAs(destino);
  console.log('[download]', destino, '(original:', d.suggestedFilename() + ')');
  ctx.off('response', logResp);
  for (const pg of ctx.pages()) if (/visualizadorArquivos/.test(pg.url())) await pg.close().catch(() => {});
  return destino;
}

async function relatorioMes(page, ini, fim) {
  await login(page);
  const rel = await abrirPelaPesquisa(page, RELATORIO);
  await aplicarFiltros(rel, ini, fim);
  await exportarPlanilha(rel, ini);
  return rel;
}

function mesesDesde(anoIni, mesIni) {
  const hoje = new Date();
  const lista = [];
  for (let a = anoIni, m = mesIni; a < hoje.getFullYear() || (a === hoje.getFullYear() && m <= hoje.getMonth() + 1); m === 12 ? (a++, m = 1) : m++) {
    const ult = new Date(a, m, 0).getDate();
    const p2 = n => String(n).padStart(2, '0');
    lista.push([`01/${p2(m)}/${a}`, `${p2(ult)}/${p2(m)}/${a}`]);
  }
  return lista;
}

// Retomada: um arquivo já baixado nesta rodada (menos de RETOMAR_HORAS, padrão 6h) não é baixado de novo,
// mesmo com REFAZER=1. Assim, se o robô cair no meio, é só rodar o mesmo comando outra vez.
function jaBaixado(...arqs) {
  const horas = Number(process.env.RETOMAR_HORAS || 6);
  for (const a of arqs) {
    if (!fs.existsSync(a)) continue;
    const idadeH = (Date.now() - fs.statSync(a).mtimeMs) / 3600000;
    if (!process.env.REFAZER || idadeH < horas) return true;
  }
  return false;
}

async function historico(page, desde, logado = false) {
  const [mIni, aIni] = (desde || '01/2024').split('/').map(Number);
  CFG = RELATORIOS.clientes;
  const t = Date.now();
  if (!logado) await login(page);
  const rel = await abrirPelaPesquisa(page, CFG.nome);
  marcarTempo(logado ? 'abrir relatório clientes' : 'login + abrir relatório', t);
  const meses = mesesDesde(aIni, mIni);
  for (const [ini, fim] of meses) {
    const [, mm, aaaa] = ini.split('/');
    const arq = path.join(PASTA_DOWNLOADS, `maiores-clientes-${aaaa}-${mm}.xls`);
    if (jaBaixado(arq)) { console.log('[pula/já baixado]', arq); continue; }
    const tm = Date.now();
    for (let tent = 1; tent <= 2; tent++) {
      try {
        console.log(`[mês] ${ini} a ${fim} (tentativa ${tent})`);
        await aplicarFiltros(rel, ini, fim);
        await exportarPlanilha(rel, ini);
        break;
      } catch (e) { console.log('[falha]', ini, e.message); if (tent === 2) throw e; }
    }
    marcarTempo(`mês ${mm}/${aaaa}`, tm);
  }
  return rel;
}

// 1) Empresas sem estoque (3,4,7,19,54) ficam de fora; às segundas (ou ESTOQUE_TODAS=1) confere todas.
const SEM_ESTOQUE = (process.env.SEM_ESTOQUE || '3,4,7,19,54').split(',').map(x => x.trim());
function empresasEstoque() {
  if (process.env.EMPRESAS) return EMPRESAS;
  const dia = new Date().toLocaleDateString('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' });
  if (process.env.ESTOQUE_TODAS || dia === 'Mon') return EMPRESAS;
  return EMPRESAS.filter(e => !SEM_ESTOQUE.includes(e));
}

async function estoque(page, ini, fim, logado = false) {
  CFG = RELATORIOS.estoque;
  const t = Date.now();
  if (!logado) await login(page);
  const rel = await abrirPelaPesquisa(page, CFG.nome);
  marcarTempo(logado ? 'abrir relatório estoque' : 'login + abrir relatório', t);
  const lista = empresasEstoque();
  console.log('[estoque] empresas:', lista.join(','));
  const falhas = [];
  for (const emp of lista) {
    const base = path.join(PASTA_DOWNLOADS, `${CFG.prefixo}-empresa-${emp.padStart(2, '0')}`);
    if (jaBaixado(base + '.xlsx', base + '.xls')) { console.log('[pula/já baixado]', base); continue; }
    EMPRESAS_ATUAIS = [emp];
    let ok = false;
    const te = Date.now();
    for (let tent = 1; tent <= 2 && !ok; tent++) {
      try {
        console.log(`[empresa] ${emp} (${ini} a ${fim}) tentativa ${tent}`);
        await aplicarFiltros(rel, ini, fim);
        await exportarPlanilha(rel, ini);
        ok = true;
      } catch (e) { console.log('[falha]', emp, e.message); if (rel.isClosed()) throw e; }
    }
    if (!ok) falhas.push(emp);
    marcarTempo(`empresa ${emp}`, te);
  }
  EMPRESAS_ATUAIS = null;
  if (falhas.length) { console.log('[falhas] empresas:', falhas.join(',')); process.exitCode = 2; }
  return rel;
}

const T0 = Date.now();
const TEMPOS = [];
function marcarTempo(rotulo, desde) {
  const seg = Math.round((Date.now() - desde) / 1000);
  TEMPOS.push([rotulo, seg]);
  console.log(`[tempo] ${rotulo}: ${seg}s`);
}

(async () => {
  const comando = process.argv[2] || 'login';
  if (!process.env.SANKHYA_USUARIO || !process.env.SANKHYA_SENHA) {
    console.error('[erro] Faltam as variáveis SANKHYA_USUARIO e/ou SANKHYA_SENHA no ambiente.');
    process.exit(1);
  }
  const { browser, context, page } = await abrirNavegador();
  try {
    if (comando === 'login') {
      await login(page);
    } else if (comando === 'estoque') {
      const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      await estoque(page, process.argv[3] || '01/01/2018', process.argv[4] || hoje);
    } else if (comando === 'diario') {
      // 2) um login só: clientes (desde o mês informado) e depois estoque por empresa
      const hoje = new Date().toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
      let t = Date.now();
      await login(page);
      marcarTempo('login', t);
      t = Date.now();
      try {
        const relCli = await historico(page, process.argv[3], true);
        await relCli.close().catch(() => {});
        console.log('[diario] CLIENTES_OK');
      } catch (e) {
        console.log('[diario] CLIENTES_FALHOU', e.message);
        process.exitCode = 3;
        for (const p2 of page.context().pages()) if (p2 !== page) await p2.close().catch(() => {});
      }
      marcarTempo('parte clientes', t);
      t = Date.now();
      await estoque(page, '01/01/2018', hoje, true);
      console.log('[diario] ESTOQUE_OK');
      marcarTempo('parte estoque', t);
    } else if (comando === 'historico') {
      await historico(page, process.argv[3]);
    } else if (comando === 'mes') {
      await relatorioMes(page, process.argv[3] || '01/11/2026', process.argv[4] || '30/11/2026');
    } else if (comando === 'agenda') {
      // Agenda de Recurso Web > Acesso Externo Principal > Agenda de Serviços > AGENDAMENTO > Excel
      await login(page);
      const rel = await abrirPelaPesquisa(page, 'Agenda de Recurso Web');
      if (!await esperarTexto(rel, /^Acesso Externo Principal$/, 120)) throw new Error('painel de acessos não apareceu');
      const ctx = rel.context();
      const antes = new Set(ctx.pages());
      ctx.on('requestfailed', r => { if (r.isNavigationRequest()) console.log('[agenda] nav falhou:', r.url().slice(0, 250), r.failure()?.errorText); });
      ctx.on('page', np => {
        console.log('[agenda] popup url inicial:', np.url());
        np.on('framenavigated', fr => console.log('[agenda] frame navegou:', fr.url().slice(0, 200)));
        np.on('request', r => { if (r.isNavigationRequest()) console.log('[agenda] navega:', r.url().slice(0, 200)); });
        np.on('requestfailed', r => console.log('[agenda] falhou:', r.url().slice(0, 200), r.failure()?.errorText));
      });
      await clicarTexto(rel, new RegExp(process.env.ACESSO || '^Acesso Externo Principal$'));
      await rel.waitForTimeout(Number(process.env.ESPERA || 30) * 1000);
      const novas = ctx.pages().filter(p => !antes.has(p));
      console.log('[agenda] janelas novas:', novas.length, novas.map(p => p.url()));
      let ext = novas[novas.length - 1];
      if (!ext || ext.url().startsWith('chrome-error')) {
        await print(ext || rel, 'agenda-erro-externo').catch(() => {});
        throw new Error('o Acesso Externo não abriu (endereço HTTP por IP fora do alcance desta rede)');
      }
      await ext.waitForLoadState('domcontentloaded').catch(() => {});
      await print(ext, 'agenda-2-login-externo');

      // 2º login ("DCCO - Entrar no sistema"): mesmo usuário/senha do Sankhya
      const senha = ext.locator('input[type=password]').first();
      if (await senha.isVisible({ timeout: 30000 }).catch(() => false)) {
        const usuario = ext.locator('input:not([type=password]):not([type=checkbox]):not([type=hidden])').first();
        await usuario.fill(process.env.SANKHYA_USUARIO);
        await senha.fill(process.env.SANKHYA_SENHA);
        await ext.getByRole('button', { name: /login|entrar/i }).first().click();
        console.log('[agenda] 2º login enviado');
      }

      // tela de cards > "Agenda de Serviço" (pode abrir na mesma aba ou numa nova)
      if (!await esperarTexto(ext, /Agenda de Servi[cç]o/i, 120)) throw new Error('cards da agenda não apareceram');
      await print(ext, 'agenda-3-cards');
      const antes2 = new Set(ctx.pages());
      await clicarTexto(ext, /^Agenda de Servi[cç]os?$/i);
      await ext.waitForTimeout(5000);
      ext = ctx.pages().filter(p => !antes2.has(p)).pop() || ext;

      // menu superior > AGENDAMENTO
      if (!await esperarTexto(ext, /^Agendamento$/i, 120)) throw new Error('menu Agendamento não apareceu');
      await clicarTexto(ext, /^Agendamento$/i);
      await esperarTexto(ext, /GERENCIAMENTO DE AGENDA/i, 120);
      await ext.waitForTimeout(5000);
      await print(ext, 'agenda-4-agendamento');

      // botão verde Excel (se igual ao anterior: Atualizar e baixar de novo)
      const baixar = async (nome) => {
        const [d] = await Promise.all([
          ctx.waitForEvent('download', { timeout: 180000 }),
          clicarTexto(ext, /^\s*Excel\s*$/i),
        ]);
        const ext2 = path.extname(d.suggestedFilename()) || '.xlsx';
        const destino = path.join(PASTA_DOWNLOADS, nome + ext2);
        await d.saveAs(destino);
        console.log('[agenda] baixado:', d.suggestedFilename(), '->', destino, fs.statSync(destino).size, 'bytes');
        return destino;
      };
      const crypto = require('crypto');
      const hash = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
      let arq = await baixar('agenda-recursos');
      const anterior = process.env.AGENDA_ANTERIOR;
      if (anterior && fs.existsSync(anterior) && hash(anterior) === hash(arq)) {
        console.log('[agenda] igual ao anterior: clicando Atualizar e baixando de novo');
        await clicarTexto(ext, /^\s*Atualizar\s*$/i);
        await ext.waitForTimeout(20000);
        arq = await baixar('agenda-recursos-2');
        if (hash(anterior) === hash(arq)) console.log('[agenda] SEM MUDANÇA');
      }
      console.log('[agenda] ARQUIVO', arq);
      for (const p2 of ctx.pages()) if (p2 !== page) await p2.close().catch(() => {});
    } else if (comando === 'ver') {
      // explora uma tela: abre pela pesquisa, espera e mostra textos/frames (para mapear passos novos)
      await login(page);
      const rel = await abrirPelaPesquisa(page, process.argv[3]);
      await rel.waitForTimeout(Number(process.env.ESPERA || 45) * 1000);
      await print(rel, 'tela-espera');
      for (const f of rel.frames()) console.log('[frame]', f.name(), f.url().slice(0, 160));
      for (const l of (await textoVisivel(rel)).slice(0, 120)) console.log('   -', l);
    } else if (comando === 'abrir') {
      await abrir(page, process.argv[3] || 'Evolução Maiores Clientes por Período');
    } else if (comando === 'explorar') {
      await explorar(page, process.argv[3] || 'cliente');
    } else {
      throw new Error(`Comando desconhecido: ${comando}`);
    }
  } catch (e) {
    console.error('[erro]', e.message);
    try { await print(page, 'erro'); } catch {}
    process.exitCode = 1;
  } finally {
    // fecha o context antes do browser para o vídeo ser gravado
    await context.close().catch(() => {});
    const video = page.video();
    if (video) console.log('[video]', await video.path().catch(() => '?'));
    await browser.close();
    marcarTempo('TOTAL', T0);
  }
})();
