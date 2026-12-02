// =====================================================================
// AS 5 CONSULTAS CRÍTICAS + CRUD + estatísticas (scripts reais usados pelo sistema)
// Executar (com o docker compose rodando e depois do "npm run seed"):
//   docker exec -it leitor-mongo mongosh leitor /scripts/consultas.mongosh.js
// =====================================================================

// Mostra se a consulta usou índice (IXSCAN) ou varreu a coleção (COLLSCAN)
function plano(explicacao) {
  const etapas = [];
  (function andar(e) {
    if (!e) return;
    etapas.push(e.stage + (e.indexName ? `(${e.indexName})` : ''));
    andar(e.inputStage);
    (e.inputStages || []).forEach(andar);
  })(explicacao.queryPlanner.winningPlan.queryPlan || explicacao.queryPlanner.winningPlan);
  const s = explicacao.executionStats;
  print(`   plano: ${etapas.join(' <- ')}`);
  print(`   documentos examinados: ${s.totalDocsExamined} | retornados: ${s.nReturned} | tempo: ${s.executionTimeMillis} ms`);
}

function titulo(t) {
  print('\n' + '='.repeat(70) + '\n' + t + '\n' + '='.repeat(70));
}

const ana = db.usuarios.findOne({ email: 'ana@exemplo.com' });
const apostila = db.documentos.findOne({ titulo: 'Apostila de Banco de Dados II' });
if (!ana || !apostila) {
  print('Rode "npm run seed" antes deste script.');
  quit(1);
}

// ---------------------------------------------------------------------
titulo('CONSULTA 1 - Salvar a posição de leitura (RF01 + RN01)');
// ---------------------------------------------------------------------
print(`Parte em tempo real: REDIS (a cada 2 s, só em memória). Script Lua atômico:
   HGET pos:{usuario}:{doc} ts            -> se ts recebido <= ts salvo, descarta (RN01)
   HSET pos:{usuario}:{doc} ts .. pagina .. scroll_y .. dispositivo ..
   SADD pos:pendentes pos:{usuario}:{doc}
Parte persistente: MONGODB, em lote a cada 5 s (o sincronizador faz este update):`);

const tsNovo = Date.now();
const r1 = db.progresso.updateOne(
  { usuario_id: ana._id, documento_id: apostila._id, ultimo_ts: { $lt: tsNovo } }, // RN01 no banco também
  [{
    $set: {
      pagina_atual: 18, scroll_y: 0.25, dispositivo: 'Notebook', ultimo_ts: tsNovo, ultimo_acesso: new Date(tsNovo),
      // RN03: percentual calculado pelo próprio banco
      percentual: { $min: [100, { $round: [{ $multiply: [{ $divide: [18, '$total_paginas'] }, 100] }, 0] }] },
    },
  }],
);
printjson(r1);

print('\nTentando gravar uma posição MAIS ANTIGA (outro dispositivo atrasado):');
printjson(db.progresso.updateOne(
  { usuario_id: ana._id, documento_id: apostila._id, ultimo_ts: { $lt: tsNovo - 10000 } },
  [{ $set: { pagina_atual: 2 } }],
));
print('-> matchedCount 0: a posição antiga foi descartada.');

// ---------------------------------------------------------------------
titulo('CONSULTA 2 - Buscar a última posição ao abrir em outro dispositivo');
// ---------------------------------------------------------------------
print('Primeiro no Redis:  HGETALL pos:{usuario}:{doc}');
print('Se não estiver no Redis (expirou), busca no MongoDB:');
const filtro2 = { usuario_id: ana._id, documento_id: apostila._id };
const proj2 = { _id: 0, pagina_atual: 1, scroll_y: 1, ultimo_ts: 1, dispositivo: 1 };
printjson(db.progresso.findOne(filtro2, proj2));
plano(db.progresso.find(filtro2, proj2).explain('executionStats'));

// ---------------------------------------------------------------------
titulo('CONSULTA 3 - Biblioteca do usuário, abertos mais recentemente (RF03 + RN03)');
// ---------------------------------------------------------------------
const filtro3 = { usuario_id: ana._id };
const proj3 = { _id: 0, titulo: 1, percentual: 1, pagina_atual: 1, total_paginas: 1, ultimo_acesso: 1, dispositivo: 1 };
db.progresso.find(filtro3, proj3).sort({ ultimo_acesso: -1 }).forEach((d) => {
  print(`   ${d.ultimo_acesso.toISOString()}  ${String(d.percentual).padStart(3)}%  pág ${d.pagina_atual}/${d.total_paginas}  ${d.titulo}`);
});
plano(db.progresso.find(filtro3, proj3).sort({ ultimo_acesso: -1 }).explain('executionStats'));
print('   (sem estágio SORT: a ordenação já vem pronta do índice)');

// ---------------------------------------------------------------------
titulo('CONSULTA 4 - Anotações de um documento, por página (RF02)');
// ---------------------------------------------------------------------
const filtro4 = { usuario_id: ana._id, documento_id: apostila._id, deletado: false };
db.anotacoes.find(filtro4, { _id: 0, pagina: 1, tipo: 1, texto: 1, cor: 1 }).sort({ pagina: 1 }).forEach((a) => {
  print(`   pág ${String(a.pagina).padStart(2)}  ${a.tipo.padEnd(9)} ${a.cor}  ${a.texto || '(só marcação)'}`);
});
plano(db.anotacoes.find(filtro4).sort({ pagina: 1 }).explain('executionStats'));

// ---------------------------------------------------------------------
titulo('CONSULTA 5 - Sincronizar anotações feitas offline (RN02)');
// ---------------------------------------------------------------------
const agora = Date.now();
function upsertAnotacao(clientId, texto, quando) {
  return {
    updateOne: {
      filter: { usuario_id: ana._id, client_id: clientId, atualizado_em: { $lt: new Date(quando) } },
      update: {
        $set: {
          documento_id: apostila._id, tipo: 'nota', pagina: 9, texto, cor: '#81c784',
          coords: { x: 0.1, y: 0.4, largura: 0.6, altura: 0.05 },
          dispositivo: 'Celular', atualizado_em: new Date(quando), deletado: false,
        },
        $setOnInsert: { criado_em: new Date(quando) },
      },
      upsert: true,
    },
  };
}
function sincronizar(lote) {
  try {
    const r = db.anotacoes.bulkWrite(lote, { ordered: false });
    print(`   inseridas: ${r.upsertedCount} | atualizadas: ${r.modifiedCount}`);
  } catch (e) {
    // Código 11000 = o servidor já tem uma versão mais nova (índice único bloqueou a duplicata)
    const erros = e.writeErrors || [];
    print(`   inseridas: ${e.result.upsertedCount} | atualizadas: ${e.result.modifiedCount} | ignoradas (servidor já tinha versão igual ou mais nova): ${erros.length}`);
  }
}
print('Lote 1: duas anotações criadas offline no celular');
sincronizar([upsertAnotacao('demo-offline-1', 'Feita no ônibus, sem internet', agora), upsertAnotacao('demo-offline-2', 'Outra nota offline', agora)]);
print('Lote 2: o celular reenviou o mesmo lote (falha de rede) -> não duplica');
sincronizar([upsertAnotacao('demo-offline-1', 'Feita no ônibus, sem internet', agora), upsertAnotacao('demo-offline-2', 'Outra nota offline', agora)]);
print('Lote 3: uma edição mais nova e uma versão mais antiga');
sincronizar([upsertAnotacao('demo-offline-1', 'Editada depois no notebook', agora + 1000), upsertAnotacao('demo-offline-2', 'Versão antiga', agora - 60000)]);
print('Resultado no banco:');
db.anotacoes.find({ usuario_id: ana._id, client_id: /^demo-offline/ }, { _id: 0, client_id: 1, texto: 1 }).forEach((a) => print(`   ${a.client_id}: ${a.texto}`));

// ---------------------------------------------------------------------
titulo('CRUD - operações básicas');
// ---------------------------------------------------------------------
print('CREATE - nova anotação:');
printjson(db.anotacoes.insertOne({
  usuario_id: ana._id, documento_id: apostila._id, client_id: 'demo-crud-1', tipo: 'highlight', pagina: 4,
  coords: { x: 0.1, y: 0.1, largura: 0.5, altura: 0.04 }, cor: '#ffd54f', texto: '',
  dispositivo: 'mongosh', criado_em: new Date(), atualizado_em: new Date(), deletado: false,
}));
print('READ:');
printjson(db.anotacoes.findOne({ usuario_id: ana._id, client_id: 'demo-crud-1' }, { _id: 0, pagina: 1, tipo: 1, texto: 1 }));
print('UPDATE - vira nota com texto:');
printjson(db.anotacoes.updateOne({ usuario_id: ana._id, client_id: 'demo-crud-1' }, { $set: { tipo: 'nota', texto: 'Texto adicionado', atualizado_em: new Date() } }));
print('DELETE lógico (soft delete, para os outros dispositivos saberem que foi apagada):');
printjson(db.anotacoes.updateOne({ usuario_id: ana._id, client_id: 'demo-crud-1' }, { $set: { deletado: true, atualizado_em: new Date() } }));
print('DELETE físico:');
printjson(db.anotacoes.deleteMany({ usuario_id: ana._id, client_id: /^demo-/ }));

print('\nVALIDAÇÃO DO ESQUEMA - tentando inserir anotação com página 0 e cor inválida:');
try {
  db.anotacoes.insertOne({
    usuario_id: ana._id, documento_id: apostila._id, client_id: 'invalida', tipo: 'nota', pagina: 0,
    coords: { x: 0, y: 0, largura: 0, altura: 0 }, cor: 'azul', atualizado_em: new Date(), deletado: false,
  });
} catch (e) {
  print(`   recusada pelo $jsonSchema: ${e.errmsg || e.message}`);
}

// ---------------------------------------------------------------------
titulo('Extra - estatísticas da base');
// ---------------------------------------------------------------------
print('Leitores por documento e progresso médio (aggregation):');
db.progresso.aggregate([
  { $group: { _id: '$titulo', leitores: { $sum: 1 }, progresso_medio: { $avg: '$percentual' }, concluidos: { $sum: { $cond: [{ $gte: ['$percentual', 100] }, 1, 0] } } } },
  { $sort: { leitores: -1 } },
]).forEach((g) => print(`   ${g._id.padEnd(32)} leitores: ${g.leitores}  média: ${g.progresso_medio.toFixed(1)}%  concluídos: ${g.concluidos}`));

// ---------------------------------------------------------------------
titulo('NOVO - Marcadores (páginas favoritadas) da Ana na apostila');
// ---------------------------------------------------------------------
print('São anotações do tipo "marcador": usam o mesmo índice e a mesma sincronização offline (RN02).');
db.anotacoes.find({ usuario_id: ana._id, documento_id: apostila._id, tipo: 'marcador', deletado: false }, { _id: 0, pagina: 1, dispositivo: 1 })
  .sort({ pagina: 1 }).forEach((m) => print(`   página ${m.pagina} (marcada no ${m.dispositivo})`));

// ---------------------------------------------------------------------
titulo('NOVO - Estatísticas de leitura (coleção TIME SERIES + aggregation)');
// ---------------------------------------------------------------------
const info = db.getCollectionInfos({ name: 'sessoes_leitura' })[0];
print(`Tipo da coleção: ${info.type} · timeField: ${info.options.timeseries.timeField} · metaField: ${info.options.timeseries.metaField} · granularidade: ${info.options.timeseries.granularity}`);
print(`Medições guardadas: ${db.sessoes_leitura.countDocuments()} (cada uma = ~30 s de leitura ativa)`);

print('\nMinutos lidos por dia pela Ana nos últimos 7 dias (fuso de Manaus):');
db.sessoes_leitura.aggregate([
  { $match: { 'meta.usuario_id': ana._id, inicio: { $gte: new Date(Date.now() - 7 * 86400000) } } },
  { $group: {
    _id: { $dateToString: { format: '%Y-%m-%d', date: '$inicio', timezone: 'America/Manaus' } },
    minutos: { $sum: { $divide: ['$segundos', 60] } },
    paginas: { $sum: '$paginas' },
  } },
  { $sort: { _id: 1 } },
]).forEach((d) => print(`   ${d._id}  ${'█'.repeat(Math.round(d.minutos / 2)).padEnd(22)} ${Math.round(d.minutos)} min · ${d.paginas} páginas`));

print('\nDocumentos mais lidos no mês, com título da biblioteca ($lookup em progresso):');
db.sessoes_leitura.aggregate([
  { $match: { 'meta.usuario_id': ana._id, inicio: { $gte: new Date(Date.now() - 30 * 86400000) } } },
  { $group: { _id: '$meta.documento_id', segundos: { $sum: '$segundos' } } },
  { $sort: { segundos: -1 } },
  { $lookup: {
    from: 'progresso', let: { doc: '$_id' },
    pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$documento_id', '$$doc'] }, { $eq: ['$usuario_id', ana._id] }] } } }],
    as: 'livro',
  } },
  { $unwind: '$livro' },
]).forEach((m) => print(`   ${m.livro.titulo.padEnd(32)} ${Math.round(m.segundos / 60)} min · ${m.livro.percentual}% lido`));

const [ritmo] = db.sessoes_leitura.aggregate([
  { $match: { 'meta.usuario_id': ana._id } },
  { $group: { _id: null, segundos: { $sum: '$segundos' }, paginas: { $sum: '$paginas' } } },
  { $project: { _id: 0, seg_por_pagina: { $round: [{ $divide: ['$segundos', '$paginas'] }, 0] } } },
]).toArray();
print(`\nRitmo médio da Ana: ${ritmo.seg_por_pagina} s por página (usado no "tempo para terminar" do leitor)`);

// ---------------------------------------------------------------------
titulo('NOVO - Capas no GridFS');
// ---------------------------------------------------------------------
print(`Capas salvas (bucket "capas"): ${db.getCollection('capas.files').countDocuments()}`);
print('Elas são geradas pelo navegador na primeira vez que a biblioteca abre (depois do seed).');

print('\nÍndices criados:');
['usuarios', 'progresso', 'anotacoes', 'sessoes_leitura'].forEach((c) => {
  db.getCollection(c).getIndexes().forEach((i) => print(`   ${c}.${i.name}  ${JSON.stringify(i.key)}${i.unique ? '  (único)' : ''}`));
});
print('');
