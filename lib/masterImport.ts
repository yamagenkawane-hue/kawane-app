import { validateCustomerReading } from "./customerSort";

export const masterImports = {
  product: { table: "product_master", headers: ["製品名", "得意先名"] },
  material: { table: "material_master", headers: ["材料名", "サイズ", "材料コード"] },
  customer: { table: "customer_master", headers: ["得意先名", "ふりがな"] },
} as const;

export type MasterKind = keyof typeof masterImports;
export type ImportCustomer = { id: string; customerName: string };

export function productImportKey(customerId: string, name: string) {
  return JSON.stringify([customerId, name.trim()]);
}

export function materialImportKey(name: string, size: string) {
  return JSON.stringify([name.trim(), size.trim()]);
}

// Stable codes let the database's unique constraint catch simultaneous imports.
async function importCode(prefix: string, key: string) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const digits = Array.from(new Uint8Array(hash).subarray(0, 8), byte => byte.toString(16).padStart(2, "0"));
  return prefix + "-" + digits.join("").toUpperCase();
}

export async function prepareMasterRows(kind: MasterKind, sheet: string[][], existing: Set<string>, customers = new Map<string, ImportCustomer>()) {
  const columns: readonly string[] = masterImports[kind].headers;
  const headers = (sheet[0] ?? []).map(cell => {
    const header = String(cell ?? "").trim();
    return kind === "customer" && header === "顧客名" ? "得意先名" : header;
  });
  const nameColumn = headers.indexOf(columns[0]);
  if (nameColumn < 0) throw new Error(`1行目に「${columns[0]}」の列が必要です。`);
  for (const header of columns) {
    if (headers.indexOf(header) !== headers.lastIndexOf(header)) throw new Error(`1行目の「${header}」が重複しています。`);
  }
  const blankRows: number[] = [];
  for (let i = 1; i < sheet.length; i++) {
    if (!String(sheet[i]?.[nameColumn] ?? "").trim()) blankRows.push(i + 1);
  }
  if (blankRows.length) throw new Error(`「${columns[0]}」が空欄です（${blankRows.map(n => n + "行目").join("、")}）。登録を中断しました。`);
  const seen = new Set(existing);
  const records: Record<string, string | number | null>[] = [];
  for (const [index, row] of sheet.entries()) {
    if (!index) continue;
    const value = (header: string) => String(row[headers.indexOf(header)] ?? "").trim();
    const name = value(columns[0]);
    const size = value("サイズ");
    if (kind === "product") {
      const customerName = value("得意先名");
      const customer = customerName ? customers.get(customerName) : undefined;
      if (customerName && !customer) throw new Error(`${index + 1}行目：「${customerName}」を先に得意先マスタへ登録してください。`);
      const key = productImportKey(customer?.id ?? "", name);
      if (seen.has(key)) throw new Error(`${index + 1}行目：「${customerName} / ${name}」は登録済み、またはファイル内で重複しています。`);
      seen.add(key);
      records.push({ product_name: name, customer_id: customer?.id ?? null, customer_name: customer?.customerName ?? null,
        product_code: await importCode("P", key), standard: "", unit: "個", unit_weight: 0, plan_amount: 0 });
      continue;
    }
    const key = kind === "material" ? materialImportKey(name, size) : name;
    if (seen.has(key)) throw new Error(`${index + 1}行目：「${[name, kind === "material" && size].filter(Boolean).join(" / ")}」は登録済み、またはファイル内で重複しています。`);
    seen.add(key);
    if (kind === "material") {
      records.push({ material_name: name, size, material_code: value("材料コード") || null, material_number: "", remaining_amount: 0 });
    } else {
      const reading = value("ふりがな");
      const error = reading && validateCustomerReading(name, reading);
      if (error) throw new Error(`${index + 1}行目：${error}`);
      records.push({ customer_name: name, customer_name_kana: reading, note: "", shipping_offset_days: 0 });
    }
  }
  if (!records.length) throw new Error("2行目以降に登録するデータを入力してください。");
  return records;
}

