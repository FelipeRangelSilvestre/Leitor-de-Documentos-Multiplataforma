// Sincronização instantânea: Redis Pub/Sub -> Server-Sent Events (SSE) -> navegador.
//
// Quando um aparelho salva a posição (script Lua) ou sincroniza anotações, o servidor
// publica uma mensagem no canal "eventos:{usuario}:{documento}". Esta conexão separada
// do Redis assina todos esses canais e repassa a mensagem aos navegadores que estão
// com aquele documento aberto. Funciona com várias cópias da API: cada uma assina o Redis.

const conexao = require('../db/conexao');

const clientes = new Map(); // "usuario:documento" -> Set de respostas HTTP abertas
let assinante = null;
let pulso = null;

async function iniciar() {
  assinante = conexao.redis.duplicate();
  assinante.on('error', (e) => console.error('[pub/sub]', e.message));
  await assinante.connect();
  await assinante.pSubscribe('eventos:*', (mensagem, canal) => {
    const destino = clientes.get(canal.slice('eventos:'.length));
    if (!destino) return;
    for (const res of destino) res.write(`data: ${mensagem}\n\n`);
  });

  // Comentário a cada 25 s para a conexão não ser encerrada por inatividade
  pulso = setInterval(() => {
    for (const destino of clientes.values()) for (const res of destino) res.write(': pulso\n\n');
  }, 25_000);
}

function inscrever(chave, res) {
  if (!clientes.has(chave)) clientes.set(chave, new Set());
  clientes.get(chave).add(res);
}

function cancelar(chave, res) {
  const destino = clientes.get(chave);
  if (!destino) return;
  destino.delete(res);
  if (!destino.size) clientes.delete(chave);
}

function publicar(usuarioId, documentoId, dados) {
  return conexao.redis.publish(`eventos:${usuarioId}:${documentoId}`, JSON.stringify(dados));
}

async function parar() {
  clearInterval(pulso);
  for (const destino of clientes.values()) for (const res of destino) res.end();
  clientes.clear();
  if (assinante) await assinante.quit().catch(() => {});
}

module.exports = { iniciar, inscrever, cancelar, publicar, parar };
