import test from 'node:test';
import assert from 'node:assert/strict';
import { stockReportHtml } from './stockReport.mjs';

test('renders the current inventory, its totals, and safely escaped text', () => {
  const html = stockReportHtml([
    { name: 'Peça <Roda> & Cia', sku: 'RODA-01', price: 11, quantity: 3, minQuantity: 3 },
    { name: 'Filtro', sku: 'FILTRO-02', price: 27, quantity: 8, minQuantity: 2 },
  ]);
  assert.match(html, /Peça &lt;Roda&gt; &amp; Cia/);
  assert.match(html, /RODA-01/);
  assert.match(html, /FILTRO-02/);
  assert.match(html, /Produtos cadastrados: 2 · Unidades em estoque: 11 · Produtos com estoque baixo: 1/);
});

test('renders a readable report for an empty inventory', () => {
  assert.match(stockReportHtml([]), /Nenhum produto cadastrado/);
  assert.match(stockReportHtml([]), /Produtos cadastrados: 0 · Unidades em estoque: 0/);
});
