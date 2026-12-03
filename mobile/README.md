# Stock Lab Mobile

Aplicativo React Native para Android e iOS que usa a API existente do Stock Lab. Inclui login, resumo do estoque, produtos e movimentações. Produtos e movimentações podem ser criados, editados e excluídos.

Na raiz do Stock Lab, inicie a API com `node server/index.mjs`. No diretório `mobile`, instale as dependências com `npm install` e execute `npm run android` em um ambiente com o SDK Android configurado. Para iOS, execute `npm run ios` no macOS com o Xcode.

O emulador Android usa `http://10.0.2.2:8787/api` por padrão. Para um aparelho de teste, informe na tela de login o endereço da API na rede local. Também é possível definir `EXPO_PUBLIC_STOCK_LAB_API_URL` antes de iniciar o Metro. Use uma conta de teste e HTTPS quando a API estiver fora do ambiente local.
