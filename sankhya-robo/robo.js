// Robô Sankhya: entra no Sankhya Om pelo navegador (identificado como Microsoft Edge),
// tira um print de cada etapa e baixa relatórios.
// Credenciais: variáveis de ambiente SANKHYA_USUARIO e SANKHYA_SENHA (nunca no código).
//
// Uso:
//   node robo.js login        -> faz login e tira prints (passo a passo)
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
    recordVideo: { dir: PASTA_VIDEOS, size: { width: 1366, height: 800 } },
  });
  const page = await context.newPage();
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
  console.log('[ok] Login feito:', page.url());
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
  }
})();
