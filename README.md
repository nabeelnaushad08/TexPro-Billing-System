# TexPro ERP

Orders, billing, payments, cheques, stock and buying for TexPro Marketing. Runs on Cloudflare Workers with a D1 database.

This repository may be public. Never commit customer details, prices, passwords or backups. They belong only in the live database.

## How it fits together

| Folder | What is there |
| --- | --- |
| `shared/` | The arithmetic and data types, used by both the browser and the server |
| `src/` | The server: sign-in, saving, rules, reports, dashboards, reminders at 8:00 and 14:00 |
| `web/` | The screens, printing and PDF |
| `migrations/` | Database changes, in order |
| `test/` | Checks for the arithmetic, the server rules and the screens |

Rules worth keeping:

- Money is whole cents and quantity is whole pieces. Rates are for one piece. Nothing is a rounded decimal.
- The server works out every bill again and refuses it if the total on the screen differs.
- An order sheet can be on one live bill only (`invoice_sheets` primary key).
- Orders keep a copy of the sheet layout, so changing a product never changes old orders.
- Each bill line keeps the real cost and standard price of its day. Changing a product's cost never moves a past profit.
- A sale whose cost is not known is left out of the profit and reported as missing, never counted as profit.
- Bills and payments are cancelled, never deleted. Before a bill is changed, a full copy goes to `invoice_versions`.
- A bill made from an order changes the order's boxes with it, and stock moves by the difference, so all three always agree.
- Stock is the sum of `stock_moves`, which is only ever added to. A cancelled bill, a correction or a count is another move, with its reason.
- A bill or supplier order can take back only what it moved itself (`correction` in `src/stock.ts`). An item is in the count from its first count on.
- A line written straight on a bill says its sizes in `invoice_lines.boxes`. Without them the line is listed on the Stock page until someone chooses them or counts again.
- Every box in every count is kept in `stock_counts`, also when nothing was different. A count is refused if stock moved while counting.
- Goods given for labeling (`src/labeling.ts`) stay in the stock figure, because they still belong to the company. Only pieces lost there make a stock move. A shelf count adds what is out, and is refused if that changed meanwhile.
- Labeling pay counts only what the office received and checked. The person's own "finished" is a note. Each payment keeps its own rate, closes the receipts and transport it covers, and makes its own expense.
- Goods returned are in `return_items`, with the cost of the original bill when it is known. Damaged goods do not go back into stock.
- In the profit, a return takes off its value and gives back the cost of goods that can be sold again. It counts on the day of the return, so an earlier month never moves.
- Every Print button goes through `print()` in `web/device.ts`, which prints the way that one device is set to (Settings, Printing): the print window, straight to a thermal printer through RawBT on Android, a printer app, or a computer that has the system open. The choice is kept in the browser, never in the database.
- On a thermal roll a receipt is a picture (`web/roll.ts`), so Sinhala, Tamil and the logo print on every printer. `test/printer.mjs` is a pretend printer that reads the bytes back.
- `web/public/heal.js` repairs a browser that was given the front page in place of a program file while an update was going live. Program files are kept for a year, so without it that person has a blank screen.
- Paper can be any size (`web/size.ts`). Do not test for the names of papers. Ask `shape()`.
- `src/printing.ts` hands a print from a phone to a computer over one sleeping connection (a Durable Object, part of the free plan). It keeps nothing. Never replace it with something that asks the database again and again.
- A print that came from another device is shown in a sandbox where nothing can run. Keep it that way: any signed-in person can send one.
- Product pictures are shrunk on the device, kept in `product_pictures`, and shown on the screens only. Never add them to `web/docs.ts` or `web/print.ts`.
- A delivery person gets only the deliveries given to them. What they collect becomes a payment once the office has it in hand, never before.
- A discount is copied onto the bill when it is made: one percentage for the bill (`discount_value`) and, where a line differs, its own (`invoice_lines.discount_bp`). Changing a customer's usual discount never changes a bill.
- `usualDiscount` in `shared/calc.ts` decides what a customer gets on an item. A special price gets no more off, unless `customer_prices.plus_discount` says so, so a discount is never taken twice.
- Balances are worked out from the bills and payments each time, not stored.
- Campaign messages are marked as sending before they go. One that may already have gone is reported, never sent again.
- A person who presses Stop gets no campaign on any channel. Only that person can undo it.
- Cost prices go out only after a clear yes by someone with `costs.view`, once, as a private link that closes after 14 days. They are never written in the message.
- The voice assistant only turns a sentence into a command. The browser carries it out through the same addresses as the screens, and every change waits for a clear yes.
- What customers owe is kept in `customer_sums`, and stock levels in `stock_levels`, so a screen does not add up every bill again. Triggers in `0013_daily_limit.sql` clear or change them with every save. `test/stored.test.ts` checks them against `settle()` and the stock movements.
- Business reminders go by themselves to the owners (`src/owners.ts`, `shared/owners.ts`), only to numbers and emails the owner saved in Settings, and only in ways that cost nothing: Meta's own test number, an answer within 24 hours after the owner wrote, or email. Never add a way that Meta charges for. `alert_told` remembers what was said, so nothing is told twice. A new reminder in `allAlerts()` reaches them without more work; give it a `key` if its wording changes while the matter stays the same.
- The fixed wording in `WORDING` is approved by Meta. Changing it makes new templates, and nothing goes out until Meta approves them.
- WhatsApp is sent only through Meta's official service, or by hand from the person's own WhatsApp. Tools that drive a normal account get numbers banned.

## Run locally

Requires Node.js 22.12 or newer.

    npm install
    npm run db:migrate:local
    npm run dev

Open http://localhost:8787. Put `SETUP_CODE=anything` in `.dev.vars` to make the first owner sign-in. The local database is separate from the live one.

## Logins and permissions

`shared/access.ts` lists every permission, which ones each kind of login has as standard, and which depend on others. The owner's changes for one person are kept in `users.perms`. Every address in `src/index.ts` names who may use it, and an address without one does not compile. Use `can(c, 'bills.view')` on the server and `can('bills.view')` on the screen. To count new work on the dashboards, add its history wording to `WORK` in `src/dashboard.ts`.

## Check and deploy

    npm test                          the arithmetic
    npm run test:api                  the server rules, on a throwaway database
    npm run test:stock                everything that can throw the stock off
    npm run test:stock-ui             the stock screens, in the installed Chrome
    npm run test:labeling             goods given for labeling, pay, and what a labeling person can see
    node test/run.mjs deliveries      deliveries and who may see them (build first)
    node test/run.mjs deliveries-ui   a delivery from the office to the phone and back (build first)
    npm run test:ui                   the real screens, in the installed Chrome
    npm run test:voice                the voice assistant, with a pretend microphone
    npm run test:speed                how long each list takes with 8,000 orders
    npm run test:usage                rows read and written on a busy day, against Cloudflare's free limits
    npm run test:customers            usual discounts and customer details
    npm run test:roles                one login of each kind, and what each may open
    npm run test:owners               free reminders to the owners, with a pretend WhatsApp and mail service
    npm run test:campaigns            campaigns, with pretend mail and WhatsApp services
    npm run test:pictures             pictures of products, from a phone photo to the order sheet
    npm run deploy                    checks, builds, updates the live database and goes live

Pushing to GitHub does not deploy. The first owner sign-in needs the `SETUP_CODE` secret (`npx wrangler secret put SETUP_CODE`), which stops working once an owner exists.

Campaigns need one more secret, `CAMPAIGN_KEY`, a long random value that locks the saved email and WhatsApp keys. If it is lost or changed, connect both again under Campaigns, Connections. Those keys and the campaign pictures are not in the backup file. `TEST_SMTP` and `TEST_GRAPH` belong only on test servers.

Cloudflare's free plan allows 100,000 written rows a day for the whole account, and each index counts as one more. Restoring a backup writes about two for every row in it, so never test a restore at Cloudflare with large data. `npm run test:backup` does the same on this computer.
