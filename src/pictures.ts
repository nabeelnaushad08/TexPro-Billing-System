// Pictures of products, for people taking orders. They are never part of a bill or a printed sheet.
import { type Ctx, HttpError, audit, id, one, random, save, stmt } from './lib';
import type { Perm } from '../shared/access';

/** Everyone who is shown products in the system also sees their pictures. */
export const SEES_PRODUCTS: Perm[] = ['orders.view', 'bills.view', 'stock.view', 'buying.view', 'prices.view', 'labeling.manage'];
const MAX = { small: 40_000, large: 400_000 };

/** The browser has already made the picture small. This makes sure that it did, and that it is a JPEG and nothing else. */
function jpeg(v: unknown, max: number): Uint8Array {
  if (typeof v !== 'string' || !v) throw new HttpError(400, 'The picture is not valid');
  if (v.length > (max * 4) / 3 + 4) throw new HttpError(413, 'The picture is too large');
  let b: Uint8Array;
  try { b = Uint8Array.from(atob(v), (x) => x.charCodeAt(0)); } catch { throw new HttpError(400, 'The picture is not valid'); }
  if (b.length < 100 || b[0] !== 0xff || b[1] !== 0xd8 || b[2] !== 0xff || b[b.length - 2] !== 0xff || b[b.length - 1] !== 0xd9) throw new HttpError(400, 'The picture is not valid');
  return b;
}
const product = async (c: Ctx) => {
  const p = await one<{ id: string; name: string; picture: string | null }>(c.env, 'SELECT id, name, picture FROM products WHERE id = ?', id(c.params[0]));
  if (!p) throw new HttpError(404, 'Product not found');
  return p;
};

export async function savePicture(c: Ctx) {
  const small = jpeg(c.body.small, MAX.small), large = jpeg(c.body.large, MAX.large), p = await product(c), picture = random(8);
  await save(c.env, [
    stmt(c.env, `INSERT INTO product_pictures (product_id, small, large) VALUES (?,?,?)
      ON CONFLICT (product_id) DO UPDATE SET small = excluded.small, large = excluded.large, at = strftime('%Y-%m-%dT%H:%M:%fZ','now')`, p.id, small, large),
    stmt(c.env, 'UPDATE products SET picture = ? WHERE id = ?', picture, p.id),
    audit(c, p.picture ? 'Changed picture' : 'Added picture', p.name, p.id),
  ]);
  return { picture };
}
export async function removePicture(c: Ctx) {
  const p = await product(c);
  if (p.picture) await save(c.env, [
    stmt(c.env, 'UPDATE products SET picture = NULL WHERE id = ?', p.id),
    stmt(c.env, 'DELETE FROM product_pictures WHERE product_id = ?', p.id),
    audit(c, 'Removed picture', p.name, p.id),
  ]);
  return { picture: null };
}
/** pictures/<product>/<small or large>/<version> */
export async function getPicture(c: Ctx) {
  const size = c.params[1] === 'large' ? 'large' : 'small';
  const x = await one<{ data: number[]; picture: string }>(c.env, `SELECT x.${size} data, p.picture FROM product_pictures x JOIN products p ON p.id = x.product_id WHERE x.product_id = ? AND p.picture IS NOT NULL`, c.params[0]);
  if (!x) throw new HttpError(404, 'No picture');
  // An address with the present version never changes, so the device keeps it and does not ask again.
  return new Response(new Uint8Array(x.data), { headers: { 'content-type': 'image/jpeg', 'cache-control': x.picture === c.params[2] ? 'private, max-age=31536000, immutable' : 'no-store' } });
}
