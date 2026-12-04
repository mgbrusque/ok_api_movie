# OK API Movie

Aplicação Flask para pesquisar vídeos do OK.ru, reproduzi-los no navegador e enriquecer os resultados com metadados do TMDB ou IMDb. A página pública continua disponível sem conta; um login administrativo opcional libera a consulta de resoluções reais e o envio ao JDownloader.

## Funcionalidades

- Busca pela interface web do OK.ru ou por um catálogo PostgreSQL local.
- Player incorporado, seleção de qualidade e download com `yt-dlp`.
- Login administrativo de usuário único com sessão, proteção CSRF e limite de tentativas.
- Detecção das resoluções realmente disponíveis, incluindo 1440p e 2160p/4K quando a origem oferecer esses formatos.
- Envio autenticado ao MyJDownloader e início automático do download.
- Metadados localizados em `pt-BR`, `es-ES` e `en-US` via TMDB, com fallback IMDb.
- Interface responsiva, tema claro/escuro, filtros e fallback para miniaturas quebradas.

## Requisitos

- Python 3.11 ou mais recente.
- Docker com o plugin Compose para a instalação recomendada no CasaOS.
- PostgreSQL somente para a fonte `Banco`, o cache de metadados e os scrapers.
- Uma conta MyJDownloader somente para o botão de envio ao servidor.
- Chrome/Chromium somente para os scrapers que precisarem criar ou renovar cookies.

## Instalação

```bash
git clone https://github.com/mgbrusque/ok_api_movie.git
cd ok_api_movie
python -m venv .venv
```

Ative o ambiente virtual:

```powershell
# Windows PowerShell
.\.venv\Scripts\Activate.ps1
```

```bash
# Linux/macOS
source .venv/bin/activate
```

Instale as dependências e crie o arquivo local de configuração:

```bash
pip install -r requirements.txt
cp .env.example .env
```

No Windows, o último comando pode ser substituído por `Copy-Item .env.example .env`.

## Configuração

O arquivo `.env` é ignorado pelo Git. Preencha apenas os grupos de recursos que pretende usar; consulte [`.env.example`](.env.example) para a lista completa.

### Página pública e metadados

As buscas pela fonte `API` funcionam sem PostgreSQL. Para metadados do TMDB, configure ao menos uma das opções:

```dotenv
KEY_API_TMDB=
TOKEN_API_TMDB=
```

Para usar a fonte `Banco`, o cache e os scrapers, configure PostgreSQL e aplique [`schema.sql`](schema.sql):

```dotenv
DB_HOST=localhost
DB_DATABASE=ok_api_movie
DB_USER=ok_api_movie
DB_PASSWORD=
DB_PORT=5432
```

```bash
psql -d ok_api_movie -f schema.sql
```

### Login administrativo

Gere o hash sem exibir a senha no terminal e crie uma chave de sessão persistente:

```bash
python -c "from getpass import getpass; from werkzeug.security import generate_password_hash; print(generate_password_hash(getpass('Senha: ')))"
python -c "import secrets; print(secrets.token_hex(32))"
```

Coloque os resultados no `.env`:

```dotenv
APP_ADMIN_USERNAME=admin
APP_ADMIN_PASSWORD_HASH=
FLASK_SECRET_KEY=
ADMIN_SESSION_HOURS=12
ADMIN_LOGIN_MAX_ATTEMPTS=5
ADMIN_LOGIN_WINDOW_MINUTES=15
SESSION_COOKIE_SECURE=false
```

Use `SESSION_COOKIE_SECURE=false` apenas em HTTP local. Em produção atrás de HTTPS, use `true`. Depois de alterar o hash ou a chave, reinicie a aplicação; sessões antigas deixam de ser válidas.

O bloqueio de login é mantido em memória por processo. Para várias réplicas ou proteção persistente, complemente-o no proxy reverso ou use um limitador com armazenamento compartilhado.

### MyJDownloader

Conecte primeiro o JDownloader à sua conta em **Configurações > My.JDownloader** e use exatamente o mesmo nome do dispositivo no `.env`:

```dotenv
MYJD_EMAIL=
MYJD_PASSWORD=
MYJD_DEVICE=nome-do-dispositivo
MYJD_DOWNLOAD_FOLDER=/output
JDOWNLOADER_WEB_URL=https://jdownloader.example.com/
```

`MYJD_DOWNLOAD_FOLDER` é o caminho visto de dentro do container. Em CasaOS/Docker, mapeie uma pasta do host para esse destino. `JDOWNLOADER_WEB_URL` é opcional e apenas controla o link **Abrir JDownloader**; autenticação HTTP Basic ou outra proteção do Nginx continua sendo responsabilidade do proxy.

No primeiro envio, a aplicação cria ou atualiza uma regra `DIRECTHTTP` chamada `Cooframe OK CDN`, restrita a subdomínios `okcdn.ru`, para repassar o `User-Agent` exigido pelo CDN. As demais regras do JDownloader são preservadas.

## Instalar no CasaOS

O CasaOS é a hospedagem recomendada para o painel administrativo e o JDownloader. Diferentemente da Vercel, o container permanece ativo e o Gunicorn pode aguardar a extração e o LinkGrabber.

### Opção 1: construir no próprio servidor

Abra o terminal do servidor CasaOS e execute:

```bash
cd /DATA/AppData
git clone https://github.com/mgbrusque/ok_api_movie.git
cd ok_api_movie
cp .env.example .env
mkdir -p data
```

Edite `.env`, configure as credenciais e, em produção HTTPS, ajuste pelo menos:

```dotenv
APP_PORT=5000
APP_DATA_DIR=/DATA/AppData/ok_api_movie/data
PUID=1000
PGID=1000
SESSION_COOKIE_SECURE=true
GUNICORN_WORKERS=1
GUNICORN_THREADS=4
GUNICORN_TIMEOUT=300
```

Garanta que o usuário do container possa gravar os cookies e artefatos persistentes e suba a aplicação:

```bash
sudo chown -R 1000:1000 /DATA/AppData/ok_api_movie/data
docker compose up -d --build
docker compose ps
docker compose logs -f app
```

A interface ficará em `http://IP_DO_CASAOS:5000`. No CasaOS, você pode criar um ícone em **Instalação personalizada** apontando a Web UI para essa porta; o container já estará sendo gerenciado pelo Docker Compose.

### Opção 2: imagem pronta do GitHub

O workflow `Container` publica imagens `amd64` e `arm64` no GitHub Container Registry. Depois da primeira publicação, defina a visibilidade do pacote como pública e use:

```bash
docker compose -f compose.casaos.yml pull
docker compose -f compose.casaos.yml up -d
```

O arquivo `compose.casaos.yml` também pode ser usado como base na instalação personalizada do CasaOS. Ele usa a imagem `ghcr.io/mgbrusque/ok_api_movie:latest` e o diretório `/DATA/AppData/ok_api_movie/data` quando `APP_DATA_DIR` não for informado.

### Proxy reverso e JDownloader

No Nginx, encaminhe o domínio da aplicação para `http://IP_DO_CASAOS:5000` e mantenha HTTPS ativo. O JDownloader pode continuar em seu próprio container e domínio protegido.

O OK API Movie usa a API em nuvem do MyJDownloader, portanto não exponha a porta `3129` e não é necessário colocar os dois containers na mesma rede. `MYJD_DOWNLOAD_FOLDER=/output` continua representando o caminho dentro do container do JDownloader; o container desta aplicação não precisa montar a pasta dos filmes.

O volume `/data` preserva `okru_cookies.json` e artefatos dos scrapers. Chromium e Chromedriver já estão incluídos na imagem e são configurados automaticamente pelo Compose.

### Atualizar no CasaOS

Para uma instalação construída no servidor:

```bash
cd /DATA/AppData/ok_api_movie
git pull --ff-only
docker compose up -d --build
```

Para a imagem pronta:

```bash
docker compose -f compose.casaos.yml pull
docker compose -f compose.casaos.yml up -d
```

## Executar

Desenvolvimento local:

```bash
python app.py
# http://127.0.0.1:5000
```

Produção Linux com Gunicorn:

```bash
gunicorn --config gunicorn.conf.py app:app
```

Produção Windows com Waitress:

```powershell
waitress-serve --listen=0.0.0.0:5000 app:app
```

Use HTTPS no proxy reverso, mantenha `.env` fora da imagem pública e não exponha diretamente as portas internas do JDownloader.

## Como usar

1. Pesquise e abra um filme normalmente; isso não exige login.
2. Clique em **Login** para liberar o painel administrativo.
3. Clique em **Verificar resoluções**. A lista mostra somente formatos detectados na origem; 4K aparece como `2160p` quando existir.
4. Escolha o formato e clique em **Enviar ao JDownloader**.

As rotas `/admin/formats/<id>` e `/admin/jdownloader` exigem sessão administrativa. O envio também exige o token CSRF da sessão.

## Scrapers opcionais

- `python get_filmes.py`: Selenium, útil quando é necessário um navegador completo.
- `python get_filmes_requests.py`: fluxo principal por HTTP; pode abrir Chrome automaticamente para obter cookies quando eles não existem ou expiraram.

Configure `OKRU_EMAIL`, `OKRU_PASSWORD` e as opções `OKRU_*` no `.env`. Nunca versione cookies, credenciais, `.wdm` ou artefatos de execução.

### Login oficial do OK.ru na Vercel

O fluxo publicado usa OAuth OK para sites externos: o visitante clica em
**Entrar com OK.ru**, autoriza no próprio OK.ru e volta ao Cooframe. Não exige
extensão, cookies exportados ou Chrome no servidor. O login pessoal não concede
acesso administrativo ao JDownloader.

**Limitação atual:** OAuth confirma a identidade e concede autorização para a
API oficial. Ele não produz os cookies de `web-api/v2/video/fetchSearchResult`.
Ainda não foi validado um método oficial equivalente para pesquisar vídeos de
amigos. Por isso, a busca continua pública mesmo após o login; a interface informa
isso e o backend rejeita a tentativa de tratar o token como uma sessão desse
endpoint interno. Nenhum token OAuth é enviado a ele.

Para ativar em `https://miseriaflix.vercel.app/`:

1. Confira suas aplicações em `https://ok.ru/vitrine/myuploaded` ou siga
   [o cadastro oficial](https://apiok.ru/en/dev/app/create). Será necessária uma
   aplicação do tipo External com a plataforma OAuth habilitada.
2. Cadastre exatamente este endereço na lista de URLs de retorno:
   `https://miseriaflix.vercel.app/auth/okru/callback`.
3. Nas variáveis do projeto na Vercel, configure:

```dotenv
OKRU_OAUTH_CLIENT_ID=ID_da_aplicacao
OKRU_OAUTH_APPLICATION_KEY=chave_publica_da_aplicacao
OKRU_OAUTH_CLIENT_SECRET=chave_secreta_da_aplicacao
OKRU_OAUTH_REDIRECT_URI=https://miseriaflix.vercel.app/auth/okru/callback
FLASK_SECRET_KEY=segredo_aleatorio_estavel
```

O e-mail e a senha da conta do OK.ru não substituem essas chaves. Guarde a chave
secreta apenas nas variáveis da Vercel. Para gerar uma chave estável do Flask:

```bash
python -c "import secrets; print(secrets.token_hex(32))"
```

Depois de cadastrar as variáveis, faça um novo deploy. Sem elas o portal informa
que o login ainda não está disponível, sem iniciar um redirecionamento inválido.
O callback precisa ser do mesmo domínio em que o visitante iniciou o login;
deploys de preview não usam o callback de produção automaticamente.

A integração pede apenas `VALUABLE_ACCESS`, o acesso básico à API oficial.
Caso o OK.ru exija habilitação desse direito para a aplicação, siga o processo
de [solicitação de permissões](https://id.vk.ru/about/business/go/docs/ru/vkid/latest/oauth/oauth-ok/permissions).
Não são solicitados e-mail, telefone nem permissão de publicação.

Cada visitante tem sua própria autorização, cifrada com Fernet dentro da sessão
HttpOnly e assinada do Flask, usando a chave estável da aplicação. O fluxo valida
`state`, tem prazo de conclusão, verifica a identidade por `users.getCurrentUser`
e renova o token quando necessário. Não depende de arquivos locais ou memória
de uma instância da função. A troca da chave do Flask ou das chaves OAuth invalida
as autorizações existentes.

A fonte API mantém os campos originais e acrescenta `height`, `width`,
`totalViews`, `likesCount` e `durationMs`; `duration` continua formatado para os
cards. `nextOffset` conta as linhas recebidas antes da remoção de duplicados e
`hasMore` encerra a paginação. Não foram acrescentados filtros locais.

As ferramentas antigas de Chrome e importação de cookies permanecem apenas
como utilitários de desenvolvimento. As rotas correspondentes ficam desativadas
por padrão e são sempre bloqueadas quando `VERCEL` está definido, mesmo que
`OKRU_ENABLE_LOCAL_TOOLS=1`. Não aparecem no fluxo público e os arquivos de
extensão, scripts e perfis locais são excluídos do deploy por `.vercelignore`.

## MisériaFlix TV — React e webOS

A interface independente em `/tv` usa React e TypeScript, compartilha o backend
Flask e pesquisa somente vídeos da API pública. Não exige PostgreSQL, login
administrativo nem OAuth. Não oferece fonte Banco ou filtro HD. A página `/`
continua sendo a interface de computador e celular.

O build usa Chromium 68 como alvo de JavaScript e CSS, para abranger o webOS 5
da LG CX e o webOS 6 da LG C1. A TV identificada nos testes é uma OLED55CXPSA,
com webOS 5.6.2 e Chromium 68. A reprodução de cada formato depende do aparelho.

### Testar no notebook

Com as dependências Python instaladas, use Node.js 22.12+ ou 24 para compilar:

```powershell
npm --prefix tv ci
npm --prefix tv run build
python -m waitress --listen=127.0.0.1:5000 app:app
```

Abra [MisériaFlix TV local](http://127.0.0.1:5000/tv). Se o Flask já estiver
rodando nessa porta, basta compilar e recarregar a página.

- Digite no campo de busca e pressione Enter; use as setas e Enter nos cards.
- O primeiro atalho, “Explorar filmes por ano”, permite escolher década, ano e
  idioma pelo controle. Escolher dublado ou legendado já pesquisa, preenchendo
  o campo com algo como “1995 dublado”. Esc/Voltar retorna uma etapa e Fechar
  cancela sem alterar a pesquisa anterior. Anos posteriores ao atual não aparecem.
- As sugestões contextuais abaixo do campo oferecem ideias como “Dublagem
  clássica” e adaptam um ano ou título para buscas dubladas, legendadas ou por
  episódio. Selecione uma com OK/Enter para preencher o campo e pesquisar.
  Elas desaparecem ao pesquisar e reaparecem ao voltar ao campo. São geradas
  localmente, sem consultar o OK.ru a cada tecla ou alterar o filtro de duração.
- O card abre os detalhes: pôster, sinopse, nota e gêneros encontrados no TMDB,
  com o mesmo fallback IMDb da página original. A correspondência usa o título
  do vídeo e pode não existir ou encontrar outro filme. A consulta não usa banco;
  os últimos 30 resultados ficam apenas na memória da página. “Assistir” funciona
  mesmo enquanto os detalhes carregam ou quando não são encontrados.
- Os botões de duração refazem a busca no provedor. “Carregar mais resultados”
  acrescenta a próxima página e remove vídeos duplicados.
- No fim da lista, “Voltar ao início” fica ao lado de “Carregar mais resultados”.
  Use as setas para selecionar o botão e OK/Enter para retornar ao campo de
  pesquisa sem perder os resultados. Em telas estreitas os botões ficam empilhados.
- Voltar no player retorna aos detalhes; Voltar novamente retorna à pesquisa,
  preservando o card selecionado. Esc também retorna quando o foco está na
  interface do aplicativo.
- No player incorporado do OK.ru, use o mouse ou o ponteiro do Magic Remote.
  Como ele é de outro domínio, suas teclas podem ficar dentro do próprio player;
  o botão Voltar acima dele permanece disponível. Em tela cheia, a barra do
  aplicativo fica no alto para não cobrir qualidade, volume e os demais controles
  inferiores do OK.ru. As áreas transparentes não interceptam o ponteiro.
- A seleção de qualidade do player direto usa OK/Enter para abrir e confirmar,
  setas para escolher e Esc/Voltar para cancelar. Depois de confirmar, as setas
  voltam a navegar entre os controles.
- “Tela cheia” expande o vídeo e sobrepõe os controles, que somem após inatividade.
  Setas ou o ponteiro nas bordas revelam os controles. Em tela cheia, Esc/Voltar
  oculta os controles e o menu de qualidade. Se já estiverem ocultos, retorna aos
  detalhes do filme. O botão “Sair da tela cheia” mantém sua ação específica.
  Quando o navegador não oferece fullscreen nativo, o vídeo ocupa a área do app.

O player direto abre por padrão e oferece pausa, avanço,
posição e qualidade. No IPK 0.1.2+, um serviço JS do próprio aplicativo obtém os
formatos públicos diretamente na LG, usando a rede e a identificação do navegador
da televisão. Isso evita links preparados na rede da Vercel que o CDN recusa no
aparelho. O serviço só aceita IDs numéricos e consulta metadados HTTPS do OK.ru;
não recebe URLs arbitrárias, não usa conta/cookies e não retransmite o vídeo.
A interface e as pesquisas continuam hospedadas na Vercel. No notebook, a
obtenção de formatos usa o backend com `yt-dlp`. A extração usa a página
de incorporação e o User-Agent do navegador solicitante, porque o CDN pode
recusar links assinados para outra família de navegador. As qualidades MP4
sem dimensões informadas mantêm seus nomes, como HD e Full HD. “Tentar novamente”
obtém links novos preservando a posição. Se um MP4 falhar, o player tenta HLS
automaticamente quando o navegador o suporta, preservando a posição. Se essa
alternativa também falhar, exibe o erro e mantém a escolha manual; não repete
essa recuperação em um ciclo. O player do OK.ru permanece como alternativa.
URLs temporárias podem
ser recusadas pelo CDN ou depender da rede de origem. O Chrome do notebook pode
não reproduzir HLS nativamente; nesse caso use o player oficial. A extração e a
reprodução direta são alternativas experimentais; a reprodução contínua e os
controles devem ser conferidos na televisão, além dos testes de rede e do notebook.

A tentativa em HLS foi motivada também pelos relatos e comentários do
[yt-dlp #6221](https://github.com/yt-dlp/yt-dlp/issues/6221): formatos MP4/DASH
podem ter compatibilidade diferente entre players, e HLS funcionou em exemplos
relatados. Esse relato de 2023 não garante compatibilidade com todos os vídeos.
A [documentação pública do widget do OK.ru](https://new.apiok.ru/en/ext/video)
não descreve uma API externa de seleção de qualidade; o seletor externo do
aplicativo controla o player direto.

Para desenvolver a interface, `npm --prefix tv run dev` abre o Vite na porta
5173 com proxy para o Flask na 5000. Para testar na TV, use o build de produção,
não o servidor de desenvolvimento do Vite.

### Gerar o pacote webOS

```powershell
npm --prefix webos ci
npm --prefix webos run package
```

O resultado é `webos/dist/production/com.miseriaflix.tv_0.1.2_all.ipk`, com destino
`https://miseriaflix.vercel.app/tv`. **O pacote só abrirá a nova interface depois
que esta versão do projeto for publicada.** O SDK da LG é usado apenas no
empacotamento e não é enviado à televisão nem à função Flask.

Para experimentar antes da publicação, conecte notebook e TV à mesma rede,
inicie o Flask escutando a rede e gere outro pacote com o IP real do notebook:

```powershell
python -m waitress --listen=0.0.0.0:5000 app:app
npm --prefix webos run package -- --url=http://192.168.1.100:5000/tv
```

Substitua o IP do exemplo. O arquivo fica em `webos/dist/local/`. `localhost`
e `127.0.0.1` apontariam para a própria TV e são rejeitados pelo gerador.
O notebook deve permanecer ligado e acessível pela rede; nenhum ajuste de
firewall é feito automaticamente.

O IPK é um aplicativo web hospedado: contém identificação, ícones, inicialização
para a URL configurada e o serviço local de resolução de vídeos. Atualizações
da interface hospedada aparecem ao reabrir o app. Mudanças no nome, nos ícones,
nessa URL ou no serviço local exigem gerar e instalar outro IPK.
A instalação depende do método já disponível no seu webOS/homebrew; o
gerador não instala nada no aparelho.

Na C1, ainda é necessário testar o teclado virtual, setas, OK, Voltar, ponteiro,
áudio, fullscreen, qualidade, avanço, suspensão e reabertura. O player oficial
depende das permissões de incorporação e da disponibilidade de cada vídeo.
A interface também pode ser aberta pelo navegador da TV para uma primeira
verificação antes da instalação do IPK.

### Build e hospedagem da interface TV

O Docker compila `tv/` em um estágio Node e copia os arquivos para `static/tv/`.
A configuração Vercel usa a integração Flask e executa `build:vercel`, que compila
o React e prepara `public/static/` para o CDN. Os arquivos gerados e os pacotes
IPK ficam fora do Git; apenas fontes e arquivos de lock são versionados.
O build local não publica nem instala o aplicativo automaticamente.

## Testes

```bash
python -m unittest discover -s tests -v
node --test tests/*.test.cjs
npm --prefix tv ci
npm --prefix tv test
npm --prefix tv run build:vercel
python -m compileall -q app.py services scraping scripts tests
```

## Estrutura principal

- `app.py`: aplicação Flask e rotas HTTP.
- `services/auth.py`: sessão administrativa, CSRF e limite de tentativas.
- `services/jdownloader_client.py`: integração MyJDownloader.
- `services/ok_client.py`: busca, extração e formatos do OK.ru.
- `services/tmdb_client.py` e `services/imdb_fallback.py`: metadados.
- `services/video_repository.py`: consultas ao catálogo PostgreSQL.
- `scraping/`: coletores Selenium e HTTP.
- `templates/` e `static/`: interface web.
- `tv/`: interface React para TV e navegação por controle remoto.
- `webos/`: inicializador hospedado e gerador do pacote IPK.
- `tests/`: testes automatizados.
- `Dockerfile`, `compose.yml` e `compose.casaos.yml`: implantação persistente no CasaOS.
- `gunicorn.conf.py`: workers, threads, porta e timeout da aplicação em produção.

## Vercel e ambientes serverless

O arquivo `vercel.json` mantém compatibilidade básica com a página pública. Sessões, limite de login em memória, extração com `yt-dlp` e espera pelo LinkGrabber podem ser reiniciados ou atingir limites de execução em plataformas serverless. Para o painel administrativo e o JDownloader, prefira um processo WSGI persistente em CasaOS, Docker ou VM.

## Segurança

Não publique `.env`, cookies, dumps de banco, links de mídia temporários ou tokens em commits, issues e logs. Se uma credencial já tiver entrado no histórico, removê-la do arquivo atual não basta: revogue-a, gere outra e limpe o histórico Git. Consulte [`SECURITY.md`](SECURITY.md) para relatar vulnerabilidades.

## Licença

Distribuído sob a licença MIT. Consulte [`LICENSE`](LICENSE).
