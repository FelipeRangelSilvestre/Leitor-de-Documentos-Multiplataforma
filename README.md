# 📖 Leitor de Documentos Multiplataforma

**Tema 3 · Sistemas de Banco de Dados II · UFAM · 2026/2**

Leitor de PDF que sincroniza a **posição de leitura em tempo real** entre dispositivos e guarda **marcações e anotações** que funcionam até offline.

| Banco | Papel |
|---|---|
| **Redis** (chave-valor, em memória) | Recebe a posição de leitura a cada 2 s (RF01). Aguenta milhares de escritas por segundo sem gravar em disco a cada envio. |
| **MongoDB** (documentos) | Guarda usuários, documentos (PDFs no GridFS), progresso da biblioteca e anotações. Recebe as posições do Redis **em lote** a cada 5 s. |

Stack: Node.js + Express no backend, HTML/CSS/JavaScript + PDF.js no frontend, e Docker para os bancos.

---

## 1. O que instalar (uma vez só)

1. **Node.js 18 ou mais novo** (recomendo a versão LTS): https://nodejs.org
2. **Docker Desktop**: https://www.docker.com/products/docker-desktop
   - No Windows, aceite instalar o WSL 2 se ele pedir e reinicie o PC.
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

> Dica no Windows: abra a pasta no Explorador de Arquivos, clique na barra de endereço, digite `cmd` e aperte Enter.
> Ou abra a pasta no VS Code e use **Terminal → Novo Terminal**.

### Passo 1: subir os bancos (MongoDB + Redis)

```bash
docker compose up -d
```

Na primeira vez ele baixa as imagens (pode levar alguns minutos). Para conferir se estão rodando:

```bash
docker ps
```

Devem aparecer `leitor-mongo` e `leitor-redis`.

### Passo 2: instalar as dependências do Node

```bash
npm install
```

### Passo 3: criar o banco e carregar os dados de exemplo (seed)

```bash
npm run seed
```

Saída esperada:

```
Seed concluído:
  usuarios     1003
  documentos   3
  progresso    1995
  anotacoes    5928
  ...
```

> O seed **apaga e recria** o banco. Pode rodar de novo sempre que quiser voltar ao estado inicial (por exemplo, antes da apresentação).

### Passo 4: iniciar o sistema

```bash
npm start
```

### Passo 5: abrir no navegador

Acesse **http://localhost:3000**

Escolha o usuário **Ana Souza** no topo e clique em um documento. Para parar o servidor, aperte `Ctrl + C` no terminal.

---

## 3. Roteiro da demonstração (AV3)

### A) Sincronização em tempo real entre dispositivos (RF01 + RN01)

1. Abra **duas janelas** do navegador lado a lado, ambas em `http://localhost:3000`.
2. Na janela da esquerda, mude o campo **"Este dispositivo"** para `Notebook`. Na da direita, para `Celular`.
   (Cada aba guarda o próprio nome de dispositivo, então as duas funcionam como aparelhos diferentes.)
3. Abra o **mesmo documento** nas duas.
4. Role a página na janela "Celular". Em até ~3 segundos, a janela "Notebook" pula para a mesma página e mostra *"Sincronizado com 'Celular'"*.
5. Role agora na janela "Notebook": a outra acompanha. **Vence sempre quem interagiu por último** (RN01).

**Com o celular de verdade:** o terminal do `npm start` mostra um endereço como `http://192.168.0.10:3000`. Abra esse endereço no celular, **conectado no mesmo Wi-Fi** do computador.

### B) Ver as escritas chegando no Redis ao vivo

Em outro terminal:

```bash
docker exec -it leitor-redis redis-cli MONITOR
```

Role o documento: cada envio aparece como `EVAL ... HSET pos:...`. Aperte `Ctrl + C` para sair.

Outros comandos úteis no Redis:

```bash
docker exec -it leitor-redis redis-cli
```

```
KEYS pos:*                         # posições guardadas (em produção usar SCAN)
HGETALL pos:<usuario_id>:<doc_id>  # página, scroll, timestamp e dispositivo
SMEMBERS pos:pendentes             # posições que ainda não foram copiadas para o MongoDB
TTL pos:<usuario_id>:<doc_id>      # tempo de vida restante (30 dias)
```

No terminal do servidor aparece a cópia em lote:
`[sincronizador] 3 posição(ões) do Redis -> 3 atualização(ões) no MongoDB`

### C) Biblioteca com percentual (RF03 + RN03)

Clique em **← Biblioteca**. O documento que você acabou de ler sobe para o topo, com o novo percentual e o nome do dispositivo.

### D) Marcações e anotações (RF02)

1. No leitor, clique em **🖍 Marcar**, escolha uma cor e **arraste** sobre um trecho da página.
2. Escreva uma nota no painel da direita (salva quando o campo perde o foco).
3. A marcação aparece também na outra janela em até ~5 segundos.

### E) Anotações offline (RN02)

1. Na janela "Celular", marque a caixa **Offline** (simula a queda de conexão).
2. Crie duas ou três marcações. O botão "Anotações" mostra um contador laranja com o número de anotações **na fila**.
3. Mostre no Compass (ou no mongosh) que elas **ainda não estão no banco**.
4. Desmarque **Offline**. Aparece *"N anotação(ões) sincronizada(s)"* e elas entram no MongoDB, sem duplicar.

> Também dá para testar a queda real: DevTools (F12) → aba **Network** → **Offline**.

### F) Rodar as 5 consultas críticas direto no banco

```bash
docker exec -it leitor-mongo mongosh leitor /scripts/consultas.mongosh.js
```

O script executa as 5 consultas da modelagem, o CRUD completo e a validação de esquema. Também mostra, para cada consulta, **qual índice foi usado** (`IXSCAN`) e quantos documentos foram examinados.

Para abrir o shell do MongoDB e fazer consultas manuais:

```bash
docker exec -it leitor-mongo mongosh leitor
```

```js
db.progresso.find({ titulo: /Apostila/ }).sort({ ultimo_acesso: -1 }).limit(5)
db.anotacoes.countDocuments({ deletado: false })
```

No **MongoDB Compass**, conecte em `mongodb://localhost:27017` e abra o banco `leitor`.

### G) Teste de carga (justifica o uso do Redis)

Com o servidor rodando, em outro terminal:

```bash
npm run carga
```

O teste simula 500 dispositivos enviando a posição a cada 2 segundos e mostra quantas escritas por segundo o sistema aguentou e a latência. Para aumentar: `npm run carga -- 2000 30` (2000 dispositivos por 30 s).

---

## 4. Estrutura do projeto

```
leitor-multiplataforma/
├── docker-compose.yml          # MongoDB 7 + Redis 7
├── package.json
├── db/
│   ├── seed.js                 # recria o banco com dados de exemplo
│   ├── gerarPdf.js             # gera os PDFs de exemplo do seed
│   └── consultas.mongosh.js    # as 5 consultas críticas + CRUD (roda no mongosh)
├── scripts/
│   └── carga.js                # teste de carga da posição de leitura
├── src/
│   ├── server.js               # inicia o Express, conecta nos bancos e liga o sincronizador
│   ├── config.js               # endereços dos bancos, porta e intervalos
│   ├── db/
│   │   ├── conexao.js          # conexão com MongoDB, GridFS e Redis
│   │   ├── estrutura.js        # coleções, validação ($jsonSchema) e índices
│   │   └── arquivos.js         # gravação de PDFs no GridFS
│   ├── servicos/
│   │   ├── posicao.js          # Redis: salvar/ler posição (script Lua com a regra RN01)
│   │   └── sincronizador.js    # copia as posições do Redis para o MongoDB em lote
│   └── rotas/
│       ├── documentos.js       # usuários, biblioteca, upload, abrir, remover
│       ├── posicao.js          # PUT/GET da posição de leitura
│       ├── anotacoes.js        # listar e sincronizar anotações (offline)
│       └── util.js
└── public/                     # frontend (sem build, é só abrir)
    ├── index.html              # biblioteca
    ├── leitor.html             # leitor de PDF
    ├── css/estilo.css
    └── js/ (api.js, biblioteca.js, leitor.js)
```

### Rotas da API

| Método | Rota | O que faz |
|---|---|---|
| GET | `/api/usuarios` | Usuários de demonstração |
| GET | `/api/biblioteca` | **Consulta 3**: biblioteca ordenada por último acesso |
| POST | `/api/documentos` | Upload de PDF (vai para o GridFS) |
| POST | `/api/documentos/:id/abrir` | Marca como aberto agora e devolve a última posição |
| GET | `/api/documentos/:id/arquivo` | Baixa o PDF |
| DELETE | `/api/documentos/:id` | Remove da biblioteca |
| PUT | `/api/posicao/:docId` | **Consulta 1**: salva a posição (Redis) |
| GET | `/api/posicao/:docId` | **Consulta 2**: última posição (Redis → MongoDB) |
| GET | `/api/anotacoes/:docId` | **Consulta 4**: anotações por página |
| POST | `/api/anotacoes/sync` | **Consulta 5**: sincroniza um lote de anotações (offline) |

Todas as rotas (menos `/api/usuarios`) recebem o cabeçalho `x-usuario-id`. O login foi simplificado de propósito: autenticação está fora do escopo desta versão.

---

## 5. Problemas comuns

| Problema | Solução |
|---|---|
| `docker: command not found` ou `cannot connect to the Docker daemon` | Abra o **Docker Desktop** e espere "Engine running". |
| `port is already allocated` (27017 ou 6379) | Já existe um MongoDB ou Redis instalado no PC. Pare o serviço (Windows: `services.msc` → MongoDB → Parar) ou troque a porta no `docker-compose.yml` (ex.: `"27018:27017"`) e rode com `MONGO_URL=mongodb://localhost:27018`. |
| `Não foi possível iniciar o servidor` | Os bancos não estão rodando: `docker compose up -d`. |
| `EADDRINUSE :3000` | Já tem algo na porta 3000. Feche o outro terminal ou use outra porta (veja abaixo). |
| O celular não abre o endereço | O celular precisa estar no mesmo Wi-Fi. No Windows, permita o Node.js no Firewall quando ele perguntar (rede privada). |
| A biblioteca está vazia | Rode `npm run seed`. |

**Trocar porta ou endereço dos bancos** (variáveis de ambiente):

```bash
# Linux / macOS / Git Bash
PORTA=8080 npm start

# PowerShell
$env:PORTA=8080; npm start
```

Variáveis disponíveis: `PORTA`, `MONGO_URL`, `MONGO_DB`, `REDIS_URL` e `INTERVALO_FLUSH_MS`.

**Sem Docker?** Dá para usar o MongoDB Atlas (gratuito) e o Redis Cloud (gratuito). Basta apontar as variáveis `MONGO_URL` e `REDIS_URL` para eles. Nesse caso, a consulta da seção F roda pelo `mongosh` instalado no PC: `mongosh "<sua URL>/leitor" db/consultas.mongosh.js`.

---

## 6. Comandos do dia a dia

```bash
docker compose up -d      # liga os bancos
npm start                 # liga o sistema
npm run seed              # reseta os dados
docker compose stop       # desliga os bancos (os dados ficam salvos)
docker compose down -v    # apaga os bancos e todos os dados
```

## 7. Enviar para o GitHub (entrega da AV3)

```bash
git init
git add .
git commit -m "Leitor de Documentos Multiplataforma - PoC"
git branch -M main
git remote add origin https://github.com/SEU_USUARIO/leitor-multiplataforma.git
git push -u origin main
```

A pasta `node_modules` não vai para o GitHub (está no `.gitignore`); quem baixar roda `npm install`.
