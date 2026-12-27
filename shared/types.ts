import type { Perm, Role, WorksFor } from './access';

export interface Group { id: string; label: string }
export interface Row { id: string; label: string; group: string; blank?: boolean }
export interface Col { id: string; label: string; group: string }
export interface Layout { rows: Row[]; cols: Col[]; rowGroups: Group[]; colGroups: Group[] }
/** o = ordered pieces, s = pieces actually found (null until checked) */
export interface Cell { r: string; c: string; o: number; s: number | null }
/** Pieces of one size. */
export interface Box { r: string; c: string; pcs: number }
export interface Unit { key: string; label: string; pcs: number }

/** list = the supplier's price, cost = what is really paid after the supplier's discount. Both are for one piece. */
export interface PriceRow { rg: string; cg: string; price: number | null; list: number | null; cost: number | null }
export interface Product {
  id: string; name: string; category: string; supplier_id: string | null; unit_key: string; layout: Layout;
  discountable: number; buy_discount_bp: number; track_stock: number; low_pcs: number; sort: number; active: number; prices: PriceRow[];
  /** The version of its picture, or null when it has none. Pictures are for the screens only, never for paper. */
  picture: string | null;
}
export interface Sheet { id: string; product_id: string; title: string; layout: Layout; unit_label: string; unit_pcs: number; cells: Cell[]; invoice_id?: string | null; invoice_number?: string | null }
export type DiscountShow = 'full' | 'amount' | 'hidden';
export interface Party {
  id: string; name: string; contact: string; phone: string; whatsapp: string; email: string; address: string; phone2: string;
  /** The exact place on the map, or null while nobody has marked it. */
  lat: number | null; lng: number | null;
  opening_cents: number; notes: string; active: number;
}
export interface Detail { label: string; value: string }
/** A price for one shop only. plus_discount = the usual discount is taken off it too. */
export interface OwnPrice { product_id: string; rg: string; cg: string; price: number; plus_discount: number }
export interface Customer extends Party {
  town: string; discount_bp: number; discount_show: DiscountShow; /** Products with a discount of their own, 0 = none. The rest follow discount_bp. */ discounts: Record<string, number>;
  /** Whatever else is worth keeping about them, with names people choose themselves. */
  details: Detail[]; bill_type: string | null; credit_days: number; credit_limit_cents: number }
export type Supplier = Party;
export interface BillType { key: string; title: string; show_company: number; prefix: string; next: number; sort: number; active: number }
export interface CompanyPhone { name: string; number: string; show: boolean }
/** Parts of the company details that can be left off the printed papers. */
export type CompanyPart = 'logo' | 'address' | 'email' | 'reg' | 'bank' | 'footer';
export interface Company { name: string; address: string; phones: CompanyPhone[]; email: string; reg: string; bank: string; footer: string; hide: CompanyPart[] }
export interface Prefs { chequeDays: number; countryCode: string; billPaper: Paper; categories: string[]; copiesOn?: boolean; copies?: number }
export type Paper = 'A4' | 'A5' | '80' | '58';
/** perms is worked out by the server from the job and the owner's changes. */
export interface User { id: string; username: string; name: string; role: Role; perms: Perm[]; phone: string; works_for: WorksFor; active?: number }

export interface Order {
  id: string; number: string; kind: 'customer' | 'supplier'; customer_id: string | null; supplier_id: string | null;
  party_name: string; date: string; due_date: string | null; status: string; notes: string; version: number; sheets: Sheet[];
}
export interface Line {
  id?: string; sheet_id: string | null; product_id: string | null; row_group: string | null; col_group: string | null;
  description: string; unit_label: string; unit_pcs: number; pcs: number; rate_cents: number; discountable: number;
  /** This line's own discount. null = the discount of the whole bill. */
  discount_bp?: number | null;
  amount_cents?: number; net_cents?: number;
  /** The exact sizes of a line that did not come from an order sheet. null = not said, so stock did not change. */
  boxes?: Box[] | null;
}
export interface Invoice {
  id: string; number: string; type_key: string; title: string; show_company: number; customer_id: string; order_id: string | null;
  date: string; due_date: string | null; discount_mode: 'percent' | 'amount'; discount_value: number; discount_show: DiscountShow;
  gross_cents: number; discount_cents: number; total_cents: number; notes: string; void: number; version: number; lines: Line[];
  paid_cents?: number; payments_n?: number; /** Descriptions of lines whose sizes are missing, so the stock is too high. */ unplaced?: string[]; payments?: Pick<Payment, 'id' | 'number' | 'date' | 'method' | 'amount_cents' | 'cheque_no' | 'cheque_status'>[];
}
/** A bill as it was before a change. */
export interface InvoiceVersion { version: number; number: string; at: string; user_name: string; data: Invoice & { customer: Customer } }
export interface Payment {
  id: string; number: string; direction: 'in' | 'out'; customer_id: string | null; supplier_id: string | null; party_name?: string;
  invoice_id: string | null; invoice_number?: string | null; date: string; method: 'cash' | 'cheque' | 'bank' | 'return'; amount_cents: number;
  cheque_no: string | null; bank: string | null; cheque_date: string | null; cheque_status: ChequeStatus | null; status_date: string | null; notes: string; void: number; goods?: 'items' | 'none' | null;
}
export type ChequeStatus = 'in_hand' | 'deposited' | 'cleared' | 'bounced';
export interface Alert { kind: 'cheque' | 'check' | 'bill' | 'delivery' | 'overdue' | 'stock' | 'cheque_out' | 'backup' | 'campaign' | 'whatsapp' | 'labeling'; level: 'now' | 'soon'; text: string; detail: string; link: string; amount?: number; /** Only people with one of these see it. An empty list means only the owner. */ need: Perm[]; /** Set when it is for one person only. */ user?: string; /** Tells it apart from others with the same words, so nobody is told twice. */ key?: string }
