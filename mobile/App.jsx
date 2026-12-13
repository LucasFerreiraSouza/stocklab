import React, { useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { printToFileAsync } from 'expo-print';
import { deleteAsync, EncodingType, StorageAccessFramework } from 'expo-file-system/legacy';
import { stockReportHtml } from './stockReport.mjs';

const tabs = [['summary', 'Resumo'], ['products', 'Produtos'], ['movements', 'Movimentações']];
const productFields = [['name', 'Nome'], ['sku', 'SKU'], ['price', 'Preço'], ['quantity', 'Quantidade'], ['minQuantity', 'Estoque mínimo']];
const cleanProduct = { name: '', sku: '', price: '0', quantity: '0', minQuantity: '0' };
const cleanMovement = { productId: null, quantity: '1', type: 'IN', reason: '' };
const direction = type => type === 'IN' ? 'Entrada' : 'Saída';
const apiDefault = process.env.EXPO_PUBLIC_STOCK_LAB_API_URL ?? (Platform.OS === 'android' ? 'http://10.0.2.2:8787/api' : 'http://127.0.0.1:8787/api');

function Button({ title, onPress, secondary = false, disabled = false }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} onPress={onPress} disabled={disabled}
    style={({ pressed }) => [styles.button, secondary && styles.secondary, (pressed || disabled) && styles.dim]}>
    <Text style={secondary ? styles.secondaryText : styles.buttonText}>{title}</Text>
  </Pressable>;
}

function Field({ label, value, onChange, ...props }) {
  return <View style={styles.field}><Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={label} value={String(value ?? '')} onChangeText={onChange} style={styles.input} {...props} />
  </View>;
}

function Screen() {
  const [api, setApi] = useState(apiDefault);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [tab, setTab] = useState('summary');
  const [products, setProducts] = useState([]);
  const [movements, setMovements] = useState([]);
  const [summaryTimestamp, setSummaryTimestamp] = useState('');
  const [product, setProduct] = useState(null);
  const [movement, setMovement] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [reportDirectory, setReportDirectory] = useState(null);

  async function request(path, { method = 'GET', body, authorization = token } = {}) {
    const base = api.trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[^\s@]+\/api$/i.test(base)) throw new Error('Informe o endereço HTTP ou HTTPS terminado em /api.');
    const response = await fetch(base + path, { method,
      headers: { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }), ...(authorization && { Authorization: 'Bearer ' + authorization }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    const payload = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) {
      if (response.status === 401 && authorization) setToken('');
      throw new Error(payload?.error ?? 'A API retornou HTTP ' + response.status + '.');
    }
    return payload;
  }
  async function refresh(authorization = token) {
    const [items, summary] = await Promise.all([request('/products', { authorization }), request('/summary', { authorization })]);
    setProducts(items);
    setMovements(summary.recentMovements);
    setSummaryTimestamp(summary.timestamp);
  }
  async function run(action) {
    if (busy) return;
    setBusy(true); setNotice('');
    try { await action(); } catch (error) { setNotice(error.message); } finally { setBusy(false); }
  }
  async function signIn() {
    const { token: next } = await request('/auth/login', { method: 'POST', body: { email: email.trim(), password } });
    setPassword('');
    await refresh(next);
    setToken(next); setTab('summary');
  }


  async function exportStockPdf() {
    let directory = reportDirectory;
    if (!directory) {
      const permission = await StorageAccessFramework.requestDirectoryPermissionsAsync();
      if (!permission.granted) return;
      directory = permission.directoryUri;
      setReportDirectory(directory);
    }
    const [items, summary] = await Promise.all([request('/products'), request('/summary')]);
    setProducts(items);
    setMovements(summary.recentMovements);
    setSummaryTimestamp(summary.timestamp);
    const { uri, base64 } = await printToFileAsync({ html: stockReportHtml(items, summary.timestamp), base64: true });
    const name = 'stock-lab-' + new Date().toISOString().replace(/[:.]/g, '-');
    let destination;
    try {
      if (!base64) throw new Error('O Android não retornou o PDF gerado.');
      destination = await StorageAccessFramework.createFileAsync(directory, name, 'application/pdf');
      await StorageAccessFramework.writeAsStringAsync(destination, base64, { encoding: EncodingType.Base64 });
      setNotice('PDF salvo na pasta escolhida.');
    } catch (error) {
      setReportDirectory(null);
      if (destination) await deleteAsync(destination, { idempotent: true }).catch(() => {});
      throw error;
    } finally {
      await deleteAsync(uri, { idempotent: true }).catch(() => {});
    }
  }
  async function signOut() {
    try { await request('/auth/logout', { method: 'POST' }); }
    finally { setToken(''); setProducts([]); setMovements([]); setProduct(null); setMovement(null); }
  }
  async function saveProduct() {
    const { id, name, sku, price, quantity, minQuantity } = product;
    if (![price, quantity, minQuantity].every(value => String(value).trim())) throw new Error('Preencha os valores do produto.');
    await request(id ? '/products/' + id : '/products', { method: id ? 'PUT' : 'POST', body: { name, sku, price: Number(String(price).replace(',', '.')), quantity: Number(quantity), minQuantity: Number(minQuantity) } });
    setProduct(null); await refresh(); setNotice('Produto salvo.');
  }
  async function saveMovement() {
    const { id, productId, quantity, type, reason } = movement;
    if (!productId) throw new Error('Selecione um produto.');
    await request(id ? '/movements/' + id : '/movements', { method: id ? 'PUT' : 'POST', body: { productId, quantity: Number(quantity), type, reason } });
    setMovement(null); await refresh(); setNotice('Movimentação salva.');
  }
  function remove(path, message) {
    Alert.alert('Confirmar exclusão', message, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Excluir', style: 'destructive', onPress: () => void run(async () => {
        await request(path, { method: 'DELETE' }); await refresh(); setNotice('Registro excluído.');
      }) },
    ]);
  }

  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.header}><Text style={styles.brand}>Stock Lab</Text><Text style={styles.subtitle}>Controle de estoque</Text></View>
        {busy && <ActivityIndicator accessibilityLabel="Carregando" />}
        {notice ? <Text accessibilityLiveRegion="polite" style={styles.notice}>{notice}</Text> : null}
        {!token ? <View style={styles.card}>
          <Text style={styles.heading}>Entrar</Text>
          <Field label="Endereço da API" value={api} onChange={setApi} autoCapitalize="none" keyboardType="url" editable={!busy} />
          <Field label="E-mail" value={email} onChange={setEmail} autoCapitalize="none" keyboardType="email-address" editable={!busy} />
          <Field label="Senha" value={password} onChange={setPassword} secureTextEntry editable={!busy} />
          <Button title="Entrar" onPress={() => void run(signIn)} disabled={busy || !email.trim() || !password} />
        </View> : <>
          <View style={styles.row}>
            {tabs.map(([value, title]) => <Button key={value} title={title} secondary={tab !== value} disabled={busy} onPress={() => { setTab(value); setNotice(''); }} />)}
            <Button title="Sair" secondary disabled={busy} onPress={() => void run(signOut)} />
          </View>
          {tab === 'summary' && <View style={styles.card}>
            <Text style={styles.heading}>Resumo do estoque</Text>
            <Text>Gerado em: <Text testID="summary-timestamp">{summaryTimestamp}</Text></Text>
            <Text>Produtos cadastrados · {products.length}</Text>
            <Text>Unidades em estoque · {products.reduce((total, item) => total + item.quantity, 0)}</Text>
            <Text style={styles.label}>Estoque baixo</Text>
            {products.filter(item => item.quantity <= item.minQuantity).map(item => <Text key={item.id}>{item.name} · {item.quantity} de {item.minQuantity}</Text>)}
            <Button title="Atualizar estoque" secondary disabled={busy} onPress={() => void run(() => refresh())} />
            {Platform.OS === 'android' && <Button title="Exportar PDF" disabled={busy} onPress={() => void run(exportStockPdf)} />}
          </View>}
          {tab === 'products' && <>
            <View style={styles.row}><Text style={styles.heading}>Produtos</Text><Button title="Novo produto" disabled={busy} onPress={() => setProduct({ ...cleanProduct })} /></View>
            {product && <View style={styles.card}>
              <Text style={styles.heading}>{product.id ? 'Editar produto' : 'Cadastrar produto'}</Text>
              {productFields.map(([key, label], index) => <Field key={key} label={label} value={product[key]} editable={!busy}
                keyboardType={index > 1 ? 'decimal-pad' : 'default'} onChange={value => setProduct(current => ({ ...current, [key]: value }))} />)}
              <View style={styles.row}><Button title="Salvar produto" disabled={busy} onPress={() => void run(saveProduct)} />
                <Button title="Cancelar" secondary disabled={busy} onPress={() => setProduct(null)} /></View>
            </View>}
            {!products.length && <Text>Nenhum produto cadastrado.</Text>}
            {products.map(item => <View key={item.id} style={styles.card}>
              <Text style={styles.label}>{item.name}</Text><Text>{item.sku} · {item.quantity} em estoque</Text>
              <Text>{item.price.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}</Text>
              <View style={styles.row}><Button title={'Editar ' + item.name} secondary disabled={busy} onPress={() => setProduct(item)} />
                <Button title={'Excluir ' + item.name} secondary disabled={busy} onPress={() => remove('/products/' + item.id, 'Excluir ' + item.name + '?')} /></View>
            </View>)}
          </>}
          {tab === 'movements' && <>
            <View style={styles.row}><Text style={styles.heading}>Movimentações</Text><Button title="Nova movimentação" disabled={busy || !products.length} onPress={() => setMovement({ ...cleanMovement })} /></View>
            {movement && <View style={styles.card}>
              <Text style={styles.label}>Produto · {products.find(item => item.id === movement.productId)?.name ?? 'Selecione'}</Text>
              <View style={styles.row}>{products.map(item => <Button key={item.id} title={item.name} secondary={movement.productId !== item.id} disabled={busy} onPress={() => setMovement(current => ({ ...current, productId: item.id }))} />)}</View>
              <View style={styles.row}>{['IN', 'OUT'].map(type => <Button key={type} title={direction(type)} secondary={movement.type !== type} disabled={busy} onPress={() => setMovement(current => ({ ...current, type }))} />)}</View>
              <Field label="Quantidade" value={movement.quantity} onChange={quantity => setMovement(current => ({ ...current, quantity }))} keyboardType="number-pad" editable={!busy} />
              <Field label="Motivo" value={movement.reason} onChange={reason => setMovement(current => ({ ...current, reason }))} editable={!busy} />
              <View style={styles.row}><Button title="Salvar movimentação" disabled={busy} onPress={() => void run(saveMovement)} />
                <Button title="Cancelar" secondary disabled={busy} onPress={() => setMovement(null)} /></View>
            </View>}
            {!movements.length && <Text>Nenhuma movimentação registrada.</Text>}
            {movements.map(item => <View key={item.id} style={styles.card}>
              <Text style={styles.label}>{direction(item.type)} · {item.productName}</Text><Text>{item.quantity} unidade(s) · {item.reason}</Text>
              <View style={styles.row}><Button title="Editar movimentação" secondary disabled={busy} onPress={() => setMovement(item)} />
                <Button title="Excluir movimentação" secondary disabled={busy} onPress={() => remove('/movements/' + item.id, 'O estoque será recalculado. Continuar?')} /></View>
            </View>)}
          </>}
        </>}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

export default function App() { return <SafeAreaProvider><Screen /></SafeAreaProvider>; }

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#f4f6fa' },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: 20, gap: 14 },
  header: { backgroundColor: '#111827', borderRadius: 14, padding: 22 },
  brand: { color: '#fff', fontSize: 33, fontWeight: '800' },
  subtitle: { color: '#cbd5e1', marginTop: 5 },
  heading: { fontSize: 22, fontWeight: '700', color: '#111827' },
  card: { padding: 17, borderRadius: 12, backgroundColor: '#fff', gap: 10 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  field: { gap: 5 },
  label: { fontWeight: '700', color: '#111827' },
  input: { backgroundColor: '#fff', borderColor: '#8793a7', borderWidth: 1, borderRadius: 8, paddingHorizontal: 12, minHeight: 46, color: '#111827' },
  button: { paddingHorizontal: 12, paddingVertical: 10, minHeight: 44, justifyContent: 'center', borderRadius: 8, backgroundColor: '#254cd5' },
  buttonText: { color: '#fff', fontWeight: '700' },
  secondary: { backgroundColor: '#e5eaf4' },
  secondaryText: { color: '#18243b', fontWeight: '700' },
  dim: { opacity: 0.55 },
  notice: { backgroundColor: '#e5eaf4', padding: 12, borderRadius: 8, color: '#18243b' },
});
