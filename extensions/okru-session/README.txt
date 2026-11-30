COOFRAME — SESSÃO DO OK.RU NO CHROME

Instalação única:
1. No Chrome, abra chrome://extensions.
2. Ative Modo do desenvolvedor.
3. Clique em Carregar sem compactação.
4. Selecione esta pasta (a pasta que contém manifest.json).
5. Atualize o portal em http://127.0.0.1:5000 ou http://localhost:5000.

Uso:
1. Entre no OK.ru em uma aba normal deste mesmo perfil do Chrome.
2. Entre com o acesso administrativo do Cooframe.
3. No painel Conta do OK.ru, clique em Usar sessão do Chrome.
4. Aguarde Conta conectada. A sessão é validada pelo servidor antes de ser salva.

Permissões e funcionamento:
- A permissão cookies e o acesso a https://*.ok.ru permitem ler a sessão do OK.ru.
- A extensão só lê cookies após um clique real no botão do portal.
- Somente cookies do OK.ru são enviados ao portal local na porta 5000.
- As abas em outros sites e outras portas locais não podem solicitar importação.
- Não há servidor externo, telemetria, sincronização ou download de cookies.
- A extensão não modifica cookies do Chrome nem pede a senha do OK.ru.
- A sessão existente no portal só é substituída se a nova sessão for validada.
- Não funciona em janela anônima. Use o perfil em que você entrou no OK.ru.

Se o Chrome bloquear a instalação por política da organização, use Entrar no
OK.ru ou a importação manual de arquivo, já disponíveis no portal.

Para outra porta, ajuste as duas listas PORTAL_ORIGINS/origins em background.js
e content.js e recarregue a extensão. Elas precisam apontar para o mesmo portal.
