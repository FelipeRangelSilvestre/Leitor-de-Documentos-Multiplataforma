// Anotações e marcações (RF02) com sincronização offline (RN02)
const express = require('express');
const conexao = require('../db/conexao');
const eventos = require('../servicos/eventos');
const { erro, idOuErro, exigirUsuario } = require('./util');

const router = express.Router();
router.use(exigirUsuario);

const num01 = (v) => typeof v === 'number' && v >= 0 && v <= 1;

// Valida uma anotação vinda do dispositivo. Retorna null se for inválida.
function validar(a) {
  if (!a || typeof a.client_id !== 'string' || a.client_id.length < 8 || a.client_id.length > 64) return null;
  if (!['highlight', 'nota', 'marcador'].includes(a.tipo)) return null;
  if (!Number.isInteger(a.pagina) || a.pagina < 1) return null;
  const c = a.coords || {};
  if (![c.x, c.y, c.largura, c.altura].every(num01)) return null;
  if (!Number.isFinite(a.atualizado_em) || a.atualizado_em > Date.now() + 60_000) return null;
  return {
    client_id: a.client_id,
    tipo: a.tipo,
    pagina: a.pagina,
    coords: { x: c.x, y: c.y, largura: c.largura, altura: c.altura },
    cor: /^#[0-9a-fA-F]{6}$/.test(a.cor) ? a.cor : '#ffd54f',
    texto: String(a.texto || '').slice(0, 5000),
    deletado: a.deletado === true,
    criado_em: new Date(Number.isFinite(a.criado_em) ? a.criado_em : a.atualizado_em),
    atualizado_em: new Date(a.atualizado_em),
  };
}

// CONSULTA 4 - Anotações de um documento, ordenadas por página
// Usa o índice { usuario_id: 1, documento_id: 1, pagina: 1 }
function listar(usuarioId, documentoId) {
  return conexao.col('anotacoes')
    .find({ usuario_id: usuarioId, documento_id: documentoId, deletado: false })
    .sort({ pagina: 1 })
    .toArray();
}

// Formato enviado ao navegador (datas viram números em ms)
const paraCliente = (a) => ({
  client_id: a.client_id, tipo: a.tipo, pagina: a.pagina, coords: a.coords, cor: a.cor,
  texto: a.texto, deletado: a.deletado, dispositivo: a.dispositivo,
  criado_em: a.criado_em?.getTime(), atualizado_em: a.atualizado_em.getTime(),
});

router.get('/anotacoes/:docId', async (req, res) => {
  const documentoId = idOuErro(req.params.docId);
  res.json((await listar(req.usuarioId, documentoId)).map(paraCliente));
});

// CONSULTA 5 - Sincronizar lote de anotações (criadas/editadas/apagadas, inclusive offline).
// Upsert por client_id + "vence a edição mais recente" (atualizado_em).
// Se o banco já tiver uma versão MAIS NOVA, o filtro não encontra o documento, o upsert tenta
// inserir e o índice único (usuario_id + client_id) bloqueia: a versão antiga é descartada.
router.post('/anotacoes/sync', async (req, res) => {
  const documentoId = idOuErro(req.body?.documento_id, 'documento_id');
  const recebidas = Array.isArray(req.body?.anotacoes) ? req.body.anotacoes : [];
  if (recebidas.length > 500) throw erro(413, 'Máximo de 500 anotações por lote');

  const naBiblioteca = await conexao.col('progresso')
    .countDocuments({ usuario_id: req.usuarioId, documento_id: documentoId }, { limit: 1 });
  if (!naBiblioteca) throw erro(404, 'Documento não está na sua biblioteca');

  const validas = recebidas.map(validar).filter(Boolean);
  const resultado = { recebidas: recebidas.length, aplicadas: 0, ignoradas: 0, rejeitadas: recebidas.length - validas.length };

  if (validas.length) {
    const ops = validas.map(({ criado_em, ...a }) => ({
      updateOne: {
        filter: { usuario_id: req.usuarioId, client_id: a.client_id, atualizado_em: { $lt: a.atualizado_em } },
        update: {
          $set: { ...a, documento_id: documentoId, dispositivo: req.dispositivo },
          $setOnInsert: { criado_em },
        },
        upsert: true,
      },
    }));

    try {
      const r = await conexao.col('anotacoes').bulkWrite(ops, { ordered: false });
      resultado.aplicadas = r.upsertedCount + r.modifiedCount;
    } catch (e) {
      const erros = e.writeErrors ? [].concat(e.writeErrors) : [];
      if (!erros.length || erros.some((w) => w.code !== 11000)) throw e;
      resultado.aplicadas = e.result.upsertedCount + e.result.modifiedCount;
      resultado.ignoradas = erros.length; // o servidor já tinha uma versão mais nova
    }
  }

  // Avisa na hora os outros aparelhos com o documento aberto (Redis Pub/Sub)
  if (resultado.aplicadas) {
    await eventos.publicar(req.usuarioId, documentoId, { tipo: 'anotacoes', dispositivo: req.dispositivo });
  }

  resultado.anotacoes = (await listar(req.usuarioId, documentoId)).map(paraCliente);
  res.json(resultado);
});

module.exports = router;
