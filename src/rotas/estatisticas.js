// Estatísticas de leitura (coleção time series + aggregation pipeline)
const express = require('express');
const conexao = require('../db/conexao');
const estatisticas = require('../servicos/estatisticas');
const { erro, idOuErro, exigirUsuario } = require('./util');

const router = express.Router();
router.use(exigirUsuario);

// O leitor envia, a cada ~30 s, quantos segundos o usuário leu de verdade
// (aba visível e com interação recente) e quantas páginas avançou.
router.post('/estatisticas/sessao', async (req, res) => {
  const documentoId = idOuErro(req.body?.documento_id, 'documento_id');
  const segundos = Number(req.body?.segundos);
  const paginas = Number(req.body?.paginas || 0);
  if (!Number.isInteger(segundos) || segundos < 1 || segundos > 300) throw erro(400, 'segundos deve estar entre 1 e 300');
  if (!Number.isInteger(paginas) || paginas < 0 || paginas > 100) throw erro(400, 'paginas deve estar entre 0 e 100');

  const naBiblioteca = await conexao.col('progresso')
    .countDocuments({ usuario_id: req.usuarioId, documento_id: documentoId }, { limit: 1 });
  if (!naBiblioteca) throw erro(404, 'Documento não está na sua biblioteca');

  await estatisticas.registrarSessao(req.usuarioId, documentoId, segundos, paginas, req.dispositivo);
  res.status(201).json({ registrado: true });
});

router.get('/estatisticas', async (req, res) => {
  res.json(await estatisticas.painel(req.usuarioId, String(req.query.tz || 'America/Manaus')));
});

module.exports = router;
