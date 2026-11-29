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
  assert.deepEqual(await page.getByLabel('Idioma').locator('option').allTextContents(), ['Português (Brasil)', 'English', 'Español']);
  const noReload = async (language) => {
    const initial = await page.evaluate(() => performance.timeOrigin);
    await page.getByLabel(/^(Idioma|Language)$/).selectOption(language);
    assert.equal(await page.evaluate(() => performance.timeOrigin), initial);
    assert.equal(await page.locator('html').getAttribute('lang'), language);
  };
  await noReload('es');
  await page.getByRole('heading', { name: 'Iniciar sesión en Stock Lab' }).waitFor();
  await page.screenshot({ path: join(evidence, '01-login-es.png') });
  await page.reload();
  await page.getByRole('heading', { name: 'Iniciar sesión en Stock Lab' }).waitFor();
  await page.getByLabel('Correo electrónico', { exact: true }).fill('testejabuti@yopmail.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('incorrect-local-test');
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'E-mail ou senha inválidos.' }).waitFor();
  await page.getByLabel('Contraseña', { exact: true }).fill('P@$$w0rd');
  await page.getByRole('button', { name: 'Iniciar sesión', exact: true }).click();
  await page.getByRole('heading', { name: 'Resumen del inventario' }).waitFor();
  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Exportar CSV' }).click();
  const download = await downloadPromise;
  assert.match(await readFile(await download.path(), 'utf8'), /"Tipo";"Produto";"SKU";"Preço"/);
  await page.emulateMedia({ media: 'print' });
  await page.getByRole('heading', { name: 'Relatório de estoque · Stock Lab' }).waitFor();
  await page.emulateMedia({ media: 'screen' });
  await page.getByRole('button', { name: 'Productos', exact: true }).click();
  const originalPrice = await page.locator('[data-label="Precio"]').first().innerText();
  await page.getByLabel('Nombre', { exact: true }).fill('Café em grãos');
  await page.getByLabel('SKU', { exact: true }).fill('QA-ESP-004');
  await page.getByLabel('Precio', { exact: true }).fill('12.5');
  await page.getByLabel('Cantidad inicial', { exact: true }).fill('10');
  await noReload('pt-BR');
  assert.equal(await page.getByLabel('Nome', { exact: true }).inputValue(), 'Café em grãos');
  assert.equal(await page.locator('[data-label="Preço"]').first().innerText(), originalPrice);
  await noReload('es');
  assert.equal(await page.getByLabel('Nombre', { exact: true }).inputValue(), 'Café em grãos');
  await page.getByRole('button', { name: 'Registrar producto' }).click();
  await page.getByRole('alert').filter({ hasText: 'Producto registrado.' }).waitFor();
  await page.getByRole('row', { name: /Café em grãos/ }).waitFor();
  const products = async () => page.evaluate(async apiUrl => {
    const token = localStorage.getItem('stock-lab-auth-token');
    return (await fetch(apiUrl + '/products', { headers: { Authorization: 'Bearer ' + token } })).json();
  }, api);
  const before = await products();
  await page.screenshot({ path: join(evidence, '02-produtos-es.png') });
  await page.getByRole('button', { name: 'Movimientos', exact: true }).click();
  await page.getByRole('heading', { name: 'Movimientos' }).waitFor();
  const productPicker = page.locator('.movement-form label').filter({ hasText: /^Producto/ }).locator('select');
  await productPicker.selectOption({ label: 'Café em grãos · 10 en inventario' });
  await page.getByLabel('Cantidad', { exact: true }).fill('2');
  await page.getByLabel('Motivo', { exact: true }).fill('Venda de teste');
  await noReload('pt-BR');
  assert.match(await page.locator('.movement-form select').first().locator('option:checked').innerText(), /Café em grãos/);
  assert.equal(await page.locator('.movement-form select').nth(1).inputValue(), 'OUT');
  assert.equal(await page.getByLabel('Quantidade', { exact: true }).inputValue(), '2');
  assert.equal(await page.getByLabel('Motivo', { exact: true }).inputValue(), 'Venda de teste');
  await noReload('es');
  await page.getByRole('button', { name: 'Registrar movimiento' }).click();
  await page.getByRole('alert').filter({ hasText: 'Movimiento registrado.' }).waitFor();
  const movement = page.getByRole('row', { name: /Café em grãos.*Venda de teste/ });
  await movement.waitFor();
  const date = await movement.locator('[data-label="Fecha"]').innerText();
  await page.screenshot({ path: join(evidence, '03-movimentacoes-es.png') });
  await noReload('pt-BR');
  assert.equal(await movement.locator('[data-label="Data"]').innerText(), date);
  await page.getByRole('alert').filter({ hasText: 'Movimentação registrada.' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Resumo do estoque' }).waitFor();
  const after = await products();
  const testProduct = after.find(item => item.sku === 'QA-ESP-004');
  assert.equal(testProduct.name, before.find(item => item.id === testProduct.id).name);
  assert.equal(testProduct.quantity, 8);
  await page.screenshot({ path: join(evidence, '04-retorno-pt.png') });
  await noReload('en');
  await page.reload();
  await page.getByRole('heading', { name: 'Inventory summary' }).waitFor();
  await noReload('es');
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await page.getByRole('heading', { name: 'Iniciar sesión en Stock Lab' }).waitFor();
  await page.reload();
  await page.getByRole('heading', { name: 'Iniciar sesión en Stock Lab' }).waitFor();
  const desktop = await browser.newPage();
  await desktop.addInitScript(() => {
    window.stockLabDesktop = {};
    localStorage.setItem('stock-lab-language', 'es');
  });
  await desktop.goto(origin);
  await desktop.getByRole('heading', { name: 'Entrar no Stock Lab' }).waitFor();
  assert.equal(await desktop.getByRole('combobox').count(), 0);
  await writeFile(join(evidence, 'resultado.md'), [
    '# Stock Lab Web · Opção de idioma espanhol',
    '', '- Card: https://github.com/LucasFerreiraSouza/stocklab/issues/4',
    `- Ambiente: Web localhost, Chromium ${headless ? 'sem janela no CI' : 'com janela'}, API real e SQLite temporário.`,
    '- Resultado: SUCESSO.',
    '', '## Esperado e recebido',
    '- Sessão nova em PT-BR, seletor com as três opções: confirmado.',
    '- Espanhol aplicado sem recarregar, com login, resumo, produtos e movimentações: confirmado.',
    '- Espanhol, inglês e português persistiram após recarga. Espanhol foi preservado ao sair da conta: confirmado.',
    '- Formulários de produto e movimentação preservaram valores e os dados chegaram intactos à API: confirmado.',
    '- A saída de 2 unidades deixou 8 em estoque. Preço e data conservaram a formatação.',
    '- Erro emitido pela API permaneceu em português. CSV e relatório de impressão continuam em português.',
    '- Modo Desktop simulado com a ponte Electron: português e sem seletor.',
    '', 'As imagens PNG registram o login em espanhol, os produtos, as movimentações e o retorno ao português.',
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
