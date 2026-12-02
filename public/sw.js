// Service worker do PWA: deixa o app instalável e permite abrir offline
// a biblioteca e os documentos que já foram abertos neste aparelho.
//
// Estratégias:
//  - arquivos do app (HTML, CSS, JS, PDF.js...): serve do cache e atualiza em segundo plano
//  - PDF de um documento: cache primeiro (o arquivo de um documento nunca muda)
//  - biblioteca, anotações, capas, estatísticas: rede primeiro, cache se estiver offline
//  - posição, sincronização, eventos em tempo real: sempre pela rede (nunca do cache)

const VERSAO = 'leitor-v5';
const APP = `${VERSAO}-app`;
const DADOS = `${VERSAO}-dados`;

const ARQUIVOS_DO_APP = [
  '/', '/index.html', '/leitor.html', '/estatisticas.html', '/login.html', '/js/login.js',
  '/css/estilo.css', '/js/api.js', '/js/biblioteca.js', '/js/leitor.js', '/js/estatisticas.js',
  '/vendor/pdfjs/pdf.min.js', '/vendor/pdfjs/pdf.worker.min.js', '/vendor/page-flip/page-flip.browser.js',
  '/manifest.webmanifest', '/icones/icone-192.png', '/icones/icone-512.png', '/icones/favicon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(ARQUIVOS_DO_APP)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((nomes) => Promise.all(nomes.filter((n) => !n.startsWith(VERSAO)).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

const PDF_DOCUMENTO = /^\/api\/documentos\/[0-9a-f]{24}\/arquivo$/;
const DADOS_COM_RESERVA = [
  /^\/api\/biblioteca$/,
  /^\/api\/anotacoes\/[0-9a-f]{24}$/,
  /^\/api\/documentos\/[0-9a-f]{24}\/capa$/,
  /^\/api\/estatisticas$/,
];

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;

  if (PDF_DOCUMENTO.test(url.pathname)) return e.respondWith(cachePrimeiro(req));
  if (DADOS_COM_RESERVA.some((r) => r.test(url.pathname))) return e.respondWith(redePrimeiro(req));
  if (url.pathname.startsWith('/api/')) return; // posição, eventos etc.: só pela rede

  if (req.mode === 'navigate') return e.respondWith(redePrimeiro(req, APP, true));
  e.respondWith(cacheEAtualiza(req));
});

// O servidor responde com "Vary: Authorization", então o cache separa os dados de cada sessão
async function redePrimeiro(req, nomeCache = DADOS, ignorarBusca = false) {
  const cache = await caches.open(nomeCache);
  try {
    const resp = await fetch(req);
    if (resp.ok) cache.put(req, resp.clone());
    return resp;
  } catch {
    const salvo = await cache.match(req, { ignoreSearch: ignorarBusca });
    return salvo || new Response(JSON.stringify({ erro: 'Sem conexão e sem cópia salva neste aparelho' }), {
      status: 503, headers: { 'Content-Type': 'application/json' },
    });
  }
}

async function cachePrimeiro(req) {
  const cache = await caches.open(DADOS);
  const salvo = await cache.match(req);
  if (salvo) return salvo;
  const resp = await fetch(req);
  if (resp.ok) cache.put(req, resp.clone());
  return resp;
}

async function cacheEAtualiza(req) {
  const cache = await caches.open(APP);
  const salvo = await cache.match(req, { ignoreSearch: true });
  const rede = fetch(req).then((resp) => {
    if (resp.ok) cache.put(req, resp.clone());
    return resp;
  }).catch(() => null);
  return salvo || (await rede) || Response.error();
}
