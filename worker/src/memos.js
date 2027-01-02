// メモをNotionに保存するための中継です。Notionのトークンをアプリに渡さずに済むよう、ここから呼び出します。
// 触れるのは NOTION_MEMO_SOURCE（メモ用のデータベース）のページだけです。メモの中身はここには残しません。
//
// メモは「1件＝1ページ、1行＝1段落」で、打った文字のまま保存します。
// 写真は画像のまま残し、文字を書き換えるときも触れません。

const NOTION_API = 'https://api.notion.com/v1';
const NOTION_VERSION = '2026-12-01';
const MAX_CHARS = 100_000;
const MAX_LINES = 1000;
const MAX_BLOCKS = MAX_LINES + 100; // 行のほかに、写真の分の余裕を見ます。
const MAX_LISTED = 300;
const PER_REQUEST = 100; // Notionが1回で受け取る行数の上限です。
const PER_TEXT = 2000; // Notionが1つの文字列として受け取る長さの上限です。
// 無料枠では1回の呼び出しで外部に50回までしか通信できないため、変更が多いときは全体を入れ直します。
const MAX_EDITS = 15;
const MAX_WAIT_SECONDS = 5;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // Notionの無料版が1ファイルとして受け取る大きさの上限です。

class MemoError extends Error {
  constructor(status, code, extra) {
    super(code);
    this.status = status;
    this.body = { error: code, ...extra };
  }
}

/** /memos への呼び出しを処理して、{ status, body } を返します（写真を読むときだけ { response }）。ログインの確認は呼び出し元で済ませてあります。 */
export async function handleMemos(request, env) {
  try {
    if (!env.NOTION_TOKEN || !env.NOTION_MEMO_SOURCE) throw new MemoError(503, 'not_configured');
    const { pathname, searchParams } = new URL(request.url);
    const photoPath = pathname.match(/^\/memos\/([0-9a-f-]{32,36})\/photos(?:\/([0-9a-f-]{32,36}))?$/);
    if (photoPath) return await handlePhoto(request, env, photoPath[1], photoPath[2], searchParams.get('name'));
    const id = pathname.match(/^\/memos(?:\/([0-9a-f-]{32,36}))?$/)?.[1];
    const body = ['POST', 'PUT'].includes(request.method) ? await readBody(request) : null;
    const isList = pathname === '/memos';
    if (isList && request.method === 'GET') return { status: 200, body: { memos: await listMemos(env) } };
    if (isList && request.method === 'POST') return { status: 200, body: await createMemo(env, body) };
    if (id && request.method === 'GET') return { status: 200, body: await readMemo(env, id) };
    if (id && request.method === 'PUT') return { status: 200, body: await saveMemo(env, id, body) };
    if (id && request.method === 'DELETE') {
      await getPage(env, id);
      await notion(env, 'PATCH', `/pages/${id}`, { in_trash: true });
      return { status: 204 };
    }
    throw new MemoError(404, 'not_found');
  } catch (error) {
    if (error instanceof MemoError) return { status: error.status, body: error.body };
    return { status: 502, body: { error: 'notion_unavailable' } };
  }
}

async function handlePhoto(request, env, id, photoId, name) {
  if (!photoId && request.method === 'POST') return { status: 200, body: await addPhoto(env, id, name, await readPhoto(request, name)) };
  if (photoId && request.method === 'GET') {
    const { image } = await getPhoto(env, id, photoId);
    return { response: await fetchPhoto(image[image.type].url) };
  }
  if (photoId && request.method === 'DELETE') {
    await getPhoto(env, id, photoId);
    await notion(env, 'DELETE', `/blocks/${photoId}`);
    return { status: 204 };
  }
  throw new MemoError(404, 'not_found');
}

async function readPhoto(request, name) {
  if (request.headers.get('Content-Type') !== 'image/jpeg' || !/^[\w-]{1,80}$/.test(name ?? '')) throw new MemoError(400, 'bad_request');
  const photo = await request.blob();
  if (photo.size > MAX_PHOTO_BYTES) throw new MemoError(413, 'photo_too_large');
  return photo;
}

/** 写真をNotionに送り、メモの最後に付けます。 */
async function addPhoto(env, id, name, photo) {
  const filename = `${name}.jpg`;
  const [, { blocks }] = await Promise.all([getPage(env, id), getContent(env, id)]);
  // 前回届いていて返事だけ届かなかったときに、二重に付けないようにします。
  let block = blocks.find((item) => isPhoto(item) && item.image.file && new URL(item.image.file.url).pathname.endsWith(`/${filename}`));
  if (!block) {
    const upload = await notion(env, 'POST', '/file_uploads', { filename, content_type: 'image/jpeg' });
    const form = new FormData();
    form.append('file', photo, filename);
    await notion(env, 'POST', `/file_uploads/${upload.id}/send`, form);
    const added = await notion(env, 'PATCH', `/blocks/${id}/children`, {
      children: [{ object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id: upload.id } } }], position: { type: 'end' },
    });
    [block] = added.results;
  }
  return { ...summary(await notion(env, 'GET', `/pages/${id}`)), photo: { id: block.id } };
}

/** 写真のブロックを読みます。そのメモに付いた写真でなければ「無い」とみなします。 */
async function getPhoto(env, id, photoId) {
  const [, block] = await Promise.all([getPage(env, id), notion(env, 'GET', `/blocks/${photoId}`)]);
  if (!isPhoto(block) || block.in_trash || block.parent?.page_id?.replaceAll('-', '') !== id.replaceAll('-', '')) throw new MemoError(404, 'not_found');
  return block;
}

/** 写真の中身を取り寄せます。Notionの写真のURLは1時間で切れるため、アプリにはURLではなく中身を渡します。 */
async function fetchPhoto(url) {
  const file = url.startsWith('https://') && await fetch(url);
  const type = file && file.headers.get('Content-Type');
  if (!file?.ok || !type?.startsWith('image/')) throw new MemoError(502, 'notion_unavailable');
  return new Response(file.body, { headers: { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

async function readBody(request) {
  const body = await request.json().catch(() => null);
  const isMemo = (value) => typeof value?.title === 'string' && typeof value.text === 'string';
  if (!isMemo(body) || (request.method === 'PUT' && !isMemo(body.base))) throw new MemoError(400, 'bad_request');
  if (body.text.length > MAX_CHARS || body.title.length > PER_TEXT || toLines(body.text).length > MAX_LINES) {
    throw new MemoError(413, 'too_long');
  }
  return body;
}

async function listMemos(env) {
  const memos = [];
  let cursor;
  do {
    const page = await notion(env, 'POST', `/data_sources/${env.NOTION_MEMO_SOURCE}/query`, {
      sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }],
      page_size: 100,
      ...(cursor && { start_cursor: cursor }),
    });
    memos.push(...page.results.map(summary));
    cursor = page.has_more ? page.next_cursor : null;
  } while (cursor && memos.length < MAX_LISTED);
  return memos;
}

async function readMemo(env, id) {
  const [page, content] = await Promise.all([getPage(env, id), getContent(env, id)]);
  return { ...summary(page), text: content.text, photos: content.photos, editable: content.editable };
}

async function createMemo(env, { title, text }) {
  const lines = toLines(text);
  const page = await notion(env, 'POST', '/pages', {
    parent: { type: 'data_source_id', data_source_id: env.NOTION_MEMO_SOURCE },
    properties: titleProperty(title),
    children: lines.slice(0, PER_REQUEST).map(paragraph),
  });
  await reportPartial(env, page.id, () => append(env, page.id, lines.slice(PER_REQUEST), { type: 'end' }));
  return summary(page);
}

/** base（最後に読んだ内容）から変わった分だけを書き込みます。1回で書ききれなければ、今の内容を text で返します。 */
async function saveMemo(env, id, { title, text, base }) {
  const [page, content] = await Promise.all([getPage(env, id), getContent(env, id)]);
  const changed = content.text !== text;
  // 今の内容が base と違えば、Notion側でも書き換えられています。上書きせずにアプリへ知らせます。
  if (changed && (!content.editable || content.text !== base.text)) throw new MemoError(409, 'conflict');

  return reportPartial(env, id, async () => {
    const finished = !changed || await writeLines(env, id, content, toLines(text));
    const renamed = title !== base.title;
    const latest = renamed || changed
      ? await notion(env, renamed ? 'PATCH' : 'GET', `/pages/${id}`, renamed ? { properties: titleProperty(title) } : undefined)
      : page;
    return { ...summary(latest), ...(!finished && { text: (await getContent(env, id)).text }) };
  });
}

/** 書き込みの途中で失敗したときに、Notionに今ある内容を添えて知らせます。アプリは次にそこから続けます。 */
async function reportPartial(env, id, write) {
  try {
    return await write();
  } catch {
    const current = await getContent(env, id).catch(() => null);
    throw new MemoError(502, 'partial', { id, ...(current && { text: current.text }) });
  }
}

/** 変わった行を書き込みます。まだ残りがあるときは false を返します。 */
async function writeLines(env, id, { blocks: all, photos }, lines) {
  const blocks = all.filter((block) => !isPhoto(block));
  const before = blocks.map(blockText);
  let head = 0;
  while (head < before.length && head < lines.length && before[head] === lines[head]) head++;
  let tail = 0;
  while (tail < before.length - head && tail < lines.length - head && before.at(-1 - tail) === lines.at(-1 - tail)) tail++;
  const oldBlocks = blocks.slice(head, blocks.length - tail);
  const newLines = lines.slice(head, lines.length - tail);
  const shared = Math.min(oldBlocks.length, newLines.length);

  // 入れ直すと写真も消えるので、写真があるときは1行ずつ直し、残りは次の呼び出しに回します。
  if (oldBlocks.length > MAX_EDITS && !photos.length) {
    await notion(env, 'PATCH', `/pages/${id}`, { erase_content: true });
    await append(env, id, lines, { type: 'end' });
    return true;
  }
  // 途中で失敗しても文字が減らないよう、足すのを先に、消すのを最後にします。
  const anchor = blocks[head + shared - 1];
  await append(env, id, newLines.slice(shared), anchor ? after(anchor) : { type: 'start' });
  const edits = [
    ...oldBlocks.slice(0, shared).map((block, i) => [block, newLines[i]]).filter(([block, line]) => blockText(block) !== line)
      .map(([block, line]) => ['PATCH', block, { paragraph: { rich_text: richText(line) } }]),
    ...oldBlocks.slice(shared).map((block) => ['DELETE', block]),
  ];
  for (const [method, block, body] of edits.slice(0, MAX_EDITS)) await notion(env, method, `/blocks/${block.id}`, body);
  return edits.length <= MAX_EDITS;
}

async function append(env, id, lines, position) {
  for (let from = 0; from < lines.length; from += PER_REQUEST) {
    const { results } = await notion(env, 'PATCH', `/blocks/${id}/children`, {
      children: lines.slice(from, from + PER_REQUEST).map(paragraph), position,
    });
    position = after(results.at(-1));
  }
}
const after = (block) => ({ type: 'after_block', after_block: { id: block.id } });

/** ページを読みます。メモ用のデータベースの外にあるものや、ゴミ箱にあるものは「無い」とみなします。 */
async function getPage(env, id) {
  const page = await notion(env, 'GET', `/pages/${id}`);
  const plain = (value) => value?.replaceAll('-', '');
  if (page.in_trash || plain(page.parent?.data_source_id) !== plain(env.NOTION_MEMO_SOURCE)) throw new MemoError(404, 'not_found');
  return page;
}

async function getContent(env, id) {
  const blocks = [];
  let cursor;
  do {
    const query = new URLSearchParams({ page_size: PER_REQUEST, ...(cursor && { start_cursor: cursor }) });
    const page = await notion(env, 'GET', `/blocks/${id}/children?${query}`);
    blocks.push(...page.results);
    cursor = page.has_more ? page.next_cursor : null;
  } while (cursor && blocks.length < MAX_BLOCKS);
  const photos = blocks.filter(isPhoto);
  const lines = blocks.filter((block) => !isPhoto(block));
  const editable = !cursor && lines.length <= MAX_LINES && lines.every(isPlain);
  return { blocks, editable, photos: photos.map(({ id: photo }) => ({ id: photo })), text: lines.map(editable ? blockText : readableText).join('\n') };
}

const isPhoto = (block) => block.type === 'image';

/** アプリで書き換えても何も失われない、飾りのない段落かどうかです。 */
function isPlain({ type, has_children: hasChildren, paragraph: content }) {
  return type === 'paragraph' && !hasChildren && (content.color ?? 'default') === 'default'
    && content.rich_text.every((item) => item.type === 'text' && isPlainLink(item)
      && Object.values(item.annotations ?? {}).every((value) => value === false || value === 'default'));
}
/** URLをそのまま書いただけのリンクは、飾りとみなしません。 */
const isPlainLink = ({ href, plain_text: text }) => !href || href.replace(/\/$/, '') === text.replace(/\/$/, '');

const plainText = (items = []) => items.map((item) => item.plain_text).join('');
const blockText = (block) => plainText(block[block.type]?.rich_text);

/** 読むだけのページで、飾りや文字以外のものを分かる形の文字にします。 */
function readableText(block) {
  const content = block[block.type];
  if (!content?.rich_text) return '［文字以外の内容］';
  const mark = { bulleted_list_item: '・', numbered_list_item: '・', to_do: content.checked ? '☑ ' : '☐ ' }[block.type] ?? '';
  return `${mark}${plainText(content.rich_text)}${block.has_children ? '［続きあり］' : ''}`;
}

const toLines = (text) => (text === '' ? [] : text.split('\n'));
const paragraph = (line) => ({ object: 'block', type: 'paragraph', paragraph: { rich_text: richText(line) } });
const titleProperty = (title) => ({ title: { title: richText(title) } });

function richText(text) {
  const items = [];
  for (let from = 0; from < text.length;) {
    let to = Math.min(from + PER_TEXT, text.length);
    // 絵文字などは2つの符号でできているので、その間では切りません。
    if (to < text.length && /[\uD800-\uDBFF]/.test(text[to - 1])) to--;
    items.push({ type: 'text', text: { content: text.slice(from, to) } });
    from = to;
  }
  return items;
}

function summary(page) {
  const title = Object.values(page.properties ?? {}).find((property) => property.type === 'title');
  return { id: page.id, title: plainText(title?.title), editedAt: page.last_edited_time, url: page.url };
}

async function notion(env, method, path, body, retries = 2) {
  const response = await fetch(NOTION_API + path, {
    method,
    headers: {
      Authorization: `Bearer ${env.NOTION_TOKEN}`, 'Notion-Version': NOTION_VERSION,
      // 写真を送るときの形式は、区切りの文字と一緒に自動で付きます。
      ...(!(body instanceof FormData) && { 'Content-Type': 'application/json' }),
    },
    body: body instanceof FormData ? body : body && JSON.stringify(body),
  });
  if (response.ok) return response.json();
  // 混み合っているときは書き込まれていないので、言われた秒数だけ待ってやり直せます。
  const wait = Number(response.headers.get('Retry-After') ?? 1);
  if ([429, 529].includes(response.status) && retries > 0 && wait <= MAX_WAIT_SECONDS) {
    await new Promise((resolve) => { setTimeout(resolve, wait * 1000); });
    return notion(env, method, path, body, retries - 1);
  }
  const aboutPage = /^\/(pages|blocks)\/./.test(path);
  if (response.status === 404 && aboutPage) throw new MemoError(404, 'not_found');
  if ([401, 403, 404].includes(response.status)) throw new MemoError(502, 'notion_access');
  throw new MemoError(502, 'notion_unavailable');
}
