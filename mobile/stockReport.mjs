const replacements = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => replacements[character]);
const currency = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function stockReportHtml(products, timestamp = new Date().toISOString()) {
  const quantity = products.reduce((total, item) => total + item.quantity, 0);
  const lowStock = products.filter(item => item.quantity <= item.minQuantity).length;
  const rows = products.map(({ name, sku, price, quantity, minQuantity }) => (
    '<tr>' + [name, sku, currency.format(price), quantity, minQuantity].map(value => `<td>${escape(value)}</td>`).join('') + '</tr>'
  )).join('');

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Relatório de estoque · Stock Lab</title>
<style>
  @page { size: A4; margin: 16mm; }
  body { font: 11pt Arial, sans-serif; color: #111827; }
  h1 { font-size: 20pt; margin: 0 0 12pt; }
  p { margin: 0 0 14pt; }
  table { width: 100%; border-collapse: collapse; }
  thead { display: table-header-group; }
  tr { break-inside: avoid; }
  th, td { text-align: left; border-bottom: 1px solid #cbd5e1; padding: 6pt; overflow-wrap: anywhere; }
  th { background: #e5eaf4; }
</style>
</head>
<body>
<h1>Relatório de estoque · Stock Lab</h1>
<p>Gerado em: ${escape(timestamp)} | Stock Lab</p>
<p>Produtos cadastrados: ${products.length} · Unidades em estoque: ${quantity} · Produtos com estoque baixo: ${lowStock}</p>
<table>
<thead><tr><th>Produto</th><th>SKU</th><th>Preço</th><th>Estoque</th><th>Mínimo</th></tr></thead>
<tbody>${rows || '<tr><td colspan="5">Nenhum produto cadastrado.</td></tr>'}</tbody>
</table>
</body>
</html>`;
}
