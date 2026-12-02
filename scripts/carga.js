// TESTE DE CARGA - simula muitos dispositivos lendo ao mesmo tempo (RF01, write-heavy).
// Cada dispositivo envia sua posição a cada 2 segundos, como o leitor real faz.
//
// Uso (com o servidor rodando em outro terminal):
//   npm run carga                      -> 500 dispositivos por 20 s
//   npm run carga -- 2000 30           -> 2000 dispositivos por 30 s
const crypto = require('crypto');
const { MongoClient } = require('mongodb');
const { createClient } = require('redis');
const cfg = require('../src/config');

const DISPOSITIVOS = Number(process.argv[2]) || 500;
const SEGUNDOS = Number(process.argv[3]) || 20;
const URL = process.env.URL || `http://localhost:${cfg.PORTA}`;

async function main() {
  // Pega pares (usuário, documento) reais do banco
  const cliente = await MongoClient.connect(cfg.MONGO_URL);
  const pares = await cliente.db(cfg.MONGO_DB).collection('progresso')
    .aggregate([{ $sample: { size: DISPOSITIVOS } }, { $project: { usuario_id: 1, documento_id: 1, total_paginas: 1 } }])
    .toArray();
  await cliente.close();
  if (!pares.length) throw new Error('Banco vazio: rode "npm run seed" antes.');

  // Cada aparelho simulado ganha uma sessão de login (como se tivesse entrado no app)
  const redis = createClient({ url: cfg.REDIS_URL });
  await redis.connect();
  for (const p of pares) {
    p.token = crypto.randomBytes(32).toString('base64url');
    await redis.set(`sessao:${p.token}`, String(p.usuario_id), { EX: 3600 });
  }

  console.log(`Simulando ${pares.length} dispositivos por ${SEGUNDOS} s (1 envio a cada 2 s por dispositivo)...`);
  const latencias = [];
  let erros = 0;
  const fim = Date.now() + SEGUNDOS * 1000;

  async function dispositivo(p, i) {
    await new Promise((r) => setTimeout(r, Math.random() * 2000)); // espalha os envios
    let pagina = 1;
    while (Date.now() < fim) {
      pagina = Math.min(p.total_paginas, pagina + (Math.random() < 0.3 ? 1 : 0));
      const inicio = performance.now();
      try {
        const r = await fetch(`${URL}/api/posicao/${p.documento_id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${p.token}`, 'x-dispositivo': `carga-${i}` },
          body: JSON.stringify({ pagina, scroll_y: Math.round(Math.random() * 1000) / 1000, ts: Date.now() }),
        });
        await r.text();
        if (r.ok) latencias.push(performance.now() - inicio); else erros++;
      } catch {
        erros++;
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  const t0 = Date.now();
  await Promise.all(pares.map(dispositivo));
  const duracao = (Date.now() - t0) / 1000;

  for (const p of pares) await redis.del(`sessao:${p.token}`);
  await redis.quit();

  latencias.sort((a, b) => a - b);
  const pct = (q) => (latencias[Math.floor(latencias.length * q)] || 0).toFixed(1);
  console.log('\nResultado:');
  console.log(`  escritas com sucesso : ${latencias.length}`);
  console.log(`  erros                : ${erros}`);
  console.log(`  vazão                : ${(latencias.length / duracao).toFixed(0)} escritas/s`);
  console.log(`  latência p50 / p95 / p99: ${pct(0.5)} / ${pct(0.95)} / ${pct(0.99)} ms`);
  console.log('\nVeja no terminal do servidor: o sincronizador transforma essas escritas em poucos bulkWrite no MongoDB.');
}

main().catch((e) => {
  console.error('Erro:', e.message);
  process.exit(1);
});
