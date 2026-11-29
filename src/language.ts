import { createContext, useContext } from 'react';

export type Language = 'pt-BR' | 'en';
const languageKey = 'stock-lab-language';

export const english = {
  "JABUTI QA · PROJETO DE TESTE": "JABUTI QA · TEST PROJECT",
  "Entrar no Stock Lab": "Sign in to Stock Lab",
  "Use sua conta de teste para acessar o estoque e gravar fluxos reais.": "Use your test account to access inventory and record real workflows.",
  "E-mail": "Email",
  "Senha": "Password",
  "seu@email.com": "you@example.com",
  "Sua senha": "Your password",
  "Entrando...": "Signing in…",
  "Entrar": "Sign in",
  "Mini sistema de estoque para gravar e reproduzir fluxos reais.": "Inventory system for recording and replaying real workflows.",
  "Sair": "Sign out",
  "Navegação principal": "Main navigation",
  "Resumo": "Summary",
  "Produtos": "Products",
  "Movimentações": "Movements",
  "Fechar aviso": "Dismiss message",
  "Carregando estoque...": "Loading inventory…",
  "Stock Lab · dados locais para validação do Jabuti QA": "Stock Lab · local data for Jabuti QA validation",
  "CADASTRO": "CATALOG",
  "Cadastre produtos, defina preço e configure o estoque mínimo.": "Add products, set prices and configure minimum stock.",
  "Nome": "Name",
  "Ex.: Teclado mecânico": "E.g. Mechanical keyboard",
  "Ex.: TEC-001": "E.g. KEY-001",
  "Preço": "Price",
  "Quantidade inicial": "Initial quantity",
  "Estoque mínimo": "Minimum stock",
  "Salvar produto": "Save product",
  "Cadastrar produto": "Add product",
  "Cancelar": "Cancel",
  "Produtos cadastrados": "Registered products",
  "Buscar por nome ou SKU...": "Search by name or SKU…",
  "Buscar produtos": "Search products",
  "Produto": "Product",
  "Estoque": "Stock",
  "Mínimo": "Minimum",
  "Ações": "Actions",
  "ESTOQUE BAIXO": "LOW STOCK",
  "Editar": "Edit",
  "Excluir": "Delete",
  "Nenhum produto encontrado.": "No products found.",
  "Produto atualizado.": "Product updated.",
  "Produto cadastrado.": "Product added.",
  "Produto excluído.": "Product deleted.",
  "OPERAÇÃO": "OPERATIONS",
  "Registre entradas e saídas com quantidade e motivo.": "Record stock entries and exits with a quantity and a reason.",
  "Tipo": "Type",
  "Saída": "Stock out",
  "Entrada": "Stock in",
  "Quantidade": "Quantity",
  "Motivo": "Reason",
  "Ex.: venda, reposição ou ajuste": "E.g. sale, restock or adjustment",
  "Salvar movimentação": "Save movement",
  "Registrar movimentação": "Record movement",
  "Histórico recente": "Recent activity",
  "Data": "Date",
  "Nenhuma movimentação registrada.": "No movements recorded.",
  "Movimentação atualizada e estoque recalculado.": "Movement updated and stock recalculated.",
  "Movimentação registrada.": "Movement recorded.",
  "Movimentação excluída e estoque revertido.": "Movement deleted and stock reverted.",
  "VISÃO GERAL": "OVERVIEW",
  "Resumo do estoque": "Inventory summary",
  "Veja rapidamente os riscos e as movimentações mais recentes.": "See stock risks and the latest movements at a glance.",
  "Exportar CSV": "Export CSV",
  "Exportar PDF": "Export PDF",
  "Itens em estoque": "Items in stock",
  "Estoque baixo": "Low stock",
  "Itens com estoque baixo": "Low-stock items",
  "Ver produtos": "View products",
  "Nenhum item abaixo do mínimo.": "No items below minimum stock.",
  "Ver movimentações": "View movements",
  "Não foi possível concluir a operação.": "Could not complete the operation.",
  "API indisponível.": "API unavailable.",
  "Não foi possível entrar.": "Could not sign in.",
  "Excluir {product}?": "Delete {product}?",
  "Excluir a movimentação de {product}? O estoque será revertido.": "Delete the movement for {product}? Stock will be reverted.",
  "{quantity} em estoque": "{quantity} in stock",
  "{quantity} de {minimum} mínimos": "{quantity} out of {minimum} minimum",
  "{quantity} unidade(s)": "{quantity} unit(s)",
} as const;

type Message = keyof typeof english;
type Values = Record<string, string | number>;

export function translate(language: Language, message: Message, values: Values = {}) {
  const text = language === 'en' ? english[message] : message;
  return text.replace(/\{(\w+)\}/g, (placeholder, key: string) => String(values[key] ?? placeholder));
}

export function getLanguage(): Language {
  if (window.stockLabDesktop) return 'pt-BR';
  return window.localStorage.getItem(languageKey) === 'en' ? 'en' : 'pt-BR';
}

export function saveLanguage(language: Language) {
  window.localStorage.setItem(languageKey, language);
}

export const LanguageContext = createContext<Language>('pt-BR');

export function useText() {
  const language = useContext(LanguageContext);
  return (message: Message, values?: Values) => translate(language, message, values);
}
