import { FormEvent, useEffect, useMemo, useState } from 'react';
import { getLanguage, LanguageContext, saveLanguage, useText, type Language } from './language';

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
  if (!response.ok) throw new ApiError(payload.error ?? '', response.status);
  return payload;
}

const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const movementLabel = (type: Movement['type']): 'Entrada' | 'Saída' => type === 'IN' ? 'Entrada' : 'Saída';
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

function LanguagePicker({ language, onChange }: { language: Language; onChange: (language: Language) => void }) {
  const label = language === 'en' ? 'Language' : 'Idioma';
  return <label className="language-picker">
    {label}
    <select aria-label={label} value={language} onChange={event => {
      const selected = event.target.value;
      onChange(selected === 'en' || selected === 'es' ? selected : 'pt-BR');
    }}>
      <option value="pt-BR" lang="pt-BR">Português (Brasil)</option>
      <option value="en" lang="en">English</option>
      <option value="es" lang="es">Español</option>
    </select>
  </label>;
}

function App() {
  const [language, setLanguage] = useState(getLanguage);
  useEffect(() => { document.documentElement.lang = language; }, [language]);
  const picker = window.stockLabDesktop ? null : <LanguagePicker language={language} onChange={value => {
    saveLanguage(value);
    setLanguage(value);
  }} />;

  return <LanguageContext.Provider value={language}><StockLab picker={picker} /></LanguageContext.Provider>;
}

function StockLab({ picker }: { picker: React.ReactNode }) {
  const t = useText();
  const [token, setToken] = useState(() => window.localStorage.getItem(AUTH_TOKEN_KEY) ?? '');
  const [tab, setTab] = useState<Tab>('summary');
  const [products, setProducts] = useState<Product[]>([]);
  const [summary, setSummary] = useState<Summary>({ lowStock: [], recentMovements: [] });
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string; message?: Parameters<typeof t>[0] } | null>(null);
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
      setNotice({ kind: 'error', text: error instanceof ApiError ? error.message : '', message: 'API indisponível.' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (token) void refresh(token); else setLoading(false); }, [token]);

  const handleError = (error: unknown) => setNotice({ kind: 'error', text: error instanceof ApiError ? error.message : '', message: 'Não foi possível concluir a operação.' });
  const handleSuccess = (message: Parameters<typeof t>[0]) => { setNotice({ kind: 'success', text: '', message }); void refresh(token); };

  const logout = async () => {
    try { await request('/auth/logout', { method: 'POST' }, token); } catch { /* a sessão já expirada pode ser encerrada localmente */ }
    window.localStorage.removeItem(AUTH_TOKEN_KEY);
    setToken('');
  };

  if (!token) return <Login picker={picker} onLogin={(nextToken) => { window.localStorage.setItem(AUTH_TOKEN_KEY, nextToken); setToken(nextToken); }} />;

  return <div className="app-shell">
    <header className="topbar"><div><span className="eyebrow">{t("JABUTI QA · PROJETO DE TESTE")}</span><h1>Stock Lab</h1><p>{t("Mini sistema de estoque para gravar e reproduzir fluxos reais.")}</p></div><div className="topbar-actions">{picker}<span className="runtime-badge">WEB · MOBILE · DESKTOP</span><button className="logout-button" type="button" onClick={() => void logout()}>{t("Sair")}</button></div></header>
    <nav className="tabs" aria-label={t("Navegação principal")}>
      <button className={tab === 'summary' ? 'active' : ''} onClick={() => setTab('summary')} data-testid="tab-summary">{t("Resumo")}</button>
      <button className={tab === 'products' ? 'active' : ''} onClick={() => setTab('products')} data-testid="tab-products">{t("Produtos")}</button>
      <button className={tab === 'movements' ? 'active' : ''} onClick={() => setTab('movements')} data-testid="tab-movements">{t("Movimentações")}</button>
    </nav>
    {notice && <div className={`notice ${notice.kind}`} role="alert"><span>{notice.text || (notice.message && t(notice.message))}</span><button onClick={() => setNotice(null)} aria-label={t("Fechar aviso")}>×</button></div>}
    <main>{loading ? <div className="loading">{t("Carregando estoque...")}</div> : tab === 'products' ? <Products products={products} onError={handleError} onSuccess={handleSuccess} /> : tab === 'movements' ? <Movements products={products} movements={summary.recentMovements} onError={handleError} onSuccess={handleSuccess} /> : <Summary products={products} summary={summary} onGoTo={(nextTab) => setTab(nextTab)} />}</main>
    <footer>{t("Stock Lab · dados locais para validação do Jabuti QA")}</footer>
  </div>;
}

function Login({ onLogin, picker }: { onLogin: (token: string) => void; picker: React.ReactNode }) {
  const t = useText();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [submitting, setSubmitting] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    clientLog('login.submit', { email });
    try {
      const result = await request<{ token: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
      clientLog('login.success', { email });
      onLogin(result.token);
    } catch (reason) {
      clientLog('login.failure', { email, message: reason instanceof Error ? reason.message : String(reason) });
      setError(reason);
    } finally { setSubmitting(false); }
  };
  return <div className="login-shell"><div className="login-card">{picker}<span className="eyebrow">{t("JABUTI QA · PROJETO DE TESTE")}</span><h1>{t("Entrar no Stock Lab")}</h1><p>{t("Use sua conta de teste para acessar o estoque e gravar fluxos reais.")}</p><form onSubmit={submit} className="login-form"><label>{t("E-mail")}<input required type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} placeholder={t("seu@email.com")} /></label><label>{t("Senha")}<input required type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} placeholder={t("Sua senha")} /></label>{error !== null && <div className="login-error" role="alert">{error instanceof ApiError && error.message ? error.message : t("Não foi possível entrar.")}</div>}<button className="button primary" type="submit" disabled={submitting}>{t(submitting ? "Entrando..." : "Entrar")}</button></form></div></div>;
}

function Products({ products, onError, onSuccess }: { products: Product[]; onError: (error: unknown) => void; onSuccess: (message: Parameters<ReturnType<typeof useText>>[0]) => void }) {
  const t = useText();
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
  const remove = async (product: Product) => { if (!window.confirm(t("Excluir {product}?", { product: product.name }))) return; try { await request(`/products/${product.id}`, { method: 'DELETE' }); onSuccess('Produto excluído.'); } catch (error) { onError(error); } };
  return <section className="panel" data-testid="products-screen"><div className="section-heading"><div><span className="eyebrow">{t("CADASTRO")}</span><h2>{t("Produtos")}</h2><p>{t("Cadastre produtos, defina preço e configure o estoque mínimo.")}</p></div></div>
    <form className="form-grid" onSubmit={submit} data-testid="product-form"><label>{t("Nome")}<input required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder={t("Ex.: Teclado mecânico")} /></label><label>SKU<input required value={form.sku} onChange={event => setForm({ ...form, sku: event.target.value.toUpperCase() })} placeholder={t("Ex.: TEC-001")} /></label><label>{t("Preço")}<input required type="number" min="0" step="0.01" value={form.price} onChange={event => setForm({ ...form, price: event.target.value })} placeholder="0,00" /></label><label>{t("Quantidade inicial")}<input required type="number" min="0" step="1" value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value })} placeholder="0" /></label><label>{t("Estoque mínimo")}<input required type="number" min="0" step="1" value={form.minQuantity} onChange={event => setForm({ ...form, minQuantity: event.target.value })} placeholder="5" /></label><div className="form-actions"><button className="button primary" type="submit">{t(editing ? "Salvar produto" : "Cadastrar produto")}</button>{editing && <button className="button secondary" type="button" onClick={reset}>{t("Cancelar")}</button>}</div></form>
    <div className="list-heading"><h3>{t("Produtos cadastrados")}</h3><input value={search} onChange={event => setSearch(event.target.value)} placeholder={t("Buscar por nome ou SKU...")} aria-label={t("Buscar produtos")} /></div>
    <div className="table-wrap"><table><thead><tr><th>{t("Produto")}</th><th>SKU</th><th>{t("Preço")}</th><th>{t("Estoque")}</th><th>{t("Mínimo")}</th><th>Status</th><th>{t("Ações")}</th></tr></thead><tbody>{visible.map(product => <tr key={product.id}><td data-label={t("Produto")}><strong>{product.name}</strong></td><td data-label="SKU"><code>{product.sku}</code></td><td data-label={t("Preço")}>{money(product.price)}</td><td data-label={t("Estoque")}>{product.quantity}</td><td data-label={t("Mínimo")}>{product.minQuantity}</td><td data-label="Status"><span className={product.quantity <= product.minQuantity ? 'tag warning' : 'tag success'}>{product.quantity <= product.minQuantity ? t("ESTOQUE BAIXO") : "OK"}</span></td><td data-label={t("Ações")}><button className="link-button" onClick={() => startEdit(product)}>{t("Editar")}</button><button className="link-button danger" onClick={() => void remove(product)}>{t("Excluir")}</button></td></tr>)}</tbody></table>{visible.length === 0 && <p className="empty">{t("Nenhum produto encontrado.")}</p>}</div>
  </section>;
}

function Movements({ products, movements, onError, onSuccess }: { products: Product[]; movements: Movement[]; onError: (error: unknown) => void; onSuccess: (message: Parameters<ReturnType<typeof useText>>[0]) => void }) {
  const t = useText();
  const [editing, setEditing] = useState<Movement | null>(null);
  const [form, setForm] = useState({ productId: products[0]?.id ? String(products[0].id) : '', type: 'OUT', quantity: '', reason: '' });
  const reset = () => { setEditing(null); setForm({ productId: products[0]?.id ? String(products[0].id) : '', type: 'OUT', quantity: '', reason: '' }); };
  const startEdit = (movement: Movement) => { setEditing(movement); setForm({ productId: String(movement.productId), type: movement.type, quantity: String(movement.quantity), reason: movement.reason }); };
  const submit = async (event: FormEvent) => { event.preventDefault(); try { await request<Movement>(editing ? `/movements/${editing.id}` : '/movements', { method: editing ? 'PUT' : 'POST', body: JSON.stringify({ ...form, productId: Number(form.productId), quantity: Number(form.quantity) }) }); onSuccess(editing ? 'Movimentação atualizada e estoque recalculado.' : 'Movimentação registrada.'); reset(); } catch (error) { onError(error); } };
  const remove = async (movement: Movement) => { if (!window.confirm(t("Excluir a movimentação de {product}? O estoque será revertido.", { product: movement.productName }))) return; try { await request(`/movements/${movement.id}`, { method: 'DELETE' }); onSuccess('Movimentação excluída e estoque revertido.'); } catch (error) { onError(error); } };
  return <section className="panel" data-testid="movements-screen"><div className="section-heading"><div><span className="eyebrow">{t("OPERAÇÃO")}</span><h2>{t("Movimentações")}</h2><p>{t("Registre entradas e saídas com quantidade e motivo.")}</p></div></div><form className="form-grid movement-form" onSubmit={submit}><label>{t("Produto")}<select required value={form.productId} onChange={event => setForm({ ...form, productId: event.target.value })}>{products.map(product => <option key={product.id} value={product.id}>{product.name} · {t("{quantity} em estoque", { quantity: product.quantity })}</option>)}</select></label><label>{t("Tipo")}<select value={form.type} onChange={event => setForm({ ...form, type: event.target.value })}><option value="OUT">{t("Saída")}</option><option value="IN">{t("Entrada")}</option></select></label><label>{t("Quantidade")}<input required type="number" min="1" step="1" value={form.quantity} onChange={event => setForm({ ...form, quantity: event.target.value })} placeholder="1" /></label><label className="wide">{t("Motivo")}<input required value={form.reason} onChange={event => setForm({ ...form, reason: event.target.value })} placeholder={t("Ex.: venda, reposição ou ajuste")} /></label><div className="form-actions"><button className="button primary" type="submit">{t(editing ? "Salvar movimentação" : "Registrar movimentação")}</button>{editing && <button className="button secondary" type="button" onClick={reset}>{t("Cancelar")}</button>}</div></form><div className="list-heading"><h3>{t("Histórico recente")}</h3></div><div className="table-wrap"><table><thead><tr><th>{t("Data")}</th><th>{t("Produto")}</th><th>{t("Tipo")}</th><th>{t("Quantidade")}</th><th>{t("Motivo")}</th><th>{t("Ações")}</th></tr></thead><tbody>{movements.map(movement => <tr key={movement.id}><td data-label={t("Data")}>{dateLabel(movement.createdAt)}</td><td data-label={t("Produto")}>{movement.productName}</td><td data-label={t("Tipo")}><span className={`tag ${movement.type === 'IN' ? 'success' : 'neutral'}`}>{t(movementLabel(movement.type))}</span></td><td data-label={t("Quantidade")}>{movement.quantity}</td><td data-label={t("Motivo")}>{movement.reason}</td><td data-label={t("Ações")}><button className="link-button" onClick={() => startEdit(movement)}>{t("Editar")}</button><button className="link-button danger" onClick={() => void remove(movement)}>{t("Excluir")}</button></td></tr>)}</tbody></table>{movements.length === 0 && <p className="empty">{t("Nenhuma movimentação registrada.")}</p>}</div></section>;
}

function Summary({ products, summary, onGoTo }: { products: Product[]; summary: Summary; onGoTo: (tab: Tab) => void }) {
  const t = useText();
  const total = products.reduce((sum, product) => sum + product.quantity, 0);
  return <section className="panel" data-testid="summary-screen"><div className="section-heading"><div><span className="eyebrow">{t("VISÃO GERAL")}</span><h2>{t("Resumo do estoque")}</h2><p>{t("Veja rapidamente os riscos e as movimentações mais recentes.")}</p></div><div className="export-actions"><button className="button secondary" onClick={() => downloadCsv(products, summary)}>{t("Exportar CSV")}</button><button className="button primary" onClick={() => window.print()}>{t("Exportar PDF")}</button></div></div><div className="summary-cards"><article><span>{t("Produtos cadastrados")}</span><strong>{products.length}</strong></article><article><span>{t("Itens em estoque")}</span><strong>{total}</strong></article><article className={summary.lowStock.length ? 'card-warning' : ''}><span>{t("Estoque baixo")}</span><strong>{summary.lowStock.length}</strong></article></div><div className="summary-grid"><section><div className="list-heading"><h3>{t("Itens com estoque baixo")}</h3><button className="link-button" onClick={() => onGoTo('products')}>{t("Ver produtos")}</button></div>{summary.lowStock.length ? <ul className="low-stock-list">{summary.lowStock.map(product => <li key={product.id}><strong>{product.name}</strong><span>{t("{quantity} de {minimum} mínimos", { quantity: product.quantity, minimum: product.minQuantity })}</span></li>)}</ul> : <p className="empty success-copy">{t("Nenhum item abaixo do mínimo.")}</p>}</section><section><div className="list-heading"><h3>{t("Histórico recente")}</h3><button className="link-button" onClick={() => onGoTo('movements')}>{t("Ver movimentações")}</button></div>{summary.recentMovements.length ? <ul className="activity-list">{summary.recentMovements.slice(0, 5).map(movement => <li key={movement.id}><span className={`activity-dot ${movement.type === 'IN' ? 'in' : 'out'}`}></span><div><strong>{t(movementLabel(movement.type))} · {movement.productName}</strong><small>{t("{quantity} unidade(s)", { quantity: movement.quantity })} · {movement.reason}</small></div></li>)}</ul> : <p className="empty">{t("Nenhuma movimentação registrada.")}</p>}</section></div><div className="print-report"><h1>Relatório de estoque · Stock Lab</h1><p>Gerado em {new Date().toLocaleString('pt-BR')}</p><h2>Produtos</h2><table><thead><tr><th>Produto</th><th>SKU</th><th>Preço</th><th>Estoque</th><th>Mínimo</th></tr></thead><tbody>{products.map(product => <tr key={product.id}><td>{product.name}</td><td>{product.sku}</td><td>{money(product.price)}</td><td>{product.quantity}</td><td>{product.minQuantity}</td></tr>)}</tbody></table><h2>Movimentações recentes</h2><table><thead><tr><th>Data</th><th>Produto</th><th>Tipo</th><th>Quantidade</th><th>Motivo</th></tr></thead><tbody>{summary.recentMovements.map(movement => <tr key={movement.id}><td>{dateLabel(movement.createdAt)}</td><td>{movement.productName}</td><td>{movementLabel(movement.type)}</td><td>{movement.quantity}</td><td>{movement.reason}</td></tr>)}</tbody></table></div></section>;
}

export default App;
