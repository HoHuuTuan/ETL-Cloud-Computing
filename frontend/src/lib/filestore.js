/** Lưu nội dung tệp người dùng nhập vào IndexedDB của trình duyệt (giữ lại sau khi tải lại trang). */
const DB_NAME = 'etl-studio-files'
const STORE = 'files'
let dbPromise

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }
  return dbPromise
}

function run(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode)
    const req = fn(t.objectStore(STORE))
    t.oncomplete = () => resolve(req?.result)
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error)
  }))
}

export const putBlob = (id, blob) => run('readwrite', (s) => s.put(blob, id))
export const getBlob = (id) => run('readonly', (s) => s.get(id))
export const deleteBlob = (id) => run('readwrite', (s) => s.delete(id))
