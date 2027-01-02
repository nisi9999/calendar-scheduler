// まだNotionに届いていない写真を、端末の中（IndexedDB）に控えます。
// 一部の古いiOSは写真をそのままの形で保存できないことがあるため、中身のデータにして入れます。
const DB_NAME = 'calendar-scheduler';
const STORE = 'photos';

let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => {
      // しばらく使わない間に切れたときは、次に使うときに開き直します。
      request.result.onclose = () => { opening = null; };
      resolve(request.result);
    };
    request.onerror = () => { opening = null; reject(request.error); };
  });
  return opening;
}

/** action で頼んだ読み書きが、端末に書き込まれるところまで待ちます。 */
async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
  });
}

export async function putPhoto(key, blob) {
  const bytes = await blob.arrayBuffer();
  await run('readwrite', (store) => store.put({ bytes, type: blob.type }, key));
}

export async function getPhoto(key) {
  const saved = await run('readonly', (store) => store.get(key));
  return saved ? new Blob([saved.bytes], { type: saved.type }) : null;
}

export const deletePhoto = (key) => run('readwrite', (store) => store.delete(key));
export const clearPhotos = () => run('readwrite', (store) => store.clear());
