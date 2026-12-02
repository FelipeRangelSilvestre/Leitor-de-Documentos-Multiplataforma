// Script de criação das estruturas do MongoDB (coleções, validações e índices).
// É executado pelo seed e também toda vez que o servidor inicia (é idempotente).

const validadores = {
  usuarios: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['nome', 'email', 'criado_em'],
      properties: {
        nome: { bsonType: 'string', maxLength: 100 },
        email: { bsonType: 'string', pattern: '^.+@.+$' },
        senha_hash: { bsonType: 'string', pattern: '^scrypt\\$' }, // nunca a senha em texto

        criado_em: { bsonType: 'date' },
      },
    },
  },

  documentos: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['titulo', 'total_paginas', 'arquivo_id', 'enviado_por', 'enviado_em'],
      properties: {
        titulo: { bsonType: 'string', maxLength: 200 },
        total_paginas: { bsonType: 'int', minimum: 1 },
        tamanho_bytes: { bsonType: ['int', 'long'] },
        arquivo_id: { bsonType: 'objectId' }, // referência ao arquivo no GridFS
        enviado_por: { bsonType: 'objectId' },
        enviado_em: { bsonType: 'date' },
      },
    },
  },

  // Uma entrada por (usuário, documento) = um item da biblioteca do usuário
  progresso: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['usuario_id', 'documento_id', 'titulo', 'total_paginas', 'pagina_atual',
        'percentual', 'ultimo_ts', 'ultimo_acesso'],
      properties: {
        usuario_id: { bsonType: 'objectId' },
        documento_id: { bsonType: 'objectId' },
        titulo: { bsonType: 'string' },            // cópia aninhada do documento (evita "join")
        total_paginas: { bsonType: 'int', minimum: 1 },
        pagina_atual: { bsonType: 'int', minimum: 1 },
        scroll_y: { bsonType: ['double', 'int'], minimum: 0, maximum: 1 },
        percentual: { bsonType: ['int', 'double'], minimum: 0, maximum: 100 },
        dispositivo: { bsonType: 'string' },
        ultimo_ts: { bsonType: ['long', 'int', 'double'] }, // timestamp (ms) da última interação: usado no RN01
        ultimo_acesso: { bsonType: 'date' },
      },
    },
  },

  anotacoes: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['usuario_id', 'documento_id', 'client_id', 'tipo', 'pagina', 'coords',
        'atualizado_em', 'deletado'],
      properties: {
        usuario_id: { bsonType: 'objectId' },
        documento_id: { bsonType: 'objectId' },
        client_id: { bsonType: 'string' }, // UUID gerado no dispositivo (permite criar offline)
        tipo: { enum: ['highlight', 'nota', 'marcador'] }, // marcador = página favoritada
        pagina: { bsonType: 'int', minimum: 1 },
        coords: {
          bsonType: 'object',
          required: ['x', 'y', 'largura', 'altura'],
          properties: {
            x: { bsonType: ['double', 'int'], minimum: 0, maximum: 1 },
            y: { bsonType: ['double', 'int'], minimum: 0, maximum: 1 },
            largura: { bsonType: ['double', 'int'], minimum: 0, maximum: 1 },
            altura: { bsonType: ['double', 'int'], minimum: 0, maximum: 1 },
          },
        },
        cor: { bsonType: 'string', pattern: '^#[0-9a-fA-F]{6}$' },
        texto: { bsonType: 'string', maxLength: 5000 },
        dispositivo: { bsonType: 'string' },
        criado_em: { bsonType: 'date' },
        atualizado_em: { bsonType: 'date' },
        deletado: { bsonType: 'bool' },
      },
    },
  },
};

const indices = {
  usuarios: [
    { key: { email: 1 }, name: 'email_unico', unique: true },
  ],
  progresso: [
    // Garante 1 registro por usuário+documento e atende a busca da posição (consulta 2)
    { key: { usuario_id: 1, documento_id: 1 }, name: 'usuario_documento_unico', unique: true },
    // Biblioteca ordenada por "aberto mais recentemente" (consulta 3 / RF03)
    { key: { usuario_id: 1, ultimo_acesso: -1 }, name: 'biblioteca_recentes' },
  ],
  anotacoes: [
    // Impede duplicar a mesma anotação quando o dispositivo reenviar o lote offline (RN02)
    { key: { usuario_id: 1, client_id: 1 }, name: 'anotacao_cliente_unica', unique: true },
    // Anotações de um documento, por página (consulta 4)
    { key: { usuario_id: 1, documento_id: 1, pagina: 1 }, name: 'anotacoes_por_pagina' },
  ],
  sessoes_leitura: [
    // Estatísticas de um usuário em um período (consultas de aggregation)
    { key: { 'meta.usuario_id': 1, inicio: -1 }, name: 'sessoes_por_usuario' },
  ],
};

// Coleção TIME SERIES: cada documento é uma medição de ~30 s de leitura ativa.
// O MongoDB agrupa as medições em "buckets" por meta + tempo, o que economiza
// espaço e acelera as agregações por período.
const SERIE_TEMPORAL = {
  nome: 'sessoes_leitura',
  opcoes: {
    timeseries: { timeField: 'inicio', metaField: 'meta', granularity: 'minutes' },
    expireAfterSeconds: 60 * 60 * 24 * 365 * 2, // guarda 2 anos de histórico
  },
};

async function criarEstrutura(db) {
  const existentes = new Set((await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name));

  for (const [nome, validator] of Object.entries(validadores)) {
    if (existentes.has(nome)) {
      await db.command({ collMod: nome, validator, validationLevel: 'strict' });
    } else {
      await db.createCollection(nome, { validator, validationLevel: 'strict' });
    }
  }

  if (!existentes.has(SERIE_TEMPORAL.nome)) {
    await db.createCollection(SERIE_TEMPORAL.nome, SERIE_TEMPORAL.opcoes);
  }

  for (const [nome, lista] of Object.entries(indices)) {
    await db.collection(nome).createIndexes(lista);
  }
}

module.exports = { criarEstrutura, validadores, indices };
