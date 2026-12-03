"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import ManufacturingStart from "@/app/components/ReservationList/ManufacturingStart";
import type { OrderProcess, Post } from "@/app/type";
import { fetchAllRows } from "@/lib/fetchAllRows";
import supabase from "@/lib/supabase";
import styles from "./page.module.css";

type Balance = { lot_id: string; lot_no: string; quantity: number };

export default function ReturnedManufacturingResults({ process }: { process: OrderProcess }) {
  const [receipts, setReceipts] = useState<NonNullable<Post["manufacturingReceipts"]>>([]);
  const [balances, setBalances] = useState<Balance[]>([]);
  const [lotId, setLotId] = useState("");
  const [date, setDate] = useState(() => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const request = useRef({ signature: "", key: "" });
  const selected = balances.find(row => row.lot_id === lotId);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [waiting, started] = await Promise.all([
          fetchAllRows((from, to) => supabase.from("outsource_receipts").select("id,returned_date,remaining")
            .eq("target_id", process.id).gt("remaining", 0).order("returned_date").order("id").range(from, to)),
          fetchAllRows((from, to) => supabase.from("v_lot_process_balance_with_master").select("lot_id,lot_no,quantity")
            .eq("order_process_id", process.id).gt("quantity", 0).order("lot_no").order("lot_id").range(from, to)),
        ]);
        if (!active) return;
        if (waiting.error || started.error) throw new Error((waiting.error || started.error)?.message);
        setReceipts(waiting.data.map(row => ({ id: row.id, returnedDate: row.returned_date, remaining: row.remaining })));
        setBalances(started.data);
        setLotId(started.data[0]?.lot_id ?? "");
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : "製造待ち・製造中の数量を取得できませんでした。");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, [process.id]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!selected || submitting.current) return;
    if (!window.confirm(`ロット ${selected.lot_no} の製造実績 ${selected.quantity}個を作業日 ${date} で登録し、次工程へ進めますか？`)) return;
    submitting.current = true;
    setLoading(true);
    setError("");
    try {
      const signature = JSON.stringify([process.id, lotId, date, selected.quantity]);
      if (signature !== request.current.signature) request.current = { signature, key: crypto.randomUUID() };
      const { error } = await supabase.rpc("transfer_lot_to_next_process", {
        p_lot_id: lotId, p_from_order_process_id: process.id, p_amount: selected.quantity,
        p_date: date, p_reason: null, p_idempotency_key: request.current.key,
      });
      if (error) throw new Error(error.message);
      window.location.reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "製造実績を登録できませんでした。");
      submitting.current = false;
      setLoading(false);
    }
  }

  return <section className={styles.formCard}>
    <p>外注から全数量が戻りました。</p>
    {receipts.map(receipt => <div key={receipt.id}>
      外注戻り {receipt.returnedDate} ／ 製造待ち {receipt.remaining}個{" "}
      <ManufacturingStart receipt={receipt} orderNo={process.orderNo} />
    </div>)}
    {selected && <form onSubmit={submit}>
      <label className={styles.fieldGroup}>製造中のロットNo
        <select className={styles.input} value={lotId} onChange={event => setLotId(event.target.value)}>
          {balances.map(row => <option value={row.lot_id} key={row.lot_id}>{row.lot_no}（{row.quantity}個）</option>)}
        </select>
      </label>
      <label className={styles.fieldGroup}>製造日
        <input className={styles.input} type="date" required value={date} onChange={event => setDate(event.target.value)} />
      </label>
      <button className={styles.submitButton} type="submit" disabled={loading}>製造実績登録</button>
    </form>}
    {loading && <p role="status">読み込み中...</p>}
    {!loading && !error && !receipts.length && !balances.length && <p>この工程に製造待ち・製造中の数量はありません。</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
