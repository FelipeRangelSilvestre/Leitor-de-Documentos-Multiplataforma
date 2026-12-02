// Estatísticas de leitura calculadas com AGGREGATION PIPELINE sobre a coleção
// time series "sessoes_leitura" (uma medição a cada ~30 s de leitura ativa).
const conexao = require('../db/conexao');

const RITMO_PADRAO = 90; // segundos por página quando ainda não há histórico

function fusoValido(tz) {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz });
    return tz;
  } catch {
    return 'America/Manaus';
  }
}

// "2026-11-19" no fuso do usuário
function dia(data, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(data);
}

// Ritmo médio do leitor (segundos por página), usado no "tempo restante" do leitor
async function ritmo(usuarioId) {
  const [t] = await conexao.col('sessoes_leitura').aggregate([
    { $match: { 'meta.usuario_id': usuarioId } },
    { $group: { _id: null, segundos: { $sum: '$segundos' }, paginas: { $sum: '$paginas' } } },
  ]).toArray();
  if (!t || t.paginas < 5) return RITMO_PADRAO;
  return Math.min(600, Math.max(10, Math.round(t.segundos / t.paginas)));
}

async function painel(usuarioId, tzPedido) {
  const tz = fusoValido(tzPedido);
  const sessoes = conexao.col('sessoes_leitura');
  const desde = new Date(Date.now() - 30 * 86_400_000);

  const [porDia, [totais], maisLidos, concluidos, lendo] = await Promise.all([
    // Minutos e páginas por dia (últimos 30 dias), agrupando no fuso do usuário
    sessoes.aggregate([
      { $match: { 'meta.usuario_id': usuarioId, inicio: { $gte: desde } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$inicio', timezone: tz } },
          segundos: { $sum: '$segundos' },
          paginas: { $sum: '$paginas' },
        },
      },
      { $sort: { _id: 1 } },
    ]).toArray(),

    // Totais de toda a história
    sessoes.aggregate([
      { $match: { 'meta.usuario_id': usuarioId } },
      { $group: { _id: null, segundos: { $sum: '$segundos' }, paginas: { $sum: '$paginas' } } },
    ]).toArray(),

    // Documentos mais lidos no mês, com título e % vindos da biblioteca ($lookup)
    sessoes.aggregate([
      { $match: { 'meta.usuario_id': usuarioId, inicio: { $gte: desde } } },
      { $group: { _id: '$meta.documento_id', segundos: { $sum: '$segundos' } } },
      { $sort: { segundos: -1 } },
      { $limit: 5 },
      {
        $lookup: {
          from: 'progresso',
          let: { doc: '$_id' },
          pipeline: [
            { $match: { $expr: { $and: [{ $eq: ['$documento_id', '$$doc'] }, { $eq: ['$usuario_id', usuarioId] }] } } },
            { $project: { _id: 0, titulo: 1, percentual: 1 } },
          ],
          as: 'livro',
        },
      },
      { $unwind: '$livro' },
      { $project: { _id: 0, documento_id: '$_id', segundos: 1, titulo: '$livro.titulo', percentual: '$livro.percentual' } },
    ]).toArray(),

    conexao.col('progresso').countDocuments({ usuario_id: usuarioId, percentual: { $gte: 100 } }),
    conexao.col('progresso').countDocuments({ usuario_id: usuarioId, percentual: { $gt: 0, $lt: 100 } }),
  ]);

  // Últimos 14 dias, preenchendo com zero os dias sem leitura
  const mapa = new Map(porDia.map((d) => [d._id, d]));
  const agora = Date.now();
  const dias = [];
  for (let i = 13; i >= 0; i--) {
    const d = dia(new Date(agora - i * 86_400_000), tz);
    dias.push({ dia: d, minutos: Math.round((mapa.get(d)?.segundos || 0) / 60), paginas: mapa.get(d)?.paginas || 0 });
  }

  // Sequência: dias seguidos com pelo menos 1 minuto de leitura (hoje ainda pode estar em aberto)
  let sequencia = 0;
  for (let i = 0; i < 365; i++) {
    const reg = mapa.get(dia(new Date(agora - i * 86_400_000), tz));
    if (reg && reg.segundos >= 60) sequencia++;
    else if (i > 0) break;
    if (i >= 29) break; // o pipeline busca só 30 dias
  }

  const hoje = mapa.get(dia(new Date(agora), tz));
  return {
    fuso: tz,
    hoje_minutos: Math.round((hoje?.segundos || 0) / 60),
    sequencia_dias: sequencia,
    total_minutos: Math.round((totais?.segundos || 0) / 60),
    total_paginas: totais?.paginas || 0,
    ritmo_seg_por_pagina: totais && totais.paginas >= 5 ? Math.round(totais.segundos / totais.paginas) : null,
    concluidos,
    lendo,
    dias,
    mais_lidos: maisLidos.map((m) => ({ ...m, minutos: Math.round(m.segundos / 60) })),
  };
}

async function registrarSessao(usuarioId, documentoId, segundos, paginas, dispositivo) {
  await conexao.col('sessoes_leitura').insertOne({
    inicio: new Date(),
    meta: { usuario_id: usuarioId, documento_id: documentoId },
    segundos,
    paginas,
    dispositivo,
  });
}

module.exports = { ritmo, painel, registrarSessao, RITMO_PADRAO };
