// Posição de leitura (RF01 / RN01) - rota de altíssima frequência: só toca no Redis
const express = require('express');
const posicao = require('../servicos/posicao');
const sincronizador = require('../servicos/sincronizador');
const { erro, idOuErro, exigirUsuario } = require('./util');

const router = express.Router();
router.use(exigirUsuario);

function validar(corpo) {
  const pagina = Number(corpo.pagina);
  const scrollY = Number(corpo.scroll_y);
  const ts = Number(corpo.ts);
  const agora = Date.now();

  if (!Number.isInteger(pagina) || pagina < 1) throw erro(400, 'pagina inválida');
  if (!(scrollY >= 0 && scrollY <= 1)) throw erro(400, 'scroll_y deve estar entre 0 e 1');
  // Protege a regra "vence o mais recente": um relógio adiantado não pode travar a posição
  if (!Number.isFinite(ts) || ts > agora + 60_000 || ts < agora - 7 * 86_400_000) {
    throw erro(400, 'ts (timestamp) fora do intervalo aceito');
  }
  return { pagina, scroll_y: Math.round(scrollY * 1000) / 1000, ts };
}

// CONSULTA 1 - Salvar posição. ?flush=1 grava no MongoDB na hora (usado ao fechar o leitor)
router.put('/posicao/:docId', async (req, res) => {
  const documentoId = idOuErro(req.params.docId);
  const pos = { ...validar(req.body || {}), dispositivo: req.dispositivo };
  const aceito = await posicao.salvar(req.usuarioId, documentoId, pos);

  if (req.query.flush === '1') {
    await sincronizador.descarregarChave(posicao.chave(req.usuarioId, documentoId));
  }
  res.json({ aceito });
});

// CONSULTA 2 - Última posição conhecida (o outro dispositivo consulta esta rota)
router.get('/posicao/:docId', async (req, res) => {
  const documentoId = idOuErro(req.params.docId);
  res.json(await posicao.ler(req.usuarioId, documentoId));
});

module.exports = router;
