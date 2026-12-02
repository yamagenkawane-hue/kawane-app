"use client";

import { useRef, useState } from "react";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { masterImports, materialImportKey, productImportKey, prepareMasterRows, type MasterKind, type ImportCustomer } from "@/lib/masterImport";
import supabase from "@/lib/supabase";
import styles from "../masterCommon.module.css";

async function readKeys(kind: MasterKind, customers: Map<string, ImportCustomer>) {
  if (kind === "material") {
    const { data, error } = await fetchAllRows((from, to) => supabase.from("material_master")
      .select("material_name,size").order("id").range(from, to));
    if (error) throw new Error(error.message);
    return new Set(data.map(row => materialImportKey(row.material_name, row.size ?? "")));
  }
  if (kind === "product") {
    const { data, error } = await fetchAllRows((from, to) => supabase.from("product_master")
      .select("product_name,customer_id,customer_name").order("id").range(from, to));
    if (error) throw new Error(error.message);
    return new Set(data.map(row => productImportKey(row.customer_id || customers.get(row.customer_name)?.id || "", row.product_name)));
  }
  const { data, error } = await fetchAllRows((from, to) => supabase.from("customer_master")
    .select("customer_name").order("id").range(from, to));
  if (error) throw new Error(error.message);
  return new Set<string>(data.map(row => row.customer_name.trim()));
}

export default function MasterImport({ kind, customers = [], onRegistered }: {
  kind: MasterKind; customers?: ImportCustomer[]; onRegistered: () => Promise<void>;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const config = masterImports[kind];
  const title = { product: "製品", material: "材料", customer: "得意先" }[kind];

  const downloadTemplate = () => {
    const url = URL.createObjectURL(new Blob(["\ufeff", config.headers.join(","), "\r\n"], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${title}マスタ_登録用.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const register = async () => {
    if (!file || running.current) return;
    running.current = true;
    setBusy(true);
    setMessage("");
    try {
      if (!/\.(csv|xlsx|xls)$/i.test(file.name)) throw new Error("ExcelまたはCSVファイルを選択してください。");
      const XLSX = await import("xlsx");
      const buffer = await file.arrayBuffer();
      let workbook;
      if (/\.csv$/i.test(file.name)) {
        let csv;
        try { csv = new TextDecoder("utf-8", { fatal: true }).decode(buffer); }
        catch { csv = new TextDecoder("shift_jis").decode(buffer); }
        workbook = XLSX.read(csv, { type: "string", raw: true, FS: "," });
      } else {
        workbook = XLSX.read(buffer, { type: "array" });
      }
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("シートが見つかりません。");
      const rows = XLSX.utils.sheet_to_json<string[]>(sheet, { header: 1, range: 0, raw: false, defval: "", blankrows: true });
      const byName = new Map(customers.map(customer => [customer.customerName, customer]));
      const records = await prepareMasterRows(kind, rows, await readKeys(kind, byName), byName);
      if (!window.confirm(`${file.name} の${records.length}件を${title}マスタに新規登録しますか？`)) return;
      const { error } = await supabase.from(config.table).insert(records);
      if (error) throw new Error(error.code === "23505" ? "登録済みのデータと重複しています。" : error.message);
      setMessage(`${records.length}件を登録しました。`);
      setFile(null);
      if (input.current) input.current.value = "";
      await onRegistered();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ファイルを取り込めませんでした。");
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  return <details className={styles.importPanel}>
    <summary className={styles.importToggle}>
      <span>Excel・CSVで一括登録を<span className={styles.openLabel}>開く</span><span className={styles.closeLabel}>閉じる</span></span>
    </summary>
    <div className={styles.formCard}>
    <p>ひな形の列名を使い、2行目から入力してください。Excelは先頭のシートを読み込みます。</p>
    <p>必須：{config.headers[0]}。任意：{config.headers.slice(1).join("、")}。
      {kind === "product" && "得意先を指定する場合は登録済みの名前を入力してください。製品コードは自動で作成されます。"}
      {kind === "customer" && "ふりがなを入力する場合は、ひらがなまたはカタカナを使用してください。"}
    </p>
    <div className={styles.buttonRow}>
      <button type="button" className={styles.linkButton} onClick={downloadTemplate}>CSVひな形をダウンロード</button>
      <button type="button" className={styles.linkButton} disabled={busy} onClick={() => input.current?.click()}>
        ファイルを選択
      </button>
      <span role="status" className={styles.importFileName}>{file?.name ?? "未選択"}</span>
      <input type="file" hidden aria-label={`${title}マスタの登録ファイル`} ref={input} disabled={busy}
        accept=".xlsx,.xls,.csv" onChange={e => { setFile(e.target.files?.[0] ?? null); setMessage(""); }} />
      <button type="button" className={styles.addButton} disabled={!file || busy} onClick={register}>
        {busy ? "処理中…" : "内容を確認して登録"}
      </button>
    </div>
    {message && <p role="status">{message}</p>}
    </div>
  </details>;
}
