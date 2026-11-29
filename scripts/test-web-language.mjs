import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright';

const root = resolve(import.meta.dirname, '..');
const evidence = join(root, 'qa-evidence');
const database = await mkdtemp(join(tmpdir(), 'stocklab-idioma-'));
await mkdir(evidence, { recursive: true });
const origin = 'http://127.0.0.1:15174';
const api = 'http://127.0.0.1:18787/api';
const env = { ...process.env, VITE_API_URL: api, PORT: '18787', STOCK_LAB_DB_PATH: join(database, 'test.sqlite') };
const headless = process.env.CI === 'true';
const vite = join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const start = (args) => spawn(process.execPath, args, { cwd: root, env, stdio: 'inherit' });
const ready = async (url) => {
  for (let i = 0; i < 50; i++) {
    if (await fetch(url).then(() => true, () => false)) return;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error('Local service unavailable: ' + url);
};
const build = start([vite, 'build', '--configLoader', 'runner']);
assert.equal(await new Promise(resolve => build.on('exit', resolve)), 0);
const backend = start(['server/index.mjs']);
const web = start([vite, 'preview', '--configLoader', 'runner', '--host', '127.0.0.1', '--port', '15174', '--strictPort']);
let browser;
try {
  await Promise.all([ready(origin), ready(api)]);
  browser = await chromium.launch({ headless });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  await page.goto(origin);
  await page.getByRole('heading', { name: 'Entrar no Stock Lab' }).waitFor();
  assert.deepEqual(await page.getByLabel('Idioma').locator('option').allTextContents(), ['Português (Brasil)', 'English']);
  const noReload = async (language) => {
    const initial = await page.evaluate(() => performance.timeOrigin);
    await page.getByLabel(/^(Idioma|Language)$/).selectOption(language);
    assert.equal(await page.evaluate(() => performance.timeOrigin), initial);
    assert.equal(await page.locator('html').getAttribute('lang'), language);
  };
  await noReload('en');
  await page.getByRole('heading', { name: 'Sign in to Stock Lab' }).waitFor();
  await page.screenshot({ path: join(evidence, '01-login-en.png') });
  await page.reload();
  await page.getByRole('heading', { name: 'Sign in to Stock Lab' }).waitFor();
  await page.getByLabel('Email', { exact: true }).fill('testejabuti@yopmail.com');
  await page.getByLabel('Password', { exact: true }).fill('incorrect-local-test');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'E-mail ou senha inválidos.' }).waitFor();
  await page.getByLabel('Password', { exact: true }).fill('P@$$w0rd');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.getByRole('heading', { name: 'Inventory summary' }).waitFor();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export CSV' }).click();
  const download = await downloadPromise;
  assert.match(await readFile(await download.path(), 'utf8'), /"Tipo";"Produto";"SKU";"Preço"/);
  await page.emulateMedia({ media: 'print' });
  await page.getByRole('heading', { name: 'Relatório de estoque · Stock Lab' }).waitFor();
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('button', { name: 'Products', exact: true }).click();
  const originalPrice = await page.locator('[data-label="Price"]').first().innerText();
  await page.getByLabel('Name', { exact: true }).fill('Café em grãos');
  await page.getByLabel('SKU', { exact: true }).fill('QA-ENG-002');
  await page.getByLabel('Price', { exact: true }).fill('12.5');
  await page.getByLabel('Initial quantity', { exact: true }).fill('10');
  await noReload('pt-BR');
  assert.equal(await page.getByLabel('Nome', { exact: true }).inputValue(), 'Café em grãos');
  assert.equal(await page.locator('[data-label="Preço"]').first().innerText(), originalPrice);
  await noReload('en');
  assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Café em grãos');
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByRole('alert').filter({ hasText: 'Product added.' }).waitFor();
  await page.getByRole('row', { name: /Café em grãos/ }).waitFor();
  const products = async () => page.evaluate(async apiUrl => {
    const token = localStorage.getItem('stock-lab-auth-token');
    return (await fetch(apiUrl + '/products', { headers: { Authorization: 'Bearer ' + token } })).json();
  }, api);
  const before = await products();
  await page.screenshot({ path: join(evidence, '02-produtos-en.png') });
  await page.getByRole('button', { name: 'Movements', exact: true }).click();
  await page.getByRole('heading', { name: 'Movements' }).waitFor();
  const productPicker = page.locator('.movement-form label').filter({ hasText: /^Product/ }).locator('select');
  await productPicker.selectOption({ label: 'Café em grãos · 10 in stock' });
  await page.getByLabel('Quantity', { exact: true }).fill('2');
  await page.getByLabel('Reason', { exact: true }).fill('Venda de teste');
  await page.getByRole('button', { name: 'Record movement' }).click();
  await page.getByRole('alert').filter({ hasText: 'Movement recorded.' }).waitFor();
  const movement = page.getByRole('row', { name: /Café em grãos.*Venda de teste/ });
  await movement.waitFor();
  const date = await movement.locator('[data-label="Date"]').innerText();
  await page.screenshot({ path: join(evidence, '03-movimentacoes-en.png') });
  await noReload('pt-BR');
  assert.equal(await movement.locator('[data-label="Data"]').innerText(), date);
  await page.getByRole('alert').filter({ hasText: 'Movimentação registrada.' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Resumo do estoque' }).waitFor();
  const after = await products();
  const testProduct = after.find(item => item.sku === 'QA-ENG-002');
  assert.equal(testProduct.name, before.find(item => item.id === testProduct.id).name);
  assert.equal(testProduct.quantity, 8);
  await page.screenshot({ path: join(evidence, '04-retorno-pt.png') });
  const desktop = await browser.newPage();
  await desktop.addInitScript(() => {
    window.stockLabDesktop = {};
    localStorage.setItem('stock-lab-language', 'en');
  });
  await desktop.goto(origin);
  await desktop.getByRole('heading', { name: 'Entrar no Stock Lab' }).waitFor();
  assert.equal(await desktop.getByRole('combobox').count(), 0);
  await writeFile(join(evidence, 'resultado.md'), [
    '# Stock Lab Web · Opção de idioma inglês',
    '', '- Card: https://github.com/LucasFerreiraSouza/stocklab/issues/2',
    `- Ambiente: Web localhost, Chromium ${headless ? 'sem janela no CI' : 'com janela'}, API real e SQLite temporário.`,
    '- Resultado: SUCESSO.',
    '', '## Esperado e recebido',
    '- Sessão nova em PT-BR, seletor com as duas opções: confirmado.',
    '- Inglês aplicado sem recarregar, com login, resumo, produtos e movimentações: confirmado.',
    '- Inglês e português persistiram individualmente após recarga: confirmado.',
    '- Formulário preservou valores, nome do produto e motivo chegaram intactos à API: confirmado.',
    '- A saída de 2 unidades deixou 8 em estoque. Preço e data conservaram a formatação.',
    '- Erro emitido pela API permaneceu em português. CSV e relatório de impressão continuam em português.',
    '- Modo Desktop simulado com a ponte Electron: português e sem seletor.',
    '', 'As imagens PNG registram o login em inglês, os produtos, as movimentações e o retorno ao português.',
  ].join('\n'), 'utf8');
  console.log('PASS: Stock Lab local, language switching, persistence, CRUD and evidence');
} finally {
  await browser?.close();
  await Promise.all([web, backend].map(child => new Promise(resolveExit => {
    if (child.exitCode !== null || child.signalCode !== null) return resolveExit();
    child.once('exit', resolveExit);
    child.kill();
  })));
  await rm(database, { recursive: true, force: true });
}
