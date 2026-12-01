import { FormEvent, useEffect, useMemo, useState } from 'react';

type Product = { id: number; name: string; sku: string; price: number; quantity: number; minQuantity: number };
type Movement = { id: number; productId: number; productName: string; type: 'IN' | 'OUT'; quantity: number; reason: string; createdAt: string };
type Summary = { lowStock: Product[]; recentMovements: Movement[] };
type Tab = 'products' | 'movements' | 'summary';

const API = window.stockLabDesktop?.apiUrl ?? import.meta.env.VITE_API_URL ?? 'http://localhost:8787/api';
const AUTH_TOKEN_KEY = 'stock-lab-auth-token';
const JABUTI_RECORDER_SOURCE = 'stock-lab-jabuti-recorder';
const JABUTI_REPLAY_SOURCE = 'jabuti-qa-auth-replay';

function clientLog(event: string, data: Record<string, unknown> = {}) {
  console.info('[stock-lab-ui]', { timestamp: new Date().toISOString(), event, data });
}

if (window.stockLabDesktop?.replaySessionId) {
  window.localStorage.removeItem(AUTH_TOKEN_KEY);
  clientLog('replay.session_reset', { sessionId: window.stockLabDesktop.replaySessionId });
}

function describeRecordedElement(element: Element) {
  const target = element.closest('button, a, input, select, textarea, [role="button"]') ?? element;
  const input = target as HTMLInputElement;
  const label = target.closest('label')?.textContent?.replace(input.value ?? '', '').trim();
  return label || target.getAttribute('aria-label') || target.getAttribute('data-testid') || target.textContent?.trim().replace(/\s+/g, ' ').slice(0, 80) || target.tagName.toLowerCase();
}

function installJabutiRecorderBridge() {
  const desktopRecording = window.stockLabDesktop?.recordingCallbackUrl && window.stockLabDesktop.recordingSessionId
    ? { sessionId: window.stockLabDesktop.recordingSessionId, callbackUrl: window.stockLabDesktop.recordingCallbackUrl }
    : null;
  const browserRecording = window.opener && window.name.startsWith('jabuti-recording-')
    ? { sessionId: window.name.replace('jabuti-recording-', '') }
    : null;
  const recording = desktopRecording ?? browserRecording;
  if (!recording) { clientLog('recorder.bridge.disabled'); return; }
  clientLog('recorder.bridge.enabled', { mode: desktopRecording ? 'desktop' : 'browser', sessionId: recording.sessionId });
  const post = (step: { action: string; target: string; value?: string }) => {
    const payload = { ...step, timestamp: Date.now() };
    const safePayload = { ...payload, ...(payload.value !== undefined && /senha|password/i.test(payload.target) ? { value: '[valor protegido]' } : {}) };
    clientLog('recorder.step', { sessionId: recording.sessionId, step: safePayload });
    if (desktopRecording) {
      void fetch(desktopRecording.callbackUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step: payload }) }).catch(() => undefined);
      return;
    }
    window.opener?.postMessage({ source: JABUTI_RECORDER_SOURCE, sessionId: recording.sessionId, step: payload }, '*');
  };
  const click = (event: MouseEvent) => post({ action: 'clique', target: describeRecordedElement(event.target as Element) });
  const change = (event: Event) => {
    const target = event.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    if (!target?.matches?.('input, select, textarea')) return;
    post({ action: target.tagName.toLowerCase() === 'select' ? 'selecionou' : 'digitou', target: describeRecordedElement(target), value: target.value });
  };
  document.addEventListener('click', click, true);
  document.addEventListener('change', change, true);
  if (browserRecording) { clientLog('recorder.ready', { sessionId: recording.sessionId }); window.opener?.postMessage({ source: JABUTI_RECORDER_SOURCE, sessionId: recording.sessionId, ready: true }, '*'); }
  return () => { document.removeEventListener('click', click, true); document.removeEventListener('change', change, true); };
}

installJabutiRecorderBridge();

type ReplayStep = { action: string; target: string; value?: string; timestamp?: number };

function replayText(value: string | null | undefined) {
  return String(value ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function findReplayTarget(targetName: string) {
  const expected = replayText(targetName);
  const candidates = Array.from(document.querySelectorAll('input, select, textarea, button, a, [role="button"]'));
  return candidates.find(candidate => {
    const element = candidate as HTMLElement;
    const texts = [
      element.closest('label')?.textContent,
      element.getAttribute('aria-label'),
      element.getAttribute('data-testid'),
      element.getAttribute('placeholder'),
      element.textContent,
    ].map(replayText).filter(Boolean);
    return texts.some(text => text === expected || text.includes(expected) || expected.includes(text));
  }) as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement | HTMLAnchorElement | null;
}

function setReplayValue(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')?.set;
  if (setter) setter.call(element, value);
  else element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

async function replayAuthentication(steps: ReplayStep[]) {
  clientLog('replay.started', { steps: steps.length });
  const callbackUrl = window.stockLabDesktop?.replayCallbackUrl;
  const notifyReplay = (status: string, message: string) => {
    clientLog('replay.status', { status, message, sessionId: window.stockLabDesktop?.replaySessionId ?? null });
    if (callbackUrl) void fetch(callbackUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status, message }) }).catch(error => clientLog('replay.status_failed', { status, message: error instanceof Error ? error.message : String(error) }));
  };
  notifyReplay('replaying', 'Reprodução do login iniciada.');
  let missingTargets = 0;
  for (const step of steps) {
    const target = findReplayTarget(step.target);
    if (!target) {
      clientLog('replay.target_missing', { action: step.action, target: step.target });
      missingTargets += 1;
      continue;
    }
    if ((step.action === 'digitou' || step.action === 'selecionou') && 'value' in target) setReplayValue(target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, step.value ?? '');
    else if (step.action === 'clique') (target as HTMLElement).click();
    clientLog('replay.step', { action: step.action, target: step.target });
    await new Promise(resolve => window.setTimeout(resolve, 250));
  }
  const startedAt = Date.now();
  let connected = false;
  while (Date.now() - startedAt < 20000) {
    if (document.querySelector('.logout-button')) { connected = true; break; }
    await new Promise(resolve => window.setTimeout(resolve, 500));
  }
  if (connected) notifyReplay('connected', 'Login concluído no Stock Lab.');
  else if (missingTargets === steps.length) notifyReplay('failed', 'Nenhum alvo da autenticação foi encontrado.');
  else notifyReplay('failed', 'A reprodução terminou, mas o login não foi confirmado.');
  clientLog('replay.finished', { steps: steps.length, missingTargets, connected });
}

let lastReplayId = '';
window.addEventListener('message', event => {
  if (event.data?.source !== JABUTI_REPLAY_SOURCE || !Array.isArray(event.data.steps)) return;
  if (event.data.replayId && event.data.replayId === lastReplayId) return;
  lastReplayId = event.data.replayId ?? '';
  void replayAuthentication(event.data.steps as ReplayStep[]);
});

const startupReplaySteps = window.stockLabDesktop?.replaySteps ?? [];
if (startupReplaySteps.length > 0) window.setTimeout(() => void replayAuthentication(startupReplaySteps), 1000);

class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.name = 'ApiError'; this.status = status; }
}

async function request<T>(path: string, options?: RequestInit, token?: string): Promise<T> {
  const headers = new Headers(options?.headers);
  headers.set('Content-Type', 'application/json');
  const accessToken = token ?? window.localStorage.getItem(AUTH_TOKEN_KEY) ?? '';
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  const startedAt = performance.now();
  clientLog('api.request.start', { method: options?.method ?? 'GET', path });
  const response = await fetch(`${API}${path}`, { ...options, headers });
  clientLog('api.request.response', { method: options?.method ?? 'GET', path, status: response.status, durationMs: Math.round(performance.now() - startedAt) });
  const payload = response.status === 204 ? {} as T & { error?: string } : await response.json() as T & { error?: string };
  if (!response.ok) throw new ApiError(payload.error ?? 'Não foi possível concluir a operação.', response.status);
  return payload;
}

const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const movementLabel = (type: Movement['type']) => type === 'IN' ? 'Entrada' : 'Saída';
const dateLabel = (value: string) => new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const csvCell = (value: string | number) => `"${String(value).replaceAll('"', '""')}"`;
const downloadCsv = (products: Product[], summary: Summary) => {
  const header = ['Tipo', 'Produto', 'SKU', 'Preço', 'Quantidade', 'Estoque mínimo', 'Data', 'Motivo'];
  const productRows = products.map(product => ['Produto', product.name, product.sku, money(product.price), product.quantity, product.minQuantity, '', '']);
  const movementRows = summary.recentMovements.map(movement => ['Movimentação', movement.productName, '', movementLabel(movement.type), movement.quantity, '', dateLabel(movement.createdAt), movement.reason]);
  const csv = '\ufeff' + [header, ...productRows, ...movementRows].map(row => row.map(csvCell).join(';')).join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a'); link.href = url; link.download = `stock-lab-${new Date().toISOString().slice(0, 10)}.csv`; link.click(); URL.revokeObjectURL(url);
};

type Appearance = 'day' | 'night';
const APPEARANCE_KEY = 'stock-lab-appearance';

function AppearancePicker({ value, onChange }: { value: Appearance; onChange: (mode: Appearance) => void }) {
  return <div className="appearance-picker">
    <label htmlFor="stock-lab-appearance">Aparência</label>
    <select id="stock-lab-appearance" value={value} onChange={event => onChange(event.target.value === 'night' ? 'night' : 'day')}>
      <option value="day">Diurno</option>
      <option value="night">Noturno</option>
    </select>
  </div>;
}

function App() {
  const web = !window.stockLabDesktop;
  const [appearance, setAppearance] = useState<Appearance>(() => {
    try { return web && window.localStorage.getItem(APPEARANCE_KEY) === 'night' ? 'night' : 'day'; }
    catch { return 'day'; }
  });
  useEffect(() => {
    if (web) document.documentElement.dataset.appearance = appearance;
  }, [web, appearance]);
  const appearancePicker = web && <AppearancePicker value={appearance} onChange={mode => {
    try { window.localStorage.setItem(APPEARANCE_KEY, mode); } catch { /* Appearance still changes in memory. */ }
    setAppearance(mode);
  }} />;
  const [token, setToken] = useState(() => window.localStorage.getItem(AUTH_TOKEN_KEY) ?? '');
  const [tab, setTab] = useState<Tab>('summary');
  const [products, setProducts] = useState<Product[]>([]);
  const [summary, setSummary] = useState<Summary>({ lowStock: [], recentMovements: [] });
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = async (accessToken = token) => {
    setLoading(true);
    try {
      const [productData, summaryData] = await Promise.all([request<Product[]>('/products', undefined, accessToken), request<Summary>('/summary', undefined, accessToken)]);
      setProducts(productData);
      setSummary(summaryData);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        window.localStorage.removeItem(AUTH_TOKEN_KEY);
        setToken('');
      }
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'API indisponível.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (token) void refresh(token); else setLoading(false); }, [token]);

  const handleError = (error: unknown) => setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'Não foi possível concluir a operação.' });
  const handleSuccess = (text: string) => { setNotice({ kind: 'success', text }); void refresh(token); };

  const logout = async () => {
    try { await request('/auth/logout', { method: 'POST' }, token); } catch { /* a sessão já expirada pode ser encerrada localmente */ }
    window.localStorage.removeItem(AUTH_TOKEN_KEY);
    setToken('');
  };

  if (!token) return <Login appearancePicker={appearancePicker} onLogin={(nextToken) => { window.localStorage.setItem(AUTH_TOKEN_KEY, nextToken); setToken(nextToken); }} />;

  return <div className="app-shell">
    <header className="topbar"><div><span className="eyebrow">JABUTI QA · PROJETO DE TESTE</span><h1>Stock Lab</h1><p>Mini sistema de estoque para gravar e reproduzir fluxos reais.</p></div><div className="topbar-actions">{appearancePicker}<span className="runtime-badge">WEB · MOBILE · DESKTOP</span><button className="logout-button" type="button" onClick={() => void logout()}>Sair</button></div></header>
    <nav className="tabs" aria-label="Navegação principal">
      <button className={tab === 'summary' ? 'active' : ''} onClick={() => setTab('summary')} data-testid="tab-summary">Resumo</button>
      <button className={tab === 'products' ? 'active' : ''} onClick={() => setTab('products')} data-testid="tab-products">Produtos</button>
      <button className={tab === 'movements' ? 'active' : ''} onClick={() => setTab('movements')} data-testid="tab-movements">Movimentações</button>
    </nav>
    {notice && <div className={`notice ${notice.kind}`} role="alert"><span>{notice.text}</span><button onClick={() => setNotice(null)} aria-label="Fechar aviso">×</button></div>}
    <main>{loading ? <div className="loading">Carregando estoque...</div> : tab === 'products' ? <Products products={products} onError={handleError} onSuccess={handleSuccess} /> : tab === 'movements' ? <Movements products={products} movements={summary.recentMovements} onError={handleError} onSuccess={handleSuccess} /> : <Summary products={products} summary={summary} onGoTo={(nextTab) => setTab(nextTab)} />}</main>
    <footer>Stock Lab · dados locais para validação do Jabuti QA</footer>
  </div>;
}

function Login({ onLogin, appearancePicker }: { onLogin: (token: string) => void; appearancePicker: React.ReactNode }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    clientLog('login.submit', { email });
    try {
      const result = await request<{ token: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      clientLog('login.success', { email });
      onLogin(result.token);
    } catch (reason) {
      clientLog('login.failure', { email, message: reason instanceof Error ? reason.message : String(reason) });
      setError(reason instanceof Error ? reason.message : 'Não foi possível entrar.');
    } finally { setSubmitting(false); }
  };
  return <div className="login-shell"><div className="login-card">{appearancePicker}<span className="eyebrow">JABUTI QA · PROJETO DE TESTE</span><h1>Entrar no Stock Lab</h1><p>Use sua conta de teste para acessar o estoque e gravar fluxos reais.</p><form onSubmit={submit} className="login-form"><label>E-mail<input required type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} placeholder="seu@email.com" /></label><label>Senha<input required type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="Sua senha" /></label>{error && <div className="login-error" role="alert">{error}</div>}<button className="button primary" type="submit" disabled={submitting}>{submitting ? 'Entrando...' : 'Entrar'}</button></form></div></div>;
}

function Products({ products, onError, onSuccess }: { products: Product[]; onError: (error: unknown) => void; onSuccess: (text: string) => void }) {
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState({ name: '', sku: '', price: '', quantity: '', minQuantity: '5' });
  const [search, setSearch] = useState('');
  const visible = useMemo(() => products.filter(product => `${product.name} ${product.sku}`.toLowerCase().includes(search.toLowerCase())), [products, search]);
  const reset = () => { setEditing(null); setForm({ name: '', sku: '', price: '', quantity: '', minQuantity: '5' }); };
  const startEdit = (product: Product) => { setEditing(product); setForm({ name: product.name, sku: product.sku, price: String(product.price), quantity: String(product.quantity), minQuantity: String(product.minQuantity) }); };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await request<Product>(editing ? `/products/${editing.id}` : '/products', { method: editing ? 'PUT' : 'POST', body: JSON.stringify({ ...form, price: Number(form.price), quantity: Number(form.quantity), minQuantity: Number(form.minQuantity) }) });
      onSuccess(editing ? 'Produto atualizado.' : 'Produto cadastrado.');
      reset();
    } catch (error) { onError(error); }
  };
  const remove = async (product: Product) => { if (!window.confirm(`Excluir ${product.name}?`)) return; try { await request(`/products/${product.id}`, { method: 'DELETE' }); onSuccess('Produto excluído.'); } catch (error) { onError(error); } };
  return <section className="panel" data-testid="products-screen"><div className="section-heading"><div><span className="eyebrow">CADASTRO</span><h2>Produtos</h2><p>Cadastre produtos, defina preço e configure o estoque mínimo.</p></div></div>
    <form className="form-grid" onSubmit={submit} data-testid="product-form"><label>Nome<input required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="Ex.: Teclado mecânico" /></label><label>SKU<input required value={form.sku} onChange={event => setForm({ ...form, sku: event.target.value.toUpperCase() })} placeholder="Ex.: TEC-001" /></label><label>Preço<input required type="number" min="0" step="0.01" value={form.price} onChange={event => setForm({ ...form, price: event.target.value })} placeholder="0,00" /></label><label>Quantidade inicial<input required type="number" min="0" step="1" value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value })} placeholder="0" /></label><label>Estoque mínimo<input required type="number" min="0" step="1" value={form.minQuantity} onChange={event => setForm({ ...form, minQuantity: event.target.value })} placeholder="5" /></label><div className="form-actions"><button className="button primary" type="submit">{editing ? 'Salvar produto' : 'Cadastrar produto'}</button>{editing && <button className="button secondary" type="button" onClick={reset}>Cancelar</button>}</div></form>
    <div className="list-heading"><h3>Produtos cadastrados</h3><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Buscar por nome ou SKU..." aria-label="Buscar produtos" /></div>
    <div className="table-wrap"><table><thead><tr><th>Produto</th><th>SKU</th><th>Preço</th><th>Estoque</th><th>Mínimo</th><th>Status</th><th>Ações</th></tr></thead><tbody>{visible.map(product => <tr key={product.id}><td data-label="Produto"><strong>{product.name}</strong></td><td data-label="SKU"><code>{product.sku}</code></td><td data-label="Preço">{money(product.price)}</td><td data-label="Estoque">{product.quantity}</td><td data-label="Mínimo">{product.minQuantity}</td><td data-label="Status"><span className={product.quantity <= product.minQuantity ? 'tag warning' : 'tag success'}>{product.quantity <= product.minQuantity ? 'ESTOQUE BAIXO' : 'OK'}</span></td><td data-label="Ações"><button className="link-button" onClick={() => startEdit(product)}>Editar</button><button className="link-button danger" onClick={() => void remove(product)}>Excluir</button></td></tr>)}</tbody></table>{visible.length === 0 && <p className="empty">Nenhum produto encontrado.</p>}</div>
  </section>;
}

function Movements({ products, movements, onError, onSuccess }: { products: Product[]; movements: Movement[]; onError: (error: unknown) => void; onSuccess: (text: string) => void }) {
  const [editing, setEditing] = useState<Movement | null>(null);
  const [form, setForm] = useState({ productId: products[0]?.id ? String(products[0].id) : '', type: 'OUT', quantity: '', reason: '' });
  const reset = () => { setEditing(null); setForm({ productId: products[0]?.id ? String(products[0].id) : '', type: 'OUT', quantity: '', reason: '' }); };
  const startEdit = (movement: Movement) => { setEditing(movement); setForm({ productId: String(movement.productId), type: movement.type, quantity: String(movement.quantity), reason: movement.reason }); };
  const submit = async (event: FormEvent) => { event.preventDefault(); try { await request<Movement>(editing ? `/movements/${editing.id}` : '/movements', { method: editing ? 'PUT' : 'POST', body: JSON.stringify({ ...form, productId: Number(form.productId), quantity: Number(form.quantity) }) }); onSuccess(editing ? 'Movimentação atualizada e estoque recalculado.' : 'Movimentação registrada.'); reset(); } catch (error) { onError(error); } };
  const remove = async (movement: Movement) => { if (!window.confirm(`Excluir a movimentação de ${movement.productName}? O estoque será revertido.`)) return; try { await request(`/movements/${movement.id}`, { method: 'DELETE' }); onSuccess('Movimentação excluída e estoque revertido.'); } catch (error) { onError(error); } };
  return <section className="panel" data-testid="movements-screen"><div className="section-heading"><div><span className="eyebrow">OPERAÇÃO</span><h2>Movimentações</h2><p>Registre entradas e saídas com quantidade e motivo.</p></div></div><form className="form-grid movement-form" onSubmit={submit}><label>Produto<select required value={form.productId} onChange={event => setForm({ ...form, productId: event.target.value })}>{products.map(product => <option key={product.id} value={product.id}>{product.name} · {product.quantity} em estoque</option>)}</select></label><label>Tipo<select value={form.type} onChange={event => setForm({ ...form, type: event.target.value })}><option value="OUT">Saída</option><option value="IN">Entrada</option></select></label><label>Quantidade<input required type="number" min="1" step="1" value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value })} placeholder="1" /></label><label className="wide">Motivo<input required value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} placeholder="Ex.: venda, reposição ou ajuste" /></label><div className="form-actions"><button className="button primary" type="submit">{editing ? 'Salvar movimentação' : 'Registrar movimentação'}</button>{editing && <button className="button secondary" type="button" onClick={reset}>Cancelar</button>}</div></form><div className="list-heading"><h3>Histórico recente</h3></div><div className="table-wrap"><table><thead><tr><th>Data</th><th>Produto</th><th>Tipo</th><th>Quantidade</th><th>Motivo</th><th>Ações</th></tr></thead><tbody>{movements.map(movement => <tr key={movement.id}><td data-label="Data">{dateLabel(movement.createdAt)}</td><td data-label="Produto">{movement.productName}</td><td data-label="Tipo"><span className={`tag ${movement.type === 'IN' ? 'success' : 'neutral'}`}>{movementLabel(movement.type)}</span></td><td data-label="Quantidade">{movement.quantity}</td><td data-label="Motivo">{movement.reason}</td><td data-label="Ações"><button className="link-button" onClick={() => startEdit(movement)}>Editar</button><button className="link-button danger" onClick={() => void remove(movement)}>Excluir</button></td></tr>)}</tbody></table>{movements.length === 0 && <p className="empty">Nenhuma movimentação registrada.</p>}</div></section>;
}

function Summary({ products, summary, onGoTo }: { products: Product[]; summary: Summary; onGoTo: (tab: Tab) => void }) {
  const total = products.reduce((sum, product) => sum + product.quantity, 0);
  return <section className="panel" data-testid="summary-screen"><div className="section-heading"><div><span className="eyebrow">VISÃO GERAL</span><h2>Resumo do estoque</h2><p>Veja rapidamente os riscos e as movimentações mais recentes.</p></div><div className="export-actions"><button className="button secondary" onClick={() => downloadCsv(products, summary)}>Exportar CSV</button><button className="button primary" onClick={() => window.print()}>Exportar PDF</button></div></div><div className="summary-cards"><article><span>Produtos cadastrados</span><strong>{products.length}</strong></article><article><span>Itens em estoque</span><strong>{total}</strong></article><article className={summary.lowStock.length ? 'card-warning' : ''}><span>Estoque baixo</span><strong>{summary.lowStock.length}</strong></article></div><div className="summary-grid"><section><div className="list-heading"><h3>Itens com estoque baixo</h3><button className="link-button" onClick={() => onGoTo('products')}>Ver produtos</button></div>{summary.lowStock.length ? <ul className="low-stock-list">{summary.lowStock.map(product => <li key={product.id}><strong>{product.name}</strong><span>{product.quantity} de {product.minQuantity} mínimos</span></li>)}</ul> : <p className="empty success-copy">Nenhum item abaixo do mínimo.</p>}</section><section><div className="list-heading"><h3>Histórico recente</h3><button className="link-button" onClick={() => onGoTo('movements')}>Ver movimentações</button></div>{summary.recentMovements.length ? <ul className="activity-list">{summary.recentMovements.slice(0, 5).map(movement => <li key={movement.id}><span className={`activity-dot ${movement.type === 'IN' ? 'in' : 'out'}`}></span><div><strong>{movementLabel(movement.type)} · {movement.productName}</strong><small>{movement.quantity} unidade(s) · {movement.reason}</small></div></li>)}</ul> : <p className="empty">Nenhuma movimentação registrada.</p>}</section></div><div className="print-report"><h1>Relatório de estoque · Stock Lab</h1><p>Gerado em {new Date().toLocaleString('pt-BR')}</p><h2>Produtos</h2><table><thead><tr><th>Produto</th><th>SKU</th><th>Preço</th><th>Estoque</th><th>Mínimo</th></tr></thead><tbody>{products.map(product => <tr key={product.id}><td>{product.name}</td><td>{product.sku}</td><td>{money(product.price)}</td><td>{product.quantity}</td><td>{product.minQuantity}</td></tr>)}</tbody></table><h2>Movimentações recentes</h2><table><thead><tr><th>Data</th><th>Produto</th><th>Tipo</th><th>Quantidade</th><th>Motivo</th></tr></thead><tbody>{summary.recentMovements.map(movement => <tr key={movement.id}><td>{dateLabel(movement.createdAt)}</td><td>{movement.productName}</td><td>{movementLabel(movement.type)}</td><td>{movement.quantity}</td><td>{movement.reason}</td></tr>)}</tbody></table></div></section>;
}

export default App;
