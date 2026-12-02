// SEED - recria o banco "leitor" do zero com dados de exemplo.
// Uso: npm run seed
const crypto = require('crypto');
const conexao = require('../src/db/conexao');
const { criarEstrutura } = require('../src/db/estrutura');
const { gravarPdf } = require('../src/db/arquivos');
const { gerarPdf, rgb } = require('./gerarPdf');
const { gerarHash } = require('../src/servicos/autenticacao');

const SENHA_DEMO = '123456'; // senha de todos os usuários de exemplo

const USUARIOS_SINTETICOS = 1000; // volume para testar índices e consultas

// Gerador de números "aleatórios" fixo: o seed gera sempre os mesmos dados
let semente = 42;
const aleatorio = () => ((semente = (semente * 1103515245 + 12345) % 2147483648) / 2147483648);
const inteiro = (min, max) => min + Math.floor(aleatorio() * (max - min + 1));
const escolher = (lista) => lista[Math.floor(aleatorio() * lista.length)];

const DISPOSITIVOS = ['Notebook', 'Celular', 'Tablet', 'PC do laboratório'];
const CORES = ['#ffd54f', '#81c784', '#64b5f6', '#f06292'];
const TEXTOS = ['Cai na prova!', 'Revisar este trecho', 'Exemplo importante', 'Comparar com o modelo relacional', ''];

function progresso(usuarioId, doc, pagina, minutosAtras, dispositivo) {
  const ts = Date.now() - minutosAtras * 60_000;
  return {
    usuario_id: usuarioId, documento_id: doc._id, titulo: doc.titulo, total_paginas: doc.total_paginas,
    pagina_atual: pagina, scroll_y: 0, percentual: Math.round((pagina / doc.total_paginas) * 100),
    dispositivo, ultimo_ts: ts, ultimo_acesso: new Date(ts),
  };
}

function anotacao(usuarioId, doc, pagina, texto, minutosAtras, dispositivo) {
  const data = new Date(Date.now() - minutosAtras * 60_000);
  return {
    usuario_id: usuarioId, documento_id: doc._id, client_id: crypto.randomUUID(),
    tipo: texto ? 'nota' : 'highlight', pagina,
    coords: { x: 0.08, y: Number((0.25 + aleatorio() * 0.5).toFixed(3)), largura: 0.8, altura: 0.06 },
    cor: escolher(CORES), texto, dispositivo, criado_em: data, atualizado_em: data, deletado: false,
  };
}

async function main() {
  await conexao.conectar();
  const { db, redis } = conexao;

  console.log('1/5 Apagando banco antigo...');
  await db.dropDatabase();
  // Posições, sessões de login e contadores de tentativa do banco antigo
  for (const padrao of ['pos:*', 'sessao:*', 'tentativas:*']) {
    for await (const k of redis.scanIterator({ MATCH: padrao, COUNT: 500 })) await redis.del(k);
  }

  console.log('2/5 Criando coleções, validações e índices...');
  await criarEstrutura(db);

  console.log('3/5 Criando usuários...');
  const agora = new Date();
  // Um único hash para todos os usuários de exemplo (calcular 1003 hashes scrypt deixaria o seed lento)
  const senhaHash = await gerarHash(SENHA_DEMO);
  const demo = [
    { nome: 'Ana Souza', email: 'ana@exemplo.com' },
    { nome: 'Bruno Lima', email: 'bruno@exemplo.com' },
    { nome: 'Carla Mendes', email: 'carla@exemplo.com' },
  ].map((u) => ({ ...u, senha_hash: senhaHash, demo: true, criado_em: agora }));
  const sinteticos = Array.from({ length: USUARIOS_SINTETICOS }, (_, i) => ({
    nome: `Usuário ${i + 1}`, email: `usuario${i + 1}@teste.com`, senha_hash: senhaHash, demo: false, criado_em: agora,
  }));
  await db.collection('usuarios').insertMany([...demo, ...sinteticos]);
  const [ana, bruno, carla] = demo;

  console.log('4/5 Gerando PDFs e gravando no GridFS...');
  const modelos = [
    { titulo: 'Apostila de Banco de Dados II', paginas: 40, cor: rgb(0.13, 0.33, 0.55) },
    { titulo: 'Teorema CAP na Prática', paginas: 12, cor: rgb(0.62, 0.22, 0.25) },
    { titulo: 'Guia de Modelagem NoSQL', paginas: 25, cor: rgb(0.18, 0.45, 0.32) },
  ];
  const docs = [];
  for (const m of modelos) {
    const buffer = await gerarPdf(m.titulo, m.paginas, m.cor);
    const arquivoId = await gravarPdf(conexao.bucket, buffer, `${m.titulo}.pdf`);
    const doc = {
      titulo: m.titulo, total_paginas: m.paginas, tamanho_bytes: buffer.length,
      arquivo_id: arquivoId, enviado_por: ana._id, enviado_em: agora,
    };
    await db.collection('documentos').insertOne(doc);
    docs.push(doc);
  }
  const [apostila, cap, guia] = docs;

  console.log('5/5 Criando bibliotecas (progresso) e anotações...');
  const progs = [
    progresso(ana._id, apostila, 14, 30, 'Notebook'),
    progresso(ana._id, cap, 3, 60 * 26, 'Celular'),
    progresso(ana._id, guia, 1, 60 * 24 * 5, 'Tablet'),
    progresso(bruno._id, apostila, 2, 90, 'Celular'),
    progresso(bruno._id, guia, 20, 60 * 3, 'Notebook'),
    progresso(carla._id, cap, 12, 15, 'Notebook'),
  ];
  const anots = [
    anotacao(ana._id, apostila, 2, 'Definição de NoSQL', 120, 'Notebook'),
    anotacao(ana._id, apostila, 3, 'Cai na prova: Teorema CAP', 100, 'Celular'),
    anotacao(ana._id, apostila, 5, '', 80, 'Notebook'),
  ];

  for (const u of sinteticos) {
    const meus = [...docs].sort(() => aleatorio() - 0.5).slice(0, inteiro(1, 3));
    for (const d of meus) {
      progs.push(progresso(u._id, d, inteiro(1, d.total_paginas), inteiro(1, 60 * 24 * 60), escolher(DISPOSITIVOS)));
      for (let i = inteiro(0, 6); i > 0; i--) {
        anots.push(anotacao(u._id, d, inteiro(2, d.total_paginas), escolher(TEXTOS), inteiro(1, 60 * 24 * 60), escolher(DISPOSITIVOS)));
      }
    }
  }
  // Marcadores (páginas favoritadas) da Ana: são anotações do tipo "marcador"
  for (const pagina of [6, 18]) {
    const m = anotacao(ana._id, apostila, pagina, '', 200, 'Celular');
    anots.push({ ...m, tipo: 'marcador', cor: '#e53935', coords: { x: 0, y: 0, largura: 0, altura: 0 } });
  }

  await db.collection('progresso').insertMany(progs);
  await db.collection('anotacoes').insertMany(anots);

  // Sessões de leitura (time series): uma medição a cada 30 s de leitura
  console.log('     Gerando histórico de leitura (time series)...');
  const sessoes = [];
  function lerPorMinutos(usuario, doc, diasAtras, minutos, dispositivo) {
    const medicoes = minutos * 2;
    const fim = diasAtras === 0
      ? Date.now() - 10 * 60_000
      : Date.now() - diasAtras * 86_400_000 + inteiro(-3, 3) * 3_600_000;
    for (let k = 0; k < medicoes; k++) {
      sessoes.push({
        inicio: new Date(fim - (medicoes - k) * 30_000),
        meta: { usuario_id: usuario._id, documento_id: doc._id },
        segundos: 30,
        paginas: k % 3 === 0 ? 1 : 0, // ~90 s por página
        dispositivo,
      });
    }
  }
  for (let d = 0; d <= 20; d++) {
    if (d === 6 || d === 11 || d === 15) continue; // dias sem leitura: a sequência atual é de 6 dias
    lerPorMinutos(ana, escolher(docs), d, inteiro(8, 40), escolher(DISPOSITIVOS));
  }
  for (const d of [0, 1, 3, 4, 8]) lerPorMinutos(bruno, escolher([apostila, guia]), d, inteiro(5, 25), 'Celular');
  lerPorMinutos(carla, cap, 0, 12, 'Notebook');
  for (const u of sinteticos.slice(0, 300)) {
    lerPorMinutos(u, escolher(docs), inteiro(0, 20), inteiro(3, 15), escolher(DISPOSITIVOS));
  }
  await db.collection('sessoes_leitura').insertMany(sessoes);

  console.log('\nSeed concluído:');
  for (const c of ['usuarios', 'documentos', 'progresso', 'anotacoes', 'sessoes_leitura', 'pdfs.files', 'pdfs.chunks']) {
    console.log(`  ${c.padEnd(16)} ${await db.collection(c).countDocuments()}`);
  }
  console.log('\nAs capas dos PDFs de exemplo são geradas pelo navegador na primeira vez que a biblioteca abrir.');
  console.log(`\nPara entrar: ana@exemplo.com, bruno@exemplo.com ou carla@exemplo.com · senha ${SENHA_DEMO}\n`);
  await conexao.fechar();
}

main().catch(async (e) => {
  console.error('\nErro no seed:', e.message);
  console.error('Os bancos estão rodando? Use: docker compose up -d\n');
  await conexao.fechar();
  process.exit(1);
});
