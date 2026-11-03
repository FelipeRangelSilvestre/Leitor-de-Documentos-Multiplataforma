// Copia as posições de leitura do Redis para o MongoDB em LOTE (write-behind).
// Milhares de envios por segundo viram 1 bulkWrite a cada poucos segundos.

const { ObjectId } = require('mongodb');
const conexao = require('../db/conexao');
const cfg = require('../config');
const { PENDENTES } = require('./posicao');

// Monta a atualização do MongoDB para uma posição vinda do Redis
function montarOperacao(chave, h) {
  const [, usuarioId, documentoId] = chave.split(':');
  if (!h || !h.ts || !ObjectId.isValid(usuarioId) || !ObjectId.isValid(documentoId)) return null;

  const ts = Number(h.ts);
  const pagina = Number(h.pagina);
  return {
    updateOne: {
      // RN01 também no MongoDB: só atualiza se for mais recente que o que está gravado
      filter: {
        usuario_id: new ObjectId(usuarioId),
        documento_id: new ObjectId(documentoId),
        ultimo_ts: { $lt: ts },
      },
      // Update com pipeline: o percentual (RN03) é calculado dentro do próprio banco
      update: [{
        $set: {
          pagina_atual: pagina,
          scroll_y: Number(h.scroll_y),
          dispositivo: { $literal: h.dispositivo || '' },
          ultimo_ts: ts,
          ultimo_acesso: new Date(ts),
          percentual: {
            $min: [100, { $round: [{ $multiply: [{ $divide: [pagina, '$total_paginas'] }, 100] }, 0] }],
          },
        },
      }],
    },
  };
}

async function descarregar(chaves) {
  if (!chaves.length) return 0;
  const multi = conexao.redis.multi();
  chaves.forEach((k) => multi.hGetAll(k));
  const valores = await multi.exec();

  const ops = chaves.map((k, i) => montarOperacao(k, valores[i])).filter(Boolean);
  if (!ops.length) return 0;
  const r = await conexao.col('progresso').bulkWrite(ops, { ordered: false });
  return r.modifiedCount;
}

// Esvazia o conjunto de pendentes (em blocos de 500)
async function descarregarPendentes() {
  let lidas = 0;
  let gravadas = 0;
  for (;;) {
    const chaves = await conexao.redis.sPop(PENDENTES, 500);
    if (!chaves || !chaves.length) break;
    lidas += chaves.length;
    gravadas += await descarregar(chaves);
  }
  if (lidas) console.log(`[sincronizador] ${lidas} posição(ões) do Redis -> ${gravadas} atualização(ões) no MongoDB`);
  return gravadas;
}

// Usado quando o leitor é fechado: grava aquela posição na hora
async function descarregarChave(chave) {
  await conexao.redis.sRem(PENDENTES, chave);
  return descarregar([chave]);
}

let timer = null;
let rodando = false;
function iniciar() {
  timer = setInterval(async () => {
    if (rodando) return;
    rodando = true;
    try {
      await descarregarPendentes();
    } catch (e) {
      console.error('[sincronizador]', e.message);
    } finally {
      rodando = false;
    }
  }, cfg.INTERVALO_FLUSH_MS);
}

function parar() {
  clearInterval(timer);
}

module.exports = { iniciar, parar, descarregarPendentes, descarregarChave };
