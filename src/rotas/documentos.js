// Usuários, biblioteca (RF03 / RN03) e arquivos PDF
const express = require('express');
const { PDFDocument } = require('pdf-lib');
const conexao = require('../db/conexao');
const { gravarPdf } = require('../db/arquivos');
const posicao = require('../servicos/posicao');
const { erro, idOuErro, exigirUsuario } = require('./util');

const router = express.Router();

// Usuários de demonstração (tela de seleção)
router.get('/usuarios', async (req, res) => {
  const lista = await conexao.col('usuarios')
    .find({ demo: true }, { projection: { nome: 1, email: 1 } })
    .sort({ nome: 1 }).toArray();
  res.json(lista);
});

router.use(exigirUsuario);

// CONSULTA 3 - Biblioteca do usuário, abertos mais recentemente primeiro (RF03),
// já com o percentual de leitura (RN03). Usa o índice { usuario_id: 1, ultimo_acesso: -1 }.
router.get('/biblioteca', async (req, res) => {
  const itens = await conexao.col('progresso')
    .find({ usuario_id: req.usuarioId }, {
      projection: {
        _id: 0, documento_id: 1, titulo: 1, total_paginas: 1, pagina_atual: 1,
        percentual: 1, dispositivo: 1, ultimo_acesso: 1,
      },
    })
    .sort({ ultimo_acesso: -1 })
    .limit(100)
    .toArray();
  res.json(itens);
});

// Upload de um PDF (o corpo da requisição é o próprio arquivo)
router.post('/documentos', express.raw({ type: 'application/pdf', limit: '50mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw erro(400, 'Envie um arquivo PDF');

  let pdf;
  try {
    pdf = await PDFDocument.load(req.body, { ignoreEncryption: true, updateMetadata: false });
  } catch {
    throw erro(400, 'O arquivo não é um PDF válido');
  }

  const titulo = decodeURIComponent(req.get('x-titulo') || 'Documento sem título').slice(0, 200);
  const totalPaginas = pdf.getPageCount();
  const agora = new Date();

  const arquivoId = await gravarPdf(conexao.bucket, req.body, `${titulo}.pdf`);
  const { insertedId } = await conexao.col('documentos').insertOne({
    titulo, total_paginas: totalPaginas, tamanho_bytes: req.body.length,
    arquivo_id: arquivoId, enviado_por: req.usuarioId, enviado_em: agora,
  });

  // Já entra na biblioteca de quem enviou
  await conexao.col('progresso').insertOne({
    usuario_id: req.usuarioId, documento_id: insertedId, titulo, total_paginas: totalPaginas,
    pagina_atual: 1, scroll_y: 0, percentual: 0, dispositivo: req.dispositivo,
    ultimo_ts: 0, ultimo_acesso: agora,
  });

  res.status(201).json({ documento_id: insertedId, titulo, total_paginas: totalPaginas });
});

// Abrir um documento: atualiza "ultimo_acesso" (ordem da biblioteca) e devolve a última posição
router.post('/documentos/:id/abrir', async (req, res) => {
  const documentoId = idOuErro(req.params.id);
  const prog = await conexao.col('progresso').findOneAndUpdate(
    { usuario_id: req.usuarioId, documento_id: documentoId },
    { $set: { ultimo_acesso: new Date() } },
    { returnDocument: 'after', projection: { titulo: 1, total_paginas: 1 } },
  );
  if (!prog) throw erro(404, 'Documento não está na sua biblioteca');

  res.json({
    documento: { id: documentoId, titulo: prog.titulo, total_paginas: prog.total_paginas },
    posicao: await posicao.ler(req.usuarioId, documentoId),
  });
});

// Baixar o PDF (direto do GridFS)
router.get('/documentos/:id/arquivo', async (req, res) => {
  const documentoId = idOuErro(req.params.id);
  const naBiblioteca = await conexao.col('progresso')
    .countDocuments({ usuario_id: req.usuarioId, documento_id: documentoId }, { limit: 1 });
  if (!naBiblioteca) throw erro(404, 'Documento não está na sua biblioteca');

  const doc = await conexao.col('documentos').findOne({ _id: documentoId });
  if (!doc) throw erro(404, 'Documento não encontrado');

  res.set('Content-Type', 'application/pdf');
  res.set('Cache-Control', 'private, max-age=3600');
  conexao.bucket.openDownloadStream(doc.arquivo_id)
    .on('error', () => res.destroy())
    .pipe(res);
});

// Remover da biblioteca (apaga progresso, anotações e posição do usuário).
// Se ninguém mais tiver o documento, apaga também o arquivo.
router.delete('/documentos/:id', async (req, res) => {
  const documentoId = idOuErro(req.params.id);
  const filtro = { usuario_id: req.usuarioId, documento_id: documentoId };

  const r = await conexao.col('progresso').deleteOne(filtro);
  if (!r.deletedCount) throw erro(404, 'Documento não está na sua biblioteca');
  const anot = await conexao.col('anotacoes').deleteMany(filtro);
  await posicao.apagar(req.usuarioId, documentoId);

  let arquivoApagado = false;
  if (!(await conexao.col('progresso').countDocuments({ documento_id: documentoId }, { limit: 1 }))) {
    const doc = await conexao.col('documentos').findOneAndDelete({ _id: documentoId });
    if (doc) {
      await conexao.bucket.delete(doc.arquivo_id).catch(() => {});
      arquivoApagado = true;
    }
  }
  res.json({ removido: true, anotacoes_apagadas: anot.deletedCount, arquivo_apagado: arquivoApagado });
});

module.exports = router;
