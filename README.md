# Jabuti QA · Stock Lab

Mini sistema de estoque separado do mock principal para o Jabuti QA testar na prática. A mesma interface funciona em web desktop, web mobile e dentro de uma janela Electron.

## Telas

- **Resumo**: indicadores, estoque baixo e histórico recente.
- **Produtos**: cadastro, edição, exclusão, busca, preço não negativo e estoque mínimo.
- **Movimentações**: entrada/saída, motivo, edição, exclusão e bloqueio de saída maior que o saldo disponível.
- **Exportações**: CSV baixável e relatório pronto para salvar como PDF pelo navegador.

## Executar web

Em dois terminais, a partir desta pasta:

```bash
npm run api
npm run dev
```

Abra `http://localhost:5174`. O banco SQLite local é criado em `server/stock-lab.sqlite` na primeira execução.

## Executar desktop em desenvolvimento

Com a API e o Vite em execução:

```bash
npm run desktop
```

O Electron abre a mesma aplicação React em uma janela desktop. Para apontar para outra URL, use `STOCK_LAB_URL`.

## Gerar instalador do Windows

Instale as dependências uma vez e gere o setup:

```bash
npm install
npm run package:win
```

O instalador será criado em `release/Stock-Lab-Setup-0.1.0.exe`. Ele instala o Stock Lab, cria um atalho na área de trabalho e inicializa automaticamente a API local e o SQLite ao abrir o aplicativo. Os dados persistem no diretório de dados do usuário do Windows.

Para gerar uma versão portátil sem instalador:

```bash
npm run package:portable
```

## Persistência

SQLite é o armazenamento local funcional deste primeiro protótipo, usando `node:sqlite`, sem serviço externo. MongoDB fica reservado para a próxima etapa do back-end; a API já está isolada para que o armazenamento possa ser trocado sem alterar os fluxos de teste.

## Fluxo ideal para o Jabuti QA

1. Abrir Produtos e cadastrar `Cabo USB`, SKU `CAB-001`, preço `29.90`, quantidade `10`, mínimo `3`.
2. Abrir Movimentações e registrar uma saída de `2` unidades com motivo `venda`.
3. Voltar ao Resumo e conferir o saldo e o histórico.
4. Tentar saída maior que o estoque para validar a mensagem de erro.
5. Editar o produto com preço negativo para validar a regra de cadastro.

## Exportações

Na tela **Resumo**, `Exportar CSV` baixa produtos e movimentações recentes em formato compatível com Excel. `Exportar PDF` abre a versão de impressão do relatório; no diálogo do navegador, escolha **Salvar como PDF**.
