// Gravação dos PDFs no GridFS (o MongoDB divide o arquivo em pedaços de 255 KB).
function gravarPdf(bucket, buffer, nomeArquivo, contentType = 'application/pdf') {
  return new Promise((resolve, reject) => {
    const upload = bucket.openUploadStream(nomeArquivo, { contentType });
    upload.once('finish', () => resolve(upload.id));
    upload.once('error', reject);
    upload.end(buffer);
  });
}

module.exports = { gravarPdf };
