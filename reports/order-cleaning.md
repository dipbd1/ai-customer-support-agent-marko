# Order cleaning report

Generated from `data/orders.csv` by `npm run report:cleaning`. Do not edit by hand.

**185 rows became 184 orders.** Every order is loaded, so no customer hears "no such order" because of a data problem. Where a value could not be trusted it was left empty, and any action on that order goes to a person. No value was guessed.

| Result | Rows or values |
| --- | --- |
| Fixed: phone rewritten | 134 |
| Fixed: date rewritten | 107 |
| Fixed: duplicate row removed | 1 |
| Rejected: impossible value left empty | 2 |
| Could not decide: blank status | 26 |
| Orders with no automatic actions | 28 |

## Fixed

**Phones.** All are stored as `+8801XXXXXXXXX`.

| Format in the export | Rows |
| --- | --- |
| `+8801XXXXXXXXX` | 51 |
| `01XXXXXXXXX` | 51 |
| `01XXX-XXXXXX` | 48 |
| `8801XXXXXXXXX` | 35 |

**Dates.** All are stored as `YYYY-MM-DD`.

| Format in the export | Rows |
| --- | --- |
| `2026-12-04` | 77 |
| `04/12/2026` | 62 |
| `4 Dec 2026` | 46 |

Slash dates are read as day/month/year. 61 of the 62 have 12 in the second place, which fits an export of December orders. 35 of them could also be read as month/day, so the client should confirm this reading.

**Duplicates.** aurora ORD-1010 appears on line 182 exactly as on line 12. One copy was kept.

## Rejected

| Line | Order | Field | Value in the export | What we did |
| --- | --- | --- | --- | --- |
| 7 | aurora ORD-1005 | total_bdt | `-13600` | Not a valid amount. Left empty; actions go to a person. |
| 72 | bytekart ORD-1010 | order_date | `31/11/2026` | Not a real date. Left empty; actions go to a person. |

Aurora ORD-1005 is 2 sarees, and other sarees cost BDT 6,800 each, so -13600 looks like a sign error. We did not correct it, because a refund would be paid from this number.

## Could not decide

26 orders have a blank status. The status decides whether an order can be cancelled or refunded, so these go to a person until the client fills them in.

| Brand | Orders | Order IDs |
| --- | --- | --- |
| Aurora | 9 | 1010, 1012, 1023, 1032, 1034, 1045, 1046, 1048, 1056 |
| ByteKart | 9 | 1014, 1015, 1020, 1021, 1032, 1034, 1036, 1047, 1049 |
| GreenLeaf | 8 | 1008, 1015, 1016, 1030, 1040, 1042, 1044, 1052 |

## Checked and left as they are

- **61 order IDs exist in more than one brand.** This is not an error, but an order ID alone never identifies an order. Every lookup uses brand, order ID and phone.
- **35 of 43 phone numbers appear in more than one brand.** A phone alone never identifies a customer's data either.
- **Totals.** Every valid total equals the quantity times one fixed price per item.
- **No delivery date.** The export has no such column, so a return window can only be confirmed when even the order date falls inside it. Otherwise the approver sees "delivery date unknown".

## Questions for the client

1. Are slash dates day/month/year?
2. What is the real total of Aurora ORD-1005, and the real date of ByteKart ORD-1010?
3. What are the statuses of the 26 blank orders?
4. Can the export include the delivery date?
