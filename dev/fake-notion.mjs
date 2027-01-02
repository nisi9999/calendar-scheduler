// 偽のNotionです。テストと手元の確認用サーバーで、本物の代わりにメモリ上のページを返します。
export const SOURCE = '00000000-0000-4000-8000-00000000000a';

const FILES = 'https://files.example/';

const json = (status, body, headers) => new Response(JSON.stringify(body), { status, headers });
const notFound = () => json(404, { object: 'error', status: 404, code: 'object_not_found', message: 'not found' });

export function fakeNotion() {
  const pages = new Map(); // id → { page, blocks }
  const calls = []; // 受け取った変更の記録
  const uploads = new Map(); // 送られたファイル。id → { name, blob }
  let count = 0;
  let clock = Date.parse('2027-01-01T00:00:00Z');
  const fail = { next: null }; // (method, path) => Response | null

  const newId = () => `10000000-0000-4000-8000-${String(++count).padStart(12, '0')}`;
  const now = () => new Date((clock += 60_000)).toISOString();
  const richText = (items) => items.map(({ text, annotations }) => {
    if (text.content.length > 2000) throw new Error('text.content は2000文字までです');
    return {
      type: 'text', text: { link: null, ...text }, plain_text: text.content, href: text.link?.url ?? null,
      annotations: { bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default', ...annotations },
    };
  });
  const block = ({ type = 'paragraph', ...rest }) => ({
    object: 'block', id: newId(), type, has_children: false, in_trash: false,
    [type]: type === 'image' ? image(rest.image)
      : { color: 'default', ...rest[type], ...(rest[type]?.rich_text && { rich_text: richText(rest[type].rich_text) }) },
  });
  function image(input) {
    if (input.type !== 'file_upload') return { caption: [], ...input };
    const { id } = input.file_upload;
    if (!uploads.get(id)?.blob) throw new Error('送り終わっていないファイルは付けられません');
    return { caption: [], type: 'file', file: { url: `${FILES}${id}/${uploads.get(id).name}?X-Amz-Expires=3600`, expiry_time: now() } };
  }
  const title = (items) => ({ 名前: { id: 'title', type: 'title', title: richText(items) } });

  function add(name, children = [], parent = SOURCE) {
    const id = newId();
    pages.set(id, {
      page: { object: 'page', id, url: `https://app.notion.com/p/${id.replaceAll('-', '')}`, last_edited_time: now(), in_trash: false, parent: { type: 'data_source_id', data_source_id: parent }, properties: title([{ text: { content: name } }]) },
      blocks: children.map(block),
    });
    return id;
  }

  async function fetch(url, { method = 'GET', headers, body } = {}) {
    const { pathname, searchParams } = new URL(url);
    if (url.startsWith(FILES)) return new Response(uploads.get(pathname.split('/')[1]).blob);
    const path = pathname.replace('/v1', '');
    const input = typeof body === 'string' ? JSON.parse(body) : undefined;
    const failed = fail.next?.(method, path);
    if (failed) return failed;
    if (headers.Authorization !== 'Bearer notion-token') return json(401, { code: 'unauthorized' });
    if (method !== 'GET' && !path.endsWith('/query')) calls.push({ method, path, body: input });
    if ((input?.children?.length ?? 0) > 100) return json(400, { code: 'validation_error' });

    if (path === '/file_uploads') {
      const id = newId();
      uploads.set(id, { name: input.filename, blob: null });
      return json(200, { object: 'file_upload', id, status: 'pending' });
    }
    if (/^\/file_uploads\/[^/]+\/send$/.test(path)) {
      const upload = uploads.get(path.split('/')[2]);
      upload.blob = body.get('file');
      return json(200, { object: 'file_upload', status: 'uploaded' });
    }
    if (path === `/data_sources/${SOURCE}/query`) {
      const list = [...pages.values()].map(({ page }) => page).filter((p) => !p.in_trash && p.parent.data_source_id === SOURCE)
        .sort((a, b) => b.last_edited_time.localeCompare(a.last_edited_time));
      return json(200, { object: 'list', results: list, has_more: false, next_cursor: null });
    }
    if (path === '/pages') {
      const id = add('', input.children, input.parent.data_source_id);
      pages.get(id).page.properties = title(input.properties.title.title);
      return json(200, pages.get(id).page);
    }
    const [, kind, id, children] = path.match(/^\/(pages|blocks)\/([^/]+)(\/children)?$/) ?? [];
    const entry = pages.get(id);
    if (kind === 'pages') {
      if (!entry) return notFound();
      if (method === 'PATCH') {
        if (input.properties) entry.page.properties = title(input.properties.title.title);
        if (input.erase_content) entry.blocks = [];
        if (input.in_trash !== undefined) entry.page.in_trash = input.in_trash;
        entry.page.last_edited_time = now();
      }
      return json(200, entry.page);
    }
    if (kind === 'blocks' && children) {
      if (!entry) return notFound();
      if (method === 'GET') {
        const from = Number(searchParams.get('start_cursor') ?? 0);
        const next = from + 100 < entry.blocks.length;
        return json(200, { object: 'list', results: entry.blocks.slice(from, from + 100), has_more: next, next_cursor: next ? String(from + 100) : null });
      }
      const added = input.children.map(block);
      const { type, after_block: after } = input.position ?? { type: 'end' };
      const at = type === 'start' ? 0 : type === 'end' ? entry.blocks.length : entry.blocks.findIndex((b) => b.id === after.id) + 1;
      entry.blocks.splice(at, 0, ...added);
      entry.page.last_edited_time = now();
      return json(200, { object: 'list', results: added });
    }
    const owner = [...pages.values()].find(({ blocks }) => blocks.some((b) => b.id === id));
    if (!owner) return notFound();
    const index = owner.blocks.findIndex((b) => b.id === id);
    if (method === 'GET') return json(200, { ...owner.blocks[index], parent: { type: 'page_id', page_id: owner.page.id } });
    owner.page.last_edited_time = now();
    if (method === 'DELETE') return json(200, owner.blocks.splice(index, 1)[0]);
    owner.blocks[index].paragraph.rich_text = richText(input.paragraph.rich_text);
    return json(200, owner.blocks[index]);
  }

  /** Notionに直接付けた写真を作ります。 */
  function addFile(name, blob) {
    const id = newId();
    uploads.set(id, { name, blob });
    return { type: 'image', image: { type: 'file_upload', file_upload: { id } } };
  }
  const lines = (id) => pages.get(id).blocks.map((b) => (b[b.type].rich_text ?? []).map((t) => t.plain_text).join(''));
  return { fetch, pages, calls, uploads, fail, add, addFile, lines };
}

export const paragraph = (content) => ({ type: 'paragraph', paragraph: { rich_text: content ? [{ text: { content } }] : [] } });
export const picture = (url = 'https://pictures.example/a.png') => ({ type: 'image', image: { type: 'external', external: { url } } });
