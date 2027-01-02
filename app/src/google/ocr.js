// 写真の文字を読み取ります。Googleドライブに写真をドキュメントとして送ると、文字に変換される仕組みを使います。
// ドキュメントは読み取るためだけのもので、終わったらすぐに（ゴミ箱にも残さず）消します。
import { DRIVE_API, DRIVE_UPLOAD_API } from '../config.js';
import { googleFetch, googleJson, GoogleApiError } from './api.js';

const LEFTOVERS_KEY = 'cs.ocrLeftovers'; // 消せていないドキュメントのid

/** 写真（JPEG）の文字を返します。文字が見つからなければ空の文字列です。 */
export async function readPhotoText(photo) {
  await removeLeftovers();
  const id = await convert(photo);
  // 途中でアプリが閉じられても次に消せるよう、先に覚えておきます。
  setLeftovers([...leftovers(), id]);
  try {
    const response = await googleFetch(`${DRIVE_API}/files/${id}/export?mimeType=text/plain`);
    if (!response.ok) throw await toError(response);
    return clean(await response.text());
  } finally {
    await removeLeftovers();
  }
}

async function convert(photo) {
  const boundary = `cs-${crypto.randomUUID()}`;
  const metadata = { name: 'Calendar scheduler 読み取り用（自動で消えます）', mimeType: 'application/vnd.google-apps.document' };
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${photo.type}\r\n\r\n`, photo, `\r\n--${boundary}--`,
  ]);
  const query = new URLSearchParams({ uploadType: 'multipart', ocrLanguage: 'ja', fields: 'id' });
  const response = await googleFetch(`${DRIVE_UPLOAD_API}/files?${query}`, {
    method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body,
  });
  if (!response.ok) throw await toError(response);
  return (await response.json()).id;
}

const toError = async (response) => new GoogleApiError(response.status, (await response.json().catch(() => null))?.error?.message);

/** 先頭に入る写真の跡（区切り線）や、余分な空白を取り除きます。 */
function clean(text) {
  return text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replaceAll('\u00a0', ' ')
    .replace(/^\s*_{8,}\s*/, '').replace(/[ \t]+$/gm, '').trim();
}

function leftovers() {
  try {
    return JSON.parse(localStorage.getItem(LEFTOVERS_KEY)) ?? [];
  } catch {
    return [];
  }
}
const setLeftovers = (ids) => localStorage.setItem(LEFTOVERS_KEY, JSON.stringify(ids));

/** 消せなかったものは覚えたままにして、次の機会に消します。 */
async function removeLeftovers() {
  for (const id of leftovers()) {
    try {
      await googleJson(`${DRIVE_API}/files/${id}`, { method: 'DELETE' });
    } catch (error) {
      if (error.status !== 404) continue;
    }
    setLeftovers(leftovers().filter((item) => item !== id));
  }
}
