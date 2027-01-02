// 写真を、Notionに置ける大きさのJPEGに作り直します。撮った場所などの情報も、ここで外れます。
import { fitSize } from '../logic/photoText.js';

// Googleドライブの文字の読み取りが2MBまでなので、少し余裕を見ます。
const MAX_BYTES = 1.8 * 1024 * 1024;
const QUALITIES = [0.85, 0.7, 0.5];

export async function shrinkPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    Object.assign(canvas, fitSize(image.naturalWidth, image.naturalHeight));
    const context = canvas.getContext('2d');
    // 透明なところが黒くならないよう、先に白で塗ります。
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    let blob;
    for (const quality of QUALITIES) {
      blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', quality); });
      if (blob && blob.size <= MAX_BYTES) break;
    }
    if (!blob) throw new Error('canvas');
    return blob;
  } catch {
    throw new Error('この写真は読み込めませんでした。別の写真でお試しください');
  } finally {
    URL.revokeObjectURL(url);
  }
}
