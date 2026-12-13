import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';

const root = dirname(fileURLToPath(import.meta.url));
const dbPath = process.env.STOCK_LAB_DB_PATH ?? join(root, 'stock-lab.sqlite');
mkdirSync(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT NOT NULL UNIQUE,
    price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
    quantity INTEGER NOT NULL CHECK (quantity >= 0),
    min_quantity INTEGER NOT NULL DEFAULT 0 CHECK (min_quantity >= 0),
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('IN', 'OUT')),
    quantity INTEGER NOT NULL CHECK (quantity > 0),
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password_salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
`);

const passwordHash = (password, salt = randomBytes(16).toString('hex')) => ({ salt, hash: scryptSync(password, salt, 64).toString('hex') });
const defaultUser = db.prepare('SELECT id FROM users WHERE email = ?').get('testejabuti@yopmail.com');
if (!defaultUser) {
  const credentials = passwordHash('P@$$w0rd');
  db.prepare('INSERT INTO users (email, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?)').run('testejabuti@yopmail.com', credentials.salt, credentials.hash, new Date().toISOString());
}
const sessions = new Map();

const productCount = db.prepare('SELECT COUNT(*) AS count FROM products').get().count;
if (productCount === 0) {
  const insert = db.prepare('INSERT INTO products (name, sku, price_cents, quantity, min_quantity, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const now = new Date().toISOString();
  insert.run('Teclado mecânico', 'TEC-001', 24990, 12, 5, now);
  insert.run('Mouse sem fio', 'MOU-002', 8990, 3, 5, now);
  insert.run('Monitor 24 polegadas', 'MON-003', 89990, 8, 2, now);
}

const productShape = (row) => ({ id: row.id, name: row.name, sku: row.sku, price: row.price_cents / 100, quantity: row.quantity, minQuantity: row.min_quantity });
const movementShape = (row) => ({ id: row.id, productId: row.product_id, productName: row.product_name, type: row.type, quantity: row.quantity, reason: row.reason, createdAt: row.created_at });
const products = () => db.prepare('SELECT * FROM products ORDER BY name').all().map(productShape);
const movements = () => db.prepare('SELECT m.*, p.name AS product_name FROM movements m JOIN products p ON p.id = m.product_id ORDER BY m.created_at DESC LIMIT 100').all().map(movementShape);
const findMovement = (id) => db.prepare('SELECT m.*, p.name AS product_name FROM movements m JOIN products p ON p.id = m.product_id WHERE m.id = ?').get(id);
const send = (response, status, payload) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS' }); response.end(status === 204 ? '' : JSON.stringify(payload)); };
const readBody = async (request) => { let body = ''; for await (const chunk of request) body += chunk; return body ? JSON.parse(body) : {}; };
const errorMessage = (error) => error?.code === 'SQLITE_CONSTRAINT_UNIQUE' ? 'Já existe um produto com este SKU.' : error instanceof Error ? error.message : 'Erro inesperado.';
const bearerToken = (request) => String(request.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
const authenticatedUser = (request) => sessions.get(bearerToken(request));
const verifyPassword = (password, user) => { const actual = Buffer.from(scryptSync(password, user.password_salt, 64).toString('hex'), 'hex'); const expected = Buffer.from(user.password_hash, 'hex'); return actual.length === expected.length && timingSafeEqual(actual, expected); };
const validateProduct = (body) => { if (!String(body.name ?? '').trim()) throw new Error('Nome do produto é obrigatório.'); if (!String(body.sku ?? '').trim()) throw new Error('SKU é obrigatório.'); if (!Number.isFinite(Number(body.price)) || Number(body.price) < 0) throw new Error('Preço não pode ser negativo.'); if (!Number.isInteger(Number(body.quantity)) || Number(body.quantity) < 0) throw new Error('Quantidade deve ser um inteiro maior ou igual a zero.'); if (!Number.isInteger(Number(body.minQuantity)) || Number(body.minQuantity) < 0) throw new Error('Estoque mínimo deve ser um inteiro maior ou igual a zero.'); };
const parseMovement = (body) => { const productId = Number(body.productId); const quantity = Number(body.quantity); const type = body.type === 'IN' ? 'IN' : body.type === 'OUT' ? 'OUT' : ''; const reason = String(body.reason ?? '').trim(); if (!Number.isInteger(productId)) throw new Error('Selecione um produto.'); if (!type) throw new Error('Tipo de movimentação inválido.'); if (!Number.isInteger(quantity) || quantity <= 0) throw new Error('Quantidade deve ser maior que zero.'); if (!reason) throw new Error('Motivo é obrigatório.'); return { productId, quantity, type, reason }; };

function createMovement(input) {
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(input.productId);
  if (!product) throw new Error('Produto não encontrado.');
  if (input.type === 'OUT' && input.quantity > product.quantity) throw new Error(`Saída inválida: estoque disponível é ${product.quantity}.`);
  const nextQuantity = input.type === 'IN' ? product.quantity + input.quantity : product.quantity - input.quantity;
  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE products SET quantity = ? WHERE id = ?').run(nextQuantity, input.productId);
    const result = db.prepare('INSERT INTO movements (product_id, type, quantity, reason, created_at) VALUES (?, ?, ?, ?, ?)').run(input.productId, input.type, input.quantity, input.reason, now);
    db.exec('COMMIT');
    return movementShape({ id: result.lastInsertRowid, product_id: input.productId, product_name: product.name, type: input.type, quantity: input.quantity, reason: input.reason, created_at: now });
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function updateMovement(id, input) {
  const current = findMovement(id);
  if (!current) return null;
  const oldProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(current.product_id);
  const newProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(input.productId);
  if (!newProduct) throw new Error('Produto não encontrado.');
  const restoredOldQuantity = current.type === 'IN' ? oldProduct.quantity - current.quantity : oldProduct.quantity + current.quantity;
  if (restoredOldQuantity < 0) throw new Error('Não foi possível recalcular o estoque original desta movimentação.');
  const availableForNewMovement = oldProduct.id === newProduct.id ? restoredOldQuantity : newProduct.quantity;
  if (input.type === 'OUT' && input.quantity > availableForNewMovement) throw new Error(`Saída inválida: estoque disponível é ${availableForNewMovement}.`);
  const nextNewQuantity = input.type === 'IN' ? availableForNewMovement + input.quantity : availableForNewMovement - input.quantity;
  db.exec('BEGIN');
  try {
    if (oldProduct.id === newProduct.id) db.prepare('UPDATE products SET quantity = ? WHERE id = ?').run(nextNewQuantity, oldProduct.id);
    else { db.prepare('UPDATE products SET quantity = ? WHERE id = ?').run(restoredOldQuantity, oldProduct.id); db.prepare('UPDATE products SET quantity = ? WHERE id = ?').run(nextNewQuantity, newProduct.id); }
    db.prepare('UPDATE movements SET product_id = ?, type = ?, quantity = ?, reason = ? WHERE id = ?').run(input.productId, input.type, input.quantity, input.reason, id);
    db.exec('COMMIT');
    return movementShape({ id, product_id: input.productId, product_name: newProduct.name, type: input.type, quantity: input.quantity, reason: input.reason, created_at: current.created_at });
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

function deleteMovement(id) {
  const current = findMovement(id);
  if (!current) return false;
  const product = db.prepare('SELECT * FROM products WHERE id = ?').get(current.product_id);
  const restoredQuantity = current.type === 'IN' ? product.quantity - current.quantity : product.quantity + current.quantity;
  if (restoredQuantity < 0) throw new Error('Não foi possível reverter o estoque desta movimentação.');
  db.exec('BEGIN');
  try { db.prepare('UPDATE products SET quantity = ? WHERE id = ?').run(restoredQuantity, product.id); db.prepare('DELETE FROM movements WHERE id = ?').run(id); db.exec('COMMIT'); return true; } catch (error) { db.exec('ROLLBACK'); throw error; }
}

async function handler(request, response) {
  if (request.method === 'OPTIONS') return send(response, 204, {});
  const url = new URL(request.url, `http://${request.headers.host}`);
  try {
    if (request.method === 'POST' && url.pathname === '/api/auth/login') {
      const body = await readBody(request);
      const email = String(body.email ?? '').trim().toLowerCase();
      const password = String(body.password ?? '');
      const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
      if (!user || !verifyPassword(password, user)) return send(response, 401, { error: 'E-mail ou senha inválidos.' });
      const token = randomUUID();
      sessions.set(token, { userId: user.id, email: user.email, createdAt: new Date().toISOString() });
      return send(response, 200, { token, user: { id: user.id, email: user.email } });
    }
    if (request.method === 'POST' && url.pathname === '/api/auth/logout') {
      sessions.delete(bearerToken(request));
      return send(response, 204, {});
    }
    if (request.method === 'GET' && url.pathname === '/api/auth/me') {
      const session = authenticatedUser(request);
      return session ? send(response, 200, { user: { id: session.userId, email: session.email } }) : send(response, 401, { error: 'Sessão expirada. Faça login novamente.' });
    }
    if (!authenticatedUser(request)) return send(response, 401, { error: 'Login obrigatório.' });
    if (request.method === 'GET' && url.pathname === '/api/products') return send(response, 200, products());
    if (request.method === 'GET' && url.pathname === '/api/movements') return send(response, 200, movements());
    if (request.method === 'GET' && url.pathname === '/api/summary') { const all = products(); return send(response, 200, { timestamp: new Date().toISOString(), lowStock: all.filter(product => product.quantity <= product.minQuantity), recentMovements: movements() }); }
    if (request.method === 'POST' && url.pathname === '/api/products') { const body = await readBody(request); validateProduct(body); const result = db.prepare('INSERT INTO products (name, sku, price_cents, quantity, min_quantity, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(String(body.name).trim(), String(body.sku).trim().toUpperCase(), Math.round(Number(body.price) * 100), Number(body.quantity), Number(body.minQuantity), new Date().toISOString()); return send(response, 201, productShape(db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid))); }
    const productMatch = url.pathname.match(/^\/api\/products\/(\d+)$/);
    if (productMatch && request.method === 'PUT') { const body = await readBody(request); validateProduct(body); const id = Number(productMatch[1]); const result = db.prepare('UPDATE products SET name = ?, sku = ?, price_cents = ?, quantity = ?, min_quantity = ? WHERE id = ?').run(String(body.name).trim(), String(body.sku).trim().toUpperCase(), Math.round(Number(body.price) * 100), Number(body.quantity), Number(body.minQuantity), id); if (!result.changes) return send(response, 404, { error: 'Produto não encontrado.' }); return send(response, 200, productShape(db.prepare('SELECT * FROM products WHERE id = ?').get(id))); }
    if (productMatch && request.method === 'DELETE') { const result = db.prepare('DELETE FROM products WHERE id = ?').run(Number(productMatch[1])); if (!result.changes) return send(response, 404, { error: 'Produto não encontrado.' }); return send(response, 204, {}); }
    if (request.method === 'POST' && url.pathname === '/api/movements') return send(response, 201, createMovement(parseMovement(await readBody(request))));
    const movementMatch = url.pathname.match(/^\/api\/movements\/(\d+)$/);
    if (movementMatch && request.method === 'PUT') { const updated = updateMovement(Number(movementMatch[1]), parseMovement(await readBody(request))); return updated ? send(response, 200, updated) : send(response, 404, { error: 'Movimentação não encontrada.' }); }
    if (movementMatch && request.method === 'DELETE') return deleteMovement(Number(movementMatch[1])) ? send(response, 204, {}) : send(response, 404, { error: 'Movimentação não encontrada.' });
    return send(response, 404, { error: 'Rota não encontrada.' });
  } catch (error) { return send(response, 400, { error: errorMessage(error) }); }
}

const port = Number(process.env.PORT ?? 8787);
createServer((request, response) => { void handler(request, response); }).listen(port, () => console.log(`Stock Lab API: http://localhost:${port}/api`));
