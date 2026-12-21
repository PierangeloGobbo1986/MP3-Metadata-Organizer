// input.js: turn a file picker result or a drop into entries
// ({ file, path: ['Root','Album','01.mp3'] }) in every major browser.

export function entriesFromFileList(list) {
  return [...list].map(file => ({
    file,
    path: file.webkitRelativePath ? file.webkitRelativePath.split('/') : [file.name],
  }));
}

const readAll = reader => new Promise((resolve, reject) => {
  const out = [];
  const next = () => reader.readEntries(batch => {
    if (!batch.length) return resolve(out);
    out.push(...batch);
    next();
  }, reject);
  next();
});

const toFile = fe => new Promise((resolve, reject) => fe.file(resolve, reject));

async function walk(entry, prefix, out) {
  if (entry.isFile) {
    out.push({ file: await toFile(entry), path: [...prefix, entry.name] });
  } else if (entry.isDirectory) {
    const children = await readAll(entry.createReader());
    for (const c of children) await walk(c, [...prefix, entry.name], out);
  }
}

export async function entriesFromDrop(dataTransfer) {
  const items = [...(dataTransfer.items || [])];
  const roots = items.map(i => (i.webkitGetAsEntry ? i.webkitGetAsEntry() : null));
  if (!roots.length || roots.some(r => !r)) return entriesFromFileList(dataTransfer.files);
  const out = [];
  for (const r of roots) await walk(r, [], out);
  return out;
}
