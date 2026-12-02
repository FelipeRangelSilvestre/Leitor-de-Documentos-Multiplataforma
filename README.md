# 📖 Leitor de Documentos Multiplataforma

**Tema 3 · Sistemas de Banco de Dados II · UFAM · 2026/2**

Leitor de PDF no estilo Kindle. A **posição de leitura sincroniza em tempo real** entre os aparelhos, e as **marcações, notas e marcadores** funcionam até offline. A biblioteca tem capas, e a leitura gera **estatísticas** de tempo e ritmo.

| Banco | Papel |
|---|---|
| **Redis** (chave-valor, em memória) | Recebe a posição de leitura a cada 2 s (RF01) e aplica a regra do mais recente (RN01). Também avisa os outros aparelhos **na hora** pelo **Pub/Sub**. |
| **MongoDB** (documentos) | Guarda usuários, biblioteca, anotações, PDFs e capas (GridFS). As posições chegam do Redis **em lote** a cada 5 s. O tempo de leitura fica numa coleção **time series**, e as estatísticas saem de um **aggregation pipeline**. |

Stack: Node.js + Express no backend; HTML, CSS, JavaScript, PDF.js e StPageFlip (efeito de virar página) no frontend; Docker para os bancos.

## O que o sistema faz

| Funcionalidade | Como funciona |
|---|---|
| **Modo livro** | Vira a página com efeito de folha dobrando: deslize o dedo no celular, arraste o canto da página ou use as setas (‹ › na tela e ← → no teclado). No computador aparecem duas páginas lado a lado. |
| **Modo rolagem** | As páginas descem em sequência. |
| **Zoom** | Pinça com dois dedos, toque duplo na página, Ctrl + rodinha (ou a pinça do touchpad), teclas + − 0 ou os botões − 100% + na barra de baixo. No modo rolagem vai de 60% a 300%; no modo livro abre a **lupa**, com a página ampliada até 400% e botões para trocar de página. |
| **Sincronização em tempo real** | Ao rolar ou virar a página num aparelho, o outro vai para a mesma página em menos de 1 s (Redis Pub/Sub + Server-Sent Events). |
| **Temas de leitura** | Claro, sépia e escuro. |
| **Barra de progresso** | Página, porcentagem e tempo estimado para terminar (calculado pelo seu ritmo de leitura). Arraste a barra para pular de página. |
| **Sumário** | Capítulos do PDF no painel lateral, com o capítulo atual destacado. |
| **Marcadores** | 🔖 marca a página atual (aparece uma fitinha vermelha na página). |
| **Destaques e notas** | Arraste sobre um trecho para destacar e escreva uma nota. Funciona nos dois modos e offline. |
| **Biblioteca** | Capas geradas a partir da 1ª página, busca pelo título e filtros (lendo, não iniciados, concluídos). |
| **Estatísticas** | Minutos lidos hoje e por dia, dias seguidos lendo, tempo total, ritmo médio e os documentos mais lidos. |
| **Login** | Cadastro e login com e-mail e senha. A senha é guardada só como hash (scrypt) no MongoDB, a sessão fica no Redis com validade de 30 dias e há bloqueio depois de 10 tentativas erradas. |
| **App instalável** | Pelo navegador (PWA): ícone na tela inicial, tela cheia e leitura offline dos documentos já abertos. Ou como **APK** Android, gerado em Flutter (pasta `app-flutter`). |

---

## 1. O que instalar (uma vez só)

1. **Node.js 18 ou mais novo** (recomendo a versão LTS): https://nodejs.org
2. **Docker Desktop**: https://www.docker.com/products/docker-desktop
   - No Windows, o Docker precisa do **WSL**. Se aparecer "WSL not installed", veja a seção 6.
   - Depois de instalar, **abra o Docker Desktop** e espere aparecer "Engine running".
3. (Opcional) **MongoDB Compass**, para ver os dados com interface gráfica: https://www.mongodb.com/products/compass

Para conferir, rode no terminal (PowerShell, CMD ou Terminal):

```bash
node -v
docker -v
```

---

## 2. Como rodar (passo a passo)

Abra o terminal **dentro da pasta do projeto** (a pasta que tem o `package.json`).

> Dica no Windows: abra a pasta no VS Code e use **Terminal → Novo Terminal**.

### Passo 1: subir os bancos (MongoDB + Redis)

```bash
docker compose up -d
```

Na primeira vez ele baixa as imagens, o que pode levar alguns minutos. Para conferir:

```bash
docker ps
```

Devem aparecer `leitor-mongo` e `leitor-redis`.

### Passo 2: instalar as dependências do Node

```bash
npm install
```

> Atualizou de uma versão anterior? Rode `npm install` de novo: esta versão usa uma biblioteca nova (page-flip).

### Passo 3: criar o banco e carregar os dados de exemplo (seed)

```bash
npm run seed
```

Saída esperada:

```
Seed concluído:
  usuarios         1003
  documentos       3
  progresso        1995
  anotacoes        5930
  sessoes_leitura  6468
  ...
```

> O seed **apaga e recria** o banco. Rode de novo sempre que quiser voltar ao estado inicial (por exemplo, antes da apresentação).
> Os PDFs de exemplo têm capítulos e sumário. As **capas** são geradas pelo navegador na primeira vez que a biblioteca abre.

### Passo 4: iniciar o sistema

```bash
npm start
```

### Passo 5: abrir no navegador

Acesse **http://localhost:3000**

Entre com **ana@exemplo.com** e senha **123456**, ou clique em **Ana Souza** em "Contas de demonstração". Também dá para criar uma conta nova em **Criar conta**. Depois clique numa capa. Para parar o servidor, aperte `Ctrl + C` no terminal.

---

## 3. Roteiro da demonstração (AV3)

### A) Sincronização em tempo real entre aparelhos (RF01 + RN01)

1. Abra **duas janelas** do navegador lado a lado, ambas em `http://localhost:3000`, com a mesma conta. No mesmo navegador o login vale para as duas; no celular, entre com a mesma conta.
2. Na janela da esquerda, mude **"Este dispositivo"** para `Notebook`; na da direita, para `Celular`.
3. Abra o **mesmo documento** nas duas.
4. Coloque uma janela no **📖 Livro** e a outra em **Rolagem**.
5. Vire a página no livro: a outra janela vai para a mesma página **quase na hora**, com o aviso *"Sincronizado com 'Notebook'"*.
6. Role na outra janela: o livro **vira a folha sozinho**. Vence sempre quem interagiu por último (RN01).

O selo **"tempo real"** no topo indica que a conexão instantânea (Pub/Sub) está ativa. Se ela cair, o leitor volta a consultar o servidor a cada 2,5 s.

**Com o celular de verdade:** o terminal do `npm start` mostra um endereço como `http://192.168.0.10:3000`. Abra esse endereço no celular conectado **no mesmo Wi-Fi** e deslize o dedo para virar as páginas.

### Login (MongoDB + Redis)

1. Abra o sistema sem estar logado: qualquer página leva para **Entrar**.
2. Erre a senha: aparece *"E-mail ou senha incorretos"*. Depois de 10 erros em 15 minutos, o e-mail fica bloqueado (contador no Redis com TTL).
3. Crie uma conta em **Criar conta**. No Compass, o usuário novo aparece em `usuarios` com `senha_hash: "scrypt$..."`, e nunca com a senha.
4. No Redis, `KEYS sessao:*` mostra a sessão criada. Clique em **Sair**: a chave some e o token deixa de valer em todos os aparelhos que o usavam.

### B) Ver o Redis trabalhando ao vivo

Escritas e avisos chegando no Redis:

```bash
docker exec -it leitor-redis redis-cli MONITOR
```

Cada página virada aparece como `EVAL ...`. Dentro do script Lua roda o `HSET pos:...` e o `PUBLISH eventos:...`. Aperte `Ctrl + C` para sair.

Só os avisos do Pub/Sub (o que os outros aparelhos recebem):

```bash
docker exec -it leitor-redis redis-cli PSUBSCRIBE "eventos:*"
```

Outros comandos úteis (`docker exec -it leitor-redis redis-cli`):

```
KEYS sessao:*                      # sessões de login abertas (token -> id do usuário)
TTL sessao:<token>                 # validade restante da sessão (30 dias)
GET tentativas:ana@exemplo.com     # tentativas de login erradas (some em 15 min)
KEYS pos:*                         # posições guardadas (em produção usar SCAN)
HGETALL pos:<usuario_id>:<doc_id>  # página, scroll, timestamp e dispositivo
SMEMBERS pos:pendentes             # posições que ainda não foram copiadas para o MongoDB
TTL pos:<usuario_id>:<doc_id>      # tempo de vida restante (30 dias)
```

No terminal do servidor aparece a cópia em lote:
`[sincronizador] 3 posição(ões) do Redis -> 3 atualização(ões) no MongoDB`

### C) Experiência de leitura estilo Kindle

- **Aa** → tema **Claro / Sépia / Escuro**.
- **Zoom** → no celular, abra os dois dedos sobre a página ou toque duas vezes. No modo rolagem as páginas crescem, e dá para arrastar para os lados. No modo livro abre a lupa, com ‹ › para trocar de página e ✕ para voltar ao livro. No computador use Ctrl + rodinha ou os botões − 100% + da barra de baixo.
- **Barra de baixo** → arraste para pular de página. Ela mostra o tempo estimado para terminar.
- **☰ → Sumário** → clique num capítulo.
- **🔖** → marca a página; os marcadores aparecem em **☰ → Marcadores**.

### D) Biblioteca (RF03 + RN03)

Volte para a **Biblioteca**: o documento que você leu sobe para o topo, com o novo percentual. Teste a **busca** e os filtros **Lendo / Não iniciados / Concluídos**. Envie um PDF seu: a capa é criada sozinha.

### E) Destaques e notas (RF02)

1. No leitor, clique em **🖍 Destacar**, escolha uma cor e **arraste** sobre um trecho (funciona também no modo livro).
2. Escreva uma nota no painel (☰ → Anotações). Ela é salva quando o campo perde o foco.
3. O destaque aparece na outra janela na hora.

### F) Anotações offline (RN02)

1. Na janela "Celular", marque **Offline**, que simula a queda de conexão.
2. Crie destaques ou marcadores. O botão ☰ mostra um contador laranja com o número de itens **na fila**.
3. Mostre no Compass que eles **ainda não estão no banco**.
4. Desmarque **Offline**: aparece *"N alteração(ões) sincronizada(s)"*, e eles entram no MongoDB sem duplicar.

### G) Estatísticas (time series + aggregation)

Clique em **Estatísticas** no topo. Enquanto você lê (aba visível, com interação no último minuto), o leitor envia a cada 30 s quantos segundos você leu e quantas páginas avançou. Cada envio é uma medição na coleção **time series** `sessoes_leitura`, e a tela é calculada por **aggregation pipeline**:

- **por dia:** `$group` com `$dateToString` no fuso do usuário;
- **mais lidos:** `$lookup` na biblioteca para trazer o título.

### H) Rodar as consultas direto no banco

```bash
docker exec -it leitor-mongo mongosh leitor /scripts/consultas.mongosh.js
```

O script executa:

- as **5 consultas críticas**, mostrando para cada uma **qual índice foi usado** (`IXSCAN`);
- o **CRUD completo** e a **validação de esquema**;
- os **marcadores**;
- as **agregações das estatísticas** sobre a coleção time series;
- a contagem de **capas no GridFS**.

Shell do MongoDB para consultas manuais:

```bash
docker exec -it leitor-mongo mongosh leitor
```

```js
db.progresso.find({ titulo: /Apostila/ }).sort({ ultimo_acesso: -1 }).limit(5)
db.anotacoes.find({ tipo: 'marcador', deletado: false }).limit(5)
db.sessoes_leitura.find().sort({ inicio: -1 }).limit(3)
```

No **MongoDB Compass**, conecte em `mongodb://localhost:27017` e abra o banco `leitor`.

### I) Teste de carga (justifica o uso do Redis)

Com o servidor rodando, em outro terminal:

```bash
npm run carga
```

O teste simula 500 aparelhos enviando a posição a cada 2 s e mostra as escritas por segundo e a latência. Para aumentar: `npm run carga -- 2000 30`.

---

## 4. Instalar como app no celular e no tablet

Há dois jeitos. O PWA não precisa de nada além do navegador; o APK é um app Android de verdade, gerado com Flutter.

### Jeito 1: app pelo navegador (PWA)

O PWA abre em tela cheia, ganha ícone na tela inicial e **lê offline** os documentos já abertos naquele aparelho. A posição lida offline é enviada ao servidor quando a conexão volta.

**No computador:** abra `http://localhost:3000` no Chrome ou Edge e clique em **⤓ Instalar app**, no topo da biblioteca (ou no ícone de instalar da barra de endereço).

**No celular ou tablet:** o Android só oferece "Instalar" em endereços **HTTPS**, e o servidor do notebook usa `http://`. Há duas formas de contornar:

1. **Sem internet, pela configuração do Chrome (1 minuto):**
   1. No Chrome do celular, abra `chrome://flags`.
   2. Busque **"Insecure origins treated as secure"**.
   3. Digite o endereço do notebook (ex.: `http://192.168.0.10:3000`), mude para **Enabled** e toque em **Relaunch**.
   4. Abra o endereço → menu **⋮** → **Instalar app** (ou "Adicionar à tela inicial").
2. **Com internet, por um túnel HTTPS gratuito:**
   1. No notebook, instale uma vez com `winget install --id Cloudflare.cloudflared`.
   2. Com o `npm start` rodando, execute `cloudflared tunnel --url http://localhost:3000`.
   3. Ele mostra um endereço `https://...trycloudflare.com`. Abra esse endereço no celular e toque em **Instalar app**.

Para testar a leitura offline, abra um documento com internet, ative o modo avião e abra o app de novo. O leitor mostra **"offline · cópia deste aparelho"**.

### Jeito 2: APK Android (Flutter)

Veja `app-flutter/LEIA-ME.md`. Com o Flutter instalado, um script gera o `Leitor.apk`:

```powershell
cd app-flutter
powershell -ExecutionPolicy Bypass -File .\criar-app.ps1
```

Na primeira vez que abrir, o app pede o endereço do servidor (o mesmo `http://192.168...:3000` do terminal).

---

## 5. Estrutura do projeto

```
leitor-multiplataforma/
├── docker-compose.yml          # MongoDB 7 + Redis 7
├── package.json
├── db/
│   ├── seed.js                 # recria o banco com dados de exemplo
│   ├── gerarPdf.js             # gera os PDFs de exemplo (com capítulos e sumário)
│   └── consultas.mongosh.js    # consultas críticas, CRUD e estatísticas (roda no mongosh)
├── scripts/
│   └── carga.js                # teste de carga da posição de leitura
├── app-flutter/                # app Android (APK) em Flutter + script que gera o APK
├── src/
│   ├── server.js               # inicia o Express, conecta nos bancos, liga sincronizador e Pub/Sub
│   ├── config.js               # endereços dos bancos, porta e intervalos
│   ├── db/
│   │   ├── conexao.js          # conexão com MongoDB, GridFS (pdfs e capas) e Redis
│   │   ├── estrutura.js        # coleções, validação ($jsonSchema), time series e índices
│   │   └── arquivos.js         # gravação de arquivos no GridFS
│   ├── servicos/
│   │   ├── posicao.js          # Redis: salvar/ler posição (Lua com RN01 + PUBLISH)
│   │   ├── sincronizador.js    # copia as posições do Redis para o MongoDB em lote
│   │   ├── eventos.js          # Redis Pub/Sub -> Server-Sent Events para os navegadores
│   │   ├── estatisticas.js     # aggregation pipelines das estatísticas
│   │   └── autenticacao.js     # senhas (scrypt) e sessões de login (Redis)
│   └── rotas/
│       ├── documentos.js       # usuários, biblioteca, upload, capas, abrir, remover
│       ├── posicao.js          # PUT/GET da posição de leitura
│       ├── anotacoes.js        # destaques, notas e marcadores (sincronização offline)
│       ├── eventos.js          # conexão em tempo real (SSE)
│       ├── estatisticas.js     # registrar sessão e painel de estatísticas
│       ├── autenticacao.js     # cadastro, login, sair
│       └── util.js
└── public/                     # frontend (sem build)
    ├── login.html              # entrar / criar conta
    ├── index.html              # biblioteca
    ├── leitor.html             # leitor (rolagem e livro)
    ├── estatisticas.html       # estatísticas de leitura
    ├── manifest.webmanifest    # PWA: nome, cores e ícones do app
    ├── sw.js                   # PWA: service worker (cache e leitura offline)
    ├── icones/                 # ícones do app
    ├── css/estilo.css
    └── js/ (api.js, login.js, biblioteca.js, leitor.js, estatisticas.js)
```

### Coleções do MongoDB

| Coleção | Tipo | O que guarda |
|---|---|---|
| `usuarios` | normal | usuários, com `senha_hash` (scrypt) e e-mail único |
| `documentos` | normal | metadados do PDF + `arquivo_id` e `capa_id` (GridFS) |
| `progresso` | normal | 1 por item da biblioteca: título, páginas, posição, %, `capa_id` (aninhados) |
| `anotacoes` | normal | destaques, notas e **marcadores** (`tipo: 'marcador'`) |
| `sessoes_leitura` | **time series** | medições de ~30 s de leitura (`inicio`, `meta.usuario_id`, `meta.documento_id`, `segundos`, `paginas`), guardadas por 2 anos |
| `pdfs.*`, `capas.*` | GridFS | arquivos PDF e imagens das capas |

### Rotas da API

| Método | Rota | O que faz |
|---|---|---|
| POST | `/api/auth/cadastro` | Cria a conta (senha com hash scrypt) e já entra |
| POST | `/api/auth/login` | Entra e devolve o token da sessão (Redis, 30 dias) |
| POST | `/api/auth/sair` | Encerra a sessão (apaga a chave no Redis) |
| GET | `/api/auth/eu` | Dados do usuário logado |
| GET | `/api/biblioteca` | **Consulta 3**: biblioteca ordenada por último acesso |
| POST | `/api/documentos` | Upload de PDF (vai para o GridFS) |
| POST | `/api/documentos/:id/abrir` | Marca como aberto e devolve a última posição e o ritmo de leitura |
| GET | `/api/documentos/:id/arquivo` | Baixa o PDF |
| GET / PUT | `/api/documentos/:id/capa` | Lê / salva a capa (PNG no GridFS) |
| DELETE | `/api/documentos/:id` | Remove da biblioteca |
| PUT | `/api/posicao/:docId` | **Consulta 1**: salva a posição (Redis + Pub/Sub) |
| GET | `/api/posicao/:docId` | **Consulta 2**: última posição (Redis → MongoDB) |
| GET | `/api/anotacoes/:docId` | **Consulta 4**: anotações por página |
| POST | `/api/anotacoes/sync` | **Consulta 5**: sincroniza um lote (destaques, notas, marcadores) |
| GET | `/api/eventos/:docId?t=` | Conexão em tempo real (Server-Sent Events) |
| POST | `/api/estatisticas/sessao` | Registra ~30 s de leitura (time series) |
| GET | `/api/estatisticas?tz=` | Painel de estatísticas (aggregation) |

As rotas (menos cadastro e login) exigem o cabeçalho `Authorization: Bearer <token>`. A exceção são as que o navegador chama sem poder enviar cabeçalho (`<img>` da capa e `EventSource`), que recebem `?t=<token>`. Validar o token é um único `GET` no Redis, então a rota de posição continua leve.

---

## 6. Problemas comuns

| Problema | Solução |
|---|---|
| **"WSL not installed"** ao abrir o Docker Desktop | Abra o **PowerShell como administrador** (menu Iniciar → digite PowerShell → botão direito → Executar como administrador), rode `wsl --install` e **reinicie o PC**. Depois abra o Docker Desktop e espere "Engine running". |
| `failed to connect to the docker API` ou `cannot connect to the Docker daemon` | O Docker Desktop não está aberto. Abra e espere "Engine running". |
| "Virtualization support not detected" | A virtualização está desligada na BIOS do PC. Ligue (Intel VT-x / AMD-V) ou use a opção sem Docker, mais abaixo. |
| `port is already allocated` (27017 ou 6379) | Já existe um MongoDB ou Redis instalado no PC. Pare o serviço (Windows: `services.msc` → MongoDB → Parar) ou troque a porta no `docker-compose.yml` (ex.: `"27018:27017"`) e rode com `MONGO_URL=mongodb://localhost:27018`. |
| `Não foi possível iniciar o servidor` | Os bancos não estão rodando: `docker compose up -d`. |
| `Cannot find module` ou o modo livro não abre | Faltou instalar as dependências: `npm install`. |
| `EADDRINUSE :3000` | Já tem algo na porta 3000. Feche o outro terminal ou use outra porta (veja abaixo). |
| O celular não abre o endereço | O celular precisa estar no mesmo Wi-Fi. No Windows, permita o Node.js no Firewall quando ele perguntar (rede privada). |
| A biblioteca está vazia | Rode `npm run seed`. Se entrou com uma conta nova, ela começa vazia mesmo: envie um PDF ou entre como Ana. |
| Depois do `npm run seed` voltou para o login | Normal: o seed apaga as sessões antigas. Entre de novo. |
| As capas não aparecem | Elas são geradas na primeira vez que a biblioteca abre; recarregue a página depois de alguns segundos. |

**Trocar porta ou endereço dos bancos** (variáveis de ambiente):

```bash
# Linux / macOS / Git Bash
PORTA=8080 npm start

# PowerShell
$env:PORTA=8080; npm start
```

Variáveis disponíveis: `PORTA`, `MONGO_URL`, `MONGO_DB`, `REDIS_URL` e `INTERVALO_FLUSH_MS`.

**Sem Docker?** Dá para usar o MongoDB Atlas (gratuito) e o Redis Cloud (gratuito). Basta apontar `MONGO_URL` e `REDIS_URL` para eles. A consulta da seção H roda pelo `mongosh` instalado no PC: `mongosh "<sua URL>/leitor" db/consultas.mongosh.js`.

---

## 7. Comandos do dia a dia

```bash
docker compose up -d      # liga os bancos
npm start                 # liga o sistema
npm run seed              # reseta os dados
docker compose stop       # desliga os bancos (os dados ficam salvos)
docker compose down -v    # apaga os bancos e todos os dados
```

## 8. Enviar para o GitHub (entrega da AV3)

```bash
git init
git add .
git commit -m "Leitor de Documentos Multiplataforma"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/leitor-multiplataforma.git
git push -u origin main
```

A pasta `node_modules` não vai para o GitHub (está no `.gitignore`); quem baixar roda `npm install`.
