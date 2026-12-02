// Posição de leitura em tempo real (RF01 + RN01).
//
// Cada envio do leitor vai SOMENTE para o Redis (memória). Não há escrita em disco
// por envio. O "sincronizador" copia as posições para o MongoDB em lote.
//
// Chave no Redis:  pos:{usuarioId}:{documentoId}   (tipo HASH)
//   campos: pagina, scroll_y, ts, dispositivo
// Conjunto:        pos:pendentes   (chaves que mudaram e ainda não foram para o MongoDB)

const conexao = require('../db/conexao');
const cfg = require('../config');

const PENDENTES = 'pos:pendentes';

// Script Lua: roda de forma ATÔMICA dentro do Redis.
// RN01 - só grava se o timestamp recebido for MAIS RECENTE que o salvo
// (vence o dispositivo com a interação mais recente).
const SCRIPT_SALVAR = `
local ts_atual = redis.call('HGET', KEYS[1], 'ts')
if ts_atual and tonumber(ts_atual) >= tonumber(ARGV[1]) then
  return 0
end
redis.call('HSET', KEYS[1], 'ts', ARGV[1], 'pagina', ARGV[2], 'scroll_y', ARGV[3], 'dispositivo', ARGV[4])
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[5]))
if ARGV[6] == '1' then
  redis.call('SADD', KEYS[2], KEYS[1])
  -- Pub/Sub: avisa na hora os outros aparelhos que estão com o documento aberto
  -- canal "eventos:{usuario}:{documento}" (KEYS[1] = "pos:{usuario}:{documento}")
  redis.call('PUBLISH', 'eventos:' .. string.sub(KEYS[1], 5), cjson.encode({
    tipo = 'posicao', pagina = tonumber(ARGV[2]), scroll_y = tonumber(ARGV[3]),
    ts = tonumber(ARGV[1]), dispositivo = ARGV[4]
  }))
end
return 1
`;

function chave(usuarioId, documentoId) {
  return `pos:${usuarioId}:${documentoId}`;
}

// CONSULTA 1 - Salvar a posição (retorna true se aceitou, false se era mais antiga)
async function salvar(usuarioId, documentoId, pos, marcarPendente = true) {
  const r = await conexao.redis.eval(SCRIPT_SALVAR, {
    keys: [chave(usuarioId, documentoId), PENDENTES],
    arguments: [
      String(pos.ts), String(pos.pagina), String(pos.scroll_y),
      String(pos.dispositivo || 'desconhecido'), String(cfg.TTL_POSICAO_SEG),
      marcarPendente ? '1' : '0',
    ],
  });
  return r === 1;
}

// CONSULTA 2 - Ler a última posição (Redis primeiro; se não tiver, busca no MongoDB)
async function ler(usuarioId, documentoId) {
  const h = await conexao.redis.hGetAll(chave(usuarioId, documentoId));
  if (h && h.ts) {
    return {
      pagina: Number(h.pagina), scroll_y: Number(h.scroll_y), ts: Number(h.ts),
      dispositivo: h.dispositivo, origem: 'redis',
    };
  }

  const p = await conexao.col('progresso').findOne(
    { usuario_id: usuarioId, documento_id: documentoId },
    { projection: { pagina_atual: 1, scroll_y: 1, ultimo_ts: 1, dispositivo: 1 } },
  );
  if (!p) return null;

  const pos = {
    pagina: p.pagina_atual, scroll_y: p.scroll_y || 0, ts: Number(p.ultimo_ts) || 0,
    dispositivo: p.dispositivo || '', origem: 'mongo',
  };
  // Aquece o cache: próximas leituras já vêm do Redis (sem marcar como pendente)
  if (pos.ts > 0) await salvar(usuarioId, documentoId, pos, false);
  return pos;
}

async function apagar(usuarioId, documentoId) {
  const k = chave(usuarioId, documentoId);
  await conexao.redis.multi().del(k).sRem(PENDENTES, k).exec();
}

module.exports = { salvar, ler, apagar, chave, PENDENTES };
